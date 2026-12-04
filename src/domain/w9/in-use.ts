import type { Tx } from "@/db/client";
import { ValidationError } from "@/domain/errors";
import { getSettings } from "@/domain/settings/settings";

export const W9S_OFF = "This agency does not use W-9s.";

/** Whether the agency uses W-9s (Management, Reminders and locks, "Use W-9s"). */
export async function w9sInUse(tx: Tx): Promise<boolean> {
  return (await getSettings(tx)).w9Enabled;
}

/** Refuses a W-9 upload, review, request or attachment while the agency does not use W-9s. */
export async function assertW9sInUse(tx: Tx): Promise<void> {
  if (!(await w9sInUse(tx))) throw new ValidationError(W9S_OFF);
}
