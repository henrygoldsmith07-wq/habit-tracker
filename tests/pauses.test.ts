import { describe, expect, it } from "vitest";
import { isPaused, isPausedWeek, normalisePauses } from "../src/lib/pauses";
import { resilienceProfile } from "../src/lib/resilience";
import { adaptivePlan } from "../src/lib/adaptive";
import { addDays } from "../src/lib/date";

/**
 * An archived habit is one a person deliberately set aside. Those weeks are not
 * failures and must not be scored as zeros — otherwise a six-week break
 * produces a six-week "failure gap" the person never experienced, a comeback
 * they never had to make, and an adaptive floor drawn from weeks they were not
 * even trying.
 */

const week = (start: string, count: number) => ({ weekStart: start, count });

describe("pause intervals", () => {
  it("treats an open pause as running to the end of time", () => {
    const pauses = normalisePauses([{ startDay: "2025-09-01", endDay: null }]);
    expect(isPaused(pauses, "2025-09-01")).toBe(true);
    expect(isPaused(pauses, "2030-01-01")).toBe(true);
    expect(isPaused(pauses, "2025-08-31")).toBe(false);
  });

  it("treats a closed pause as inclusive of both ends", () => {
    const pauses = normalisePauses([{ startDay: "2025-09-01", endDay: "2025-09-10" }]);
    expect(isPaused(pauses, "2025-09-01")).toBe(true);
    expect(isPaused(pauses, "2025-09-10")).toBe(true);
    expect(isPaused(pauses, "2025-09-11")).toBe(false);
  });

  it("excludes a week only when most of it was paused", () => {
    const weekStart = "2025-09-07"; // Sunday
    const weekEnd = addDays(weekStart, 6);
    // Paused from Thursday: four days still active, so the week is a real week.
    expect(isPausedWeek(normalisePauses([{ startDay: "2025-09-11", endDay: "2025-09-14" }]), weekStart, weekEnd)).toBe(
      false,
    );
    // Paused from Monday: only Sunday left, so the week is excluded entirely.
    expect(isPausedWeek(normalisePauses([{ startDay: "2025-09-08", endDay: "2025-09-14" }]), weekStart, weekEnd)).toBe(
      true,
    );
  });

  it("drops malformed intervals instead of trusting them", () => {
    const pauses = normalisePauses([
      { startDay: "not-a-day", endDay: null },
      { startDay: "2025-09-10", endDay: "2025-09-01" },
    ] as never);
    expect(pauses).toEqual([]);
  });
});

describe("an intentional break is not a failure", () => {
  const today = "2025-11-05"; // Wednesday
  const created = "2025-06-01";

  it("does not turn eight paused weeks into an eight-week failure gap", () => {
    // Eight weeks of archiving, sandwiched between two healthy stretches.
    const pauses = [{ startDay: "2025-08-04", endDay: "2025-09-28" }];
    const profile = resilienceProfile(
      3,
      [
        week("2025-07-06", 3),
        week("2025-07-13", 3),
        week("2025-07-20", 3),
        week("2025-07-27", 3),
        // The eight paused weeks follow, all empty.
        week("2025-08-03", 0),
        week("2025-08-10", 0),
        week("2025-08-17", 0),
        week("2025-08-24", 0),
        week("2025-08-31", 0),
        week("2025-09-07", 0),
        week("2025-09-14", 0),
        week("2025-09-21", 0),
        // Back after the break.
        week("2025-09-28", 3),
        week("2025-10-05", 3),
        week("2025-10-12", 3),
        week("2025-10-19", 3),
        week("2025-10-26", 3),
      ],
      today,
      created,
      pauses,
    );

    // Without pause-awareness the longest gap would be 8.
    expect(profile.longestGap).toBe(0);
    expect(profile.longestAliveRun).toBe(profile.observedWeeks);
    expect(profile.survivedWeeks).toBe(profile.observedWeeks);
    // No comeback is owed for weeks the person was not expected to show up.
    expect(profile.returnableMissWeeks).toBe(0);
    expect(profile.pausedWeeks).toBeGreaterThan(0);
  });

  it("keeps counting genuine gaps that happen to sit beside a pause", () => {
    const pauses = [{ startDay: "2025-08-04", endDay: "2025-08-10" }]; // one week only
    const profile = resilienceProfile(
      3,
      [
        week("2025-07-06", 3),
        week("2025-07-13", 3),
        week("2025-07-20", 3),
        week("2025-07-27", 3),
        week("2025-08-03", 0), // paused
        week("2025-08-10", 0), // real miss
        week("2025-08-17", 0), // real miss
        week("2025-08-24", 0), // real miss
        week("2025-08-31", 3),
      ],
      today,
      created,
      pauses,
    );
    expect(profile.longestGap).toBe(3);
    expect(profile.survivalRate).toBeLessThan(1);
  });

  it("does not draw a recovery floor from weeks spent paused", () => {
    // Two weeks kept at 3, then a long pause, then this week empty.
    // Without pause-awareness the floor would be recovered from the pause weeks.
    const pauses = [{ startDay: "2025-09-01", endDay: "2025-10-31" }];
    const plan = adaptivePlan(
      4,
      [],
      today,
      created,
      { pauses },
    );
    // Nothing kept in the visible window, so the goal stands untouched rather
    // than being lowered off the back of a break.
    expect(plan.normalTarget).toBe(4);
    expect(plan.state).toBe("steady");
  });

  it("an archived habit's history stays readable and unpunished", () => {
    const pauses = [{ startDay: "2025-08-04", endDay: "2025-09-28" }];
    const profile = resilienceProfile(
      3,
      [week("2025-07-06", 3), week("2025-07-13", 2), week("2025-08-03", 0)],
      "2025-10-03",
      created,
      pauses,
    );
    expect(profile.observedWeeks).toBe(2);
    expect(profile.longestAliveRun).toBe(2);
    expect(profile.longestGap).toBe(0);
  });

  it("reports how many weeks were left out, so the UI can say so out loud", () => {
    // The detail view states "N paused weeks left out of these numbers". If
    // that number is wrong the app quietly misreports its own arithmetic.
    const profile = resilienceProfile(
      3,
      [
        week("2025-07-06", 3),
        week("2025-07-13", 3),
        week("2025-07-20", 3),
        // The three weeks the pause covers, empty as the week ledger reports them.
        week("2025-07-27", 0),
        week("2025-08-03", 0),
        week("2025-08-10", 0),
      ],
      today,
      created,
      [{ startDay: "2025-07-27", endDay: "2025-08-17" }],
    );
    expect(profile.pausedWeeks).toBe(3);
    expect(profile.observedWeeks).toBe(3);
  });

  it("counts no paused weeks when there are none", () => {
    const profile = resilienceProfile(3, [week("2025-07-06", 3), week("2025-07-13", 3)], today, created);
    expect(profile.pausedWeeks).toBe(0);
  });
});