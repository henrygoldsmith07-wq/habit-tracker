import { afterEach, describe, expect, it } from "vitest";
import { EVENING_NUDGE_KEY, readEveningNudge, shouldShowEveningNudge } from "../src/lib/nudge";

/**
 * The nudge's storage plumbing. Kept in its own file because the bug it guards
 * is about *which storage object is consulted*, not about the nudge rule.
 */
describe("evening nudge storage", () => {
  afterEach(() => {
    delete (globalThis as { localStorage?: Storage }).localStorage;
  });

  const storeWith = (value: string | null): Pick<Storage, "getItem"> => ({
    getItem: () => value,
  });

  it("reads the flag from injected storage", () => {
    expect(readEveningNudge(storeWith("1"))).toBe(true);
    expect(readEveningNudge(storeWith("0"))).toBe(false);
    expect(readEveningNudge(storeWith(null))).toBe(false);
  });

  it("honours an explicit null instead of falling back to global storage", () => {
    // `explicit ?? globalThis.localStorage` treated an explicit null as "not
    // supplied" and read the real browser store, so a caller passing null to
    // mean "no storage" silently got whatever the ambient one held.
    (globalThis as { localStorage?: Storage }).localStorage = {
      getItem: (k: string) => (k === EVENING_NUDGE_KEY ? "1" : null),
      setItem: () => undefined,
      removeItem: () => undefined,
      clear: () => undefined,
      key: () => null,
      length: 0,
    } as Storage;

    expect(readEveningNudge(null)).toBe(false);
    // An omitted argument still reads the ambient store.
    expect(readEveningNudge()).toBe(true);
  });

  it("defaults to off when storage is unavailable", () => {
    expect(readEveningNudge(null)).toBe(false);
    const throwing = {
      getItem: () => {
        throw new Error("blocked");
      },
    } as Pick<Storage, "getItem">;
    expect(readEveningNudge(throwing)).toBe(false);
  });
});

describe("evening nudge visibility", () => {
  it("shows only when enabled, after 6pm, and something is undone", () => {
    expect(shouldShowEveningNudge(true, 19, 1)).toBe(true);
    expect(shouldShowEveningNudge(false, 19, 1)).toBe(false);
    expect(shouldShowEveningNudge(true, 17, 1)).toBe(false);
    expect(shouldShowEveningNudge(true, 19, 0)).toBe(false);
  });
});
