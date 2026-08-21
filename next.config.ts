import path from "node:path";
import type { NextConfig } from "next";

/**
 * Baseline hardening headers on every response. A CSP is deliberately absent:
 * Next.js inline bootstrapping needs a per-request nonce, which this app does
 * not plumb yet — these are the safe wins with no runtime coupling.
 */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  turbopack: {
    root: path.join(__dirname),
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
