import { afterEach, describe, expect, test, vi } from "vitest";
import type { PgBoss } from "pg-boss";
import { DEFAULT_AGENCY_TIME_ZONE, setAgencyTimeZone } from "@/domain/time/agency-time";

// The worker reads the zone from the live settings; here the "settings" are a variable.
let savedZone = "America/Chicago";
vi.mock("@/domain/settings/time-zone", () => ({
  loadAgencyTimeZone: () => {
    setAgencyTimeZone(savedZone);
    return Promise.resolve(savedZone);
  },
}));

const { SCHEDULE, zoneFollower } = await import("@/jobs/schedule");

afterEach(() => {
  vi.useRealTimers();
  savedZone = DEFAULT_AGENCY_TIME_ZONE;
  setAgencyTimeZone(DEFAULT_AGENCY_TIME_ZONE);
});

describe("scheduled jobs follow the agency time zone", () => {
  test("every tick's zone is the current agency time zone", () => {
    setAgencyTimeZone("America/Denver");
    expect(SCHEDULE.every((t) => t.tz === "America/Denver")).toBe(true);
  });

  test("the worker schedules the ticks again in a new zone, checking at most once a minute", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-01T12:00:00Z") });
    const schedule = vi.fn(() => Promise.resolve());
    const boss = { schedule } as unknown as PgBoss;
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const follow = zoneFollower(boss, SCHEDULE);

    savedZone = "America/Los_Angeles";
    await follow();
    expect(schedule).not.toHaveBeenCalled();

    vi.setSystemTime(new Date("2026-12-01T12:01:00Z"));
    await follow();
    expect(schedule).toHaveBeenCalledTimes(SCHEDULE.length);
    expect(schedule).toHaveBeenCalledWith("tick.training-reset", "0 3 * * *", null, { tz: "America/Los_Angeles" });

    // The same zone a minute later: nothing to move.
    vi.setSystemTime(new Date("2026-12-01T12:02:00Z"));
    await follow();
    expect(schedule).toHaveBeenCalledTimes(SCHEDULE.length);
    log.mockRestore();
  });

  test("a failed schedule update stops the rest: no updates are left running when the tick goes on", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-01T12:00:00Z") });
    const schedule = vi.fn(() => Promise.reject(new Error("queue down")));
    const follow = zoneFollower({ schedule } as unknown as PgBoss, SCHEDULE);
    savedZone = "America/Phoenix";
    vi.setSystemTime(new Date("2026-12-01T12:01:00Z"));
    await expect(follow()).rejects.toThrow("queue down");
    expect(schedule).toHaveBeenCalledTimes(1);
  });

  test("a failed move is tried again a minute later, while the zone stays changed", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-01T12:00:00Z") });
    const schedule = vi.fn().mockRejectedValueOnce(new Error("queue down")).mockResolvedValue(undefined);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const follow = zoneFollower({ schedule } as unknown as PgBoss, SCHEDULE);
    savedZone = "America/Phoenix";
    vi.setSystemTime(new Date("2026-12-01T12:01:00Z"));
    await expect(follow()).rejects.toThrow("queue down");

    vi.setSystemTime(new Date("2026-12-01T12:02:00Z"));
    await follow();
    expect(schedule).toHaveBeenCalledTimes(1 + SCHEDULE.length);
    expect(schedule).toHaveBeenLastCalledWith(expect.any(String), expect.any(String), null, { tz: "America/Phoenix" });
    log.mockRestore();
  });
});
