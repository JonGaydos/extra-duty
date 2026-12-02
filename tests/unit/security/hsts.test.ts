import { NextRequest } from "next/server";
import { afterEach, describe, expect, test } from "vitest";
import { proxy } from "@/proxy";

/** Owner decision 2026-12-02: the app sends HSTS itself when its public address is https, on any host. */
describe("HSTS from the app", () => {
  const saved = { APP_URL: process.env.APP_URL, BETTER_AUTH_URL: process.env.BETTER_AUTH_URL };
  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  // The app sits behind a proxy: the request names its public host in Host (or X-Forwarded-Host).
  const hsts = (host = "signal90.example.org") => proxy(new NextRequest("http://web:3000/sign-in", { headers: { host } })).headers.get("strict-transport-security");

  test("a page carries HSTS when the public address is https, whatever the proxy in front says", () => {
    process.env.APP_URL = "https://signal90.example.org";
    expect(hsts()).toBe("max-age=31536000; includeSubDomains");
    delete process.env.APP_URL;
    process.env.BETTER_AUTH_URL = "https://signal90.example.org";
    expect(hsts()).toBe("max-age=31536000; includeSubDomains");
  });

  test("only for the public address's own host, never for another name that reaches the app", () => {
    process.env.APP_URL = "https://signal90.example.org";
    expect(hsts("signal90.example.org")).toBe("max-age=31536000; includeSubDomains");
    expect(hsts("192.168.1.20")).toBeNull();
    expect(hsts("other.example.org")).toBeNull();
    const forwarded = proxy(new NextRequest("http://web:3000/sign-in", { headers: { host: "web:3000", "x-forwarded-host": "signal90.example.org" } }));
    expect(forwarded.headers.get("strict-transport-security")).toBe("max-age=31536000; includeSubDomains");
  });

  test("a plain-HTTP or unset public address sends none (a LAN-only install)", () => {
    process.env.APP_URL = "http://192.168.1.20";
    expect(hsts()).toBeNull();
    delete process.env.APP_URL;
    delete process.env.BETTER_AUTH_URL;
    expect(hsts()).toBeNull();
  });
});
