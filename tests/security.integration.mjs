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
    assert.match(authServer, /scryptSync/, "scrypt missing");
    assert.match(authServer, /timingSafeEqual/, "constant-time comparison missing");
    assert.match(authServer, /randomBytes\(16\)/, "per-user salt missing");
  });

  test("session tokens are random, stored only as SHA-256, and expire", () => {
    assert.match(authServer, /randomBytes\(32\)/, "token entropy missing");
    assert.match(authServer, /createHash\("sha256"\)/, "tokens must be stored hashed");
    assert.match(authServer, /expires_at > \?/, "expiry must be enforced at query time");
  });

  test("session cookie is httpOnly, SameSite=Lax, Secure in production", () => {
    assert.match(authServer, /httpOnly: true/);
    assert.match(authServer, /sameSite: "lax"/);
    assert.match(authServer, /secure: process\.env\.NODE_ENV === "production"/);
  });

  test("every habit/checkin query is scoped by owner — no unscoped access path", () => {
    const scoped = (dbSource.match(/user_id = \?/g) ?? []).length;
    assert.ok(scoped >= 5, `expected owner-scoped predicates throughout db.ts, found ${scoped}`);
    // Ownership for checkins derives from the parent habit.
    assert.match(dbSource, /join habits h on h\.id = c\.habit_id where h\.user_id = \?/);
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
    for (const route of ["src/app/api/auth/signin/route.ts", "src/app/api/auth/signup/route.ts"]) {
      assert.match(read(route), /rateLimited/, `${route} needs throttling`);
    }
  });

  test("account deletion verifies what it removed instead of assuming", () => {
    const dbLayer = read("src/lib/db.ts");
    assert.match(dbLayer, /delete from habits where user_id = \?/);
    const route = read("src/app/api/account/route.ts");
    assert.match(route, /habitsDeleted/, "the verified count must be reported to the caller");
  });

  test("no supabase remnants anywhere in app source", () => {
    for (const file of ["src/lib/data.ts", "src/lib/auth.ts", "src/lib/db.ts"]) {
      assert.ok(!/supabase/i.test(read(file).replace(/replaces Supabase RLS/g, "")), `${file} references supabase`);
    }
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
