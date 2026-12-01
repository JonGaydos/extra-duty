import { afterEach, describe, expect, test, vi } from "vitest";
import { dropPushHere } from "@/ui/shell/push-device";

/** A browser with one push subscription, as far as push-device reads it. */
function fakeBrowser() {
  const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/here", unsubscribe: vi.fn(() => Promise.resolve(true)) };
  vi.stubGlobal("navigator", { userAgent: "test", serviceWorker: { getRegistration: () => Promise.resolve({ pushManager: { getSubscription: () => Promise.resolve(sub) } }) } });
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", { permission: "granted" });
  return sub;
}

describe("push off before signing out", () => {
  afterEach(() => vi.unstubAllGlobals());

  test("tells the server, then drops the browser subscription", async () => {
    const sub = fakeBrowser();
    const unsubscribe = vi.fn(() => Promise.resolve({ ok: true as const }));
    await dropPushHere({ subscribe: vi.fn(), unsubscribe });
    expect(unsubscribe).toHaveBeenCalledWith("https://fcm.googleapis.com/fcm/send/here");
    expect(sub.unsubscribe).toHaveBeenCalled();
  });

  test("a server that cannot be reached never stops the sign-out, and the browser subscription still goes", async () => {
    const sub = fakeBrowser();
    await expect(dropPushHere({ subscribe: vi.fn(), unsubscribe: vi.fn(() => Promise.reject(new Error("offline"))) })).resolves.toBeUndefined();
    expect(sub.unsubscribe).toHaveBeenCalled();
  });

  test("a browser without push has nothing to clean up", async () => {
    vi.stubGlobal("navigator", { userAgent: "test" });
    const unsubscribe = vi.fn();
    await expect(dropPushHere({ subscribe: vi.fn(), unsubscribe })).resolves.toBeUndefined();
    expect(unsubscribe).not.toHaveBeenCalled();
  });
});
