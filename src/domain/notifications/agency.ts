import type { Tx } from "@/db/client";
import type { Actor, Role } from "../actor";
import { assertCan } from "../auth/policy";
import { getSettings, saveNotificationChannels } from "../settings/settings";
import { agencyChannelOn, CATALOG, channelsFor, groupFor, withoutW9Alerts, type AgencyChannels } from "./catalog";
import { personalAlertTypes } from "./personal";
import { NOTIFICATION_TYPES, type NotificationType } from "./types";

/**
 * The agency's stored notification switches (anything missing is on), less the W-9 ones while the agency does not
 * use W-9s. Coordinators and admins.
 */
export async function agencyNotificationSettings(actor: Actor, tx: Tx): Promise<{ channels: AgencyChannels }> {
  assertCan(actor, "settings.notifications");
  const s = await getSettings(tx);
  const stored = s.notificationChannels as AgencyChannels;
  return { channels: s.w9Enabled ? stored : withoutW9Alerts(stored) };
}

/**
 * Changes the switches in `patch` (type, then group, then channel) and returns them as listed. Switches not sent,
 * hidden W-9 ones included, stay as stored. Coordinators and admins; audited.
 */
export async function saveAgencyNotifications(actor: Actor, tx: Tx, patch: AgencyChannels): Promise<AgencyChannels> {
  const saved = await saveNotificationChannels(actor, tx, patch);
  return (await getSettings(tx)).w9Enabled ? saved : withoutW9Alerts(saved);
}

/** For a person's own alert page: the channels the agency turned off for their group, per type. */
export async function agencyTurnedOff(tx: Tx, role: Role): Promise<Partial<Record<NotificationType, { email: boolean; push: boolean }>>> {
  const stored = (await getSettings(tx)).notificationChannels as AgencyChannels;
  const out: Partial<Record<NotificationType, { email: boolean; push: boolean }>> = {};
  // The alerts on a person's own Profile list are about their own work.
  const ownWork = new Set<NotificationType>(personalAlertTypes({ userId: "", role, rankId: null, vendorId: null }).map((t) => t.type));
  for (const type of NOTIFICATION_TYPES) {
    const entry = CATALOG[type];
    const group = groupFor(role, entry);
    const has = channelsFor(entry, group);
    // A staff member's own-work alert also goes out under the deputy switch (owner decision 2026-12-02).
    const alsoDeputy = group === "staff" && entry.groups.includes("personnel") && ownWork.has(type);
    const off = (channel: "email" | "push") => has.includes(channel) && !agencyChannelOn(stored, type, group, channel) && !(alsoDeputy && agencyChannelOn(stored, type, "personnel", channel));
    const email = off("email");
    const push = off("push");
    if (email || push) out[type] = { email, push };
  }
  return out;
}
