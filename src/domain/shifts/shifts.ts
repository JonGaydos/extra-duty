import { eq } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { shiftTeams, shiftTimes, users } from "@/db/schema";
import { dutyIntervals, type Interval } from "../planning/schedule";

export type TeamPattern = { cycle: string; anchorDate: string };
export type ShiftClock = { startTime: string; endTime: string };

/**
 * The shifts a team works between `from` and `to`, each from its start time on a work day to its end time that day
 * (or the next, for an end at or before the start). The same rotation arithmetic as the profile schedule.
 */
export function shiftIntervals(team: TeamPattern, time: ShiftClock, from: Date, to: Date): Interval[] {
  const schedule = {
    kind: "rotation" as const,
    weekdays: null,
    cycle: team.cycle,
    anchorDate: team.anchorDate,
    shiftStart: time.startTime,
    shiftEnd: time.endTime,
    bufferMinutes: 0,
    active: true,
  };
  return dutyIntervals([schedule], [], from, to);
}

/** "06:00" as "6 AM", "12:30" as "12:30 PM". */
export function clockLabel(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const hour = h % 12 === 0 ? 12 : h % 12;
  const half = h < 12 ? "AM" : "PM";
  return m === 0 ? `${hour} ${half}` : `${hour}:${String(m).padStart(2, "0")} ${half}`;
}

export type PersonShift = { label: string; teamName: string; timeLabel: string; team: TeamPattern; time: ShiftClock };

/** The agency shift a coordinator put the person on ("Alpha 6 AM to 6 PM"), or null when they are on none. */
export async function personShift(tx: Tx, userId: string): Promise<PersonShift | null> {
  const [row] = await tx
    .select({ team: shiftTeams, time: shiftTimes })
    .from(users)
    .innerJoin(shiftTeams, eq(users.shiftTeamId, shiftTeams.id))
    .innerJoin(shiftTimes, eq(users.shiftTimeId, shiftTimes.id))
    .where(eq(users.id, userId));
  if (!row) return null;
  return {
    label: `${row.team.name} ${row.time.label}`,
    teamName: row.team.name,
    timeLabel: row.time.label,
    team: { cycle: row.team.cycle, anchorDate: row.team.anchorDate },
    time: { startTime: row.time.startTime, endTime: row.time.endTime },
  };
}
