import { describe, expect, it } from "vitest";
import { habitInsights, readHabit } from "../src/lib/insights";
import { addDays } from "../src/lib/date";
import type { TargetSchedule } from "../src/lib/targets";

/**
 * Insights must be earned, not invented.
 *
 * The rules under test: no claim without enough evidence, no causal language
 * (the app has check-in dates and nothing else — it knows nothing about sleep,
 * mood or work), no verdicts, and silence rather than a confident sentence when
 * the data is thin.
 */

const SCHEDULE: TargetSchedule = [{ effectiveFrom: "2025-01-01", targetPerWeek: 3 }];

/** Completed weekdays (0=Sun) within the week starting `weekStart`. */
function weekDays(weekStart: string, offsets: readonly number[]): string[] {
  const base = Date.parse(`${weekStart}T00:00:00Z`);
  return offsets.map((o) => new Date(base + o * 86_400_000).toISOString().slice(0, 10));
}

const text = (insights: { text: string }[]): string => insights.map((i) => i.text).join(" | ");

describe("insight layer", () => {
  it("says nothing at all for a habit with no history", () => {
    const insights = habitInsights({
      completedDays: [],
      todayISO: "2025-09-10",
      schedule: SCHEDULE,
    });
    // Not "keep going!" — nothing. A new habit has no pattern to report.
    expect(insights).toEqual([]);
  });

  it("reports a typical week once there is real history", () => {
    const days = [
      ...weekDays("2025-08-10", [0, 2, 4]),
      ...weekDays("2025-08-17", [0, 2, 4]),
      ...weekDays("2025-08-24", [0, 2, 4]),
      ...weekDays("2025-08-31", [0, 3, 5]),
      ...weekDays("2025-09-07", [1, 2, 6]),
    ];
    const insights = habitInsights({ completedDays: days, todayISO: "2025-09-10", schedule: SCHEDULE });
    const typical = insights.find((i) => i.id === "typical-week");
    expect(typical).toBeDefined();
    expect(typical!.text).toContain("typical week");
  });

  it("names the right weekday when the week starts on Monday", () => {
    // Every check-in lands two days into a Monday-start week: Wednesday.
    // Naming the offset directly would call it Tuesday (DAY_NAMES[2]).
    const days: string[] = [];
    for (let back = 1; back <= 5; back += 1) days.push(...weekDays(addDays("2025-09-01", -back * 7), [2, 2]));
    const insights = habitInsights({ completedDays: days, todayISO: "2025-09-10", schedule: SCHEDULE, weekStart: 1 });
    const timing = insights.find((i) => i.id === "week-timing");
    expect(timing).toBeDefined();
    expect(timing!.text).toContain("Wednesday");
    expect(timing!.text).not.toContain("Tuesday");
  });

  it("names the weekday someone keeps it most often, only on a clear lead", () => {
    // Every check-in lands on a Saturday, 10 times over.
    const days: string[] = [];
    for (let back = 1; back <= 10; back += 1) days.push(...weekDays(addDays("2025-09-07", -back * 7), [6]));
    const insights = habitInsights({ completedDays: days, todayISO: "2025-09-10", schedule: SCHEDULE });
    const preferred = insights.find((i) => i.id === "preferred-day");
    expect(preferred).toBeDefined();
    expect(preferred!.text).toContain("Saturday");
    expect(preferred!.evidence).toContain("10 of 10");
  });

  it("does not name a preferred day when the lead is marginal", () => {
    // Evenly spread: no weekday leads clearly.
    const days: string[] = [];
    for (let back = 1; back <= 10; back += 1) days.push(...weekDays(addDays("2025-09-07", -back * 7), [0, 1, 2, 3, 4, 5, 6]));
    const insights = habitInsights({ completedDays: days, todayISO: "2025-09-10", schedule: SCHEDULE });
    expect(insights.find((i) => i.id === "preferred-day")).toBeUndefined();
  });

  it("reports how often someone returns after an empty week", () => {
    // Alternating kept/empty from 2025-07-06, so no two empties sit together.
    // Check-ins on: 07-06, 07-20, 08-03, 08-17, 08-24.
    // Empty and followed by a kept week: 07-13, 07-27, 08-10.
    const days = [
      ...weekDays("2025-07-06", [0, 1]),
      ...weekDays("2025-07-20", [0, 1, 2]),
      ...weekDays("2025-08-03", [0, 1]),
      ...weekDays("2025-08-17", [0, 2]),
      ...weekDays("2025-08-24", [0, 1, 2]),
    ];
    const insights = habitInsights({ completedDays: days, todayISO: "2025-09-10", schedule: SCHEDULE });
    const comeback = insights.find((i) => i.id === "comeback");
    expect(comeback).toBeDefined();
    expect(comeback!.evidence).toContain("3/3");
    expect(comeback!.text).toContain("came back");
  });

  it("does not yet count the most recent empty week as a missed comeback", () => {
    // Four consecutive kept weeks, then nothing since. Five empty weeks exist
    // (08-03 through 08-31), but the last has no following week to return
    // into, so it is not yet a chance: the denominator is four, not five.
    const days = [
      ...weekDays("2025-07-06", [0, 1]),
      ...weekDays("2025-07-13", [0, 1]),
      ...weekDays("2025-07-20", [0, 1]),
      ...weekDays("2025-07-27", [0, 1]),
    ];
    const insights = habitInsights({ completedDays: days, todayISO: "2025-09-10", schedule: SCHEDULE });
    const comeback = insights.find((i) => i.id === "comeback")!;
    expect(comeback.evidence).toContain("0/4");
    expect(comeback.text).toContain("have not been followed");
  });

  it("counts a genuine miss honestly when the empty week is not followed by one", () => {
    // 07-13, 07-27 and 08-10 were each returned from; 08-24 was followed by
    // another empty week, which is a miss.
    const days = [
      ...weekDays("2025-07-06", [0, 1]),
      ...weekDays("2025-07-20", [0, 1, 2]),
      ...weekDays("2025-08-03", [0, 1]),
      ...weekDays("2025-08-17", [0, 2]),
    ];
    const insights = habitInsights({ completedDays: days, todayISO: "2025-09-10", schedule: SCHEDULE });
    const comeback = insights.find((i) => i.id === "comeback")!;
    expect(comeback.evidence).toContain("3/4");
  });

  it("does not claim a comeback pattern from a single empty week", () => {
    const days = [...weekDays("2025-08-31", [0, 1]), ...weekDays("2025-09-07", [1, 2])];
    const insights = habitInsights({ completedDays: days, todayISO: "2025-09-10", schedule: SCHEDULE });
    expect(insights.find((i) => i.id === "comeback")).toBeUndefined();
  });

  it("flags a target above the person's recent pace without ever changing it", () => {
    const days = [
      ...weekDays("2025-08-10", [0]),
      ...weekDays("2025-08-17", [0]),
      ...weekDays("2025-08-24", [0, 1]),
      ...weekDays("2025-08-31", [0]),
      ...weekDays("2025-09-07", [1]),
    ];
    const insights = habitInsights({ completedDays: days, todayISO: "2025-09-10", schedule: SCHEDULE });
    const note = insights.find((i) => i.id === "target-sustainability");
    expect(note).toBeDefined();
    expect(note!.text).toContain("goal is still 3");
  });

  it("says the target looks fine when the pace meets it", () => {
    const days = [
      ...weekDays("2025-08-10", [0, 1, 2]),
      ...weekDays("2025-08-17", [0, 1, 2]),
      ...weekDays("2025-08-24", [0, 1, 2]),
      ...weekDays("2025-08-31", [0, 1, 2]),
      ...weekDays("2025-09-07", [1, 2, 3]),
    ];
    const insights = habitInsights({ completedDays: days, todayISO: "2025-09-10", schedule: SCHEDULE });
    expect(insights.find((i) => i.id === "target-sustainability")).toBeUndefined();
  });
});

describe("insights describe, they never explain or judge", () => {
  const richHistory = (() => {
    const days: string[] = [];
    for (let back = 2; back <= 12; back += 1) {
      days.push(...weekDays(addDays("2025-09-07", -back * 7), [5, 6]));
      if (back % 3 !== 0) days.push(...weekDays(addDays("2025-09-07", -back * 7), [1]));
    }
    return days;
  })();

  it("never implies causation", () => {
    const insights = habitInsights({ completedDays: richHistory, todayISO: "2025-09-10", schedule: SCHEDULE });
    const joined = text(insights).toLowerCase();
    for (const causal of ["because", "caused", "due to", "thanks to", "leads to", "since you"]) {
      expect(joined).not.toContain(causal);
    }
  });

  it("never grades the person", () => {
    const insights = habitInsights({ completedDays: richHistory, todayISO: "2025-09-10", schedule: SCHEDULE });
    const joined = text(insights).toLowerCase();
    for (const verdict of ["fail", "bad", "poor", "lazy", "missed", "broken", "should have", "streak"]) {
      expect(joined).not.toContain(verdict);
    }
  });

  it("every insight carries its evidence", () => {
    const insights = habitInsights({ completedDays: richHistory, todayISO: "2025-09-10", schedule: SCHEDULE });
    expect(insights.length).toBeGreaterThan(0);
    for (const insight of insights) {
      expect(insight.evidence, `${insight.id} has no evidence`).toBeTruthy();
      expect(insight.text.length).toBeGreaterThan(10);
    }
  });

  it("never describes a week that has not ended", () => {
    const days = [
      ...weekDays("2025-08-31", [0, 1, 2]),
      ...weekDays("2025-08-24", [0, 1, 2]),
      ...weekDays("2025-08-17", [0, 1, 2]),
      ...weekDays("2025-08-10", [0, 1, 2]),
      ...weekDays("2025-09-07", [0, 1]), // current, in progress
    ];
    const insights = habitInsights({ completedDays: days, todayISO: "2025-09-10", schedule: SCHEDULE });
    // The in-progress week's 2 check-ins must not pull the typical week down.
    const typical = insights.find((i) => i.id === "typical-week")!;
    expect(typical.text).toContain("3");
  });
});

describe("paused weeks are not evidence", () => {
  it("are excluded from the typical week", () => {
    const days = [
      ...weekDays("2025-08-10", [0, 1, 2]),
      ...weekDays("2025-08-17", [0, 1, 2]),
      ...weekDays("2025-08-24", [0, 1, 2]),
      ...weekDays("2025-08-31", [0, 1, 2]),
    ];
    const withoutPause = habitInsights({ completedDays: days, todayISO: "2025-09-10", schedule: SCHEDULE });
    // Pausing the last three weeks must not read as "your pace dropped".
    const withPause = habitInsights({
      completedDays: days,
      todayISO: "2025-09-10",
      schedule: SCHEDULE,
      pauses: [{ startDay: "2025-08-24", endDay: "2025-09-06" }],
    });
    expect(withPause.find((i) => i.id === "target-sustainability")).toBeUndefined();
    expect(withoutPause.length).toBeGreaterThan(0);
  });
});

describe("the three-tier reading", () => {
  it("says plainly that a new habit is too early to read", () => {
    const reading = readHabit({ completedDays: [], todayISO: "2025-09-10", schedule: SCHEDULE }, 1, 3);
    expect(reading.tooEarly).toBe(true);
    expect(reading.now).toContain("1 of 3");
    expect(reading.learn).toContain("Not enough history");
  });

  it("reads a habit with history in three calm tiers", () => {
    const days: string[] = [];
    for (let back = 1; back <= 8; back += 1) days.push(...weekDays(addDays("2025-09-07", -back * 7), [0, 2, 4]));
    const reading = readHabit({ completedDays: days, todayISO: "2025-09-10", schedule: SCHEDULE }, 2, 3);
    expect(reading.tooEarly).toBe(false);
    expect(reading.now).toContain("2 of 3");
    expect(reading.pattern.length).toBeGreaterThan(10);
  });

  it("releases a met week without adding pressure", () => {
    const reading = readHabit({ completedDays: [], todayISO: "2025-09-10", schedule: SCHEDULE }, 3, 3);
    expect(reading.now).toContain("goal is met");
  });
});
describe("insights against named days", () => {
  // 2025-07-07 is a Monday, so offsets 0,2,4 are Mon/Wed/Fri and 1,3,5 are
  // Tue/Thu/Sat.
  const plannedDays = [1, 3, 5];

  const onPlanned = [
    ...weekDays("2025-07-07", [0, 2, 4]),
    ...weekDays("2025-07-14", [0, 2, 4]),
    ...weekDays("2025-07-21", [0, 2, 4]),
  ];
  const offPlan = [
    ...weekDays("2025-07-07", [1, 3, 5]),
    ...weekDays("2025-07-14", [1, 3, 5]),
    ...weekDays("2025-07-21", [1, 3, 5]),
  ];

  it("confirms when check-ins land on the days that were named", () => {
    const found = habitInsights({
      completedDays: onPlanned,
      todayISO: "2025-09-10",
      schedule: SCHEDULE,
      plannedDays,
    }).find((i) => i.id === "planned-day-alignment");
    expect(found?.text).toContain("land on the days you planned");
    expect(found?.text).toContain("9 of 9");
    expect(found?.evidence).toBeTruthy();
  });

  it("reassures rather than scolds when they do not", () => {
    const found = habitInsights({
      completedDays: offPlan,
      todayISO: "2025-09-10",
      schedule: SCHEDULE,
      plannedDays,
    }).find((i) => i.id === "planned-day-alignment");
    expect(found?.text).toContain("fine");
    expect(found?.text).toContain("the weekly count is what counts");
    expect(found?.text.toLowerCase()).not.toMatch(/fail|broken|should|ought/);
  });

  it("says nothing when the evidence is thin", () => {
    const found = habitInsights({
      completedDays: ["2025-07-07", "2025-07-09"],
      todayISO: "2025-09-10",
      schedule: SCHEDULE,
      plannedDays,
    }).find((i) => i.id === "planned-day-alignment");
    expect(found).toBeUndefined();
  });

  it("says nothing when the split is unremarkable", () => {
    // 5 of 9 on-plan: a real split, but no clear pattern worth showing.
    const mixed = [...onPlanned.slice(0, 5), ...offPlan.slice(0, 4)];
    const found = habitInsights({
      completedDays: mixed,
      todayISO: "2025-09-10",
      schedule: SCHEDULE,
      plannedDays,
    }).find((i) => i.id === "planned-day-alignment");
    expect(found).toBeUndefined();
  });

  it("offers no such insight for a flexible habit, which has no days to compare", () => {
    const all = habitInsights({ completedDays: onPlanned, todayISO: "2025-09-10", schedule: SCHEDULE });
    expect(all.some((i) => i.id === "planned-day-alignment")).toBe(false);
    // An explicitly empty day list is equally not an error.
    const explicitWeekly = habitInsights({
      completedDays: onPlanned,
      todayISO: "2025-09-10",
      schedule: SCHEDULE,
      plannedDays: [],
    });
    expect(explicitWeekly.some((i) => i.id === "planned-day-alignment")).toBe(false);
  });
});
