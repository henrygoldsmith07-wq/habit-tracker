import { afterEach, describe, expect, it } from "vitest";

// A syntactically valid connection string pointing at nothing that will ever
// answer. This file asserts what happens when the database CANNOT be reached,
// and that merely importing the module is harmless.
const UNREACHABLE = "postgres://nobody:nothing@127.0.0.1:1/does_not_exist";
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

  it("reports an unreachable database as DatabaseUnavailableError", async () => {
    await expect(getClient()).rejects.toThrow(DatabaseUnavailableError);
  });

  it("the message names the setting an operator has to fix", async () => {
    await expect(getClient()).rejects.toThrow(/DATABASE_URL/);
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
