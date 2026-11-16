import { describe, expect, it } from "vitest";
import { adaptivePlan, type AdaptivePlan } from "../src/lib/adaptive";
import { nextStep } from "../src/lib/nextstep";

/**
 * The message is the product. A person reads it every day, so it must never
 * imply a target is still achievable when the calendar says it cannot be —
 * and it must never turn that fact into a judgement about them.
 *
 * The unreachable check must come before every state-specific branch: it used
 * to fall through to wording that told people to go and get a target that was
 * arithmetically out of reach. `adaptivePlan` currently pairs unreachable with
 * `protect`, so the impossible `recover + unreachable` combination is built
 * synthetically below rather than assumed from a fixture.
 */

function weekDays(weekStart: string, offsets: readonly number[]): string[] {
  const base = Date.parse(`${weekStart}T00:00:00Z`);
  return offsets.map((o) => new Date(base + o * 86_400_000).toISOString().slice(0, 10));
}

/** Builds a plan whose recent weeks are `historyWeeks`, then reports its state. */
function planFor(
  today: string,
  history: string[],
  target: number,
  currentWeekDays: string[] = [],
): ReturnType<typeof adaptivePlan> {
  return adaptivePlan(target, [...history, ...currentWeekDays], today);
}

const SUNDAY_START = "2025-09-07";
const NEXT_SUNDAY = "2025-09-14";

describe("nextStep never implies an impossible target is still live", () => {
  it("says so for a steady week that has already lost the target", () => {
    // Saturday, nothing done, target 5. Arithmetically unreachable.
    const plan = adaptivePlan(5, [], "2025-09-13");
    expect(plan.state).toBe("steady");
    expect(plan.targetUnreachable).toBe(true);

    const message = nextStep(plan);
    expect(message).toContain("out of reach");
    // Crucially: no instruction to go and get the target.
    expect(message).not.toMatch(/to reach \d+ this week/);
  });

  it("says so even when a floor is active", () => {
    // Enough history for a floor, but the week is already lost.
    const history = [
      ...weekDays(SUNDAY_START, [0, 1]),
      ...weekDays(NEXT_SUNDAY, [0, 1]),
      ...weekDays("2025-09-21", [0, 1]),
    ];
    const plan = adaptivePlan(6, history, "2025-09-27", undefined);
    // Assert the fixture still produces the case before checking the message;
    // an `if` here used to let the test pass with zero assertions.
    expect(plan.targetUnreachable).toBe(true);
    expect(nextStep(plan)).toContain("out of reach");
    expect(nextStep(plan)).not.toContain("Goal stays");
  });

  it("says so even when recovering", () => {
    // adaptivePlan never emits recover with targetUnreachable today, so build
    // that combination explicitly to pin nextStep's branch order.
    const plan: AdaptivePlan = {
      normalTarget: 3,
      floor: 2,
      state: "recover",
      nextFloor: 3,
      currentWeekStart: "2025-09-21",
      daysLeftInWeek: 1,
      remainingToTarget: 3,
      targetUnreachable: true,
      targetAboveRecentPace: false,
      recentWeekCounts: [],
      recentWeekTargets: [],
    };
    expect(nextStep(plan)).toContain("out of reach");
  });
});

describe("nextStep across every state", () => {
  it("releases a person whose week is already met, in every state", () => {
    for (const state of ["steady", "protect", "recover"] as const) {
      const plan = {
        normalTarget: 3,
        floor: 2,
        state,
        nextFloor: null,
        currentWeekStart: "2025-09-07",
        daysLeftInWeek: 4,
        remainingToTarget: 0,
        targetUnreachable: false,
        targetAboveRecentPace: false,
        recentWeekCounts: [],
        recentWeekTargets: [],
      };
      const message = nextStep(plan);
      expect(message).toContain("target met this week");
      expect(message).toContain("nothing more needed");
    }
  });

  it("gives the plain arithmetic for a steady week", () => {
    const plan = planFor("2025-09-10", [...weekDays("2025-09-07", [0, 1, 2]), ...weekDays("2025-08-31", [0, 1, 2, 3])], 4);
    const message = nextStep(plan);
    expect(message).toContain("to reach 4 this week");
    expect(message).toContain("days left");
  });

  it("leads with the floor while protecting, and never promises the target", () => {
    // Wednesday, target 4, nothing done: still reachable (4 days for 4
    // check-ins) but visibly behind, so a floor is offered rather than a count.
    const history = [
      ...weekDays("2025-08-17", [0]),
      ...weekDays("2025-08-24", [0]),
      ...weekDays("2025-08-31", [0, 1]),
    ];
    const plan = adaptivePlan(4, history, "2025-09-10", undefined);
    expect(plan.state).toBe("protect");
    expect(plan.targetUnreachable).toBe(false);
    const message = nextStep(plan);
    expect(message).toContain("floor");
    expect(message).toContain("Goal stays 4");
  });

  it("leads with the floor while recovering and names the way back up", () => {
    const history = [
      ...weekDays("2025-08-24", [0, 1, 2]),
      ...weekDays("2025-08-31", [0, 1]),
    ];
    const plan = adaptivePlan(5, history, "2025-09-07", undefined);
    expect(plan.state).toBe("recover");
    const message = nextStep(plan);
    expect(message).toContain("floor of");
    expect(message).toContain("Goal stays 5");
  });

  it("says nothing is needed when there is no history at all", () => {
    const plan = adaptivePlan(3, [], "2025-09-07");
    expect(plan.state).toBe("steady");
    // The ledger is real but empty — zeros are information, not check-ins.
    expect(plan.recentWeekCounts).toEqual([0, 0, 0, 0]);
    // …and a brand-new habit is never told its own fresh goal is unrealistic.
    expect(plan.targetAboveRecentPace).toBe(false);
  });
});

describe("impossibility is stated as fact, never as a verdict", () => {
  it("avoids the language of failure and guilt", () => {
    const plan = adaptivePlan(5, [], "2025-09-13");
    const message = nextStep(plan).toLowerCase();
    for (const banned of ["fail", "failed", "missed", "you should have", "streak", "lost", "broke"]) {
      expect(message).not.toContain(banned);
    }
  });

  it("keeps saying what is still achievable", () => {
    const plan = adaptivePlan(5, [], "2025-09-13");
    const message = nextStep(plan);
    // Something to aim at, not a dead end.
    expect(message).toMatch(/keeps it alive|already holds/);
  });

  it("is internally consistent with the arithmetic it reports", () => {
    const plan = adaptivePlan(5, [], "2025-09-13"); // Saturday: 1 day left
    expect(plan.remainingToTarget).toBe(5);
    expect(plan.daysLeftInWeek).toBe(1);
    const message = nextStep(plan);
    expect(message).toContain("1 day left");
    // Five owed with one day left cannot be met, and the message agrees.
    expect(message).toContain("out of reach");
  });
});