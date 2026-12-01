import { NextResponse, type NextRequest } from "next/server";
import { pageCsp } from "@/lib/csp";

/**
 * A fresh nonce and the page Content-Security-Policy (src/lib/csp.ts) for every page. The policy goes on the request
 * too: Next.js reads the nonce from it and puts it on its own scripts, and layouts read it from `x-nonce`.
 */
export function proxy(request: NextRequest): NextResponse {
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
 * static files by their extension (icons, the service worker, help images, the manifest) and prefetches carry no
 * page. Only those extensions: a page address may hold a dot too, such as an email message key (job.reminder).
 */
export const config = {
  matcher: [
    {
      source: "/((?!api/|_next/static|_next/image|.*[.](?:js|mjs|css|map|png|jpe?g|gif|svg|webp|avif|ico|webmanifest|json|txt|xml|woff2?)$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
