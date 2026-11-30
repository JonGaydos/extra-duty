import { NextResponse, type NextRequest } from "next/server";
import { pageCsp } from "@/lib/csp";

/**
 * A fresh nonce and the page Content-Security-Policy (src/lib/csp.ts) for every page. The policy goes on the request
 * too: Next.js reads the nonce from it and puts it on its own scripts, and layouts read it from `x-nonce`.
 */
export function middleware(request: NextRequest): NextResponse {
  const nonce = btoa(crypto.randomUUID());
  const csp = pageCsp(nonce);
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

/**
 * Pages only: API routes (the W-9 file keeps its own policy from next.config.mjs and its route), Next's static files,
 * any path with a file extension (icons, the service worker, help images) and prefetches carry no page.
 */
export const config = {
  matcher: [
    {
      source: "/((?!api/|_next/static|_next/image|.*\\.[^/]+$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
