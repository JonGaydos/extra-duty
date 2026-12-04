import { and, asc, eq, gt, inArray, notInArray, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { assignments, jobs, shiftTeams, shiftTimes } from "@/db/schema";
import { getSettings } from "../settings/settings";
import { shiftIntervals } from "./shifts";

/**
 * Before a shift change (owner decision 2026-12-03): the person's upcoming sign-ups and backup places that the new
 * team and shift time would block, as the shift and rest checks would see them. A warning only; the change can go ahead.
 */

export type ShiftClash = {
  jobId: string;
  number: number;
  title: string;
  startAt: Date;
  endAt: Date;
  status: "signed_up" | "pending_short" | "backup";
  reason: "shift" | "rest";
};

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const HELD = ["signed_up", "pending_short", "backup"] as const;

/** Why a detail from `start` to `end` breaks the shifts or the rest before one, or null. Same rule as the sign-up checks. */
function clashReason(intervals: Array<{ startAt: Date; endAt: Date }>, start: number, end: number, restHours: number | null): ShiftClash["reason"] | null {
  if (intervals.some((i) => i.startAt.getTime() < end && i.endAt.getTime() > start)) return "shift";
  if (!restHours) return null;
  const tooClose = intervals.some((i) => end > i.startAt.getTime() - restHours * HOUR_MS && end <= i.startAt.getTime());
  return tooClose ? "rest" : null;
}

/** The person's upcoming sign-ups (planned times when set) that the new team and shift time would block, by start. */
export async function shiftClashes(tx: Tx, userId: string, choice: { shiftTeamId: string; shiftTimeId: string }, now: Date): Promise<ShiftClash[]> {
  const [team] = await tx.select().from(shiftTeams).where(eq(shiftTeams.id, choice.shiftTeamId));
  const [time] = await tx.select().from(shiftTimes).where(eq(shiftTimes.id, choice.shiftTimeId));
  if (!team || !time) return [];
  const startAt = sql<Date>`coalesce(${assignments.plannedStartAt}, ${jobs.startAt})`.mapWith(jobs.startAt);
  const endAt = sql<Date>`coalesce(${assignments.plannedEndAt}, ${jobs.endAt})`.mapWith(jobs.endAt);
  const rows = await tx
    .select({ jobId: jobs.id, number: jobs.number, title: jobs.title, startAt, endAt, status: assignments.status })
    .from(assignments)
    .innerJoin(jobs, eq(jobs.id, assignments.jobId))
    .where(
      and(
        eq(assignments.userId, userId),
        inArray(assignments.status, [...HELD]),
        notInArray(jobs.state, ["canceled", "declined"]),
        gt(sql`coalesce(${assignments.plannedEndAt}, ${jobs.endAt})`, now),
      ),
    )
    .orderBy(asc(startAt), asc(jobs.number));
  if (!rows.length) return [];
  const restHours = (await getSettings(tx)).shiftRestHours;
  const from = new Date(Math.min(...rows.map((r) => r.startAt.getTime())) - DAY_MS);
  const to = new Date(Math.max(...rows.map((r) => r.endAt.getTime())) + DAY_MS + (restHours ?? 0) * HOUR_MS);
  const intervals = shiftIntervals(team, time, from, to);
  return rows.flatMap((r) => {
    const reason = clashReason(intervals, r.startAt.getTime(), r.endAt.getTime(), restHours);
    return reason ? [{ ...r, status: r.status as ShiftClash["status"], reason }] : [];
  });
}
