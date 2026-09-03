import { describe, expect, it } from "vitest";
import { MAX_ACTIVE_HABITS, RESILIENCE_MIN_WEEKS, floorLine } from "../src/lib/limits";
import { shouldShowEveningNudge } from "../src/lib/nudge";

describe("HabitJob product rules", () => {
  it("caps active habits at five", () => {
    expect(MAX_ACTIVE_HABITS).toBe(5);
  });

  it("explains a difficult week in one line with the goal intact", () => {
    expect(floorLine(2, 4)).toBe("this week 2 is enough; the goal stays 4");
  });

  it("hides the resilience ledger until week four", () => {
    expect(RESILIENCE_MIN_WEEKS).toBe(4);
  });

  it("shows the evening line only when opted in, after 6pm, with work undone", () => {
    expect(shouldShowEveningNudge(true, 19, 2)).toBe(true);
    expect(shouldShowEveningNudge(false, 19, 2)).toBe(false);
    expect(shouldShowEveningNudge(true, 12, 2)).toBe(false);
    expect(shouldShowEveningNudge(true, 19, 0)).toBe(false);
  });
});
