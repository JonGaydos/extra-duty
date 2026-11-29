import { randomBytes } from "node:crypto";
import { and, count, eq, gt, gte } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { auditLog, sessions, users, verifications } from "@/db/schema";
import { queueEmail } from "@/jobs/boss";
import type { Actor } from "../actor";
import { recordAudit } from "../audit/audit";
import { afterAddressSave } from "../addresses/review";
import { appUrl } from "../auth/invites";
import { assertCan } from "../auth/policy";
import { RESET_REQUEST_LIMIT, RESET_TOKEN_PREFIX, RESET_TOKEN_SECONDS } from "../auth/sign-in-policy";
import { buildEmail } from "../email-messages/store";
import { NotFoundError, ValidationError } from "../errors";
import { getSettings } from "../settings/settings";
import { cleanMailingAddress } from "./contact";
import { assertCanTouchRole, getUserOrThrow } from "./users";

/** Ties each person's audit entry to one bulk change (src/domain/users/bulk.ts). */
export type BulkTag = { bulkId?: string };

const tagged = (after: Record<string, unknown>, tag?: BulkTag) => (tag?.bulkId ? { ...after, bulkId: tag.bulkId } : after);

/**
 * A staff account (not a vendor login) that `actor` may change. With `lock`, the row stays locked until the commit,
 * so a concurrent deactivation either lands first or waits.
 */
async function staffTarget(actor: Actor, tx: Tx, userId: string, lock = false) {
  assertCan(actor, "user.manage");
  const u = lock ? await lockedUser(tx, userId) : await getUserOrThrow(tx, userId);
  if (u.role === "vendor") throw new NotFoundError("User not found.");
  assertCanTouchRole(actor, u.role);
  return u;
}

async function lockedUser(tx: Tx, userId: string) {
  const [u] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
  if (!u) throw new NotFoundError("User not found.");
  return u;
}

export const RESET_LIMIT_MESSAGE = "Too many password reset emails went to this account in the last 10 minutes. Try again later.";

/**
 * Staff send the standard password reset email: the same message and one-hour link as Forgot password. Staff never
 * see or set the password. Refused for a turned-off account; only admins may send it to an admin. Limited per
 * account to the self-service limit (RESET_REQUEST_LIMIT). The email is queued and goes after the commit.
 */
export async function sendStaffPasswordReset(actor: Actor, tx: Tx, userId: string, now: Date = new Date(), tag?: BulkTag): Promise<void> {
  const u = await staffTarget(actor, tx, userId, true);
  if (!u.active) throw new ValidationError("This account is turned off. Reactivate it before sending a password reset.");
  const since = new Date(now.getTime() - RESET_REQUEST_LIMIT.window * 1000);
  const [{ n }] = await tx
    .select({ n: count() })
    .from(auditLog)
    .where(and(eq(auditLog.action, "user.password_reset_sent"), eq(auditLog.entityId, userId), gte(auditLog.at, since)));
  if (n >= RESET_REQUEST_LIMIT.max) throw new ValidationError(RESET_LIMIT_MESSAGE);
  // The same link Forgot password sends: Better Auth checks the token and opens Set a new password.
  const token = randomBytes(32).toString("base64url");
  await tx.insert(verifications).values({ identifier: `${RESET_TOKEN_PREFIX}${token}`, value: userId, expiresAt: new Date(now.getTime() + RESET_TOKEN_SECONDS * 1000) });
  const { agency } = await getSettings(tx);
  const msg = await buildEmail(tx, "auth.password_reset", u.email, { "reset.link": `${appUrl()}/api/auth/reset-password/${token}?callbackURL=${encodeURIComponent("/reset-password")}`, "agency.name": agency.name });
  await queueEmail(tx, { ...msg, auth: true });
  await recordAudit(tx, { actor, action: "user.password_reset_sent", entityType: "user", entityId: userId, after: tagged({ email: u.email }, tag) });
}

/** Ends every open sign-in session of the account (it signs in again with its password). Not for one's own account. */
export async function signOutEverywhere(actor: Actor, tx: Tx, userId: string, now: Date = new Date()): Promise<number> {
  const u = await staffTarget(actor, tx, userId);
  if (u.id === actor.userId) throw new ValidationError("This would sign you out too. Sign out on each device instead.");
  const ended = await tx
    .update(sessions)
    .set({ expiresAt: now })
    .where(and(eq(sessions.userId, userId), gt(sessions.expiresAt, now)))
    .returning({ id: sessions.id });
  await recordAudit(tx, { actor, action: "user.sign_out_everywhere", entityType: "user", entityId: userId, after: { sessionsEnded: ended.length } });
  return ended.length;
}

/** Staff change a person's mailing address, with the same check as the person's own Profile. Blank clears. */
export async function updateMailingAddressFor(actor: Actor, tx: Tx, userId: string, address: string | null): Promise<void> {
  // Locked, so a save racing this one reads this address as its before (and the review follows the stored address).
  const u = await staffTarget(actor, tx, userId, true);
  const mailingAddress = cleanMailingAddress(address);
  if (mailingAddress === u.mailingAddress) return;
  await tx.update(users).set({ mailingAddress, updatedAt: new Date() }).where(eq(users.id, userId));
  await recordAudit(tx, { actor, action: "user.contact_update", entityType: "user", entityId: userId, before: { mailingAddress: u.mailingAddress }, after: { mailingAddress } });
  // Staff saving the address closes an open review of it as corrected.
  await afterAddressSave(actor, tx, { kind: "mailing", userId }, { before: u.mailingAddress, after: mailingAddress, verified: true });
}
