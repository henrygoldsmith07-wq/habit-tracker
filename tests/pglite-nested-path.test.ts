import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

/**
 * Regression: PGlite's NodeFS adapter creates exactly one directory level, so a
 * nested data path whose parent does not exist yet used to fail with ENOENT —
 * surfacing as "cannot reach the habit database" on every authenticated route.
 * This is the shape the e2e webServer uses (`.next-e2e/pgdata`), so a fresh
 * checkout could not run the suite at all until the tree existed.
 *
 * Pinned before the first import so no query can escape to a real DATABASE_URL.
 */
delete process.env.DATABASE_URL;

const root = mkdtempSync(path.join(tmpdir(), "habit-pg-"));
const nested = path.join(root, "deeply", "nested", "pgdata");
process.env.HABIT_DB_PATH = nested;

const { getClient } = await import("../src/lib/db");

describe("file-backed PGlite creates its directory on demand", () => {
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("boots and answers a query at a deeply nested, non-existent path", async () => {
    const driver = await getClient();
    const rows = await driver.query<{ x: number }>("select 1 as x");
    expect(rows[0]!.x).toBe(1);
  }, 120_000);
});
