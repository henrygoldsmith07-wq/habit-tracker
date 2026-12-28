import { describe, expect, it } from "vitest";
import { addDays } from "../src/lib/date";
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

describe("paused weeks are not misses", () => {
  // Six Sundays: three kept, two paused (archived), then kept again.
  const S = ["2025-05-04", "2025-05-11", "2025-05-18", "2025-05-25", "2025-06-01", "2025-06-08"];
  const kept = (weekStart: string) => daysInWeek(weekStart, 3);
  const paused = [{ startDay: S[3]!, endDay: addDays(S[4]!, 6) }];

  it("keeps the run alive across an intentional pause", () => {
    const done = [...kept(S[0]!), ...kept(S[1]!), ...kept(S[2]!), ...kept(S[5]!)];
    // Without pause-awareness the two paused weeks read as misses and reset
    // the run to 1; excluded, the four observed weeks are one run of four.
    expect(weeklyStreak(done, 3, "2025-06-10", undefined, 0, paused)).toEqual({ current: 4, best: 4 });
    expect(weeklyStreak(done, 3, "2025-06-10")).toEqual({ current: 1, best: 3 });
  });

  it("keeps the run while the habit is currently paused", () => {
    const done = [...kept(S[0]!), ...kept(S[1]!), ...kept(S[2]!)];
    const openPause = [{ startDay: S[3]!, endDay: null }];
    expect(weeklyStreak(done, 3, "2025-06-10", undefined, 0, openPause)).toEqual({ current: 3, best: 3 });
  });

  it("does not let a paused current week hide a real miss before it", () => {
    const done = [...kept(S[0]!), ...kept(S[1]!), ...daysInWeek(S[2]!, 1)];
    const openPause = [{ startDay: S[3]!, endDay: null }];
    expect(weeklyStreak(done, 3, "2025-06-10", undefined, 0, openPause)).toEqual({ current: 0, best: 2 });
  });

  it("bridges a pause in the best run too", () => {
    // Kept three weeks, paused two, kept one, then a real miss: the best run
    // spans the pause (4), while the current run is broken by the miss.
    const done = [...kept(S[0]!), ...kept(S[1]!), ...kept(S[2]!), ...kept(S[5]!)];
    expect(weeklyStreak(done, 3, "2025-06-24", undefined, 0, paused)).toEqual({ current: 0, best: 4 });
    expect(weeklyStreak(done, 3, "2025-06-24")).toEqual({ current: 0, best: 3 });
  });
});
