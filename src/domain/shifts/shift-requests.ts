import { and, asc, eq, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Tx } from "@/db/client";
import { shiftRequests, shiftTeams, shiftTimes, users } from "@/db/schema";
import type { Actor } from "../actor";
import { recordAudit } from "../audit/audit";
import { assertCan } from "../auth/policy";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { coordinatorAudience } from "../notifications/audiences";
import { emit } from "../notifications/notify";
import { agencyDateOnly } from "../time/agency-time";
import { dayText } from "../w9/w9";
import { shiftClashes, type ShiftClash } from "./clashes";
import { setUserShift } from "./manage";
import { cleanNote } from "./requests";

/**
 * Shift requests (owner decision 2026-12-03): a deputy asks for a shift team and shift time, or a change of shift, from
 * Profile. Coordinators and admins approve or deny it on To-do; approval sets the shift that day. Only deputies send
 * them: staff set their own shift directly.
 */

export type ShiftRequest = typeof shiftRequests.$inferSelect;
export type ShiftEndReason = "replaced" | "removed" | "inactive";
export type ShiftApproveOutcome = { outcome: "approved"; request: ShiftRequest } | { outcome: "ended"; reason: ShiftEndReason };

const ANSWERED = "This request was already answered.";
const PROFILE_LINK = "/profile#shift";
const ENDED_TITLE: Record<ShiftEndReason, string> = {
  replaced: "a coordinator set your shift",
  removed: "that team or shift time was removed",
  inactive: "your account changed",
};
const ENDED_BODY: Record<ShiftEndReason, string> = {
  replaced: "Open Profile to see your shift.",
  removed: "Ask again for another team or shift time.",
  inactive: "Your account can no longer ask for a shift.",
};

const requested = (r: Pick<ShiftRequest, "teamName" | "timeLabel">) => `${r.teamName} ${r.timeLabel}`;
const withNote = (text: string, note: string | null) => (note ? `${text} Note: ${note}` : text);

/** The deputy asks for a team and shift time. An open request of theirs is withdrawn first. */
export async function requestShift(
  actor: Actor,
  tx: Tx,
  input: { shiftTeamId: string; shiftTimeId: string; wantedOn: string; note?: string },
  now: Date = new Date(),
): Promise<ShiftRequest> {
  if (actor.role !== "personnel") throw new ForbiddenError("Only deputies can ask for a shift. Set your own on your user page.");
  const note = cleanNote(input.note);
  if (typeof input.wantedOn !== "string" || !agencyDateOnly(input.wantedOn)) throw new ValidationError("Enter the date the shift should start.");
  // The person first, so two requests at once queue up.
  const [me] = await tx.select().from(users).where(eq(users.id, actor.userId)).for("update");
  if (!me?.active) throw new ForbiddenError();
  const [team] = await tx.select().from(shiftTeams).where(eq(shiftTeams.id, input.shiftTeamId ?? "")).for("share");
  const [time] = await tx.select().from(shiftTimes).where(eq(shiftTimes.id, input.shiftTimeId ?? "")).for("share");
  if (!team || !time) throw new ValidationError("Choose a team and a shift time from the lists.");
  if (me.shiftTeamId === team.id && me.shiftTimeId === time.id) throw new ValidationError("You are already on that shift.");

  const open = await ownOpenShiftRequest(tx, actor.userId);
  if (open) await markWithdrawn(actor, tx, open, now);
  const [row] = await tx
    .insert(shiftRequests)
    .values({ userId: actor.userId, shiftTeamId: team.id, shiftTimeId: time.id, teamName: team.name, timeLabel: time.label, wantedOn: input.wantedOn, note })
    .returning();
  await recordAudit(tx, { actor, action: "shift_request.create", entityType: "shift_request", entityId: row.id, before: null, after: row });
  await emit(
    tx,
    {
      recipients: await coordinatorAudience(tx),
      type: "shift_request.new",
      title: `Shift request: ${me.name}`,
      body: withNote(`${me.name} asks for ${requested(row)}, starting ${dayText(row.wantedOn)}.`, note),
      link: "/coordinate#shift-requests",
    },
    now,
  );
  return row;
}

async function markWithdrawn(actor: Actor, tx: Tx, request: ShiftRequest, now: Date): Promise<ShiftRequest> {
  const [after] = await tx.update(shiftRequests).set({ status: "withdrawn", updatedAt: now }).where(eq(shiftRequests.id, request.id)).returning();
  await recordAudit(tx, { actor, action: "shift_request.withdraw", entityType: "shift_request", entityId: request.id, before: request, after });
  return after;
}

/** Locks the request row; refuses one that is no longer open. */
async function lockOpenRequest(tx: Tx, id: string): Promise<ShiftRequest> {
  const [row] = await tx.select().from(shiftRequests).where(eq(shiftRequests.id, id)).for("update");
  if (!row) throw new NotFoundError("Request not found.");
  if (row.status !== "open") throw new ValidationError(ANSWERED);
  return row;
}

/** The deputy takes back their own open request. */
export async function withdrawShiftRequest(actor: Actor, tx: Tx, id: string, now: Date = new Date()): Promise<ShiftRequest> {
  const [mine] = await tx.select({ userId: shiftRequests.userId }).from(shiftRequests).where(eq(shiftRequests.id, id));
  if (!mine) throw new NotFoundError("Request not found.");
  if (mine.userId !== actor.userId) throw new ForbiddenError();
  return markWithdrawn(actor, tx, await lockOpenRequest(tx, id), now);
}

/** Why an open request can no longer be approved: its team or time is gone, or the account cannot have a shift. */
function endReason(user: { active: boolean; role: string } | undefined, choiceGone: boolean): ShiftEndReason | null {
  if (!user?.active || user.role !== "personnel") return "inactive";
  return choiceGone ? "removed" : null;
}

/**
 * Approves a request: marks it approved, then sets the shift through `setUserShift` (audited as `user.shift`). Ends it
 * instead when the team or time was removed or the account was turned off.
 */
export async function approveShiftRequest(actor: Actor, tx: Tx, id: string, input: { note?: string }, now: Date = new Date()): Promise<ShiftApproveOutcome> {
  assertCan(actor, "shiftRequest.decide");
  const decisionNote = cleanNote(input.note);
  const [peek] = await tx.select({ userId: shiftRequests.userId }).from(shiftRequests).where(eq(shiftRequests.id, id));
  if (!peek) throw new NotFoundError("Request not found.");
  // Lock order everywhere: the person, then the request.
  const [user] = await tx.select({ active: users.active, role: users.role }).from(users).where(eq(users.id, peek.userId)).for("update");
  const request = await lockOpenRequest(tx, id);
  // Shared locks: a team or time being removed right now is waited for, then reads as gone.
  const [team] = request.shiftTeamId ? await tx.select({ id: shiftTeams.id }).from(shiftTeams).where(eq(shiftTeams.id, request.shiftTeamId)).for("share") : [];
  const [time] = request.shiftTimeId ? await tx.select({ id: shiftTimes.id }).from(shiftTimes).where(eq(shiftTimes.id, request.shiftTimeId)).for("share") : [];
  const reason = endReason(user, !team || !time);
  if (reason) {
    await endRequest(tx, actor, request, reason, now);
    return { outcome: "ended", reason };
  }
  const [after] = await tx
    .update(shiftRequests)
    .set({ status: "approved", decidedBy: actor.userId, decidedAt: now, decisionNote, updatedAt: now })
    .where(eq(shiftRequests.id, id))
    .returning();
  await recordAudit(tx, { actor, action: "shift_request.approve", entityType: "shift_request", entityId: id, before: request, after });
  await setUserShift(actor, tx, request.userId, { shiftTeamId: request.shiftTeamId, shiftTimeId: request.shiftTimeId });
  await emit(
    tx,
    {
      recipients: [request.userId],
      type: "shift_request.approved",
      title: "Your shift request was approved",
      body: withNote(`You are on ${requested(request)} from today.`, decisionNote),
      link: PROFILE_LINK,
    },
    now,
  );
  return { outcome: "approved", request: after };
}

/** Denies a request, with an optional note for the deputy. Their shift stays as it is. */
export async function denyShiftRequest(actor: Actor, tx: Tx, id: string, input: { note?: string }, now: Date = new Date()): Promise<ShiftRequest> {
  assertCan(actor, "shiftRequest.decide");
  const decisionNote = cleanNote(input.note);
  const request = await lockOpenRequest(tx, id);
  const [after] = await tx
    .update(shiftRequests)
    .set({ status: "denied", decidedBy: actor.userId, decidedAt: now, decisionNote, updatedAt: now })
    .where(eq(shiftRequests.id, id))
    .returning();
  await recordAudit(tx, { actor, action: "shift_request.deny", entityType: "shift_request", entityId: id, before: request, after });
  await emit(
    tx,
    {
      recipients: [request.userId],
      type: "shift_request.denied",
      title: "Your shift request was denied",
      body: withNote(`Your request for ${requested(request)} was denied.`, decisionNote),
      link: PROFILE_LINK,
    },
    now,
  );
  return after;
}

/** Ends one open request and tells the deputy. */
async function endRequest(tx: Tx, actor: Actor | "system", request: ShiftRequest, reason: ShiftEndReason, now: Date): Promise<void> {
  const [after] = await tx
    .update(shiftRequests)
    .set({ status: "ended", endedReason: reason, decidedAt: now, decidedBy: actor === "system" ? null : actor.userId, updatedAt: now })
    .where(eq(shiftRequests.id, request.id))
    .returning();
  await recordAudit(tx, { actor, action: "shift_request.end", entityType: "shift_request", entityId: request.id, before: request, after, reason });
  await emit(
    tx,
    { recipients: [request.userId], type: "shift_request.ended", title: `Your shift request ended: ${ENDED_TITLE[reason]}`, body: ENDED_BODY[reason], link: PROFILE_LINK },
    now,
  );
}

/**
 * Ends the open requests of a person, or for a team or shift time, and tells each deputy: staff set the shift
 * directly (`replaced`), the team or time is being removed (`removed`), or the account was turned off or is no longer
 * a deputy's (`inactive`). Returns how many ended.
 */
export async function endOpenShiftRequests(
  tx: Tx,
  where: { userId?: string; shiftTeamId?: string; shiftTimeId?: string },
  reason: ShiftEndReason,
  now: Date,
  actor: Actor | "system" = "system",
): Promise<number> {
  const conds: SQL[] = [eq(shiftRequests.status, "open")];
  if (where.userId) conds.push(eq(shiftRequests.userId, where.userId));
  if (where.shiftTeamId) conds.push(eq(shiftRequests.shiftTeamId, where.shiftTeamId));
  if (where.shiftTimeId) conds.push(eq(shiftRequests.shiftTimeId, where.shiftTimeId));
  if (conds.length === 1) throw new Error("endOpenShiftRequests needs a person, team or shift time.");
  const open = await tx
    .select()
    .from(shiftRequests)
    .where(and(...conds))
    .orderBy(asc(shiftRequests.createdAt))
    .for("update");
  // Sequential: writes in this transaction.
  for (const r of open) await endRequest(tx, actor, r, reason, now);
  return open.length;
}

/** The person's open request, if any. */
export async function ownOpenShiftRequest(tx: Tx, userId: string): Promise<ShiftRequest | null> {
  const [row] = await tx
    .select()
    .from(shiftRequests)
    .where(and(eq(shiftRequests.userId, userId), eq(shiftRequests.status, "open")));
  return row ?? null;
}

export type ShiftRequestRow = {
  id: string;
  userId: string;
  userName: string;
  /** "Alpha 6 AM to 6 PM", or "No shift". */
  currentShift: string;
  /** "Bravo 6 PM to 6 AM". */
  requested: string;
  wantedOn: string;
  note: string | null;
  requestedAt: Date;
  /** Upcoming sign-ups the requested shift would block. */
  clashes: ShiftClash[];
};

const currentTeam = alias(shiftTeams, "current_team");
const currentTime = alias(shiftTimes, "current_time");

/** Open shift requests, oldest first, for To-do, each with the sign-ups the requested shift would block. */
export async function openShiftRequests(tx: Tx, now: Date = new Date()): Promise<ShiftRequestRow[]> {
  const rows = await tx
    .select({ r: shiftRequests, userName: users.name, teamName: currentTeam.name, timeLabel: currentTime.label })
    .from(shiftRequests)
    .innerJoin(users, eq(users.id, shiftRequests.userId))
    .leftJoin(currentTeam, eq(currentTeam.id, users.shiftTeamId))
    .leftJoin(currentTime, eq(currentTime.id, users.shiftTimeId))
    .where(eq(shiftRequests.status, "open"))
    .orderBy(asc(shiftRequests.createdAt), asc(shiftRequests.id));
  const out: ShiftRequestRow[] = [];
  // Sequential: reads in this transaction.
  for (const { r, userName, teamName, timeLabel } of rows) {
    const clashes = r.shiftTeamId && r.shiftTimeId ? await shiftClashes(tx, r.userId, { shiftTeamId: r.shiftTeamId, shiftTimeId: r.shiftTimeId }, now) : [];
    out.push({
      id: r.id,
      userId: r.userId,
      userName,
      currentShift: teamName && timeLabel ? `${teamName} ${timeLabel}` : "No shift",
      requested: requested(r),
      wantedOn: r.wantedOn,
      note: r.note,
      requestedAt: r.createdAt,
      clashes,
    });
  }
  return out;
}
