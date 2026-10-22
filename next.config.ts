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
   * Baseline hardening headers on every response.
   *
   * The Content-Security-Policy is NOT here: it needs a per-request nonce, so
   * it is issued by `src/proxy.ts` alongside the request that carries it. It
   * used to be report-only, which enforced nothing.
   *
   * These are the safe wins with no runtime coupling.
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
          // Tells the browser to keep talking to this host over TLS for two
          // years, including its subdomains, so a downgrade on the first
          // request cannot strip the protection from the rest.
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          // The app is same-origin only; prefetching a hostname for another
          // request leaks a small amount of the user's activity to a third
          // party for no benefit here.
          { key: "X-DNS-Prefetch-Control", value: "off" },
        ],
      },
    ];
  },
};

export default nextConfig;
