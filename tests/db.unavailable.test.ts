import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// This file asserts what happens when the database CANNOT be reached — for
// both drivers — and that merely importing the module is harmless.
//
// Postgres: a syntactically valid connection string pointing at a port that
// will never answer.
const UNREACHABLE = "postgres://nobody:nothing@127.0.0.1:1/does_not_exist";
// PGlite (the no-DATABASE_URL fallback): a path under a regular FILE, which
// blocks directory creation on every platform.
const scratch = mkdtempSync(path.join(tmpdir(), "habit-unavailable-"));
const blocker = path.join(scratch, "blocker");
writeFileSync(blocker, "not a directory");
const UNUSABLE_PATH = path.join(blocker, "nested", "pgdata");

process.env.DATABASE_URL = UNREACHABLE;

const { closeDb, DatabaseUnavailableError, findUserByEmail, getClient } = await import(
  "../src/lib/db"
);

afterEach(async () => {
  await closeDb();
  process.env.DATABASE_URL = UNREACHABLE;
});

describe("database availability", () => {
  it("importing the module opens no connection", () => {
    // The import above already happened with an unreachable URL — reaching
    // this line at all proves module scope never dials out. A build's
    // page-data collection imports every route module.
    expect(globalThis.__habitDriver).toBeUndefined();
  });

  it("reports an unreachable server as DatabaseUnavailableError", async () => {
    await expect(getClient()).rejects.toThrow(DatabaseUnavailableError);
  });

  it("the message names the setting an operator has to fix", async () => {
    await expect(getClient()).rejects.toThrow(/DATABASE_URL/);
  });

  it("reports an unusable PGlite path the same way", async () => {
    delete process.env.DATABASE_URL;
    process.env.HABIT_DB_PATH = UNUSABLE_PATH;
    await expect(getClient()).rejects.toThrow(DatabaseUnavailableError);
  });

  it("does not cache a failed connection — a later request retries", async () => {
    await expect(getClient()).rejects.toThrow(DatabaseUnavailableError);
    expect(globalThis.__habitDriver).toBeUndefined();
  });

  it("surfaces the failure through the query helpers auth depends on", async () => {
    // authenticate() calls this; the route turns it into a 503 rather than
    // an opaque HTML 500 that tells the user nothing.
    await expect(findUserByEmail("someone@example.com")).rejects.toThrow(DatabaseUnavailableError);
  });
});
