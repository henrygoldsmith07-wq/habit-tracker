import { describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Same temp-database discipline as db.test.ts — auth-server touches the db.
process.env.HABIT_DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "habit-auth-")), "test.db");

const auth = await import("../src/lib/auth-server");
const { getDb } = await import("../src/lib/db");
const {
  authenticate,
  destroySession,
  getUserFromToken,
  hashPassword,
  issueSession,
  MIN_PASSWORD_LENGTH,
  registerUser,
  verifyPassword,
} = auth;

describe("password hashing", () => {
  it("round-trips a password through salted scrypt", () => {
    const stored = hashPassword("correct horse battery");
    expect(stored.startsWith("scrypt:")).toBe(true);
    expect(verifyPassword("correct horse battery", stored)).toBe(true);
    expect(verifyPassword("wrong horse battery", stored)).toBe(false);
  });

  it("salts per user — identical passwords never share a hash", () => {
    expect(hashPassword("same")).not.toBe(hashPassword("same"));
  });

  it("rejects malformed stored hashes without throwing", () => {
    expect(verifyPassword("x", "garbage")).toBe(false);
    expect(verifyPassword("x", "md5:aa:bb")).toBe(false);
  });
});

describe("registration & authentication", () => {
  it("enforces the documented password minimum", () => {
    const short = "a".repeat(MIN_PASSWORD_LENGTH - 1);
    expect(registerUser("short@example.com", short).error).toMatch(/at least/i);
    expect(registerUser("ok@example.com", "a".repeat(MIN_PASSWORD_LENGTH)).user).toBeDefined();
  });

  it("normalizes email case and rejects duplicates", () => {
    expect(registerUser("Mixed@Example.com", "longenough1").error).toBeUndefined();
    expect(registerUser("mixed@example.com", "longenough2").error).toMatch(/already exists/i);
    // Sign-in is case-insensitive too.
    expect(authenticate("MIXED@example.com", "longenough1")?.id).toBeTruthy();
  });

  it("never reveals whether an account exists on sign-in", () => {
    const miss = authenticate("nobody@example.com", "whatever123");
    const wrongPassword = authenticate("ok@example.com", "wrong-password");
    expect(miss).toBeNull();
    expect(wrongPassword).toBeNull();
  });
});

describe("sessions", () => {
  it("issue → resolve round-trips; destroy ends access immediately", async () => {
    const { user } = registerUser("session@example.com", "longenough1");
    const { token } = issueSession(user!.id);
    expect(getUserFromToken(token)?.email).toBe("session@example.com");

    destroySession(token);
    expect(getUserFromToken(token)).toBeNull();
  });

  it("stores only a hash of the token — the raw value never lands in the database", async () => {
    const { user } = registerUser("hashed@example.com", "longenough1");
    const { token } = issueSession(user!.id);
    const row = getDb().prepare("select id from sessions where user_id = ?").get(user!.id) as { id: string };
    expect(row.id).not.toContain(token);
    expect(row.id).toHaveLength(64); // sha256 hex
    expect(getUserFromToken(token)).not.toBeNull();
  });

  it("expired sessions are dead sessions", async () => {
    const { user } = registerUser("expired@example.com", "longenough1");
    const { token } = issueSession(user!.id);
    getDb().prepare("update sessions set expires_at = ? where user_id = ?").run(Date.now() - 1000, user!.id);
    expect(getUserFromToken(token)).toBeNull();
  });
});
