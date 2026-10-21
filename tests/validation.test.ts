import { describe, expect, it } from "vitest";
import type { NextRequest } from "next/server";
import { HABIT_ID, HEX_COLOUR, readJsonBody } from "../src/lib/validation";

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
