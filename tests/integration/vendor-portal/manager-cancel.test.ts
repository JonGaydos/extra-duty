import { beforeAll, describe, expect, test } from "vitest";
import { and, eq } from "drizzle-orm";
import { useTestDb } from "../../setup/test-db";
import { useEmailQueue } from "../../setup/email-queue";
import { setupFixture } from "../assignments/helpers";
import { makeUser } from "../users/helpers";
import { jobChangeRequests, jobs, notifications } from "@/db/schema";
import type { Actor } from "@/domain/actor";
import { ForbiddenError, ValidationError } from "@/domain/errors";
import { cancelJob } from "@/domain/jobs/jobs";
import { approveJobChange, cancelOrRequest, declineJobChange, vendorCancelJob } from "@/domain/vendor-portal/requests";
import { coordinatorTodo } from "@/domain/coordinator/views";
import { vendorJobControls } from "@/domain/vendor-portal/views";

const HOUR = 3_600_000;

/** Owner decision 2026-11-30: a deputy who manages a vendor cancels its details, but inside the vendor cutoff a coordinator reviews it first. */
describe("a vendor-manager deputy's cancel inside the cutoff", () => {
  const get = useTestDb();
  useEmailQueue(get);
  let f: Awaited<ReturnType<typeof setupFixture>>;
  let manager: Actor;
  let vendorLogin: Actor;

  beforeAll(async () => {
    const { db } = get();
    f = await setupFixture(db, "mgc");
    manager = { ...(await f.person()), managedVendorIds: [f.vendorId] };
    vendorLogin = { ...(await makeUser(db, "vendor", "mgc-vendor@example.test")).actor, vendorId: f.vendorId };
  });

  const state = async (id: string) => (await get().db.select({ state: jobs.state }).from(jobs).where(eq(jobs.id, id)))[0].state;
  const pending = (jobId: string) => get().db.select().from(jobChangeRequests).where(and(eq(jobChangeRequests.jobId, jobId), eq(jobChangeRequests.status, "pending")));
  const late = (job: { startAt: Date }) => new Date(job.startAt.getTime() - 10 * HOUR);

  test("inside the cutoff it becomes a request the coordinators are told about; the detail stays on", async () => {
    const { job } = await f.mkJob();
    const r = await f.run((tx) => cancelOrRequest(manager, tx, job.id, "Game moved", { now: late(job) }));
    expect("requested" in r).toBe(true);
    expect(await state(job.id)).not.toBe("canceled");
    const [req] = await pending(job.id);
    expect(req.patch).toEqual({ cancel: { reason: "Game moved" } });
    const told = await get().db.select().from(notifications).where(and(eq(notifications.userId, f.coord.userId), eq(notifications.title, `Cancellation requested: #${job.number} ${job.title}`)));
    expect(told).toHaveLength(1);
    expect(told[0].body).toBe("Game moved");

    await expect(f.run((tx) => cancelOrRequest(manager, tx, job.id, "Again", { now: late(job) }))).rejects.toThrow(new ValidationError("A cancellation is already waiting for the coordinators."));

    // The coordinators' To-do and the vendor's view say it is a cancellation, with the reason.
    const todo = await f.run((tx) => coordinatorTodo(f.coord, tx, late(job)));
    expect(todo.changes.find((c) => c.jobId === job.id)?.cancelReason).toBe("Game moved");
    const controls = await f.run((tx) => vendorJobControls(vendorLogin, tx, job.id, late(job)));
    expect(controls.pendingChange?.cancel).toBe(true);
  });

  test("outside the cutoff the deputy cancels at once, as before", async () => {
    const { job } = await f.mkJob();
    const r = await f.run((tx) => cancelOrRequest(manager, tx, job.id, "Game moved", { now: new Date(job.startAt.getTime() - 72 * HOUR) }));
    expect("canceled" in r).toBe(true);
    expect(await state(job.id)).toBe("canceled");
  });

  test("only coordinators and admins decide it; approving cancels the detail", async () => {
    const { job } = await f.mkJob();
    await f.run((tx) => cancelOrRequest(manager, tx, job.id, "Game moved", { now: late(job) }));
    const [req] = await pending(job.id);
    await expect(f.run((tx) => approveJobChange(manager, tx, req.id))).rejects.toBeInstanceOf(ForbiddenError);
    await expect(f.run((tx) => declineJobChange(manager, tx, req.id, "No"))).rejects.toBeInstanceOf(ForbiddenError);

    await f.run((tx) => approveJobChange(f.coord, tx, req.id, late(job)));
    expect(await state(job.id)).toBe("canceled");
    expect(await pending(job.id)).toEqual([]);
    const told = await get().db.select().from(notifications).where(and(eq(notifications.userId, manager.userId), eq(notifications.title, `Cancellation approved: #${job.number} ${job.title}`)));
    expect(told).toHaveLength(1);
  });

  test("declining keeps the detail and tells the deputy why", async () => {
    const { job } = await f.mkJob();
    await f.run((tx) => cancelOrRequest(manager, tx, job.id, "Game moved", { now: late(job) }));
    const [req] = await pending(job.id);
    await f.run((tx) => declineJobChange(f.coord, tx, req.id, "The vendor still needs it"));
    expect(await state(job.id)).not.toBe("canceled");
    const told = await get().db.select().from(notifications).where(and(eq(notifications.userId, manager.userId), eq(notifications.title, `Cancellation declined: #${job.number} ${job.title}`)));
    expect(told.map((n) => n.body)).toEqual(["The coordinators kept the detail on: The vendor still needs it"]);
  });

  test("a request for a detail canceled another way cannot be approved and stays waiting", async () => {
    const { job } = await f.mkJob();
    await f.run((tx) => cancelOrRequest(manager, tx, job.id, "Game moved", { now: late(job) }));
    const [req] = await pending(job.id);
    await f.run((tx) => cancelJob(f.coord, tx, job.id, "Rained out", { now: late(job) }));
    await expect(f.run((tx) => approveJobChange(f.coord, tx, req.id, late(job)))).rejects.toThrow(new ValidationError("A canceled or declined detail cannot be changed."));
    expect(await pending(job.id)).toHaveLength(1);
  });

  test("a confidential detail of the vendor: the manager is refused and no request is filed", async () => {
    const { job } = await f.mkJob();
    await get().db.update(jobs).set({ confidential: true }).where(eq(jobs.id, job.id));
    await expect(f.run((tx) => cancelOrRequest(manager, tx, job.id, "Game moved", { now: late(job) }))).rejects.toBeInstanceOf(ForbiddenError);
    expect(await pending(job.id)).toEqual([]);
  });

  test("coordinators cancel at once inside the cutoff, and vendors are still refused there", async () => {
    const { job } = await f.mkJob();
    const r = await f.run((tx) => cancelOrRequest(f.coord, tx, job.id, "Game moved", { now: late(job) }));
    expect("canceled" in r).toBe(true);
    const other = (await f.mkJob()).job;
    await expect(f.run((tx) => vendorCancelJob(vendorLogin, tx, other.id, "Game moved", late(other)))).rejects.toThrow(/Cancellations close/);
  });
});
