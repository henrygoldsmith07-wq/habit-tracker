import { describe, expect, it } from "vitest";
import { adaptivePlan } from "../src/lib/adaptive";
import { addDays } from "../src/lib/date";
import { resilienceProfile } from "../src/lib/resilience";
import { bestStreak, completionRate, currentStreak, weekCounts } from "../src/lib/streaks";

const week = (weekStart: string, count: number) => ({ weekStart, count });

/** Day offsets (0=Sun..6=Sat) used to place check-ins inside a week. */
const days = (weekStart: string, offsets: readonly number[]): string[] =>
  offsets.map((offset) => addDays(weekStart, offset));

describe("adaptivePlan", () => {
  it("keeps the normal target when the recent pattern is steady", () => {
    // Four solid 4/week weeks (Mon/Wed/Fri/Sat), then two check-ins by Wednesday.
    const history = [
      ...days("2025-06-29", [1, 3, 5, 6]),
      ...days("2025-07-06", [1, 3, 5, 6]),
      ...days("2025-07-13", [1, 3, 5, 6]),
      ...days("2025-07-20", [1, 3, 5, 6]),
      ...days("2025-07-27", [1, 3]),
    ];

    const plan = adaptivePlan(4, history, "2025-07-30");

    expect(plan).toMatchObject({ floor: 4, state: "steady", nextFloor: null, targetUnreachable: false });
  });

  it("protects a habit when the current week falls behind its recent pace", () => {
    const history = [
      ...days("2025-06-29", [1, 3, 5, 6]),
      ...days("2025-07-06", [1, 3, 5, 6]),
      ...days("2025-07-13", [1, 3, 5, 6]),
      ...days("2025-07-20", [1, 3, 5, 6]),
    ];

    const plan = adaptivePlan(4, history, "2025-07-30");

    expect(plan).toMatchObject({ floor: 2, state: "protect", nextFloor: 3 });
  });

  it("steps back up after a difficult week", () => {
    const rebuilding = adaptivePlan(
      4,
      [...days("2025-06-29", [1, 3, 5, 6]), ...days("2025-07-06", [1, 3, 5, 6]), ...days("2025-07-13", [1, 3])],
      "2025-07-20",
    );
    const normalising = adaptivePlan(
      4,
      [
        ...days("2025-06-29", [1, 3, 5, 6]),
        ...days("2025-07-06", [1, 3, 5, 6]),
        ...days("2025-07-13", [1, 3]),
        ...days("2025-07-20", [1, 3, 5]),
      ],
      "2025-07-27",
    );

    expect(rebuilding).toMatchObject({ floor: 3, state: "recover", nextFloor: 4 });
    expect(normalising).toMatchObject({ floor: 4, state: "steady", nextFloor: null });
  });

  it("does not call a brand-new week difficult before there is enough evidence", () => {
    // Brand-new habit, a couple of days old. The weeks before it are empty
    // placeholders, not history, so the goal must survive untouched.
    const plan = adaptivePlan(4, ["2025-07-28"], "2025-07-30"); // Wednesday of the habit's first week

    expect(plan).toMatchObject({ floor: 4, state: "steady", nextFloor: null });
    expect(plan.recentWeekCounts.every((count) => count === 0)).toBe(true);
  });

  it("does not lower a habit that has never kept a single week", () => {
    // Four empty weeks and a fresh start this week: still no basis for a floor.
    const plan = adaptivePlan(4, ["2025-09-02"], "2025-09-03"); // Wednesday

    expect(plan).toMatchObject({ floor: 4, state: "steady" });
  });

  it("does not lower a once-per-week habit below its target", () => {
    const plan = adaptivePlan(1, [...days("2025-07-13", [0]), ...days("2025-07-20", [0])], "2025-07-23");

    expect(plan).toMatchObject({ floor: 1, state: "steady" });
  });

  it("never sets a floor the remaining days cannot reach", () => {
    // A healthy 6/week habit that has dipped: 5, 4, 3, 5. Saturday of a new
    // week with nothing logged: one day left, six still owed.
    const history = [
      ...days("2025-08-03", [1, 2, 3, 4, 5]),
      ...days("2025-08-10", [1, 2, 3, 4]),
      ...days("2025-08-17", [1, 2, 3]),
      ...days("2025-08-24", [1, 2, 3, 4, 5]),
    ];

    const plan = adaptivePlan(6, history, "2025-09-06"); // Saturday

    // Only today is left, so the floor cannot ask for more than one more.
    expect(plan.daysLeftInWeek).toBe(1);
    expect(plan.targetUnreachable).toBe(true);
    expect(plan.floor).toBeLessThanOrEqual(1);
    // And the floor is genuinely achievable in what remains.
    expect(plan.floor).toBeLessThanOrEqual(plan.daysLeftInWeek);
  });

  it("does not call a back-loaded rhythm a difficult week", () => {
    // Saturday + Sunday, four weeks running. Tuesday of a new week: on pace.
    const history = [
      ...days("2025-08-10", [0, 6]),
      ...days("2025-08-17", [0, 6]),
      ...days("2025-08-24", [0, 6]),
      ...days("2025-08-31", [0, 6]),
    ];

    const plan = adaptivePlan(2, history, "2025-09-02");

    expect(plan).toMatchObject({ state: "steady", targetUnreachable: false });
  });

  it("measures pace against each past week's own day-of-week shape", () => {
    // Thursday/Saturday/Sunday habit, four weeks running, target 4. By Tuesday
    // this person has done one session. Under a straight-line estimate the
    // target for "by now" would still be the full 4, so one check-in reads as
    // badly behind pace and the week gets a lowered floor. Judging each past
    // week at its own day-of-week instead, one session by Tuesday is exactly
    // on plan.
    //
    // These two assertions were verified to differ from a build that derives
    // the cutoff from the current week: that build returns protect/floor 1 here.
    const history = [
      ...days("2025-08-10", [0, 4, 5, 6]),
      ...days("2025-08-17", [0, 4, 5, 6]),
      ...days("2025-08-24", [0, 4, 5, 6]),
      ...days("2025-08-31", [1]),
    ];

    const plan = adaptivePlan(4, history, "2025-09-02"); // Tuesday, 1 done

    expect(plan.remainingToTarget).toBe(3);
    expect(plan).toMatchObject({ state: "steady", targetUnreachable: false });
  });

  it("still lowers the floor for a genuinely tight back-loaded week", () => {
    // Same rhythm and target, but nothing logged by Wednesday: the week really
    // is behind, and the rhythm-aware estimate must not whitewash that.
    const history = [
      ...days("2025-08-10", [0, 4, 5, 6]),
      ...days("2025-08-17", [0, 4, 5, 6]),
      ...days("2025-08-24", [0, 4, 5, 6]),
    ];

    const plan = adaptivePlan(4, history, "2025-09-03"); // Wednesday, 0 done

    expect(plan.remainingToTarget).toBe(4);
    expect(plan).toMatchObject({ state: "protect", targetUnreachable: false });
  });

  it("flags a target that has sat above recent pace for weeks", () => {
    // Six weeks sustained at 2/week against a 4/week target.
    const history = [
      ...days("2025-07-27", [1, 3]),
      ...days("2025-08-03", [1, 3]),
      ...days("2025-08-10", [1, 3]),
      ...days("2025-08-17", [1, 3]),
      ...days("2025-08-24", [1, 3]),
      ...days("2025-08-31", [1, 3]),
    ];

    const plan = adaptivePlan(4, history, "2025-09-01");

    expect(plan.targetAboveRecentPace).toBe(true);
    // The target itself is never rewritten for them.
    expect(plan.normalTarget).toBe(4);
  });

  it("does not flag a target when recent weeks reached it", () => {
    const history = [
      ...days("2025-08-17", [1, 3, 5, 6]),
      ...days("2025-08-24", [1, 3, 5, 6]),
      ...days("2025-08-31", [1, 3, 5, 6]),
    ];

    expect(adaptivePlan(4, history, "2025-09-01").targetAboveRecentPace).toBe(false);
  });

  it("reports what is still owed and how many days remain", () => {
    const history = [
      ...days("2025-08-17", [1, 3, 5, 6]),
      ...days("2025-08-24", [1, 3, 5, 6]),
      ...days("2025-08-31", [1, 3]),
      ...days("2025-09-07", [1, 3]),
    ];

    const plan = adaptivePlan(4, history, "2025-09-10"); // Wednesday

    expect(plan.daysLeftInWeek).toBe(4);
    expect(plan.remainingToTarget).toBe(2);
    // The four completed weeks the judgement actually reads, oldest first.
    expect(plan.recentWeekCounts.slice(-3)).toEqual([4, 4, 2]);
  });
});

describe("resilienceProfile", () => {
  it("counts any check-in as a survived week without hiding the normal target", () => {
    const profile = resilienceProfile(
      4,
      [week("2025-06-29", 4), week("2025-07-06", 2), week("2025-07-13", 0), week("2025-07-20", 4), week("2025-07-27", 1)],
      "2025-07-30",
    );

    expect(profile).toMatchObject({ observedWeeks: 4, survivedWeeks: 3, metWeeks: 2, difficultWeeks: 1, survivalRate: 0.75 });
  });

  it("ignores the current week and weeks before the habit was created", () => {
    const profile = resilienceProfile(
      3,
      [week("2025-06-29", 3), week("2025-07-06", 3), week("2025-07-13", 1), week("2025-07-20", 2), week("2025-07-27", 1)],
      "2025-07-30",
      "2025-07-07",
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
      longestAliveRun: 0,
      longestGap: 0,
      pausedWeeks: 0,
      returnedAfterMissWeeks: 0,
      returnableMissWeeks: 0,
    });
  });

  it("measures the longest alive run and longest gap", () => {
    const profile = resilienceProfile(
      4,
      [
        week("2025-07-06", 4),
        week("2025-07-13", 2),
        week("2025-07-20", 3),
        week("2025-07-27", 0),
        week("2025-08-03", 0),
        week("2025-08-10", 1),
        week("2025-08-17", 0),
      ],
      "2025-08-20",
    );

    expect(profile.longestAliveRun).toBe(3); // 07-06, 07-13, 07-20
    expect(profile.longestGap).toBe(2); // 07-27, 08-03
  });

  it("keeps the rolling ledger chronological when week aggregates arrive out of order", () => {
    const profile = resilienceProfile(
      4,
      [
        week("2025-07-06", 0),
        week("2025-07-13", 3),
        week("2025-07-27", 0),
        week("2025-08-03", 1),
        week("2025-08-10", 1),
        week("2025-08-17", 1),
        week("2025-08-24", 0),
        week("2025-08-31", 2),
        // This row arrives last but belongs in the middle of the eight-week window.
        week("2025-07-20", 0),
      ],
      "2025-09-07",
    );

    expect(profile).toMatchObject({
      observedWeeks: 8,
      longestAliveRun: 3,
      longestGap: 2,
      returnableMissWeeks: 3,
      returnedAfterMissWeeks: 2,
    });
  });

  it("credits a week for coming back after an empty one", () => {
    const profile = resilienceProfile(
      4,
      [
        week("2025-07-06", 4),
        week("2025-07-13", 0), // missed, returns
        week("2025-07-20", 2), // came back
        week("2025-07-27", 0), // missed, returns
        week("2025-08-03", 1), // came back
        week("2025-08-10", 0), // missed, then empty again — no return
        week("2025-08-17", 0),
      ],
      "2025-08-24",
    );

    expect(profile.returnableMissWeeks).toBe(3);
    expect(profile.returnedAfterMissWeeks).toBe(2);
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
