import { NextResponse, type NextRequest } from "next/server";
import { HSTS, pageCsp } from "@/lib/csp";

/**
 * Whether this request is for the app's public https address (APP_URL, else BETTER_AUTH_URL). Then the page carries
 * HSTS, whatever runs in front of the app (Cloudflare, a cloud load balancer, Caddy with or without a domain), so no
 * host needs a setting of its own (owner decision 2026-12-02). Only for that host: another name that reaches the app
 * (an IP address, an alias) never gets a policy it did not opt into. A LAN install on plain HTTP sends none.
 */
function forPublicHttpsSite(request: NextRequest): boolean {
  const base = process.env.APP_URL ?? process.env.BETTER_AUTH_URL ?? "";
  if (!base.startsWith("https://")) return false;
  // The Host the browser visited, which the proxy in front passes on. X-Forwarded-Host is not trusted: a browser stores
  // HSTS for the name it visited, never for a forwarded value.
  const host = (request.headers.get("host") ?? "").trim().toLowerCase();
  try {
    return host === new URL(base).host.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * A fresh nonce and the page Content-Security-Policy (src/lib/csp.ts) for every page. The policy goes on the request
 * too: Next.js reads the nonce from it and puts it on its own scripts, and layouts read it from `x-nonce`.
 */
export function proxy(request: NextRequest): NextResponse {
  // API routes: HSTS only, for the public host. Their policies stay their own (the W-9 file sets its own).
  if (request.nextUrl.pathname.startsWith("/api/")) {
    const response = NextResponse.next();
    if (forPublicHttpsSite(request)) response.headers.set("Strict-Transport-Security", HSTS);
    return response;
  }
  const nonce = btoa(crypto.randomUUID());
  const csp = pageCsp(nonce);
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", csp);
  if (forPublicHttpsSite(request)) response.headers.set("Strict-Transport-Security", HSTS);
  return response;
}

/**
 * Pages, for the policy and HSTS; and API routes, for HSTS only. Next's static files, static files by their extension
 * (icons, the service worker, help images, the manifest) and prefetches are left alone. Only those extensions: a page
 * address may hold a dot too, such as an email message key (job.reminder).
 */
export const config = {
  matcher: [
    "/api/:path*",
    {
      source: "/((?!api/|_next/static|_next/image|.*[.](?:js|mjs|css|map|png|jpe?g|gif|svg|webp|avif|ico|webmanifest|json|txt|xml|woff2?)$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
