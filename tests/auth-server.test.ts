import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

// Same in-process-Postgres discipline as db.test.ts — auth-server touches the
// database, and must never reach a real one from a unit test.
delete process.env.DATABASE_URL;
process.env.HABIT_DB_PATH = "memory://";

const auth = await import("../src/lib/auth-server");
const { closeDb, getClient } = await import("../src/lib/db");
const {
  authenticate,
  destroySession,
  getUserFromToken,
  hashPassword,
  issueSession,
  MIN_PASSWORD_LENGTH,
  registerUser,
  requireUser,
  verifyPassword,
} = auth;

// Booting Postgres-in-WASM takes a few seconds; pay it once here rather than
// charging it to whichever test happens to query first.
beforeAll(async () => {
  await getClient();
}, 30_000);

afterAll(async () => {
  await closeDb();
});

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

  it("never authenticates against a stored hash that is not well-formed hex", () => {
    // `Buffer.from(s, "hex")` silently decodes nothing when the input is not
    // valid hex, so a corrupt row could otherwise reach `timingSafeEqual` as a
    // zero-length expected hash. scrypt with keylen 0 returns zero bytes too,
    // and two empty buffers compare equal — which authenticated ANY password.
    const malformed = [
      "scrypt:zz:zz",
      "scrypt::",
      "scrypt:ab:zz",
      "scrypt:abc:",
      "scrypt:00:00",
      "scrypt:zz:zz:extra",
      "scrypt:",
      // Valid hex alphabet, wrong byte length.
      `scrypt:${"ab".repeat(15)}:${"ab".repeat(64)}`,
      `scrypt:${"ab".repeat(16)}:${"ab".repeat(32)}`,
    ];
    for (const stored of malformed) {
      expect(verifyPassword("anything", stored), stored).toBe(false);
      expect(verifyPassword("something else entirely", stored), stored).toBe(false);
    }
  });

  it("still rejects a well-formed hash whose salt and hash were swapped", () => {
    // Guards the length check against being so strict that it inverts: the
    // decode path must remain a real verification, not a blanket rejection.
    const [, salt, hash] = hashPassword("correct horse").split(":");
    expect(verifyPassword("correct horse", `scrypt:${hash}:${salt}`)).toBe(false);
  });
});

describe("registration & authentication", () => {
  it("enforces the documented password minimum", async () => {
    const short = "a".repeat(MIN_PASSWORD_LENGTH - 1);
    expect((await registerUser("short@example.com", short)).error).toMatch(/at least/i);
    expect((await registerUser("ok@example.com", "a".repeat(MIN_PASSWORD_LENGTH))).user).toBeDefined();
  });

  it("normalizes email case and rejects duplicates", async () => {
    expect((await registerUser("Mixed@Example.com", "longenough1")).error).toBeUndefined();
    expect((await registerUser("mixed@example.com", "longenough2")).error).toMatch(/already exists/i);
    // Sign-in is case-insensitive too.
    expect((await authenticate("MIXED@example.com", "longenough1"))?.id).toBeTruthy();
  });

  it("never reveals whether an account exists on sign-in", async () => {
    const miss = await authenticate("nobody@example.com", "whatever123");
    const wrongPassword = await authenticate("ok@example.com", "wrong-password");
    expect(miss).toBeNull();
    expect(wrongPassword).toBeNull();
  });
});

describe("sessions", () => {
  it("issue → resolve round-trips; destroy ends access immediately", async () => {
    const { user } = await registerUser("session@example.com", "longenough1");
    const { token } = await issueSession(user!.id);
    expect((await getUserFromToken(token))?.email).toBe("session@example.com");

    await destroySession(token);
    expect(await getUserFromToken(token)).toBeNull();
  });

  it("stores only a hash of the token — the raw value never lands in the database", async () => {
    const { user } = await registerUser("hashed@example.com", "longenough1");
    const { token } = await issueSession(user!.id);
    const db = await getClient();
    const [row] = await db.query<{ id: string }>("select id from sessions where user_id = $1", [
      user!.id,
    ]);
    expect(row.id).not.toContain(token);
    expect(row.id).toHaveLength(64); // sha256 hex
    expect(await getUserFromToken(token)).not.toBeNull();
  });

  it("expired sessions are dead sessions", async () => {
    const { user } = await registerUser("expired@example.com", "longenough1");
    const { token } = await issueSession(user!.id);
    const db = await getClient();
    await db.query("update sessions set expires_at = $1 where user_id = $2", [
      Date.now() - 1000,
      user!.id,
    ]);
    expect(await getUserFromToken(token)).toBeNull();
  });
});

describe("request guards", () => {
  const request = (origin: string) =>
    new NextRequest("http://localhost:3000/api/data", {
      method: "POST",
      headers: { origin, host: "localhost:3000" },
    });

  it("refuses a cross-origin mutation", async () => {
    const { denial } = await requireUser(request("https://evil.example"));
    expect(denial?.status).toBe(403);
  });

  it("refuses a malformed Origin instead of throwing a 500", async () => {
    // Sandboxed frames and file:// pages send the literal string "null".
    // new URL("null") throws, which used to escape the guard as a 500.
    const { denial } = await requireUser(request("null"));
    expect(denial?.status).toBe(403);
  });
});
