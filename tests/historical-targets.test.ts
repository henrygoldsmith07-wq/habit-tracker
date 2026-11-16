import { describe, expect, it } from "vitest";
import {
  normaliseSchedule,
  scheduleOf,
  targetChangeEffectiveDay,
  targetForWeek,
  targetOn,
  withTarget,
} from "../src/lib/targets";
import { weeklyStreak } from "../src/lib/streaks";
import { resilienceProfile } from "../src/lib/resilience";
import { adaptivePlan } from "../src/lib/adaptive";
import { addDays, startOfWeek } from "../src/lib/date";

/**
 * THE CORE PROMISE: changing a goal today must never rewrite yesterday.
 *
 * Every test here was written against the requirement, then checked to fail on
 * the previous behaviour — where a single mutable `target_per_week` column was
 * re-applied to every week in the person's history.
 */

/** Days in a week starting at `weekStart`, given as weekday offsets 0-6. */
function weekDays(weekStart: string, offsets: readonly number[]): string[] {
  return offsets.map((o) => addDays(weekStart, o));
}

/**
 * When a change made today actually lands. The edit form promises this out
 * loud, so the rule is pinned here rather than left to the UI's arithmetic.
 */
describe("when a target change takes effect", () => {
  // 2025-07-09 is a Wednesday; its Sunday-start week runs 07-06 .. 07-12.
  it("defers a mid-week change to the following week", () => {
    expect(targetChangeEffectiveDay("2025-07-09", 0)).toBe("2025-07-13");
  });

  it("applies a change made on the week's first day immediately", () => {
    expect(targetChangeEffectiveDay("2025-07-06", 0)).toBe("2025-07-06");
  });

  it("respects a later week start", () => {
    expect(targetChangeEffectiveDay("2025-07-09", 1)).toBe("2025-07-14");
    expect(targetChangeEffectiveDay("2025-07-07", 1)).toBe("2025-07-07");
  });

  it("crosses month and year boundaries", () => {
    // 2025-12-31 is a Wednesday: its week began 12-28 and the change lands on
    // the next one, in the new year. 2025-01-01 is also a Wednesday.
    expect(targetChangeEffectiveDay("2025-12-31", 0)).toBe("2026-01-04");
    expect(targetChangeEffectiveDay("2025-01-01", 0)).toBe("2025-01-05");
  });
});

describe("target schedule", () => {
  it("returns the newest version in force on a given day", () => {
    const schedule = [
      { effectiveFrom: "2025-01-01", targetPerWeek: 3 },
      { effectiveFrom: "2025-06-01", targetPerWeek: 5 },
    ];
    expect(targetOn(schedule, "2025-05-31")).toBe(3);
    expect(targetOn(schedule, "2025-06-01")).toBe(5);
    expect(targetOn(schedule, "2025-12-01")).toBe(5);
  });

  it("treats days before the habit existed as the first target, not a default", () => {
    const schedule = normaliseSchedule([{ effectiveFrom: "2025-06-01", targetPerWeek: 5 }], "2025-06-01");
    expect(targetOn(schedule, "2025-01-01")).toBe(5);
  });

  it("orders, deduplicates and clamps loose input", () => {
    const schedule = normaliseSchedule(
      [
        { effectiveFrom: "2025-06-01", targetPerWeek: 5 },
        { effectiveFrom: "2025-01-01", targetPerWeek: 3 },
        // Same day, chosen later: the later value wins.
        { effectiveFrom: "2025-06-01", targetPerWeek: 4 },
        { effectiveFrom: "garbage", targetPerWeek: 9 },
        { effectiveFrom: "2025-02-01", targetPerWeek: 99 },
      ],
      "2025-01-01",
    );
    expect(schedule).toEqual([
      { effectiveFrom: "2025-01-01", targetPerWeek: 3 },
      { effectiveFrom: "2025-02-01", targetPerWeek: 7 },
      { effectiveFrom: "2025-06-01", targetPerWeek: 4 },
    ]);
  });

  it("replaces rather than duplicates a same-day correction", () => {
    let schedule = scheduleOf(3, "2025-01-01");
    schedule = withTarget(schedule, "2025-06-01", 5);
    schedule = withTarget(schedule, "2025-06-01", 6);
    expect(schedule).toEqual([
      { effectiveFrom: "2025-01-01", targetPerWeek: 3 },
      { effectiveFrom: "2025-06-01", targetPerWeek: 6 },
    ]);
  });
});

describe("raising a target must not rewrite the weeks already kept", () => {
  // Three weeks at the original 3/week bar, then the goal rises to 5.
  const created = "2025-08-04";
  const w3 = "2025-08-24";
  const w2 = "2025-08-31";
  const w1 = "2025-09-07";
  const today = "2025-09-10"; // Wednesday

  const history = [
    ...weekDays(w3, [0, 2, 4]),
    ...weekDays(w2, [0, 2, 4]),
    ...weekDays(w1, [0, 2, 4]),
  ];
  const schedule = [
    { effectiveFrom: created, targetPerWeek: 3 },
    { effectiveFrom: w1, targetPerWeek: 5 },
  ];

  it("still scores the earlier 3/3 weeks as met", () => {
    // Two full weeks before the raise, each with exactly 3 check-ins.
    const resilience = resilienceProfile(
      schedule,
      [
        { weekStart: w3, count: 3 },
        { weekStart: w2, count: 3 },
      ],
      today,
      created,
    );
    expect(resilience.metWeeks).toBe(2);
    expect(resilience.difficultWeeks).toBe(0);
  });

  it("keeps the weekly streak running across a target raise", () => {
    const before = weeklyStreak(history, scheduleOf(3, created), today, created);
    const after = weeklyStreak(history, schedule, today, created);
    // The raise happened in the current week, so the past run is untouched.
    expect(before.best).toBeGreaterThanOrEqual(after.best);
    expect(after.best).toBeGreaterThanOrEqual(2);
  });

  it("does not retroactively mark a 3/5 week as met once the bar is 5", () => {
    const resilience = resilienceProfile(
      [
        { effectiveFrom: created, targetPerWeek: 3 },
        { effectiveFrom: w2, targetPerWeek: 5 },
      ],
      [
        { weekStart: w3, count: 3 }, // bar was 3 -> met
        { weekStart: w2, count: 3 }, // bar was 5 -> difficult, not met
      ],
      today,
      created,
    );
    expect(resilience.metWeeks).toBe(1);
    expect(resilience.difficultWeeks).toBe(1);
  });
});

describe("lowering a target must not falsely upgrade prior weeks", () => {
  const created = "2025-08-04";
  const w2 = "2025-08-31";
  const w1 = "2025-09-07";
  const today = "2025-09-10";

  it("keeps a 3-of-5 week short rather than crediting it against a 3 bar", () => {
    const resilience = resilienceProfile(
      [
        { effectiveFrom: created, targetPerWeek: 5 },
        { effectiveFrom: w1, targetPerWeek: 3 },
      ],
      [{ weekStart: w2, count: 3 }],
      today,
      created,
    );
    // The bar that week was 5. Dropping to 3 today does not make it a met week.
    expect(resilience.metWeeks).toBe(0);
    expect(resilience.difficultWeeks).toBe(1);
  });

  it("scores each week against its own bar in the adaptive view", () => {
    const plan = adaptivePlan(
      [
        { effectiveFrom: created, targetPerWeek: 5 },
        { effectiveFrom: w1, targetPerWeek: 3 },
      ],
      [...weekDays(w2, [0, 2]), ...weekDays(w1, [0])],
      today,
      created,
    );
    // Today the goal is 3, so the *current* target is the lowered one.
    expect(plan.normalTarget).toBe(3);
    // …but the recent weeks were judged against 5, not retro-fitted to 3.
    expect(plan.recentWeekTargets.every((t) => t === 5)).toBe(true);
  });
});

describe("a week is judged by the target that applied at its start", () => {
  it("uses the version in force on the week's start day", () => {
    const schedule = [
      { effectiveFrom: "2025-01-01", targetPerWeek: 3 },
      { effectiveFrom: "2025-09-04", targetPerWeek: 5 },
    ];
    expect(targetForWeek(schedule, "2025-09-03")).toBe(3);
    expect(targetForWeek(schedule, "2025-09-04")).toBe(5);
  });

  it("a change made mid-week applies from the next week, not retroactively", () => {
    const schedule = [
      { effectiveFrom: "2025-01-01", targetPerWeek: 3 },
      { effectiveFrom: "2025-09-10", targetPerWeek: 5 }, // mid-week
    ];
    // The week starting 2025-09-07 was begun at 3/week.
    expect(targetForWeek(schedule, "2025-09-07")).toBe(3);
    expect(targetForWeek(schedule, "2025-09-14")).toBe(5);
    // The adaptive read-out must agree with that week's bar, not jump to the
    // new target just because today's scalar already changed.
    const plan = adaptivePlan(schedule, [], "2025-09-10");
    expect(plan.normalTarget).toBe(3);
    expect(plan.currentWeekStart).toBe("2025-09-07");
  });
});

describe("history respects the configured week start", () => {
  const days = [...weekDays("2025-09-07", [0, 1, 2])]; // Sun, Mon, Tue

  it("groups Sunday-start weeks one way", () => {
    const sunday = startOfWeek("2025-09-09", 0);
    const monday = startOfWeek("2025-09-09", 1);
    expect(sunday).toBe("2025-09-07");
    expect(monday).toBe("2025-09-08");
  });

  it("puts the same days in different weeks when the week start changes", () => {
    // Mon/Tue belong to the week of Sep 7 on a Sunday start, but to the week
    // of Sep 8 on a Monday start.
    const byWeek = (weekStart: 0 | 1): Map<string, number> => {
      const counts = new Map<string, number>();
      for (const day of days) {
        const ws = startOfWeek(day, weekStart);
        counts.set(ws, (counts.get(ws) ?? 0) + 1);
      }
      return counts;
    };
    expect(byWeek(0).get("2025-09-07")).toBe(3);
    // On a Monday start, Sunday Sep 7 belongs to the week of Mon Sep 1.
    expect(byWeek(1).get("2025-09-07")).toBeUndefined();
    expect(byWeek(1).get("2025-09-01")).toBe(1);
    expect(byWeek(1).get("2025-09-08")).toBe(2);
  });

  it("counts the right number of days left in the week either way", () => {
    // Wednesday 2025-09-10.
    const sundayPlan = adaptivePlan(4, [], "2025-09-10", undefined, { weekStart: 0 });
    const mondayPlan = adaptivePlan(4, [], "2025-09-10", undefined, { weekStart: 1 });
    // Sun-start: Wed is the 4th day, so 4 remain including today.
    expect(sundayPlan.daysLeftInWeek).toBe(4);
    // Mon-start: Wed is the 3rd day, so 5 remain including today.
    expect(mondayPlan.daysLeftInWeek).toBe(5);

    // Monday differs by a full day at the boundary.
    const mondayDay = adaptivePlan(4, [], "2025-09-08", undefined, { weekStart: 0 });
    const mondayDayAlt = adaptivePlan(4, [], "2025-09-08", undefined, { weekStart: 1 });
    expect(mondayDay.daysLeftInWeek).toBe(6);
    expect(mondayDayAlt.daysLeftInWeek).toBe(7);
  });
});