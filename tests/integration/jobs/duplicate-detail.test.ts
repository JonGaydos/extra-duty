import { beforeAll, describe, expect, test } from "vitest";
import { eq } from "drizzle-orm";
import { useTestDb } from "../../setup/test-db";
import { setupFixture } from "../assignments/helpers";
import { jobs } from "@/db/schema";
import { RuleViolation } from "@/domain/errors";
import { copyJob } from "@/domain/jobs/copy";
import { createJobInSeries, getJob, type JobInput } from "@/domain/jobs/jobs";

describe("a new detail that repeats an existing one (owner decision 2026-12-06)", () => {
  const get = useTestDb();
  let fx: Awaited<ReturnType<typeof setupFixture>>;

  beforeAll(async () => {
    fx = await setupFixture(get().db, "dupe");
  });

  const inputOf = async (jobId: string): Promise<JobInput> => {
    const j = await fx.run((tx) => getJob(fx.coord, tx, jobId));
    return {
      vendorId: j.vendorId,
      locationId: j.locationId,
      typeId: j.typeId,
      title: "Another title",
      description: null,
      notes: null,
      startAt: j.startAt,
      endAt: j.endAt,
      rateCents: null,
      positions: [{ positionTypeId: fx.pos["Deputy Sheriff"], count: 1 }],
      opsPlanRequired: false,
      opsPlanDueAt: null,
      contactName: null,
      contactPhone: null,
      held: false,
      flex: null,
    };
  };

  test("same vendor, place, start and end is refused with the existing detail's number, unless allowed", async () => {
    const { job } = await fx.mkJob();
    const input = await inputOf(job.id);
    const err = await fx.run((tx) => createJobInSeries(fx.coord, tx, input, null, { refuseDuplicate: true })).catch((e) => e);
    expect(err).toBeInstanceOf(RuleViolation);
    expect((err as RuleViolation).checks).toContainEqual(expect.objectContaining({ check: "job.duplicate", message: expect.stringContaining(`#${job.number}`) }));
    await expect(fx.run((tx) => createJobInSeries(fx.coord, tx, input, null, {}))).resolves.toMatchObject({ vendorId: job.vendorId });
  });

  test("a canceled detail or a different end time is not a duplicate", async () => {
    const { job } = await fx.mkJob();
    const input = await inputOf(job.id);
    await fx.run((tx) => createJobInSeries(fx.coord, tx, { ...input, endAt: new Date(input.endAt.getTime() + 3_600_000) }, null, { refuseDuplicate: true }));
    await get().db.update(jobs).set({ state: "canceled" }).where(eq(jobs.id, job.id));
    await expect(fx.run((tx) => createJobInSeries(fx.coord, tx, input, null, { refuseDuplicate: true }))).resolves.toBeTruthy();
  });

  test("a copy onto a date that already has the same detail is refused unless allowed", async () => {
    const { job } = await fx.mkJob();
    const next = new Date(job.startAt.getTime() + 7 * 86_400_000).toISOString().slice(0, 10);
    await fx.run((tx) => copyJob(fx.coord, tx, job.id, { kind: "dates", dates: [next] }));
    const again = await fx.run((tx) => copyJob(fx.coord, tx, job.id, { kind: "dates", dates: [next] }, { refuseDuplicate: true })).catch((e) => e);
    expect(again).toBeInstanceOf(RuleViolation);
    await expect(fx.run((tx) => copyJob(fx.coord, tx, job.id, { kind: "dates", dates: [next] }))).resolves.toBeTruthy();
  });
});
