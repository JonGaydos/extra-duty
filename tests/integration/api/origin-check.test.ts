import { beforeAll, describe, expect, test } from "vitest";
import { call, sessionCookie, sessionToken, useApiDb } from "./helpers";
import { setupFixture } from "../assignments/helpers";
import { POST as markRead } from "@/app/api/v1/messages/read/route";
import { GET as sent } from "@/app/api/v1/messages/sent/route";

/**
 * A browser-signed (cookie) API write must come from the app's own pages: a page on a sibling host shares the
 * site, so SameSite=Lax still sends the cookie with a text/plain POST that needs no preflight (security scan
 * 2026-12-02). Bearer tokens and API keys are never sent by a browser on its own, so they are not checked.
 */
describe("cookie-signed API writes", () => {
  const get = useApiDb();
  let cookie: string;
  let token: string;

  beforeAll(async () => {
    const fx = await setupFixture(get().db, "origin");
    cookie = await sessionCookie(get().db, fx.coord.userId);
    token = await sessionToken(get().db, fx.coord.userId);
  });

  const post = (headers: Record<string, string>, body = JSON.stringify({ ids: [], read: true })) =>
    call(markRead, "/api/v1/messages/read", { method: "POST", headers, body });
  const JSON_TYPE = { "content-type": "application/json" };

  test("from the app's own page they work", async () => {
    expect((await post({ cookie, ...JSON_TYPE, origin: "http://localhost" })).status).toBe(200);
    expect((await post({ cookie, ...JSON_TYPE, "sec-fetch-site": "same-origin" })).status).toBe(200);
  });

  test("from another host, or with no origin at all, they are refused", async () => {
    for (const origin of ["https://evil.example", "https://budget.example.org", "null"]) {
      const res = await post({ cookie, ...JSON_TYPE, origin });
      expect(res.status, origin).toBe(403);
    }
    expect((await post({ cookie, ...JSON_TYPE, "sec-fetch-site": "same-site", origin: "http://localhost" })).status).toBe(403);
    expect((await post({ cookie, ...JSON_TYPE })).status).toBe(403);
    // An Authorization header that is not a bearer token leaves the cookie as the credential, so it is still checked.
    expect((await post({ cookie, ...JSON_TYPE, authorization: "Basic eDp5", origin: "https://evil.example" })).status).toBe(403);
  });

  test("a JSON body must say it is JSON", async () => {
    const res = await post({ cookie, "content-type": "text/plain;charset=UTF-8", origin: "http://localhost" });
    expect(res.status).toBe(415);
  });

  test("bearer tokens are not checked, and reads are never checked", async () => {
    expect((await post({ authorization: `Bearer ${token}`, "content-type": "text/plain", origin: "https://evil.example" })).status).toBe(200);
    expect((await call(sent, "/api/v1/messages/sent", { headers: { cookie, origin: "https://evil.example" } })).status).toBe(200);
  });
});
