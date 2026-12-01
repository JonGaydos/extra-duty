"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "../components/Button";
import { Chip } from "../components/Chip";
import { Notice } from "../components/Notice";
import { Icon } from "../icons";
import { currentPushEndpoint } from "./push-device";

export type SignInRow = { id: string; browser: string; system: string; kind: "phone" | "tablet" | "computer"; signedIn: string; current: boolean };

type Result = { ok: true; sessionsEnded: number } | { ok: false; error: string };

/**
 * The person's open sign-ins, this device first, and Sign out other devices (which also turns push off on them).
 * `signOutOthers` is the server action; it is passed in, as the shell never imports app code.
 */
export function SignedInOn({ rows, signOutOthers }: Readonly<{ rows: SignInRow[]; signOutOthers: (keepEndpoint: string | null) => Promise<Result> }>) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const signOut = () => {
    if (!window.confirm("Sign out every other device? This one stays signed in.")) return;
    start(async () => {
      try {
        const r = await signOutOthers(await currentPushEndpoint());
        if (r.ok) {
          setMessage({ ok: true, text: `Signed out ${r.sessionsEnded} other ${r.sessionsEnded === 1 ? "device" : "devices"}.` });
          router.refresh();
        } else setMessage({ ok: false, text: r.error });
      } catch {
        setMessage({ ok: false, text: "That did not go through. Check your connection and try again." });
      }
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <ul className="m-0 flex list-none flex-col divide-y divide-divider border-y border-divider p-0">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center gap-3 py-2.5">
            <Icon name={r.kind === "computer" ? "monitor" : "phone"} size={18} className="shrink-0 text-muted" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-medium">
                {r.browser} on {r.system}
              </span>
              <span className="text-sm text-muted">Signed in {r.signedIn}</span>
            </span>
            {r.current ? <Chip tone="success">This device</Chip> : null}
          </li>
        ))}
      </ul>
      {rows.length > 1 ? (
        <Button variant="secondary" busy={busy} onClick={signOut} className="w-fit">
          Sign out other devices
        </Button>
      ) : null}
      <output aria-live="polite" className="block empty:hidden">
        {message ? (
          <Notice tone={message.ok ? "success" : "danger"} as="div">
            {message.text}
          </Notice>
        ) : null}
      </output>
    </div>
  );
}
