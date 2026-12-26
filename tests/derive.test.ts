import { describe, expect, it } from "vitest";
import { deriveViews, HISTORY_WEEKS, type DeriveInput } from "../src/lib/derive";
import { api, isPermanentHttpError } from "../src/lib/apiClient";
import type { DbHabit } from "../src/lib/types";

/**
 * These rules decide whether someone's week reads as met, steady or
 * recovering. They used to live inside a `useMemo` in `useHabitData`, where
 * the only way to exercise them was to render a component. They are pure
 * functions of stored rows, so they are tested here directly.
 */
function habit(overrides: Partial<DbHabit> = {}): DbHabit {
  return {
    id: "h1",
    user_id: "u1",
    name: "Read",
    target_per_week: 3,
    colour: "#6366f1",
    sort_order: 0,
    archived: false,
    created_at: "2025-08-01T09:00:00Z",
    ...overrides,
  };
}
function derive(overrides: Partial<DeriveInput> = {}) {
  return deriveViews({
    habits: [habit()],
    checkins: new Map(),
    targetRows: {},
    pauseRows: {},
    today: "2025-09-10",
    weekStart: 0,
    ...overrides,
  });
}

const weekDays = (weekStart: string, offsets: readonly number[]): string[] => {
  const base = Date.parse(`${weekStart}T00:00:00Z`);
  return offsets.map((o) => new Date(base + o * 86_400_000).toISOString().slice(0, 10));
};

const withDays = (days: string[]) =>
  derive({ checkins: new Map([["h1", new Set(days)]]) });

describe("derived views", () => {
  it("keeps the target column as the goal when no history is stored", () => {
    // A habit created before the migration, or an unsynced placeholder.
    const [view] = derive();
    expect(view!.targetPerWeek).toBe(3);
    expect(view!.targetSchedule).toEqual([{ effectiveFrom: "2025-08-01", targetPerWeek: 3 }]);
    // A habit with no rhythm stored is the flexible one, not an error state.
    expect(view!.rhythm.kind).toBe("weekly");
    expect(view!.plannedLeftThisWeek).toBe(0);
  });

  it("omits weeks from before the habit existed", () => {
    // "today" is 2025-09-10, a Wednesday. A habit created today has lived
    // through exactly one week: rendering the other seven would open a brand
    // new habit's history with seven empty weeks it never had.
    const [fresh] = derive({ habits: [habit({ created_at: "2025-09-10T08:00:00Z" })] });
    expect(fresh!.weeks.map((w) => w.weekStart)).toEqual(["2025-09-07"]);

    // A habit six weeks old shows those six weeks and the current one, never
    // the two before its first day.
    const [older] = derive({ habits: [habit({ created_at: "2025-08-08T08:00:00Z" })] });
    expect(older!.weeks[0]!.weekStart).toBe("2025-08-03");
    expect(older!.weeks.at(-1)!.weekStart).toBe("2025-09-07");
    expect(older!.weeks.every((w) => w.weekStart >= "2025-08-03")).toBe(true);
    // Per-week bars stay parallel to the weeks they belong to.
    expect(older!.weekTargets).toHaveLength(older!.weeks.length);
  });

  it("carries the person's reason through untouched", () => {
    // Display-only by design: the derivation must pass the words on exactly as
    // stored, never rewrite, score, or default them into something else.
    const [view] = derive({ habits: [habit({ why: "so I finish the books I keep buying" })] });
    expect(view!.why).toBe("so I finish the books I keep buying");
  });

  it("reports no reason rather than inventing one", () => {
    const [absent] = derive();
    expect(absent!.why).toBe("");
    const [nullish] = derive({ habits: [habit({ why: undefined })] });
    expect(nullish!.why).toBe("");
  });

  it("uses the schedule, not the column, once history exists", () => {
    const [view] = derive({
      targetRows: {
        h1: [
          { effectiveFrom: "2025-08-01", targetPerWeek: 3 },
          { effectiveFrom: "2025-09-07", targetPerWeek: 5 },
        ],
      },
    });
    expect(view!.targetPerWeek).toBe(5);
    expect(view!.weekTargets).toHaveLength(view!.weeks.length);
  });

  it("reports this week's count and marks today done from the same log", () => {
    const [view] = withDays(["2025-09-07", "2025-09-10"]);
    expect(view!.weekCount).toBe(2);
    expect(view!.doneToday).toBe(true);
  });

  it("reads nothing as done today on a day with no check-in", () => {
    const [view] = withDays(["2025-09-07"]);
    expect(view!.doneToday).toBe(false);
  });

  it("gives every week the bar that applied then, in parallel order", () => {
    const withSchedule = derive({
      targetRows: {
        h1: [
          { effectiveFrom: "2025-08-01", targetPerWeek: 3 },
          { effectiveFrom: "2025-09-07", targetPerWeek: 5 },
        ],
      },
      checkins: new Map([["h1", new Set(weekDays("2025-09-07", [0, 1, 2]))]]),
    });
    const view = withSchedule[0]!;
    expect(view.weekTargets).toEqual(view.weeks.map((w) => targetFor(w.weekStart)));
    // The week the goal rose is judged against the higher bar.
    expect(view.weekTargets.at(-1)).toBe(5);
  });

  it("excludes paused weeks from resilience but still counts kept ones", () => {
    const days = [
      ...weekDays("2025-08-10", [0, 1, 2]),
      ...weekDays("2025-08-17", [0, 1, 2]),
      ...weekDays("2025-08-24", [0, 1, 2]),
      // Nothing at all through the pause.
    ];
    const [view] = derive({
      checkins: new Map([["h1", new Set(days)]]),
      pauseRows: { h1: [{ startDay: "2025-08-31", endDay: "2025-09-06" }] },
    });
    expect(view!.resilience.pausedWeeks).toBeGreaterThan(0);
    // Pausing does not lower the goal.
    expect(view!.targetPerWeek).toBe(3);
  });

  it("keeps the weekly streak across a paused week instead of counting it as a miss", () => {
    const days = [
      ...weekDays("2025-08-10", [0, 1, 2]),
      ...weekDays("2025-08-17", [0, 1, 2]),
      ...weekDays("2025-08-24", [0, 1, 2]),
      // 2025-08-31 was paused: archived for a week, then restored.
      ...weekDays("2025-09-07", [0, 1]),
    ];
    const [view] = derive({
      checkins: new Map([["h1", new Set(days)]]),
      pauseRows: { h1: [{ startDay: "2025-08-31", endDay: "2025-09-06" }] },
    });
    // Three met weeks before the pause, and the current week is still open.
    expect(view!.weekStreak).toBe(3);
    expect(view!.bestWeekStreak).toBe(3);
  });

  it("carries insights and the three-tier reading on every view", () => {
    const [view] = withDays([...weekDays("2025-09-07", [0, 1])]);
    expect(Array.isArray(view!.insights)).toBe(true);
    expect(view!.reading.now).toContain("2 of 3");
    expect(view!.reading.tooEarly).toBe(true);
  });

  it("re-buckets every week when the week boundary moves", () => {
    // Sunday, Monday and Tuesday all land in the week of Sep 7 when weeks
    // start on Sunday, but split across two weeks when they start Monday.
    const days = weekDays("2025-09-07", [0, 1, 2]);
    const checkins = new Map([["h1", new Set(days)]]);
    const sunday = deriveViews({ habits: [habit()], checkins, targetRows: {}, pauseRows: {}, today: "2025-09-10", weekStart: 0 });
    const monday = deriveViews({ habits: [habit()], checkins, targetRows: {}, pauseRows: {}, today: "2025-09-10", weekStart: 1 });
    expect(sunday[0]!.weekCount).toBe(3);
    expect(monday[0]!.weekCount).toBe(2);
  });

  it("handles a habit with no check-ins at all without inventing a pattern", () => {
    const [view] = derive();
    expect(view!.weekCount).toBe(0);
    expect(view!.insights).toEqual([]);
    expect(view!.adaptive.targetAboveRecentPace).toBe(false);
  });

  it("returns nothing for no habits", () => {
    expect(deriveViews({ habits: [], checkins: new Map(), targetRows: {}, pauseRows: {}, today: "2025-09-10", weekStart: 0 })).toEqual([]);
  });

  it("keeps the history window it has always used", () => {
    // Changing this silently would change what the History tab shows.
    expect(HISTORY_WEEKS).toBe(8);
    expect(derive()[0]!.weeks.length).toBeLessThanOrEqual(HISTORY_WEEKS);
  });
});

describe("planned days this week", () => {
  // Week of Sun 2025-09-07; Mon/Wed/Fri are offsets 1, 3, 5.
  // `over` overrides the derive input (checkins, weekStart), while the habit
  // itself is always the same three-named-day gym habit.
  const gym = (over: Partial<DeriveInput> = {}) =>
    derive({
      today: "2025-09-10",
      habits: [habit({ schedule_kind: "specific_days", schedule_days: [1, 3, 5], target_per_week: 3 })],
      ...over,
    })[0]!;

  it("counts today and the days after it, but never a day already past", () => {
    // Today is Wednesday the 10th, planned for Mon 8 / Wed 10 / Fri 12. Today
    // still counts as to come — it has not been done yet — while Mon and Tue
    // have passed and must not be reported as outstanding.
    expect(gym().plannedLeftThisWeek).toBe(2);
  });

  it("subtracts a planned day already done", () => {
    const done = gym({ checkins: new Map([["h1", new Set(["2025-09-12"])]]) });
    expect(done.plannedLeftThisWeek).toBe(1);
  });

  it("counts today on the last planned day until it is checked in", () => {
    const friday = derive({
      today: "2025-09-12",
      habits: [habit({ schedule_kind: "specific_days", schedule_days: [1, 3, 5] })],
    })[0]!;
    expect(friday.plannedLeftThisWeek).toBe(1);
    // Once Friday is checked in, nothing is left.
    const checkedIn = derive({
      today: "2025-09-12",
      habits: [habit({ schedule_kind: "specific_days", schedule_days: [1, 3, 5] })],
      checkins: new Map([["h1", new Set(["2025-09-12"])]]),
    })[0]!;
    expect(checkedIn.plannedLeftThisWeek).toBe(0);
  });

  it("is zero for a flexible habit, so the UI never shows an empty countdown", () => {
    expect(derive()[0]!.plannedLeftThisWeek).toBe(0);
  });

  it("follows the week boundary rather than assuming Sunday", () => {
    // Monday-start puts the week at Mon 8 - Sun 14, which still leaves Wed and Fri.
    const mondayStart = derive({
      today: "2025-09-10",
      weekStart: 1,
      habits: [habit({ schedule_kind: "specific_days", schedule_days: [1, 3, 5] })],
    })[0]!;
    expect(mondayStart.plannedLeftThisWeek).toBe(2);
  });

  it("carries the rhythm through to the view without touching the bar", () => {
    const view = gym();
    expect(view.rhythm).toMatchObject({ kind: "specific_days", days: [1, 3, 5] });
    expect(view.targetPerWeek).toBe(3);
    // The two are separate values on purpose — see schedule.ts.
    expect(view.rhythm).not.toBe(view.targetSchedule);
  });
});

function targetFor(weekStart: string): number {
  // The bar in force when that week started, for the schedule used above.
  return weekStart >= "2025-09-07" ? 5 : 3;
}

describe("the HTTP boundary", () => {
  it("treats validation and permission failures as permanent, not worth retrying", () => {
    for (const status of [400, 401, 403, 404, 422]) {
      expect(isPermanentHttpError(status), `${status} should be permanent`).toBe(true);
    }
  });

  it("treats rate limiting, timeouts, server and network errors as retryable", () => {
    // 408/429 are explicitly transient: retrying those can genuinely succeed.
    for (const status of [0, 408, 429, 500, 502, 503]) {
      expect(isPermanentHttpError(status), `${status} should be retryable`).toBe(false);
    }
  });

  it("returns a status and a message instead of throwing, so callers cannot forget", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (() => Promise.resolve({ ok: false, status: 422, json: () => Promise.resolve({ error: "bad" }) })) as unknown as typeof fetch;
    try {
      const result = await api("/api/habits");
      expect(result).toEqual({ ok: false, status: 422, message: "bad" });
    } finally {
      globalThis.fetch = original;
    }
  });

  it("reports a dropped connection as status 0 rather than an exception", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (() => Promise.reject(new Error("connection lost"))) as unknown as typeof fetch;
    try {
      const result = await api("/api/habits");
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.status).toBe(0);
        expect(result.message).toBe("connection lost");
      }
    } finally {
      globalThis.fetch = original;
    }
  });

  it("passes through a successful body", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (() => Promise.resolve({ ok: true, json: () => Promise.resolve({ weekStartDay: 1 }) })) as unknown as typeof fetch;
    try {
      expect(await api<{ weekStartDay: number }>("/api/account")).toEqual({ ok: true, data: { weekStartDay: 1 } });
    } finally {
      globalThis.fetch = original;
    }
  });
});
