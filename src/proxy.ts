import { NextResponse, type NextRequest } from "next/server";

/**
 * A per-request nonce and an **enforcing** Content-Security-Policy.
 *
 * This used to be report-only, which enforced nothing: a policy that only
 * reports is a policy that prevents nothing, and it gave the false comfort of
 * a policy being in place. The reason it was report-only was real but
 * solvable — Next.js bootstraps the page with inline scripts, so a policy
 * without a nonce cannot allow them without also allowing every injected
 * script. A per-request nonce solves exactly that: the browser will run an
 * inline script only if it carries the nonce for *this* response, and an
 * attacker cannot know that value.
 *
 * Next.js attaches the nonce to its own framework scripts automatically, by
 * parsing the `Content-Security-Policy` header off the request — so the policy
 * is set on the request as well as the response (see the Next.js CSP guide).
 * That in turn means the route must render per request; `src/app/layout.tsx`
 * awaits `connection()` for that reason.
 *
 * The policy is strict where it protects against script injection, and
 * deliberately permissive in the two places the product genuinely needs:
 *
 * - `style-src` allows inline styles, because a habit's colour and its weekly
 *   progress bar are set through inline style attributes, and the offline
 *   fallback page carries its own inline stylesheet. CSS injection is a far
 *   milder concern than script injection, and `script-src` — the directive
 *   that matters — stays strict.
 * - `'strict-dynamic'` lets the nonced Next.js runtime load its own chunks,
 *   without a blanket allow for script hosts.
 *
 * `unsafe-eval` is added in development only, because React's dev tooling
 * uses `eval` to reconstruct server-side stack traces. Production never
 * includes it.
 */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const isDev = process.env.NODE_ENV === "development";

  const policy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

  // Set on the request so the server render can read the nonce back out of
  // the policy, and on the response so the browser enforces it.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", policy);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export const config = {
  matcher: [
    {
      /*
       * Documents only.
       *
       * API responses are JSON and carry no markup to protect; static build
       * output is content-hashed and immutable; `sw.js` is excluded on
       * purpose, because a service worker's script is evaluated under the CSP
       * of the response that delivered it — a policy with a nonce would block
       * the worker itself, which carries no nonce.
       */
      source: "/((?!api|_next/static|_next/image|favicon.ico|sw.js).*)",
      // Prefetches are not documents; they need no policy of their own.
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
