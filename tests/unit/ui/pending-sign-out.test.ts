import { afterEach, describe, expect, test, vi } from "vitest";
import { clearSignOutPending, markSignOutPending, PENDING_SIGN_OUT_KEY, postSignOut, signOutPending } from "@/ui/shell/pending-sign-out";

function fakeStorage() {
  const map = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  });
  vi.stubGlobal("window", { dispatchEvent: vi.fn() });
  return map;
}

describe("a sign-out that could not reach the server", () => {
  afterEach(() => vi.unstubAllGlobals());

  test("is remembered on the device until it is finished", () => {
    const map = fakeStorage();
    expect(signOutPending()).toBe(false);
    expect(markSignOutPending()).toBe(true);
    expect(map.get(PENDING_SIGN_OUT_KEY)).toBe("1");
    expect(signOutPending()).toBe(true);
    clearSignOutPending();
    expect(signOutPending()).toBe(false);
  });

  test("a browser that cannot store it reports so, so the button can say the sign-out failed", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("blocked");
      },
    });
    vi.stubGlobal("window", { dispatchEvent: vi.fn() });
    expect(markSignOutPending()).toBe(false);
  });

  test("the server ending the session, or it already being ended, is done; no connection or a server error is offline", async () => {
    const reply = (status: number | null) => vi.stubGlobal("fetch", vi.fn(() => (status === null ? Promise.reject(new TypeError("offline")) : Promise.resolve({ ok: status < 400, status }))));
    reply(200);
    expect(await postSignOut()).toBe("done");
    reply(401);
    expect(await postSignOut()).toBe("done");
    reply(null);
    expect(await postSignOut()).toBe("offline");
    reply(502);
    expect(await postSignOut()).toBe("offline");
  });
});
