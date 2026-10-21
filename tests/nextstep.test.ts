import { describe, expect, it } from "vitest";
import { adaptivePlan } from "../src/lib/adaptive";
import { addDays } from "../src/lib/date";
import { nextStep, targetPaceNote } from "../src/lib/nextstep";

const days = (weekStart: string, offsets: readonly number[]): string[] => offsets.map((offset) => addDays(weekStart, offset));

describe("nextStep", () => {
  it("releases a person whose weekly target is already met", () => {
    // Four solid weeks, then all four target check-ins done by Wednesday.
    const history = [
      ...days("2025-08-10", [1, 3, 5, 6]),
      ...days("2025-08-17", [1, 3, 5, 6]),
      ...days("2025-08-24", [1, 3, 5, 6]),
      ...days("2025-08-31", [1, 2, 3, 4]),
    ];
    const plan = adaptivePlan(4, history, "2025-09-03");

    expect(plan.remainingToTarget).toBe(0);
    expect(nextStep(plan)).toBe("target met this week — nothing more needed until the week ends.");
  });

  it("counts down the steady week without pressure", () => {
    const history = [
      ...days("2025-08-10", [1, 3, 5, 6]),
      ...days("2025-08-17", [1, 3, 5, 6]),
      ...days("2025-08-24", [1, 3, 5, 6]),
      ...days("2025-08-31", [1, 2]),
    ];
    const plan = adaptivePlan(4, history, "2025-09-03"); // Wednesday, 2 of 4

    expect(nextStep(plan)).toBe("2 check-ins to reach 4 this week — 4 days left.");
  });

  it("says plainly when the target can no longer be reached", () => {
    const history = [
      ...days("2025-08-03", [1, 2, 3, 4, 5]),
      ...days("2025-08-10", [1, 2, 3, 4]),
      ...days("2025-08-17", [1, 2, 3]),
      ...days("2025-08-24", [1, 2, 3, 4, 5]),
    ];
    const plan = adaptivePlan(6, history, "2025-09-06"); // Saturday, nothing done

    expect(plan.targetUnreachable).toBe(true);
    expect(nextStep(plan)).toContain("out of reach for this week");
  });

  it("leads with the floor while a floor is active", () => {
    const history = [
      ...days("2025-06-29", [1, 3, 5, 6]),
      ...days("2025-07-06", [1, 3, 5, 6]),
      ...days("2025-07-13", [1, 3, 5, 6]),
      ...days("2025-07-20", [1, 3, 5, 6]),
    ];
    const plan = adaptivePlan(4, history, "2025-07-30"); // Wednesday, nothing yet

    expect(plan.state).toBe("protect");
    expect(nextStep(plan)).toBe("2 more hits the floor of 2 (4 days left). Goal stays 4.");
  });

  it("shows the recovery path without hiding the goal", () => {
    const history = [
      ...days("2025-06-29", [1, 3, 5, 6]),
      ...days("2025-07-06", [1, 3, 5, 6]),
      ...days("2025-07-13", [1, 3]),
    ];
    const plan = adaptivePlan(4, history, "2025-07-20"); // Sunday, rebuilding

    expect(plan.state).toBe("recover");
    const line = nextStep(plan);
    expect(line).toContain("floor of 3");
    expect(line).toContain("Goal stays 4");
  });

  it("uses the singular for a single check-in and a single day", () => {
    // Steady week, one check-in still owed on a Wednesday (4 days left).
    const history = [
      ...days("2025-08-10", [1, 3, 5, 6]),
      ...days("2025-08-17", [1, 3, 5, 6]),
      ...days("2025-08-24", [1, 3, 5, 6]),
      ...days("2025-08-31", [1, 2, 3]),
    ];
    const plan = adaptivePlan(4, history, "2025-09-03"); // Wednesday, 3 of 4

    expect(plan.remainingToTarget).toBe(1);
    expect(nextStep(plan)).toBe("1 check-in to reach 4 this week — 4 days left.");
  });
});

describe("targetPaceNote", () => {
  it("stays quiet when recent weeks reached the target", () => {
    const history = [
      ...days("2025-08-17", [1, 3, 5, 6]),
      ...days("2025-08-24", [1, 3, 5, 6]),
      ...days("2025-08-31", [1, 3, 5, 6]),
    ];

    expect(targetPaceNote(adaptivePlan(4, history, "2025-09-01"))).toBeNull();
  });

  it("names the sustainable pace when the target has sat above it", () => {
    const history = [
      ...days("2025-08-03", [1, 3]),
      ...days("2025-08-10", [1, 3]),
      ...days("2025-08-17", [1, 3]),
      ...days("2025-08-24", [1, 3]),
    ];
    const plan = adaptivePlan(4, history, "2025-09-01");
    const note = targetPaceNote(plan);

    expect(note).not.toBeNull();
    expect(note).toContain("landed around 2");
    expect(note).toContain("4 is still the goal");
    expect(note).toContain("Manage");
  });
});