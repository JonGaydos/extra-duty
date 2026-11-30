import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { and, eq } from "drizzle-orm";
import { useTestDb } from "../../setup/test-db";
import { useEmailQueue } from "../../setup/email-queue";
import { HOUR, setupFixture } from "../assignments/helpers";
import { makeUser } from "../users/helpers";
import { assignments, auditLog, users, vendors } from "@/db/schema";
import type { Actor } from "@/domain/actor";
import { signUp } from "@/domain/assignments/signup";
import { billAssignment } from "@/domain/billing/bill";
import { ForbiddenError } from "@/domain/errors";
import { cancelJob } from "@/domain/jobs/jobs";
import { updateSettings } from "@/domain/settings/settings";
import { vendorCancelJob, waiveLateCancelPay } from "@/domain/vendor-portal/requests";
import { setEmailSender } from "@/lib/email/sender";
import { createMemorySender } from "@/lib/email/types";

const GOOD_EMAIL = { provider: "smtp" as const, from: "Sheriff <no-reply@sheriff.example>", smtp: { host: "smtp.test" } };

/** Owner decision 2026-11-29: a detail that has started or ended can be canceled, and late cancellation pay is the server's call. */
describe("canceling a detail that has started, and who decides late cancellation pay", () => {
  const get = useTestDb();
  useEmailQueue(get);
  let f: Awaited<ReturnType<typeof setupFixture>>;
  let admin: Actor;

  beforeAll(async () => {
    const { db } = get();
    process.env.STORAGE_DRIVER = "local";
    process.env.STORAGE_LOCAL_DIR = await mkdtemp(join(tmpdir(), "extra-duty-cancel-started-"));
    setEmailSender(createMemorySender());
    f = await setupFixture(db, "cxs");
    admin = (await makeUser(db, "admin", "cxs-admin@example.test")).actor;
    await db.update(vendors).set({ billingEmails: ["ap@vendor.example"] }).where(eq(vendors.id, f.vendorId));
    await db.transaction((tx) => updateSettings(admin, tx, { email: GOOD_EMAIL, billingReplyToEmail: "billing@sheriff.example", invoiceReviewMode: "immediate" }));
  });
  afterEach(async () => {
    await get().db.transaction((tx) => updateSettings(admin, tx, { minimumBillableMinutes: 240, lateCancelPayBasis: "minimum", lateVendorCancelHours: 24 }));
  });

  /** A detail with two people signed up three days ahead. */
  async function staffed() {
    const { db } = get();
    const { job, positionId } = await f.mkJob({ count: 2 });
    const people = [await f.person(), await f.person()];
    for (const p of people) {
      await db.update(users).set({ mailingAddress: "1 Main St, Town, TX 75001" }).where(eq(users.id, p.userId));
      await f.run((tx) => signUp(p, tx, positionId, { warningVersion: 1, now: new Date(job.startAt.getTime() - 72 * HOUR) }));
    }
    const rows = async () => get().db.select().from(assignments).where(eq(assignments.jobId, job.id));
    return { job, people, rows };
  }

  test("canceled after it started, everyone on it stays billable at the minimum", async () => {
    const { job, people, rows } = await staffed();
    const midway = new Date(job.startAt.getTime() + HOUR);
    await f.run((tx) => cancelJob(f.coord, tx, job.id, "Event ended early", { now: midway }));
    expect((await rows()).map((r) => r.status)).toEqual(["late_canceled", "late_canceled"]);
    const mine = (await rows()).find((r) => r.userId === people[0].userId)!;
    const r = await get().db.transaction((tx) => billAssignment(people[0], tx, mine.id, { startAt: job.startAt, endAt: job.endAt, attachW9: false }, new Date(job.endAt.getTime() + HOUR)));
    expect(r.invoice.kind).toBe("late_cancel");
    expect(r.invoice.minutes).toBe(240);
  });

  test("canceled after it ended, with no minimum billable time, nobody is billable", async () => {
    await get().db.transaction((tx) => updateSettings(admin, tx, { minimumBillableMinutes: 0 }));
    const { job, rows } = await staffed();
    await f.run((tx) => cancelJob(f.coord, tx, job.id, "Vendor never confirmed", { now: new Date(job.endAt.getTime() + HOUR) }));
    expect((await rows()).map((r) => r.status)).toEqual(["canceled", "canceled"]);
  });

  test("before the start, pay follows who cancels: the agency's own cancel pays nothing, the vendor's pays inside the window", async () => {
    const agency = await staffed();
    const inWindow = new Date(agency.job.startAt.getTime() - 2 * HOUR);
    await f.run((tx) => cancelJob(f.coord, tx, agency.job.id, "Agency staffing change", { now: inWindow }));
    expect((await agency.rows()).map((r) => r.status)).toEqual(["canceled", "canceled"]);

    const vendor = await staffed();
    await f.run((tx) => vendorCancelJob(f.coord, tx, vendor.job.id, "The vendor called it off", new Date(vendor.job.startAt.getTime() - 2 * HOUR)));
    expect((await vendor.rows()).map((r) => r.status)).toEqual(["late_canceled", "late_canceled"]);

    // A coordinator may record the vendor's cancellation after the start too.
    const started = await staffed();
    await f.run((tx) => vendorCancelJob(f.coord, tx, started.job.id, "The vendor closed early", new Date(started.job.startAt.getTime() + HOUR)));
    expect((await started.rows()).map((r) => r.status)).toEqual(["late_canceled", "late_canceled"]);
  });

  test("only an admin can waive the pay of a detail canceled after it started, with a reason, audited", async () => {
    const { db } = get();
    const { job, rows } = await staffed();
    await f.run((tx) => cancelJob(f.coord, tx, job.id, "Event ended early", { now: new Date(job.startAt.getTime() + HOUR) }));
    await expect(f.run((tx) => waiveLateCancelPay(f.coord, tx, job.id, "Canceled in time by phone"))).rejects.toBeInstanceOf(ForbiddenError);
    expect((await rows()).map((r) => r.status)).toEqual(["late_canceled", "late_canceled"]);
    const waived = await f.run((tx) => waiveLateCancelPay(admin, tx, job.id, "Canceled in time by phone, entered late"));
    expect(waived).toHaveLength(2);
    expect((await rows()).map((r) => r.status)).toEqual(["canceled", "canceled"]);
    const [audit] = await db.select().from(auditLog).where(and(eq(auditLog.entityId, job.id), eq(auditLog.action, "job.late_cancel_waive")));
    expect(audit).toMatchObject({ actorUserId: admin.userId, reason: "Canceled in time by phone, entered late" });

    // Before the start a coordinator still waives as before.
    const early = await staffed();
    await f.run((tx) => vendorCancelJob(f.coord, tx, early.job.id, "The vendor called it off", new Date(early.job.startAt.getTime() - 2 * HOUR)));
    expect(await f.run((tx) => waiveLateCancelPay(f.coord, tx, early.job.id, "Agreed with the vendor"))).toHaveLength(2);
  });
});
