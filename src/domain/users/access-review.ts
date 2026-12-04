import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import type { Tx } from "@/db/client";
import { accessReviewItems, accessReviews, qualifications, ranks, userQualifications, users } from "@/db/schema";
import type { Actor } from "../actor";
import { recordAudit } from "../audit/audit";
import { assertCan } from "../auth/policy";
import { NotFoundError, ValidationError } from "../errors";
import { getSettings } from "../settings/settings";
import { agencyDateParts } from "../time/agency-time";
import { deactivateUser } from "./users";
import { applyUserChange, type StaffRole } from "./bulk";

const ACCESS_REVIEW_DUE_DAYS = 30;
/** The departure reason when the access review turns an account off. */
const ACCESS_REVIEW_REASON = "Access review";
const DAY_MS = 86_400_000;

type Review = typeof accessReviews.$inferSelect;
type Item = typeof accessReviewItems.$inferSelect;
export type ReviewDecision = "keep" | "change" | "deactivate";
/** What a reviewer saw or left: the account's role, rank and special flags (by name). Vendors have no rank or flags. */
export type AccessSnapshot = { role: string; rank: string | null; flags: string[] };
export type AccessChanges = { before: AccessSnapshot; after: AccessSnapshot };

/** The account's role, rank and special flags now. */
export async function accessSnapshot(tx: Tx, userId: string): Promise<AccessSnapshot> {
  const [u] = await tx.select({ role: users.role, rank: ranks.name }).from(users).leftJoin(ranks, eq(ranks.id, users.rankId)).where(eq(users.id, userId));
  if (!u) throw new NotFoundError("User not found.");
  if (u.role === "vendor") return { role: u.role, rank: null, flags: [] };
  const flags = await tx
    .select({ name: qualifications.name })
    .from(userQualifications)
    .innerJoin(qualifications, eq(qualifications.id, userQualifications.qualificationId))
    .where(and(eq(userQualifications.userId, userId), isNull(userQualifications.revokedAt)))
    .orderBy(asc(qualifications.name));
  return { role: u.role, rank: u.rank, flags: [...new Set(flags.map((f) => f.name))] };
}

export async function findOpenReview(tx: Tx): Promise<Review | null> {
  const [r] = await tx.select().from(accessReviews).where(isNull(accessReviews.completedAt)).limit(1);
  return r ?? null;
}

/**
 * True on `accessReviewMonthDay` (agency time) when the newest review began at
 * least `accessReviewEveryMonths` months ago (or there is none).
 */
export async function accessReviewDue(tx: Tx, now: Date): Promise<boolean> {
  const s = await getSettings(tx);
  const p = agencyDateParts(now);
  const [mm, dd] = s.accessReviewMonthDay.split("-").map(Number);
  if (p.month !== mm || p.day !== dd) return false;
  const rows = await tx.select({ startedAt: accessReviews.startedAt }).from(accessReviews);
  if (!rows.length) return true;
  const monthIndex = (d: Date) => {
    const x = agencyDateParts(d);
    return x.year * 12 + x.month;
  };
  const latest = Math.max(...rows.map((r) => monthIndex(r.startedAt)));
  return monthIndex(now) - latest >= s.accessReviewEveryMonths;
}

/** Worker entry: starts a review when one is due and none is open. */
export async function accessReviewTick(tx: Tx, now: Date): Promise<Review | null> {
  if (!(await accessReviewDue(tx, now))) return null;
  return startAccessReview(tx, now);
}

/**
 * Creates a review with one item per active account (vendor logins included). Null if one is already open.
 * The worker starts it as "system"; a coordinator or admin may start one early from Management.
 */
export async function startAccessReview(tx: Tx, now: Date, actor: Actor | "system" = "system"): Promise<Review | null> {
  if (actor !== "system") assertCan(actor, "user.manage");
  if (await findOpenReview(tx)) return null;
  const [review] = await tx
    .insert(accessReviews)
    .values({ startedAt: now, dueAt: new Date(now.getTime() + ACCESS_REVIEW_DUE_DAYS * DAY_MS) })
    .returning();
  const active = await tx.select({ id: users.id }).from(users).where(eq(users.active, true));
  if (active.length) {
    await tx.insert(accessReviewItems).values(active.map((u) => ({ reviewId: review.id, userId: u.id })));
  }
  await recordAudit(tx, {
    actor,
    action: "access_review.start",
    entityType: "access_review",
    entityId: review.id,
    after: { dueAt: review.dueAt, items: active.length },
  });
  return review;
}

export async function decideAccessReviewItem(
  actor: Actor,
  tx: Tx,
  itemId: string,
  input: { decision: ReviewDecision; note?: string; lastDay?: string; reason?: string; changes?: AccessChanges },
  now: Date = new Date(),
  tag?: { bulkId?: string },
): Promise<Item> {
  assertCan(actor, "user.manage");
  if (!["keep", "change", "deactivate"].includes(input.decision)) throw new ValidationError("Decision is not valid.");
  const [before] = await tx.select().from(accessReviewItems).where(eq(accessReviewItems.id, itemId)).for("update");
  if (!before) throw new NotFoundError("Review item not found.");
  if (before.decision) throw new ValidationError("This item has already been decided.");
  const [review] = await tx.select().from(accessReviews).where(eq(accessReviews.id, before.reviewId));
  if (review.completedAt) throw new ValidationError("This review is complete.");

  // The same departure flow as turning someone off from their page: a last day is required, the reason defaults.
  if (input.decision === "deactivate") {
    await deactivateUser(actor, tx, before.userId, { reason: input.reason?.trim() || ACCESS_REVIEW_REASON, lastDay: input.lastDay ?? "" }, now);
  }
  // Keep confirms the role, rank and flags as they stand; the report shows what was confirmed.
  const snapshot = await accessSnapshot(tx, before.userId);
  const [after] = await tx
    .update(accessReviewItems)
    .set({ decision: input.decision, decidedBy: actor.userId, decidedAt: now, note: input.note ?? null, snapshot, ...(input.changes ? { changes: input.changes } : {}) })
    .where(eq(accessReviewItems.id, itemId))
    .returning();
  await recordAudit(tx, {
    actor,
    action: "access_review.decide",
    entityType: "access_review_item",
    entityId: itemId,
    before,
    after: tag?.bulkId ? { ...after, bulkId: tag.bulkId } : after,
  });

  const [open] = await tx
    .select({ id: accessReviewItems.id })
    .from(accessReviewItems)
    .where(and(eq(accessReviewItems.reviewId, review.id), isNull(accessReviewItems.decision)))
    .limit(1);
  if (!open) {
    await tx.update(accessReviews).set({ completedAt: now }).where(eq(accessReviews.id, review.id));
    await recordAudit(tx, {
      actor,
      action: "access_review.complete",
      entityType: "access_review",
      entityId: review.id,
      before: { completedAt: null },
      after: { completedAt: now },
    });
  }
  return after;
}

/** No sign-in for this many days or more leaves an account out of Keep all (owner request 2026-11-28). */
export const KEEP_STALE_DAYS = 90;

export type KeepCandidate = { itemId: string; userId: string; name: string; role: string };
export type KeepPlan = { keep: KeepCandidate[]; excluded: Array<KeepCandidate & { reason: string }> };

/** Why Keep all leaves this account out (the reviewer may still include it on purpose), or null. */
export function keepExclusion(actor: Actor, u: { role: string; lastSignInAt: Date | null }, now: Date): string | null {
  if (u.role === "admin" && actor.role !== "admin") return "Admin account";
  if (!u.lastSignInAt) return "Never signed in";
  if (now.getTime() - u.lastSignInAt.getTime() >= KEEP_STALE_DAYS * DAY_MS) return `No sign-in in ${KEEP_STALE_DAYS} days or more`;
  return null;
}

/** The open review's undecided items among `itemIds`, with who they are. */
async function openItems(tx: Tx, itemIds: unknown) {
  const ids = Array.isArray(itemIds) ? [...new Set(itemIds.filter((x): x is string => typeof x === "string"))] : [];
  if (ids.length === 0) throw new ValidationError("Choose at least one account.");
  const review = await findOpenReview(tx);
  if (!review) throw new ValidationError("No access review is open.");
  return tx
    .select({ itemId: accessReviewItems.id, userId: users.id, name: users.name, role: users.role, lastSignInAt: users.lastSignInAt })
    .from(accessReviewItems)
    .innerJoin(users, eq(users.id, accessReviewItems.userId))
    .where(and(eq(accessReviewItems.reviewId, review.id), isNull(accessReviewItems.decision), inArray(accessReviewItems.id, ids)))
    .orderBy(asc(users.name));
}

/** The Keep all (or Keep selected) confirm step: who is kept, and who is left out and why. No writes. */
export async function planKeepItems(actor: Actor, tx: Tx, itemIds: unknown, now: Date = new Date()): Promise<KeepPlan> {
  assertCan(actor, "user.manage");
  const plan: KeepPlan = { keep: [], excluded: [] };
  for (const r of await openItems(tx, itemIds)) {
    const c = { itemId: r.itemId, userId: r.userId, name: r.name, role: r.role };
    const reason = keepExclusion(actor, r, now);
    if (reason) plan.excluded.push({ ...c, reason });
    else plan.keep.push(c);
  }
  return plan;
}

/**
 * Keeps many accounts at once: each gets its own Keep decision and audit entry, under one bulk id. Accounts Keep all
 * leaves out (never signed in, no sign-in in 90 days, admins for a coordinator) are kept only when listed in
 * `include`, which the reviewer ticks on purpose. Items already decided are left alone.
 */
export async function keepAccessReviewItems(actor: Actor, tx: Tx, itemIds: unknown, include: readonly string[] = [], now: Date = new Date()): Promise<{ bulkId: string; kept: number; excluded: number }> {
  const plan = await planKeepItems(actor, tx, itemIds, now);
  const chosen = [...plan.keep, ...plan.excluded.filter((e) => include.includes(e.itemId))];
  const bulkId = uuidv7();
  let kept = 0;
  let excluded = plan.excluded.filter((e) => !include.includes(e.itemId)).length;
  // Sequential: each decision is written, and the review completed after the last, in this transaction. An item
  // another reviewer decided since the plan is left as they decided it. Eligibility is checked again under the
  // item and account locks, so an account promoted or otherwise changed since the plan is kept only if included.
  for (const c of chosen) {
    const [current] = await tx.select({ decision: accessReviewItems.decision }).from(accessReviewItems).where(eq(accessReviewItems.id, c.itemId)).for("update"); // NOSONAR: locks and writes in one transaction, in order
    if (!current || current.decision) continue;
    const [account] = await tx.select({ role: users.role, lastSignInAt: users.lastSignInAt }).from(users).where(eq(users.id, c.userId)).for("update"); // NOSONAR: locks and writes in one transaction, in order
    if (!account || (keepExclusion(actor, account, now) && !include.includes(c.itemId))) {
      excluded += 1;
      continue;
    }
    await decideAccessReviewItem(actor, tx, c.itemId, { decision: "keep" }, now, { bulkId }); // NOSONAR: writes in one transaction, in order
    kept += 1;
  }
  return { bulkId, kept, excluded };
}

export type ReviewChangeInput = { role?: StaffRole; rankId?: string | null; addFlagIds?: string[]; removeFlagIds?: string[]; reason: string; note?: string };

/**
 * "Needs change" with the change made right there: the role, rank and special flags change under the same rules,
 * reason and audit as the profile and bulk edit (each change audited, tied to one id), then the item is decided as
 * Changed with the before and after kept for the report. Personnel, coordinators and admins only; vendor logins have
 * no rank or flags. All in the caller's transaction, so a refused change leaves the item undecided.
 */
export async function changeThroughReview(actor: Actor, tx: Tx, itemId: string, input: ReviewChangeInput, now: Date = new Date()): Promise<Item> {
  assertCan(actor, "user.manage");
  // The item, then the account: the order every review decision locks them in.
  const [item] = await tx.select().from(accessReviewItems).where(eq(accessReviewItems.id, itemId)).for("update");
  if (!item) throw new NotFoundError("Review item not found.");
  if (item.decision) throw new ValidationError("This item has already been decided.");
  // Locked before the snapshot, so it cannot change under a concurrent edit until this commits.
  await tx.select({ id: users.id }).from(users).where(eq(users.id, item.userId)).for("update");
  const before = await accessSnapshot(tx, item.userId);
  if (before.role === "vendor") throw new ValidationError("Vendor logins have no role, rank or flags to change here.");
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!reason) throw new ValidationError("A reason is required.");
  const bulkId = uuidv7();
  const actions = [
    ...(input.role ? [{ kind: "role" as const, role: input.role, reason }] : []),
    ...(input.rankId === undefined ? [] : [{ kind: "rank" as const, rankId: input.rankId, reason }]),
    ...(input.addFlagIds ?? []).map((qualificationId) => ({ kind: "flag_add" as const, qualificationId })),
    ...(input.removeFlagIds ?? []).map((qualificationId) => ({ kind: "flag_remove" as const, qualificationId })),
  ];
  let changed = false;
  // Sequential: each change is checked against the result of the one before, in this transaction.
  for (const a of actions) changed = (await applyUserChange(actor, tx, item.userId, a, bulkId, now)) || changed; // NOSONAR: each change is checked against the one before
  if (!changed) throw new ValidationError("Nothing changed. Choose a different role, rank or flags, or use Keep.");
  const after = await accessSnapshot(tx, item.userId);
  const note = input.note?.trim() || reason;
  return decideAccessReviewItem(actor, tx, itemId, { decision: "change", note, changes: { before, after } }, now, { bulkId });
}

/**
 * Daily reminder source (delivery arrives with notifications): the active
 * coordinators and admins to remind while a review has undecided items.
 */
export async function accessReviewReminderRecipients(
  tx: Tx,
): Promise<{ reviewId: string; pendingItems: number; recipients: { id: string; email: string; name: string }[] } | null> {
  const review = await findOpenReview(tx);
  if (!review) return null;
  const pending = await tx
    .select({ id: accessReviewItems.id })
    .from(accessReviewItems)
    .where(and(eq(accessReviewItems.reviewId, review.id), isNull(accessReviewItems.decision)));
  if (!pending.length) return null;
  const recipients = await tx
    .select({ id: users.id, email: users.email, name: users.name })
    .from(users)
    .where(and(eq(users.active, true), inArray(users.role, ["coordinator", "admin"])))
    .orderBy(asc(users.name));
  return { reviewId: review.id, pendingItems: pending.length, recipients };
}

export type AccessReviewReport = {
  review: Review;
  items: (Item & { userName: string; userEmail: string; userRole: string })[];
  /** `change` counts recorded access changes; `needsChange` counts a change decided with only a note (no change made). */
  counts: { keep: number; change: number; needsChange: number; deactivate: number; pending: number };
};

export async function accessReviewReport(actor: Actor, tx: Tx, reviewId: string): Promise<AccessReviewReport> {
  assertCan(actor, "user.manage");
  const [review] = await tx.select().from(accessReviews).where(eq(accessReviews.id, reviewId));
  if (!review) throw new NotFoundError("Access review not found.");
  const rows = await tx
    .select({ item: accessReviewItems, name: users.name, email: users.email, role: users.role })
    .from(accessReviewItems)
    .innerJoin(users, eq(users.id, accessReviewItems.userId))
    .where(eq(accessReviewItems.reviewId, reviewId))
    .orderBy(asc(users.name));
  const items = rows.map((r) => ({ ...r.item, userName: r.name, userEmail: r.email, userRole: r.role }));
  const counts = { keep: 0, change: 0, needsChange: 0, deactivate: 0, pending: 0 };
  for (const i of items) counts[i.decision === "change" && !i.changes ? "needsChange" : (i.decision ?? "pending")]++;
  return { review, items, counts };
}
