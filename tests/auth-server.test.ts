import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Same in-process-Postgres discipline as db.test.ts — auth-server touches the
// database, and must never reach a real one from a unit test.
delete process.env.DATABASE_URL;
process.env.HABIT_DB_PATH = "memory://";

const auth = await import("../src/lib/auth-server");
const { closeDb, findUserByEmail, findUserByGoogleSub, getClient, upsertGoogleUser } =
  await import("../src/lib/db");
const { authenticate, hashPassword, MIN_PASSWORD_LENGTH, registerUser, verifyPassword } = auth;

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

  it("treats a Google-only account's absent hash as a refusal, not an empty password", () => {
    expect(verifyPassword("", null)).toBe(false);
    expect(verifyPassword("anything", null)).toBe(false);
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

describe("Google accounts", () => {
  it("creates an account with no password on first Google sign-in", async () => {
    const user = await upsertGoogleUser({
      sub: "google-sub-1",
      email: "first@example.com",
      name: "First User",
      image: "https://example.com/a.png",
    });
    expect(user.password_hash).toBeNull();
    expect(user.google_sub).toBe("google-sub-1");
    expect(user.name).toBe("First User");
  });

  it("is idempotent — signing in again reuses the same account", async () => {
    const a = await upsertGoogleUser({ sub: "google-sub-2", email: "repeat@example.com" });
    const b = await upsertGoogleUser({ sub: "google-sub-2", email: "repeat@example.com" });
    expect(b.id).toBe(a.id);
  });

  it("matches on the Google subject even after the address changes", async () => {
    const original = await upsertGoogleUser({ sub: "google-sub-3", email: "old@example.com" });
    const renamed = await upsertGoogleUser({ sub: "google-sub-3", email: "new@example.com" });
    // Same account, not a second one: the subject is the identity, not the email.
    expect(renamed.id).toBe(original.id);
    expect(await findUserByGoogleSub("google-sub-3")).toBeDefined();
  });

  it("LINKS Google onto an existing password account instead of orphaning its data", async () => {
    const { user } = await registerUser("linkme@example.com", "longenough1");
    const linked = await upsertGoogleUser({ sub: "google-sub-4", email: "linkme@example.com" });
    expect(linked.id).toBe(user!.id);
    // The password still works — linking adds a way in, it does not remove one.
    expect((await authenticate("linkme@example.com", "longenough1"))?.id).toBe(user!.id);
  });

  it("leaves a Google-only account unable to be signed into with a password", async () => {
    await upsertGoogleUser({ sub: "google-sub-5", email: "nopassword@example.com" });
    expect(await authenticate("nopassword@example.com", "")).toBeNull();
    expect(await authenticate("nopassword@example.com", "guessing123")).toBeNull();
    // The row exists; it simply has no password to match.
    expect((await findUserByEmail("nopassword@example.com"))?.password_hash).toBeNull();
  });
});
