#!/usr/bin/env node
/**
 * Standalone security self-audit, runnable without vitest:
 *
 *   npm run test:security
 *
 * Static checks that the shipped artifacts keep their security properties:
 * scrypt password hashing, a bounded httpOnly JWT session cookie, a verified
 * Google email before any account is linked, user-scoped queries everywhere,
 * verified account deletion, fail-fast env, and hardening headers.
 * Complements tests/db.test.ts + auth-server.test.ts.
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
  const authConfig = read("src/lib/auth-config.ts");

  test("database layer exists with an owned users table", () => {
    assert.ok(dbSource.includes("create table if not exists users"), "users table missing");
    assert.ok(dbSource.includes("password_hash"), "password_hash column missing");
  });

  test("passwords use salted scrypt with constant-time verification", () => {
    assert.match(authServer, /scryptSync/, "scrypt missing");
    assert.match(authServer, /timingSafeEqual/, "constant-time comparison missing");
    assert.match(authServer, /randomBytes\(16\)/, "per-user salt missing");
  });

  test("sessions are bounded, signed JWTs that resolve against a live user row", () => {
    assert.match(authConfig, /strategy: "jwt"/, "session strategy must be explicit");
    assert.match(authConfig, /maxAge: SESSION_MAX_AGE/, "sessions must expire");
    assert.match(
      authConfig,
      /SESSION_MAX_AGE = 30 \* 24 \* 60 \* 60/,
      "session lifetime must stay bounded to 30 days",
    );
    // A JWT cannot be revoked, so a deleted account must be caught by looking
    // the id up on every request rather than trusting the token alone.
    assert.match(authConfig, /findUserById\(id\)/, "session must resolve against the database");
  });

  test("a Google account is only accepted with a verified email", () => {
    // upsertGoogleUser links by email; honouring an unverified address would
    // let anyone claiming it walk into the matching existing account.
    assert.match(
      authConfig,
      /profile\.email_verified !== true/,
      "unverified Google emails must be refused",
    );
  });

  test("session cookie is httpOnly, SameSite=Lax, Secure in production", () => {
    assert.match(authConfig, /httpOnly: true/);
    assert.match(authConfig, /sameSite: "lax"/);
    assert.match(authConfig, /secure: useSecureCookies/);
    assert.match(
      authConfig,
      /useSecureCookies = process\.env\.NODE_ENV === "production"/,
      "Secure must be on outside development",
    );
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

  test("credential endpoints are rate limited", () => {
    // Registration is still an app-owned route; password sign-in now runs
    // inside the Auth.js credentials provider, so the throttle lives there.
    assert.match(read("src/app/api/register/route.ts"), /rateLimited/, "registration needs throttling");
    assert.match(authConfig, /if \(rateLimited\(ip\)\) return null;/, "password sign-in needs throttling");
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

  test("baseline security headers are configured, CSP report-only", () => {
    const config = read("next.config.ts");
    assert.ok(config.includes("X-Content-Type-Options"), "missing nosniff header");
    assert.ok(config.includes("X-Frame-Options"), "missing frame denial");
    assert.ok(config.includes("Referrer-Policy"), "missing referrer policy");
    assert.ok(config.includes("Content-Security-Policy-Report-Only"), "missing report-only CSP");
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
