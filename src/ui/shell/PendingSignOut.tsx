"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { clearSignOutPending, PENDING_SIGN_OUT_EVENT, postSignOut, signOutPending } from "./pending-sign-out";

const RETRY_MS = 30_000;

function subscribe(onChange: () => void) {
  window.addEventListener(PENDING_SIGN_OUT_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(PENDING_SIGN_OUT_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/**
 * Covers the app while a sign-out is pending on this device (pending-sign-out.ts) and finishes it: at once, each time
 * the device comes back online, and every 30 seconds. Then the sign-in page opens.
 */
export function PendingSignOut() {
  const pending = useSyncExternalStore(subscribe, signOutPending, () => false);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    if (!pending) return;
    // Hides the app (globals.css) when the sign-out became pending on this page, not at load.
    document.documentElement.dataset.signingOut = "";
    let stopped = false;
    const finish = async () => {
      if ((await postSignOut()) === "offline") {
        if (!stopped) setOffline(true);
        return;
      }
      clearSignOutPending();
      delete document.documentElement.dataset.signingOut;
      if (location.pathname === "/sign-in") globalThis.dispatchEvent(new Event(PENDING_SIGN_OUT_EVENT));
      else location.assign("/sign-in");
    };
    void finish();
    // Back online, or a server that was down: try again.
    window.addEventListener("online", finish);
    const retry = setInterval(finish, RETRY_MS);
    return () => {
      stopped = true;
      window.removeEventListener("online", finish);
      clearInterval(retry);
    };
  }, [pending]);

  if (!pending) return null;
  return (
    <div data-shell="pending-sign-out" className="fixed inset-0 z-50 flex items-center justify-center bg-surface p-6 text-center text-ink">
      <output aria-live="polite" className="block max-w-sm text-base">
        {offline ? "You are signed out on this device. Signal 90 finishes signing you out when this device is back online." : "Signing you out…"}
      </output>
    </div>
  );
}
