import { describe, expect, it } from "vitest";
import type { NextRequest } from "next/server";
import { CLIENT_ID, HABIT_ID, HEX_COLOUR, clientIp, newClientId, readJsonBody } from "../src/lib/validation";

/**
 * Route input guards. The bug these pin: `req.json()` resolves (not rejects)
 * for a body of `null` — valid JSON — so the old cast-through pattern handed
 * `null` on and the first property access threw, which Next.js turned into an
 * HTML 500. Every route now reads through `readJsonBody`, which degrades a
 * non-object to "no body" so required-field checks answer with a proper 400.
 */
function requestWithJson(value: unknown): NextRequest {
  return { json: async () => value } as NextRequest;
}

describe("route body reading", () => {
  it("returns an object body untouched", async () => {
    await expect(readJsonBody(requestWithJson({ name: "Read" }))).resolves.toEqual({ name: "Read" });
  });

  it("degrades a null body to an empty object instead of throwing later", async () => {
    await expect(readJsonBody(requestWithJson(null))).resolves.toEqual({});
  });

  it("degrades an array body to an empty object", async () => {
    await expect(readJsonBody(requestWithJson([]))).resolves.toEqual({});
  });

  it("degrades malformed JSON to an empty object", async () => {
    const bad = { json: async () => Promise.reject(new Error("bad json")) } as unknown as NextRequest;
    await expect(readJsonBody(bad)).resolves.toEqual({});
  });
});

describe("rate limiter key", () => {
  const headers = (forwarded?: string) => ({
    get: (name: string) => (name === "x-forwarded-for" ? (forwarded ?? null) : null),
  });

  it("uses the proxy-appended hop, not the client-supplied one", () => {
    // A client can rewrite the first element; a trusted proxy appends the
    // real address last. Rotating the first element must not mint a counter.
    expect(clientIp(headers("1.2.3.4, 203.0.113.9"))).toBe("203.0.113.9");
    expect(clientIp(headers("9.9.9.9, 203.0.113.9"))).toBe("203.0.113.9");
  });

  it("handles a single hop and a missing header", () => {
    expect(clientIp(headers("203.0.113.9"))).toBe("203.0.113.9");
    expect(clientIp(headers())).toBe("local");
    expect(clientIp(headers(" , "))).toBe("local");
  });
});

describe("client-generated insert ids", () => {
  it("generates a valid id even where randomUUID is unavailable", () => {
    const native = crypto.randomUUID;
    try {
      // Plain HTTP contexts have getRandomValues but no randomUUID.
      Object.defineProperty(globalThis.crypto, "randomUUID", { value: undefined, configurable: true });
      const id = newClientId();
      expect(CLIENT_ID.test(id)).toBe(true);
      expect(id.charAt(14)).toBe("4");
      expect(["8", "9", "a", "b"]).toContain(id.charAt(19));
    } finally {
      Object.defineProperty(globalThis.crypto, "randomUUID", { value: native, configurable: true });
    }
  });

  it("accepts a UUID and rejects shapes that could reach a primary key", () => {
    expect(CLIENT_ID.test("11111111-2222-4333-8444-555555555555")).toBe(true);
    for (const bad of ["", "temp-1", "not-a-uuid", "11111111-2222-3333-4444-55555555555g", "x".repeat(64)]) {
      expect(CLIENT_ID.test(bad), bad).toBe(false);
    }
  });
});

describe("shared route shapes", () => {
  it("accepts well-formed colours and habit ids", () => {
    expect(HEX_COLOUR.test("#6366f1")).toBe(true);
    expect(HABIT_ID.test("550e8400-e29b-41d4-a716-446655440000")).toBe(true);
  });

  it("rejects malformed colours and habit ids", () => {
    for (const bad of ["#fff", "6366f1", "#gggggg", "", "#6366f12"]) {
      expect(HEX_COLOUR.test(bad), bad).toBe(false);
    }
    for (const bad of ["", "a".repeat(65), "has space", "semi;colon", "temp-1;drop"]) {
      expect(HABIT_ID.test(bad), bad).toBe(false);
    }
  });
});
