import { describe, expect, it } from "vitest";
import { weeklyStreak } from "../src/lib/streaks";

/**
 * Weekly streak semantics: a streak counts consecutive WEEKS meeting the
 * target — not chained days. The current week is alive until it ends.
 */

const daysInWeek = (sunday: string, count: number): string[] =>
  Array.from({ length: count }, (_, i) => {
    const d = new Date(sunday + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + i);
    return d.toISOString().slice(0, 10);
  });

// Five consecutive Sunday starts.
const W = ["2025-05-04", "2025-05-11", "2025-05-18", "2025-05-25", "2025-06-01"];

describe("weeklyStreak", () => {
  it("counts consecutive target-met weeks up to today's week", () => {
    // Weeks 1–3 met, today sits mid-week-4.
    const done = [...daysInWeek(W[0], 3), ...daysInWeek(W[1], 4), ...daysInWeek(W[2], 3)];
    expect(weeklyStreak(done, 3, "2025-05-27")).toEqual({ current: 3, best: 3 });
  });

  it("a missed week resets the run; best remembers the longer history", () => {
    const done = [
      ...daysInWeek(W[0], 5),
      ...daysInWeek(W[1], 5),
      ...daysInWeek(W[2], 1), // miss (needs 3)
      ...daysInWeek(W[3], 3),
      // week 5 (current): nothing yet
    ];
    expect(weeklyStreak(done, 3, "2025-06-03")).toEqual({ current: 1, best: 2 });
  });

  it("the current week is alive until it ends — an unmet one never breaks a run", () => {
    const done = [
      ...daysInWeek(W[0], 3),
      ...daysInWeek(W[1], 3),
      ...daysInWeek(W[2], 3),
      ...daysInWeek(W[3], 3),
      // week 5 (current): nothing yet
    ];
    expect(weeklyStreak(done, 3, "2025-06-03").current).toBe(4);
  });

  it("once the current week meets target it extends the streak", () => {
    const done = [
      ...daysInWeek(W[0], 3),
      ...daysInWeek(W[1], 3),
      ...daysInWeek(W[2], 3),
      ...daysInWeek(W[3], 3),
      ...daysInWeek(W[4], 2),
    ];
    expect(weeklyStreak(done, 2, "2025-06-03")).toEqual({ current: 5, best: 5 });
  });

  it("empty history is zero everywhere", () => {
    expect(weeklyStreak([], 3, "2025-06-03")).toEqual({ current: 0, best: 0 });
  });

  it("works across month and year boundaries via calendar maths", () => {
    const done = [...daysInWeek("2025-12-28", 3), ...daysInWeek("2026-01-04", 3), ...daysInWeek("2026-01-11", 3)];
    expect(weeklyStreak(done, 3, "2026-01-13")).toEqual({ current: 3, best: 3 });
  });
});
