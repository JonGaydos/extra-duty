"use server";

import { liveDb } from "@/db/client";
import { DomainError } from "@/domain/errors";
import { signOutOtherDevices } from "@/domain/users/own-sessions";
import { requestContext } from "./request";

type Result = { ok: true; sessionsEnded: number } | { ok: false; error: string };

/**
 * Ends the signed-in person's other sign-ins and push on those devices; `keepEndpoint` is this device's push
 * subscription, if push is on here. The real person acts, never a demo user they practice as; sessions live in the
 * live database.
 */
export async function signOutOtherDevicesAction(keepEndpoint: string | null): Promise<Result> {
  const ctx = await requestContext();
  if (!ctx) return { ok: false, error: "Your session ended. Sign in again." };
  try {
    const { sessionsEnded } = await liveDb.transaction((tx) => signOutOtherDevices(ctx.user, tx, ctx.sessionId, typeof keepEndpoint === "string" ? keepEndpoint : null));
    return { ok: true, sessionsEnded };
  } catch (e) {
    if (e instanceof DomainError) return { ok: false, error: e.message };
    throw e;
  }
}
