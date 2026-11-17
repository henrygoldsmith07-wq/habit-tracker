#!/usr/bin/env node
/**
 * Standalone security self-audit, runnable without vitest:
 *
 *   npm run test:security
 *
 * Static checks that the shipped artifacts keep their security properties:
 * scrypt password hashing, opaque hashed session tokens, httpOnly cookies,
 * user-scoped queries everywhere, verified account deletion, fail-fast env,
 * and hardening headers. Complements tests/db.test.ts + auth-server.test.ts.
 */

import { readFileSync } from "node:fs";
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => {
  try {
    return readFileSync(resolve(root, p), "utf8");
  } catch {
    return "";
  }
};

describe("security self-audit", () => {
  const dbSource = read("src/lib/db.ts");
  const authServer = read("src/lib/auth-server.ts");

  test("database layer exists with an owned users table", () => {
    assert.ok(dbSource.includes("create table if not exists users"), "users table missing");
    assert.ok(dbSource.includes("password_hash"), "password_hash column missing");
  });

  test("passwords use salted scrypt with constant-time verification", () => {
    // Match the code, not the comment: a doc line naming randomBytes(16) used
    // to keep this gate green even if the real constant changed.
    const code = authServer.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/.*$/gm, " ");
    assert.match(code, /scryptSync/, "scrypt missing");
    assert.match(code, /timingSafeEqual/, "constant-time comparison missing");
    assert.match(code, /const SALT_BYTES = 16/, "salt size missing");
    assert.match(code, /randomBytes\(SALT_BYTES\)/, "per-user salt missing");
  });

  test("session tokens are random, stored only as SHA-256, and expire", () => {
    assert.match(authServer, /randomBytes\(32\)/, "token entropy missing");
    assert.match(authServer, /createHash\("sha256"\)/, "tokens must be stored hashed");
    assert.match(authServer, /expires_at > \$\d/, "expiry must be enforced at query time");
  });

  test("session cookie is httpOnly, SameSite=Lax, Secure in production", () => {
    assert.match(authServer, /httpOnly: true/);
    assert.match(authServer, /sameSite: "lax"/);
    assert.match(authServer, /secure: process\.env\.NODE_ENV === "production"/);
  });

  test("client-supplied insert ids are validated and honoured", () => {
    assert.match(read("src/lib/validation.ts"), /export const CLIENT_ID/);
    const route = read("src/app/api/habits/route.ts");
    assert.match(route, /CLIENT_ID\.test\(body\.client_id\)/);
    assert.match(route, /clientId: body\.client_id/);
    assert.match(read("src/lib/db.ts"), /on conflict \(id\) do nothing returning \*/);
    assert.match(read("src/lib/data.ts"), /client_id: clientId/);
  });

  test("display order is bounded before it reaches an integer column", () => {
    assert.match(read("src/lib/validation.ts"), /export function isSortOrder/);
    for (const route of [
      "src/app/api/habits/route.ts",
      "src/app/api/habits/[id]/route.ts",
      "src/app/api/habits/import/route.ts",
    ]) {
      assert.match(read(route), /isSortOrder\(/, `${route} must bound sort_order`);
    }
  });

  test("every habit/checkin query is scoped by owner — no unscoped access path", () => {
    const scoped = (dbSource.match(/user_id = \$\d/g) ?? []).length;
    assert.ok(scoped >= 5, `expected owner-scoped predicates throughout db.ts, found ${scoped}`);
    // Ownership for checkins derives from the parent habit.
    assert.match(dbSource, /join habits h on h\.id = c\.habit_id where h\.user_id = \$\d/);
    // Every parameter is bound, never interpolated: no string-built SQL.
    assert.ok(
      !/\$\{[^}]*\}[^`]*\b(from|into|where|values)\b/i.test(dbSource),
      "SQL must be parameterised, never interpolated",
    );
    // Cross-tenant imports get re-keyed under a fresh id — never hijacked.
    assert.match(dbSource, /findHabitByIdGlobal/);
    assert.match(dbSource, /re-keyed under a fresh id/);
  });

  test("routes authenticate via requireUser before touching data", () => {
    for (const route of [
      "src/app/api/data/route.ts",
      "src/app/api/habits/route.ts",
      "src/app/api/checkins/route.ts",
      "src/app/api/account/route.ts",
    ]) {
      const src = read(route);
      assert.ok(src.includes("requireUser"), `${route} must go through the auth guard`);
      assert.match(src, /if \(denial\) return denial/, `${route} must deny unauthenticated callers`);
    }
  });

  test("credential endpoints check body types before calling the auth layer", () => {
    // readJsonBody only promises unknown values; an unvalidated object would
    // reach email.trim() and throw an HTML 500.
    for (const route of ["src/app/api/auth/signin/route.ts", "src/app/api/auth/signup/route.ts"]) {
      const src = read(route);
      assert.match(src, /typeof body\.email === "string"/, `${route} must validate email`);
      assert.match(src, /typeof body\.password === "string"/, `${route} must validate password`);
    }
  });

  test("credential endpoints refuse cross-origin requests", () => {
    // SameSite=Lax stops cookies being sent cross-site, but not a cross-site
    // form setting a session cookie in its response (login CSRF).
    for (const route of [
      "src/app/api/auth/signin/route.ts",
      "src/app/api/auth/signup/route.ts",
      "src/app/api/auth/signout/route.ts",
    ]) {
      assert.match(read(route), /crossOriginDenial\(req\)/, `${route} needs the Origin guard`);
    }
    assert.match(authServer, /export function crossOriginDenial/);
  });

  test("signup does not reveal whether an email is registered", () => {
    const src = read("src/app/api/auth/signup/route.ts");
    assert.match(src, /Could not create account with those details/);
    assert.ok(
      !/result\.error \?\?/.test(src),
      "the public response must not echo the internal duplicate-email error",
    );
  });

  test("credential endpoints are rate limited on a proxy-derived key", () => {
    assert.match(read("src/lib/validation.ts"), /export function clientIp/);
    for (const route of ["src/app/api/auth/signin/route.ts", "src/app/api/auth/signup/route.ts"]) {
      const src = read(route);
      assert.match(src, /rateLimited/, `${route} needs throttling`);
      assert.match(src, /clientIp\(req\.headers\)/, `${route} must use the shared key helper`);
      assert.ok(!/x-forwarded-for.*\[0\]/.test(src), `${route} must not trust the client-supplied hop`);
    }
  });

  test("credential endpoints validate the body instead of trusting a cast", () => {
    // A JSON `null` body resolves from req.json(), so `as { email?: string }`
    // hands null through and the first property read throws a 500. The shared
    // reader turns every non-object body into {}, which the existing checks
    // then reject with a clean 400.
    for (const route of ["src/app/api/auth/signin/route.ts", "src/app/api/auth/signup/route.ts"]) {
      const src = read(route);
      assert.match(src, /await readJsonBody\(req\)/, `${route} must use the shared body reader`);
      assert.ok(
        !/req\.json\(\)\.catch/.test(src),
        `${route} must not trust a raw req.json() cast`,
      );
    }
  });
  test("the rate limiter evicts expired windows instead of growing forever", () => {
    // An unauthenticated caller controls the limiter's key, so an unbounded map
    // is a memory-exhaustion lever. Eviction must exist and run on a timer.
    assert.match(authServer, /function sweepExpired/, "expired windows must be reclaimable");
    assert.match(authServer, /setInterval\([\s\S]*?sweepExpired/, "eviction must run on a timer");
    assert.match(authServer, /\.unref\?\.\(\)/, "the sweep must not hold the process open");
  });


  test("account deletion verifies what it removed instead of assuming", () => {
    const dbLayer = read("src/lib/db.ts");
    assert.match(dbLayer, /delete from habits where user_id = \$\d returning id/);
    const route = read("src/app/api/account/route.ts");
    assert.match(route, /habitsDeleted/, "the verified count must be reported to the caller");
  });

  // Supabase may HOST the Postgres database, but no Supabase SDK may run in
  // this app: auth is first-party, and no publishable/anon key client may
  // ever touch habit data. A connection string is not an SDK.
  test("no supabase sdk client anywhere in app source", () => {
    for (const file of ["src/lib/data.ts", "src/lib/auth.ts", "src/lib/db.ts", "src/lib/auth-server.ts"]) {
      const src = read(file);
      assert.ok(!/@supabase\//.test(src), `${file} must not import a Supabase SDK`);
      assert.ok(!/createClient\s*\(/.test(src), `${file} must not construct a Supabase client`);
      assert.ok(!/SUPABASE_(URL|ANON|PUBLISHABLE|SERVICE)/.test(src), `${file} must not read Supabase keys`);
    }
    const pkg = read("package.json");
    assert.ok(!/"@supabase\//.test(pkg), "the Supabase SDK must not be a dependency");
  });

  test("baseline security headers are configured and the CSP is enforcing", () => {
    const config = read("next.config.ts");
    assert.ok(config.includes("X-Content-Type-Options"), "missing nosniff header");
    assert.ok(config.includes("X-Frame-Options"), "missing frame denial");
    assert.ok(config.includes("Referrer-Policy"), "missing referrer policy");
    assert.ok(config.includes("Permissions-Policy"), "missing permissions policy");
    assert.ok(config.includes("Strict-Transport-Security"), "missing HSTS");
    // A report-only policy enforces nothing, so it must not be the only one.
    assert.ok(
      !config.includes("Content-Security-Policy-Report-Only"),
      "the report-only CSP is retired; the enforcing policy lives in src/proxy.ts",
    );
  });

  test("the CSP is enforcing, nonce-based, and strict where it protects", () => {
    const proxy = read("src/proxy.ts");
    // It is issued by the proxy, because a nonce must be per request.
    assert.ok(proxy.includes('"Content-Security-Policy"'), "the proxy must set an enforcing CSP");
    assert.ok(proxy.includes("crypto.randomUUID"), "the nonce must be unpredictable");
    assert.ok(/script-src .*'nonce-\$\{nonce\}'/.test(proxy), "scripts must be nonce-gated");
    assert.ok(proxy.includes("'strict-dynamic'"), "strict-dynamic lets only trusted scripts load more");
    // The directives that stop whole classes of injection.
    for (const directive of ["object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"]) {
      assert.ok(proxy.includes(directive), `the CSP must set ${directive}`);
    }
    // Inline scripts must not be blanket-allowed: that is what a nonce replaces.
    // The check is anchored to the script-src entry itself, so it cannot be
    // confused by the style-src entry (which does allow inline styles, for
    // habit colours and the offline page's own stylesheet).
    const scriptSrc = proxy.match(/`script-src[^`]*`/)?.[0] ?? "";
    assert.ok(scriptSrc, "the proxy must define a script-src directive");
    assert.ok(
      !scriptSrc.includes("'unsafe-inline'"),
      "script-src must not allow inline scripts wholesale",
    );
    // The service worker is excluded, because a worker is evaluated under the
    // CSP of the response that delivered it and carries no nonce.
    assert.ok(/source: .*sw\.js/.test(proxy), "the service worker must be excluded from the CSP");
  });

  test("pages render per request, so the nonce can be applied", () => {
    const layout = read("src/app/layout.tsx");
    assert.match(layout, /await connection\(\)/, "the layout must render per request for the nonce to apply");
  });

  test("the sync engine preserves ordering and drops poison (behaviour contract)", () => {
    const sync = read("src/lib/sync.ts");
    assert.ok(sync.includes("MAX_WRITE_ATTEMPTS"), "attempt cap must come from storage constants");
    assert.ok(sync.includes("stoppedEarly"), "runs must report early stops");
    // Regression guard for the storage-resolution bug the E2E suite caught:
    // undefined must mean real localStorage, never a silent empty queue.
    assert.match(sync, /storage === undefined \? safeStorage\(\) : storage/);
  });

  test("exported and mirrored payloads are explicitly versioned", () => {
    assert.match(read("src/lib/exportImport.ts"), /EXPORT_SCHEMA_VERSION\s*=\s*1/);
    const mirror = read("src/lib/mirror.ts");
    assert.match(mirror, /MIRROR_SCHEMA_VERSION\s*=\s*\d+/);
    assert.ok(mirror.includes("schemaVersion:"), "mirror payload must carry its version");
  });
});
