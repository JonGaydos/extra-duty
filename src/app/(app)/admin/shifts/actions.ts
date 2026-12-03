"use server";

import { oppositeAnchor, removeShiftTeam, removeShiftTime, saveShiftTeam, saveShiftTime, setUserShift, type ShiftChoice } from "@/domain/shifts/manage";
import { act, type ActionResult } from "../../_personnel/result";

export async function saveShiftTeamAction(input: { id?: string; name: string; cycle: string; anchorDate: string }): Promise<ActionResult> {
  return act(async (actor, tx) => {
    await saveShiftTeam(actor, tx, input);
    return { ok: true, message: input.id ? "Team saved." : "Team added." };
  });
}

/** Adds the team that works this one's days off, named as the coordinator typed it. */
export async function addOppositeTeamAction(input: { name: string; cycle: string; anchorDate: string }): Promise<ActionResult> {
  return act(async (actor, tx) => {
    await saveShiftTeam(actor, tx, { name: input.name, cycle: input.cycle, anchorDate: oppositeAnchor(input) });
    return { ok: true, message: "Opposite team added." };
  });
}

export async function removeShiftTeamAction(id: string): Promise<ActionResult> {
  return act(async (actor, tx) => {
    await removeShiftTeam(actor, tx, id);
    return { ok: true, message: "Team removed." };
  });
}

export async function saveShiftTimeAction(input: { id?: string; label: string; startTime: string; endTime: string }): Promise<ActionResult> {
  return act(async (actor, tx) => {
    await saveShiftTime(actor, tx, input);
    return { ok: true, message: input.id ? "Shift time saved." : "Shift time added." };
  });
}

export async function removeShiftTimeAction(id: string): Promise<ActionResult> {
  return act(async (actor, tx) => {
    await removeShiftTime(actor, tx, id);
    return { ok: true, message: "Shift time removed." };
  });
}

export async function setUserShiftAction(input: { userId: string } & ShiftChoice): Promise<ActionResult> {
  return act(async (actor, tx) => {
    await setUserShift(actor, tx, input.userId, { shiftTeamId: input.shiftTeamId, shiftTimeId: input.shiftTimeId });
    return { ok: true, message: "Shift saved." };
  });
}
