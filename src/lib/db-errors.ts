/** The Postgres error code behind a query error, if any (Drizzle wraps the driver's error in `cause`). */
export function pgCode(e: unknown): string | null {
  for (let cur = e, i = 0; cur && i < 4; cur = (cur as { cause?: unknown }).cause, i++) {
    const code = (cur as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
  }
  return null;
}

/** What a person sees when their save waited too long for a row someone else is saving (lock_timeout, 55P03). */
export const LOCK_BUSY_MESSAGE = "Someone else is saving this right now. Try again.";

export function isLockTimeout(e: unknown): boolean {
  return pgCode(e) === "55P03";
}
