/**
 * A sign-out that could not reach the server (no signal, server down) is remembered on the device: the app is hidden
 * at once and the sign-out is finished as soon as the device is back online (owner decision 2026-12-01). The sign-in
 * cookie cannot be removed by the page, so the server has to be told.
 */
export const PENDING_SIGN_OUT_KEY = "ed-sign-out-pending";
/** Fired on the window when a sign-out becomes pending, so the cover shows without a reload. */
export const PENDING_SIGN_OUT_EVENT = "ed-sign-out-pending";

/** Inline, before the page paints: a device with a sign-out pending shows nothing of the app. */
export const PENDING_SIGN_OUT_SCRIPT = `try{if(localStorage.getItem("${PENDING_SIGN_OUT_KEY}"))document.documentElement.dataset.signingOut=""}catch(e){}`;

export function signOutPending(): boolean {
  try {
    return localStorage.getItem(PENDING_SIGN_OUT_KEY) !== null;
  } catch {
    return false;
  }
}

/** False when the browser cannot store it (some private modes): the sign-out then simply failed. */
export function markSignOutPending(): boolean {
  try {
    localStorage.setItem(PENDING_SIGN_OUT_KEY, "1");
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(PENDING_SIGN_OUT_EVENT));
  return true;
}

export function clearSignOutPending(): void {
  try {
    localStorage.removeItem(PENDING_SIGN_OUT_KEY);
  } catch {
    // Nothing stored.
  }
}

/** Ends the session on the server. An already-ended session (401) counts as done. */
export async function postSignOut(): Promise<"done" | "offline"> {
  const res = await fetch("/api/auth/sign-out", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => null);
  return res && (res.ok || res.status === 401) ? "done" : "offline";
}
