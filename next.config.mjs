// Plain JavaScript (not next.config.ts) so the production image needs no TypeScript to start.

/**
 * The W-9 file's own policy (it is also set by the route, src/app/api/v1/files.ts, inlinePdf): sandboxed, no scripts,
 * nothing loaded from anywhere. A later rule here wins over the site-wide one, which would otherwise replace it.
 */
export const W9_FILE_CSP = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'";
/** The same value Caddy's HTTPS site sends (docker/caddy/Caddyfile.https). */
export const HSTS = "max-age=31536000; includeSubDomains";
/** @type {import("next").NextConfig} */
const nextConfig = {
  // The e2e server builds into its own folder so it never replaces a running preview's build.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Loaded from node_modules at runtime instead of being bundled into server chunks.
  serverExternalPackages: ["pg-boss", "nodemailer", "@aws-sdk/client-sesv2"],
  experimental: {
    // forbidden(): System screens and actions answer coordinators with a real 403.
    authInterrupts: true,
  },
  // Old staff paths, still in emails and alerts already sent, open the shared Details pages. The query string comes
  // along; the browser keeps the #section.
  async redirects() {
    return [
      { source: "/coordinate/details", destination: "/jobs", permanent: false },
      { source: "/coordinate/details/new", destination: "/jobs/new", permanent: false },
      { source: "/coordinate/details/:id", destination: "/jobs/:id?tab=manage", permanent: false },
    ];
  },
  poweredByHeader: false,
  // On every response: no other site may frame the app (one-click actions would be open to clickjacking), no
  // content sniffing, and only the origin (never the full URL) in the Referer to other sites. Map tile servers require
  // that origin, so the Referer is not dropped altogether. No camera, microphone or payment features; location only
  // for this site. Pages get their full Content-Security-Policy, with a nonce per response, from src/middleware.ts
  // (src/lib/csp.ts); this one covers everything else.
  // HSTS only when the request came over HTTPS (Caddy's HTTPS site says so in X-Forwarded-Proto), since a LAN
  // install serves plain HTTP. Browsers ignore HSTS on a plain HTTP response, so a forged header cannot pin a LAN site.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self), payment=()" },
        ],
      },
      {
        source: "/:path*",
        has: [{ type: "header", key: "x-forwarded-proto", value: "https" }],
        headers: [{ key: "Strict-Transport-Security", value: HSTS }],
      },
      ...["/api/v1/me/w9", "/api/v1/users/:id/w9"].map((source) => ({ source, headers: [{ key: "Content-Security-Policy", value: W9_FILE_CSP }] })),
    ];
  },
};

export default nextConfig;
