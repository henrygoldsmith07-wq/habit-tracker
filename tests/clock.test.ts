import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { todayISO } from "../src/lib/date";
import { currentStreak } from "../src/lib/streaks";

describe("clock manipulation (fake timers)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("todayISO follows a pinned clock", () => {
    vi.setSystemTime(new Date(2025, 6, 4, 9, 0, 0));
    expect(todayISO()).toBe("2025-07-04");
    // One second before midnight: still the same calendar day.
    vi.setSystemTime(new Date(2025, 6, 4, 23, 59, 59));
    expect(todayISO()).toBe("2025-07-04");
  });

  it("todayISO rolls over when the clock crosses midnight", () => {
    vi.setSystemTime(new Date(2025, 6, 4, 23, 59, 59, 900));
    expect(todayISO()).toBe("2025-07-04");
    vi.setSystemTime(new Date(2025, 6, 5, 0, 0, 1, 0));
    expect(todayISO()).toBe("2025-07-05");
  });

  it("streak semantics hold across a midnight rollover", () => {
    const doneThroughThird = ["2025-07-01", "2025-07-02", "2025-07-03"];
    // Late on the 4th with the habit not yet done today: the streak stays
    // alive off yesterday's run — the day is not over.
    vi.setSystemTime(new Date(2025, 6, 4, 22, 0, 0));
    const beforeMidnight = currentStreak(doneThroughThird, todayISO());
    expect(beforeMidnight).toBe(3);
    // Just after midnight it is now the 5th; the untouched 4th breaks the run.
    vi.setSystemTime(new Date(2025, 6, 5, 0, 0, 1));
    const afterMidnight = currentStreak(doneThroughThird, todayISO());
    expect(afterMidnight).toBe(0);
  });

  it("a habit done late in the day keeps its streak past midnight", () => {
    const done = ["2025-07-03", "2025-07-04"];
    vi.setSystemTime(new Date(2025, 6, 4, 23, 30, 0));
    expect(currentStreak(done, todayISO())).toBe(2);
    vi.setSystemTime(new Date(2025, 6, 5, 0, 0, 1));
    // On the 5th, today is undone; grace points at yesterday (the 4th).
    expect(currentStreak(done, todayISO())).toBe(2);
  });
});
