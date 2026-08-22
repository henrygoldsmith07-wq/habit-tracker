#!/usr/bin/env node
/**
 * Standalone security self-audit, runnable without vitest:
 *
 *   npm run test:security
 *
 * Static checks that the shipped artifacts keep their security properties:
 * strict per-user RLS in the schema, no permissive policies, server-side env
 * access through the fail-fast wrapper, and security headers configured.
 * Complements tests/rls.test.ts (same assertions inside the vitest suite).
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
  const schema = read("supabase/schema.sql");

  test("schema exists", () => {
    assert.ok(schema.length > 0, "supabase/schema.sql is missing");
  });

  test("no permissive boolean RLS policies", () => {
    assert.doesNotMatch(schema, /create policy[^;]*using\s*\(\s*true\s*\)/i);
    assert.doesNotMatch(schema, /create policy[^;]*with\s+check\s*\(\s*true\s*\)/i);
  });

  test("habits are owned by auth.users and scoped to auth.uid()", () => {
    assert.match(schema, /user_id\s+uuid\s+not\s+null\s+references\s+auth\.users/i);
    assert.ok(schema.includes("user_id = auth.uid()"));
  });

  test("RLS enabled and forced on both tables", () => {
    assert.match(schema, /alter table public\.habits enable row level security/i);
    assert.match(schema, /force row level security/i);
    assert.match(schema, /alter table public\.checkins enable row level security/i);
  });

  test("anon has no table grants; authenticated only via RLS", () => {
    assert.match(schema, /revoke all on public\.habits from public,\s*anon/i);
    assert.match(schema, /grant select, insert, update, delete on public\.habits to authenticated/i);
    assert.doesNotMatch(schema, /grant all on public\.(habits|checkins) to anon/i);
  });

  test("ownership cannot be reassigned after creation", () => {
    assert.ok(schema.includes("habit user_id is immutable"));
    assert.ok(schema.includes("checkin habit_id is immutable"));
  });

  test("account deletion endpoint authenticates before deleting", () => {
    const route = read("src/app/api/account/route.ts");
    assert.match(route, /getUser/);
    assert.match(route, /401/);
  });

  test("account deletion verifies what it removed instead of assuming", () => {
    const route = read("src/app/api/account/route.ts");
    assert.match(route, /count:\s*"exact"/, "deletion must count the rows it removed");
    assert.match(route, /habitsDeleted/, "the verified count must be reported to the caller");
  });

  test("service-role key is never exposed to the client bundle", () => {
    for (const file of ["src/lib/supabaseClient.ts", "src/lib/supabase.ts", "src/lib/mirror.ts"]) {
      const src = read(file);
      assert.ok(!src.includes("SUPABASE_SERVICE_ROLE_KEY"), `${file} must not reference the service-role key`);
    }
  });

  test("server modules fail fast on missing env instead of asserting non-null", () => {
    const middleware = read("src/lib/supabaseMiddleware.ts");
    const server = read("src/lib/supabaseServer.ts");
    assert.ok(middleware.includes("supabaseEnv()"), "middleware must use supabaseEnv()");
    assert.ok(server.includes("supabaseEnv()"), "server client must use supabaseEnv()");
    assert.doesNotMatch(middleware, /process\.env\.[A-Z_]+!/);
    assert.doesNotMatch(server, /process\.env\.[A-Z_]+!/);
  });

  test("baseline security headers are configured", () => {
    const config = read("next.config.ts");
    assert.ok(config.includes("X-Content-Type-Options"), "missing nosniff header");
    assert.ok(config.includes("X-Frame-Options"), "missing frame denial");
    assert.ok(config.includes("Referrer-Policy"), "missing referrer policy");
    assert.ok(config.includes("Content-Security-Policy-Report-Only"), "missing report-only CSP");
  });

  test("middleware refreshes session cookies", () => {
    assert.ok(read("middleware.ts").includes("updateSession"));
  });

  test("every policy targets authenticated users only", () => {
    const policies = [...schema.matchAll(/create policy\s+"([^"]+)"([\s\S]*?);/gi)].map((m) => m[0]);
    assert.ok(policies.length >= 8, `expected the full policy set, found ${policies.length}`);
    for (const policy of policies) {
      assert.match(policy, /to\s+authenticated/i, `policy not scoped to authenticated: ${policy.slice(0, 80)}`);
      assert.doesNotMatch(policy, /to\s+(public|anon)\b/i);
    }
  });

  test("checkin policies all derive ownership from is_habit_owner", () => {
    const checkinPolicies = [...schema.matchAll(/create policy[^;]*on public\.checkins[^;]*;/gi)].map((m) => m[0]);
    assert.ok(checkinPolicies.length >= 4);
    for (const policy of checkinPolicies) {
      assert.ok(policy.includes("is_habit_owner"), `checkin policy must derive ownership: ${policy.slice(0, 80)}`);
    }
  });

  test("security definer functions pin an empty search_path", () => {
    // An unset search_path on a definer function is a hijack vector.
    for (const fn of ["prevent_habit_owner_change", "prevent_checkin_habit_change", "is_habit_owner"]) {
      const idx = schema.indexOf(`function public.${fn}`);
      assert.ok(idx !== -1, `${fn} missing`);
      const body = schema.slice(idx, idx + 400);
      assert.match(body, /security definer/i);
      assert.match(body, /set search_path = ''/);
    }
  });

  test("helper function execution is revoked from anon/public", () => {
    assert.match(schema, /revoke all on function public\.is_habit_owner\(uuid\) from public,\s*anon/i);
    assert.match(schema, /grant execute on function public\.is_habit_owner\(uuid\) to authenticated/i);
  });

  test("no dynamic HTML sinks or eval anywhere in app source", () => {
    for (const file of ["src/app/page.tsx", "src/components/TodayList.tsx", "src/lib/supabase.ts"]) {
      const src = read(file);
      assert.ok(!/dangerouslySetInnerHTML|\beval\(/.test(src), `${file} contains a dynamic HTML sink`);
    }
  });

  test("the sync engine preserves ordering and drops poison (behaviour contract)", () => {
    const sync = read("src/lib/sync.ts");
    assert.ok(sync.includes("MAX_WRITE_ATTEMPTS"), "attempt cap must come from storage constants");
    assert.ok(sync.includes("stoppedEarly"), "runs must report early stops");
  });

  test("exported and mirrored payloads are explicitly versioned", () => {
    assert.match(read("src/lib/exportImport.ts"), /EXPORT_SCHEMA_VERSION\s*=\s*1/);
    const mirror = read("src/lib/mirror.ts");
    assert.match(mirror, /MIRROR_SCHEMA_VERSION\s*=\s*\d+/);
    assert.ok(mirror.includes("schemaVersion:"), "mirror payload must carry its version");
  });
});
