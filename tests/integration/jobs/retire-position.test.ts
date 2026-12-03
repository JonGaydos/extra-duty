import { beforeAll, describe, expect, test } from "vitest";
import { eq } from "drizzle-orm";
import { useTestDb } from "../../setup/test-db";
import { useEmailQueue } from "../../setup/email-queue";
import { HOUR, setupFixture } from "../assignments/helpers";
import { assignments, jobPositions } from "@/db/schema";
import { signUp } from "@/domain/assignments/signup";
import { jobAdmin } from "@/domain/coordinator/views";
import { NotFoundError } from "@/domain/errors";
import { copyJob } from "@/domain/jobs/copy";
import { getJob, updateJob } from "@/domain/jobs/jobs";

describe("removing a position that has sign-up history", () => {
  const get = useTestDb();
  useEmailQueue(get);
  let f: Awaited<ReturnType<typeof setupFixture>>;

  beforeAll(async () => {
    f = await setupFixture(get().db, "retire");
  });

  /** A detail whose Deputy Sheriff position had someone removed from it. */
  async function withHistory() {
    const { job, positionId } = await f.mkJob();
    const p = await f.person();
    await get().db.insert(assignments).values({ jobId: job.id, jobPositionId: positionId, userId: p.userId, status: "removed" });
    return { job, positionId };
  }
  const swapToIc = (jobId: string) => f.run((tx) => updateJob(f.coord, tx, jobId, { positions: [{ positionTypeId: f.pos["Incident Commander"], count: 1 }] }, "one"));
  const row = async (id: string) => (await get().db.select().from(jobPositions).where(eq(jobPositions.id, id)))[0];

  test("the edit saves, the position is retired and its history stays", async () => {
    const { job, positionId } = await withHistory();
    await swapToIc(job.id);
    expect((await row(positionId)).retiredAt).toBeInstanceOf(Date);
    expect(await get().db.select().from(assignments).where(eq(assignments.jobPositionId, positionId))).toHaveLength(1);
    const detail = await f.run((tx) => getJob(f.coord, tx, job.id));
    expect(detail.positions.map((p) => p.positionTypeId)).toEqual([f.pos["Incident Commander"]]);
    expect(detail.personnelTotal).toBe(1);
    const admin = await f.run((tx) => jobAdmin(f.coord, tx, job.id));
    expect(admin.positions.map((p) => p.name)).toEqual(["Incident Commander"]);
  });

  test("a position with no history is still deleted", async () => {
    const { job, positionId } = await f.mkJob();
    await swapToIc(job.id);
    expect(await row(positionId)).toBeUndefined();
  });

  test("a retired position takes no sign-ups", async () => {
    const { job, positionId } = await withHistory();
    await swapToIc(job.id);
    const p = await f.person();
    const now = new Date(job.startAt.getTime() - 72 * HOUR);
    await expect(f.run((tx) => signUp(p, tx, positionId, { warningVersion: 1, now }))).rejects.toBeInstanceOf(NotFoundError);
  });

  test("adding the same type back makes a new position and leaves the retired one alone", async () => {
    const { job, positionId } = await withHistory();
    await swapToIc(job.id);
    await f.run((tx) => updateJob(f.coord, tx, job.id, { positions: [{ positionTypeId: f.pos["Deputy Sheriff"], count: 2 }] }, "one"));
    const detail = await f.run((tx) => getJob(f.coord, tx, job.id));
    expect(detail.positions).toHaveLength(1);
    expect(detail.positions[0]).toMatchObject({ positionTypeId: f.pos["Deputy Sheriff"], count: 2 });
    expect(detail.positions[0].id).not.toBe(positionId);
    expect((await row(positionId)).retiredAt).toBeInstanceOf(Date);
  });

  test("a copy leaves the retired position out", async () => {
    const { job } = await withHistory();
    await swapToIc(job.id);
    const day = new Date(job.startAt.getTime() + 7 * 24 * HOUR).toISOString().slice(0, 10);
    const res = await f.run((tx) => copyJob(f.coord, tx, job.id, { kind: "dates", dates: [day] }));
    const copyId = res.jobs[0].id;
    const positions = await get().db.select().from(jobPositions).where(eq(jobPositions.jobId, copyId));
    expect(positions.map((p) => p.positionTypeId)).toEqual([f.pos["Incident Commander"]]);
  });
});
