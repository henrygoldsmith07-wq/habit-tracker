import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * CSS honours prefers-reduced-motion for animations and transitions, but a
 * programmatic scrollIntoView({ behavior: "smooth" }) ignores CSS entirely.
 * The helper that decides scroll behavior is pinned here so an accessibility
 * regression does not quietly ride along with a harmless-looking refactor.
 */

const prefers = (value: boolean | null) => {
  if (value === null) return { matches: false, noMatchMedia: true };
  return { matches: value, noMatchMedia: false };
};

function stubPreference(value: boolean | null): void {
  const pref = prefers(value);
  if (pref.noMatchMedia) {
    vi.stubGlobal("matchMedia", undefined);
    return;
  }
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(prefers-reduced-motion: reduce)" && pref.matches,
  }));
}

describe("reduced-motion scroll behavior", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("stays smooth when no preference is expressed", async () => {
    stubPreference(null);
    const { scrollBehavior } = await import("../src/lib/theme");
    expect(scrollBehavior()).toBe("smooth");
  });

  it("uses an instant scroll when the OS asks for reduced motion", async () => {
    stubPreference(true);
    const { scrollBehavior } = await import("../src/lib/theme");
    expect(scrollBehavior()).toBe("auto");
  });

  it("stays smooth when another preference is set", async () => {
    stubPreference(false);
    const { scrollBehavior } = await import("../src/lib/theme");
    expect(scrollBehavior()).toBe("smooth");
  });
});
