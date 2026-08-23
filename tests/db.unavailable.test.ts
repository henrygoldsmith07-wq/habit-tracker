import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Deliberately points at nothing: this file asserts what happens when the
// database CANNOT be opened, and that merely importing the module is harmless.
const UNUSABLE = path.join("/proc/version", "data", "habit.db"); // a file, not a directory

process.env.HABIT_DB_PATH = UNUSABLE;

const { DatabaseUnavailableError, findUserByEmail, getDb } = await import("../src/lib/db");

afterEach(() => {
  globalThis.__habitDb = undefined;
});

describe("database availability", () => {
  it("importing the module touches no filesystem", () => {
    // The import above already happened with an unusable path — reaching this
    // line at all proves module scope no longer creates directories or opens
    // the file. A build's page-data collection imports these routes.
    expect(globalThis.__habitDb).toBeUndefined();
  });

  it("creates the directory lazily, on first query", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "habit-lazy-"));
    process.env.HABIT_DB_PATH = path.join(dir, "nested", "habit.db");
    try {
      expect(readdirSync(dir)).toEqual([]);
      getDb();
      expect(readdirSync(dir)).toEqual(["nested"]);
    } finally {
      process.env.HABIT_DB_PATH = UNUSABLE;
      globalThis.__habitDb = undefined;
    }
  });

  it("reports an unopenable database as DatabaseUnavailableError, not a raw fs error", () => {
    expect(() => getDb()).toThrow(DatabaseUnavailableError);
    expect(() => getDb()).toThrow(/set HABIT_DB_PATH to a writable location/);
  });

  it("surfaces the failure through the query helpers auth depends on", () => {
    // authenticate() calls this; the route turns it into a 503 rather than
    // an opaque HTML 500 that tells the user nothing.
    expect(() => findUserByEmail("someone@example.com")).toThrow(DatabaseUnavailableError);
  });
});
