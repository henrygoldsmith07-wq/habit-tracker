import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PGlite ships a WASM binary and postgres.js opens raw sockets — neither
  // survives being bundled, so both stay external to the server build.
  serverExternalPackages: ["@electric-sql/pglite", "postgres"],
  turbopack: {
    root: path.join(__dirname),
  },
  /**
   * Baseline hardening headers on every response. A CSP is deliberately
   * report-only (Next.js inline bootstrapping needs a per-request nonce);
   * these are the safe wins with no runtime coupling.
   */
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          {
            key: "Content-Security-Policy-Report-Only",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
              "style-src 'self' 'unsafe-inline'",
              "font-src 'self' data:",
              "img-src 'self' data: blob:",
              "connect-src 'self'",
              "frame-ancestors 'none'",
            ].join("; "),
          },
        ],
      },
    ];
  },
};

export default nextConfig;
