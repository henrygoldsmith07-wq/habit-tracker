import { describe, expect, it, beforeEach } from "vitest";
import {
  currentFocusWeek,
  pickedDaysSummary,
  readWeeklyFocusOptIn,
  readWeeklyFocusPlan,
  weekDays,
  writeWeeklyFocusOptIn,
  writeWeeklyFocusPlan,
} from "../src/lib/weeklyFocus";

/**
 * The weekly focus is stored locally with strict per-week isolation: picks
 * belong to one seven-day window, never follow the person into the next week,
 * and are never read by anything except the panel. These tests pin the storage
 * rules (the component tests the interaction).
 */

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, String(value)),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  };
}

beforeEach(() => {
  Object.defineProperty(globalThis, "localStorage", {
    value: memoryStorage(),
    configurable: true,
    writable: true,
  });
});

describe("the weekly focus", () => {
  it("is off by default and toggles honestly", () => {
    expect(readWeeklyFocusOptIn()).toBe(false);
    writeWeeklyFocusOptIn(true);
    expect(readWeeklyFocusOptIn()).toBe(true);
    writeWeeklyFocusOptIn(false);
    expect(readWeeklyFocusOptIn()).toBe(false);
  });

  it("round-trips picks for their week", () => {
    const week = "2025-09-07";
    writeWeeklyFocusPlan(week, { h1: ["2025-09-08", "2025-09-10"], h2: [] });
    expect(readWeeklyFocusPlan(week)).toEqual({ h1: ["2025-09-08", "2025-09-10"], h2: [] });
  });

  it("never returns last week's picks for the new week", () => {
    // Saved for Sep 7; the next week asks and gets a blank slate, not the
    // stale bundle (carrying forward is the panel's explicit choice).
    writeWeeklyFocusPlan("2025-09-07", { h1: ["2025-09-08"] });
    expect(readWeeklyFocusPlan("2025-09-14")).toEqual({});
  });

  it("drops picks outside the week being written", () => {
    writeWeeklyFocusPlan("2025-09-07", { h1: ["2025-09-08", "2025-09-20", "not-a-day"] });
    expect(readWeeklyFocusPlan("2025-09-07")).toEqual({ h1: ["2025-09-08"] });
  });

  it("treats corrupt storage as an empty plan, not an error", () => {
    globalThis.localStorage?.setItem("habit-tracker-weekly-focus-plan", "{{{");
    globalThis.localStorage?.setItem("habit-tracker-weekly-focus-week", "2025-09-07");
    expect(readWeeklyFocusPlan("2025-09-07")).toEqual({});
  });

  it("anchors the focus week to the week boundary, not the day", () => {
    expect(currentFocusWeek("2025-09-10", 0)).toBe("2025-09-07");
    expect(currentFocusWeek("2025-09-10", 1)).toBe("2025-09-08");
    expect(weekDays("2025-09-07")).toEqual([
      "2025-09-07",
      "2025-09-08",
      "2025-09-09",
      "2025-09-10",
      "2025-09-11",
      "2025-09-12",
      "2025-09-13",
    ]);
  });

  it("summarises picked days in short labels", () => {
    expect(pickedDaysSummary([])).toBe("");
    expect(pickedDaysSummary(["2025-09-08", "2025-09-10"])).toBe("Mon, Wed");
  });
});
