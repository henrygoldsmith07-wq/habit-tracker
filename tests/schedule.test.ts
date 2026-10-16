import { describe, expect, it } from "vitest";
import {
  DEFAULT_SCHEDULE,
  describeRhythm,
  hasPlannedDays,
  normaliseSchedule,
  plannedDaysInWeek,
  weeklyTargetFor,
  type HabitSchedule,
} from "../src/lib/schedule";

/**
 * Scheduling expressiveness must be pure *rhythm*: a way of saying when a
 * habit is expected to happen, without ever touching what counts as success.
 *
 * The cases named in the brief are the contract: Read 3x/wk, Read 20min
 * 3x/wk, Gym Mon/Wed/Fri, and Language 15min any 4 days/wk.
 */
const schedule = (over: Partial<HabitSchedule> = {}): HabitSchedule =>
  normaliseSchedule({ ...DEFAULT_SCHEDULE, ...over });

// A Sunday-start week of 2025-09-07. Mon/Wed/Fri = offsets 1, 3, 5.
const WEEK = "2025-09-07";
const monday = "2025-09-08";
const wednesday = "2025-09-10";
const friday = "2025-09-12";

describe("normaliseSchedule", () => {
  it("keeps a plain weekly habit exactly as it is", () => {
    expect(schedule({ kind: "weekly", targetPerWeek: 3 } as never)).toEqual({
      kind: "weekly",
      days: [],
      intervalDays: null,
      durationMinutes: null,
      targetQuantity: null,
      unitLabel: null,
      preferredTime: null,
    });
  });

  it("drops a weekday outside 0-6 rather than trusting it", () => {
    const s = schedule({ kind: "specific_days", days: [1, 9, -3, 3] });
    expect(s.days).toEqual([1, 3]);
  });

  it("de-duplicates and sorts weekdays", () => {
    expect(schedule({ kind: "specific_days", days: [5, 1, 5, 3] }).days).toEqual([1, 3, 5]);
  });

  it("degrades to weekly when named days are missing, so the app never claims a schedule it lacks", () => {
    const s = normaliseSchedule({ kind: "specific_days", days: [] });
    expect(s.kind).toBe("weekly");
    expect(s.days).toEqual([]);
  });

  it("degrades to weekly when the interval is impossible", () => {
    for (const bad of [0, -3, 1.5, 999, null, "often"]) {
      expect(normaliseSchedule({ kind: "interval", intervalDays: bad }).kind, String(bad)).toBe("weekly");
    }
  });

  it("falls back to weekly for an unknown kind from an old or hand-edited file", () => {
    expect(normaliseSchedule({ kind: "hourly" }).kind).toBe("weekly");
    expect(normaliseSchedule("nonsense").kind).toBe("weekly");
    expect(normaliseSchedule(undefined).kind).toBe("weekly");
  });

  it("forgets named days when switching back to a flexible habit", () => {
    // Otherwise stale days resurface the moment someone edits again.
    const s = normaliseSchedule({ kind: "weekly", days: [1, 3, 5] });
    expect(s.days).toEqual([]);
  });

  it("drops an absurd duration or quantity rather than clamping it", () => {
    // A 9,999-minute habit is a bad number, not a 24-hour one. Losing the
    // hint is harmless; a plausible-looking wrong value would be believed.
    const s = schedule({ durationMinutes: 9_999, targetQuantity: 1e9 });
    expect(s.durationMinutes).toBeNull();
    expect(s.targetQuantity).toBeNull();
    expect(schedule({ durationMinutes: 0 }).durationMinutes).toBeNull();
    expect(schedule({ targetQuantity: 0.5 }).targetQuantity).toBeNull();
  });

  it("keeps a real duration and quantity", () => {
    const s = schedule({ durationMinutes: 20, targetQuantity: 3, unitLabel: "glasses" });
    expect(s.durationMinutes).toBe(20);
    expect(s.targetQuantity).toBe(3);
    expect(s.unitLabel).toBe("glasses");
  });

  it("keeps a unit label short and trimmed", () => {
    expect(schedule({ unitLabel: "  glasses  " }).unitLabel).toBe("glasses");
    expect(schedule({ unitLabel: "x".repeat(80) }).unitLabel).toHaveLength(24);
    expect(schedule({ unitLabel: "   " }).unitLabel).toBeNull();
  });
});

describe("the four habits the brief names", () => {
  it("Read 3x/wk is a plain weekly habit with no planned days", () => {
    const s = schedule({ kind: "weekly" });
    expect(weeklyTargetFor(s)).toBeNull();
    expect(hasPlannedDays(s)).toBe(false);
    expect(plannedDaysInWeek(s, WEEK, monday)).toEqual([]);
  });

  it("Read 20min 3x/wk is weekly with a duration, and the duration is not the bar", () => {
    const s = schedule({ kind: "weekly", durationMinutes: 20 });
    expect(s.durationMinutes).toBe(20);
    // The bar is the weekly count, never the minutes.
    expect(weeklyTargetFor(s)).toBeNull();
    expect(hasPlannedDays(s)).toBe(false);
  });

  it("Gym Mon/Wed/Fri names three days and implies a three-day bar", () => {
    const s = schedule({ kind: "specific_days", days: [1, 3, 5] });
    expect(weeklyTargetFor(s)).toBe(3);
    expect(hasPlannedDays(s)).toBe(true);
    expect(plannedDaysInWeek(s, WEEK, monday)).toEqual([monday, wednesday, friday]);
  });

  it("Language 15min any 4 days/wk is weekly, and any day really does count", () => {
    const s = schedule({ kind: "weekly", durationMinutes: 15 });
    expect(weeklyTargetFor(s)).toBeNull();
    expect(plannedDaysInWeek(s, WEEK, monday)).toEqual([]);
    expect(s.durationMinutes).toBe(15);
  });
});

describe("planned days in a week", () => {
  it("places single days on the right weekday of the right week", () => {
    const s = schedule({ kind: "specific_days", days: [0] });
    expect(plannedDaysInWeek(s, WEEK, monday)).toEqual(["2025-09-07"]);
  });

  it("crosses a week boundary without drift", () => {
    const s = schedule({ kind: "specific_days", days: [6] });
    expect(plannedDaysInWeek(s, "2025-09-11", monday)).toEqual(["2025-09-13"]);
  });

  it("returns nothing before the habit existed, for an interval anchored later", () => {
    const s = schedule({ kind: "interval", intervalDays: 3 });
    // Anchored on the Friday of the week: Mon-Thu of that week are behind it.
    expect(plannedDaysInWeek(s, WEEK, friday)).toEqual([friday]);
  });

  it("spaces an interval from its anchor, not from the week boundary", () => {
    const everyOther = schedule({ kind: "interval", intervalDays: 2 });
    // Anchored Sunday the 7th: 7th, 9th, 11th, 13th.
    expect(plannedDaysInWeek(everyOther, WEEK, "2025-09-07")).toEqual([
      "2025-09-07",
      "2025-09-09",
      "2025-09-11",
      "2025-09-13",
    ]);
  });

  it("implies a plausible weekly bar for an interval", () => {
    expect(weeklyTargetFor(schedule({ kind: "interval", intervalDays: 1 }))).toBe(7);
    expect(weeklyTargetFor(schedule({ kind: "interval", intervalDays: 2 }))).toBe(4);
    expect(weeklyTargetFor(schedule({ kind: "interval", intervalDays: 3 }))).toBe(2);
    expect(weeklyTargetFor(schedule({ kind: "interval", intervalDays: 7 }))).toBe(1);
  });
});

describe("describeRhythm", () => {
  it("says named days and reminds that other days still count", () => {
    const text = describeRhythm(schedule({ kind: "specific_days", days: [1, 3, 5] }));
    expect(text).toContain("Monday");
    expect(text).toContain("Wednesday");
    expect(text).toContain("Friday");
    // The reassuring half is the point: a named rhythm is a plan, not a fence.
    expect(text).toContain("Any other day still counts");
  });

  it("says an interval without weekday baggage", () => {
    expect(describeRhythm(schedule({ kind: "interval", intervalDays: 2 }))).toBe(
      "Every 2 days, whatever day that lands on. About 4 times a week.",
    );
  });

  it("describes the flexible default in terms of the person's week", () => {
    expect(describeRhythm(schedule({ kind: "weekly" }), 1)).toBe(
      "Any day of the week, starting Monday.",
    );
  });

  it("never uses failure language, whatever the rhythm", () => {
    const texts = [
      describeRhythm(schedule({ kind: "weekly" })),
      describeRhythm(schedule({ kind: "specific_days", days: [1, 3, 5] })),
      describeRhythm(schedule({ kind: "interval", intervalDays: 5 })),
    ];
    for (const text of texts) {
      expect(text.toLowerCase()).not.toMatch(/fail|miss(ed)?\b|streak|broken|shame|lost/);
    }
  });
});
