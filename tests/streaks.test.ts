import { describe, expect, it } from "vitest";
import { adaptivePlan } from "../src/lib/adaptive";
import { resilienceProfile } from "../src/lib/resilience";
import { bestStreak, completionRate, currentStreak, weekCounts } from "../src/lib/streaks";

const week = (weekStart: string, count: number) => ({ weekStart, count });

describe("adaptivePlan", () => {
  it("keeps the normal target when the recent pattern is steady", () => {
    const plan = adaptivePlan(
      4,
      [week("2025-06-29", 4), week("2025-07-06", 4), week("2025-07-13", 4), week("2025-07-20", 4), week("2025-07-27", 4)],
      "2025-07-30",
    );

    expect(plan).toMatchObject({ floor: 4, state: "steady", nextFloor: null });
  });

  it("protects a habit when the current week falls behind its recent pace", () => {
    const plan = adaptivePlan(
      4,
      [week("2025-06-29", 4), week("2025-07-06", 4), week("2025-07-13", 4), week("2025-07-20", 4), week("2025-07-27", 0)],
      "2025-07-30",
    );

    expect(plan).toMatchObject({ floor: 2, state: "protect", nextFloor: 3 });
  });

  it("steps back up after a difficult week", () => {
    const rebuilding = adaptivePlan(
      4,
      [week("2025-06-29", 4), week("2025-07-06", 4), week("2025-07-13", 2), week("2025-07-20", 0)],
      "2025-07-20",
    );
    const normalising = adaptivePlan(
      4,
      [week("2025-06-29", 4), week("2025-07-06", 4), week("2025-07-13", 2), week("2025-07-20", 3), week("2025-07-27", 0)],
      "2025-07-27",
    );

    expect(rebuilding).toMatchObject({ floor: 3, state: "recover", nextFloor: 4 });
    expect(normalising).toMatchObject({ floor: 4, state: "steady", nextFloor: null });
  });

  it("does not call a brand-new week difficult before there is enough evidence", () => {
    const plan = adaptivePlan(4, [week("2025-07-27", 0)], "2025-07-28");

    expect(plan).toMatchObject({ floor: 4, state: "steady" });
  });

  it("does not lower a once-per-week habit below its target", () => {
    const plan = adaptivePlan(1, [week("2025-07-13", 0), week("2025-07-20", 0)], "2025-07-23");

    expect(plan).toMatchObject({ floor: 1, state: "steady" });
  });
});

describe("resilienceProfile", () => {
  it("counts any check-in as a survived week without hiding the normal target", () => {
    const profile = resilienceProfile(
      4,
      [week("2025-06-29", 4), week("2025-07-06", 2), week("2025-07-13", 0), week("2025-07-20", 4), week("2025-07-27", 1)],
      "2025-07-30",
    );

    expect(profile).toEqual({ observedWeeks: 4, survivedWeeks: 3, metWeeks: 2, difficultWeeks: 1, survivalRate: 0.75 });
  });

  it("ignores the current week and weeks before the habit was created", () => {
    const profile = resilienceProfile(
      3,
      [week("2025-06-29", 3), week("2025-07-06", 3), week("2025-07-13", 1), week("2025-07-20", 2), week("2025-07-27", 1)],
      "2025-07-30",
      "2025-07-07T09:00:00.000Z",
    );

    expect(profile).toMatchObject({ observedWeeks: 3, survivedWeeks: 3, metWeeks: 1, difficultWeeks: 2 });
  });

  it("returns a blank ledger for a brand-new habit", () => {
    expect(resilienceProfile(4, [week("2025-07-27", 0)], "2025-07-28")).toEqual({
      observedWeeks: 0,
      survivedWeeks: 0,
      metWeeks: 0,
      difficultWeeks: 0,
      survivalRate: 0,
    });
  });
});

describe("currentStreak", () => {
  it("is zero with no check-ins", () => {
    expect(currentStreak([], "2025-07-04")).toBe(0);
  });

  it("counts a run that includes today", () => {
    const days = ["2025-07-02", "2025-07-03", "2025-07-04"];
    expect(currentStreak(days, "2025-07-04")).toBe(3);
  });

  it("keeps a streak alive when today is not done yet but yesterday was", () => {
    const days = ["2025-07-02", "2025-07-03"];
    expect(currentStreak(days, "2025-07-04")).toBe(2);
  });

  it("breaks the streak after a missed day", () => {
    const days = ["2025-07-02", "2025-07-04"];
    expect(currentStreak(days, "2025-07-04")).toBe(1);
  });

  it("ignores duplicates and out-of-order input", () => {
    const days = ["2025-07-03", "2025-07-02", "2025-07-02", "2025-07-01"];
    expect(currentStreak(days, "2025-07-03")).toBe(3);
  });
});

describe("bestStreak", () => {
  it("is the longest consecutive run, not the current one", () => {
    const days = ["2025-07-01", "2025-07-02", "2025-07-03", "2025-07-07", "2025-07-08"];
    expect(bestStreak(days)).toBe(3);
  });

  it("handles an empty log", () => {
    expect(bestStreak([])).toBe(0);
  });
});

describe("completionRate", () => {
  it("is the share of days completed within the window", () => {
    const days = ["2025-06-28", "2025-06-30", "2025-07-03"];
    expect(completionRate(days, 7, "2025-07-04")).toBeCloseTo(3 / 7);
  });

  it("ignores days outside the window", () => {
    const days = ["2025-06-01", "2025-07-02"];
    expect(completionRate(days, 7, "2025-07-04")).toBeCloseTo(1 / 7);
  });
});

describe("weekCounts", () => {
  it("groups days into Sunday-start weeks, oldest first", () => {
    // 2025-06-30 is a Monday; its week starts 2025-06-29.
    // 2025-07-06 is the Sunday that ends the window.
    const days = ["2025-06-30", "2025-07-01", "2025-07-06"];
    const counts = weekCounts(days, "2025-07-06", 3);
    expect(counts.at(-1)).toEqual({ weekStart: "2025-07-06", count: 1 });
    expect(counts[counts.length - 2]).toEqual({ weekStart: "2025-06-29", count: 2 });
  });

  it("returns exactly the requested number of weeks", () => {
    expect(weekCounts([], "2025-07-04", 8)).toHaveLength(8);
  });
});
