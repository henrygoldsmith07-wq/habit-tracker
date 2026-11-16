import { describe, expect, it } from "vitest";
import { deriveViews, type DeriveInput } from "../src/lib/derive";
import { buildWeekReview, weekTally } from "../src/lib/weekReview";
import type { DbHabit } from "../src/lib/types";

/**
 * The week-in-review closes the week that just ended. These tests drive it
 * through the real derivation (rows → views → review) rather than stand up
 * fixtures, so a change to how a week is bucketed or scored would fail here
 * instead of quietly showing someone the wrong last week.
 *
 * "Today" is pinned to 2025-09-10, a Wednesday: the open week is Sep 7–13 and
 * the week under review is the fully-completed Aug 31 – Sep 6.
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
    created_at: "2025-07-01T09:00:00Z",
    ...overrides,
  };
}

/** Days of the week starting at `weekStart`, by 0-based offset. */
const weekDays = (weekStart: string, offsets: readonly number[]): string[] => {
  const base = Date.parse(`${weekStart}T00:00:00Z`);
  return offsets.map((o) => new Date(base + o * 86_400_000).toISOString().slice(0, 10));
};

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

const REVIEW_START = "2025-08-31";

describe("the week in review", () => {
  it("reads the previous week as met, survived, and empty from one log", () => {
    const views = derive({
      habits: [habit({ id: "h1", name: "Read" }), habit({ id: "h2", name: "Run" }), habit({ id: "h3", name: "Piano" })],
      checkins: new Map([
        // met: 3 in the review week
        ["h1", new Set(weekDays(REVIEW_START, [0, 1, 2]))],
        // survived: 1 in the review week, below the target of 3
        ["h2", new Set(weekDays(REVIEW_START, [3]))],
        // empty: no check-ins at all
        ["h3", new Set<string>()],
      ]),
    });
    const review = buildWeekReview(views, "2025-09-10", 0);

    expect(review).not.toBeNull();
    // Always the week that closed, never the still-open one.
    expect(review!.weekStart).toBe(REVIEW_START);
    expect(review!.weekEnd).toBe("2025-09-06");
    expect(review!.label).toBe("Aug 31 – Sep 6");

    const by = Object.fromEntries(review!.lines.map((l) => [l.name, l]));
    expect(by.Read).toMatchObject({ count: 3, target: 3, outcome: "met" });
    expect(by.Run).toMatchObject({ count: 1, target: 3, outcome: "survived" });
    expect(by.Piano).toMatchObject({ count: 0, target: 3, outcome: "empty" });

    expect(review!.metCount).toBe(1);
    expect(review!.survivedCount).toBe(1);
    expect(review!.emptyCount).toBe(1);
    expect(review!.pausedCount).toBe(0);
    expect(review!.aliveCount).toBe(2);
    expect(review!.trackedCount).toBe(3);
  });

  it("tallies only the outcomes that happened, in the history legend's order", () => {
    const views = derive({
      habits: [habit({ id: "h1", name: "Read" }), habit({ id: "h2", name: "Run" })],
      checkins: new Map([
        ["h1", new Set(weekDays(REVIEW_START, [0, 1, 2]))],
        ["h2", new Set<string>()],
      ]),
    });
    const tally = weekTally(buildWeekReview(views, "2025-09-10", 0)!);
    // No "paused" or "survived" row: neither happened, so neither is shown.
    expect(tally).toEqual([
      { kind: "met", label: "met target", count: 1 },
      { kind: "empty", label: "went empty", count: 1 },
    ]);
  });

  it("has nothing to review for a habit that did not exist last week", () => {
    // Created this week: it lived through zero completed weeks, so the review
    // must be null rather than fabricate a row for a week it was not in.
    const views = derive({ habits: [habit({ created_at: "2025-09-09T08:00:00Z" })] });
    expect(buildWeekReview(views, "2025-09-10", 0)).toBeNull();
  });

  it("returns null when every habit is brand new", () => {
    const views = derive({ habits: [] });
    expect(buildWeekReview(views, "2025-09-10", 0)).toBeNull();
  });

  it("marks a deliberately set-aside week as paused, not as a miss", () => {
    const views = derive({
      checkins: new Map([["h1", new Set(weekDays(REVIEW_START, [0]))]]),
      pauseRows: { h1: [{ startDay: REVIEW_START, endDay: "2025-09-06" }] },
    });
    const review = buildWeekReview(views, "2025-09-10", 0)!;
    expect(review.lines[0]!.outcome).toBe("paused");
    expect(review.pausedCount).toBe(1);
    // A paused week is neither alive nor a tracked miss — it is not a record.
    expect(review.aliveCount).toBe(0);
    expect(review.trackedCount).toBe(0);
  });

  it("judges the week against the target that was in force then, not today's", () => {
    // The goal rose to 5 this week. Last week's bar was still 3, and three
    // check-ins met it — raising the goal today must not repaint last week.
    const views = derive({
      targetRows: {
        h1: [
          { effectiveFrom: "2025-07-01", targetPerWeek: 3 },
          { effectiveFrom: "2025-09-07", targetPerWeek: 5 },
        ],
      },
      checkins: new Map([["h1", new Set(weekDays(REVIEW_START, [0, 1, 2]))]]),
    });
    const review = buildWeekReview(views, "2025-09-10", 0)!;
    expect(review.lines[0]).toMatchObject({ count: 3, target: 3, outcome: "met" });
  });

  it("carries a habit's reason through untouched, for an empty week to read", () => {
    const views = derive({
      habits: [habit({ why: "so I finish the books I keep buying" })],
    });
    const review = buildWeekReview(views, "2025-09-10", 0)!;
    expect(review.lines[0]).toMatchObject({ outcome: "empty", why: "so I finish the books I keep buying" });
  });

  it("reports a comeback when an empty week was followed by a kept one", () => {
    // The review week is kept; the week before it (Aug 24) is empty. That
    // empty week has a following observed week, so it is a real comeback.
    const views = derive({
      checkins: new Map([["h1", new Set(weekDays(REVIEW_START, [0, 1, 2]))]]),
    });
    const review = buildWeekReview(views, "2025-09-10", 0)!;
    expect(review.comeback).not.toBeNull();
    expect(review.comeback!.returnable).toBeGreaterThanOrEqual(1);
  });

  it("respects the week-start setting when choosing which week to review", () => {
    // Monday-start: with today on Wednesday Sep 10, the open week began Mon
    // Sep 8, so the review is the previous Mon-start week (Sep 1 – Sep 7).
    const views = derive({
      weekStart: 1,
      checkins: new Map([["h1", new Set(["2025-09-01", "2025-09-02", "2025-09-03"])]]),
    });
    const review = buildWeekReview(views, "2025-09-10", 1)!;
    expect(review.weekStart).toBe("2025-09-01");
    expect(review.weekEnd).toBe("2025-09-07");
    expect(review.lines[0]).toMatchObject({ count: 3, outcome: "met" });
  });

  it("keeps a habit that was archived this week in last week's review", () => {
    // Archiving is a decision made *now*. A week the habit was alive for does
    // not disappear from the record because someone set it aside this week.
    const views = derive({
      habits: [habit({ archived: true })],
      checkins: new Map([["h1", new Set(weekDays(REVIEW_START, [0, 1, 2]))]]),
    });
    const review = buildWeekReview(views, "2025-09-10", 0)!;
    expect(review.lines).toHaveLength(1);
    expect(review.lines[0]).toMatchObject({ count: 3, outcome: "met" });
    expect(review.metCount).toBe(1);
  });

  it("reads a week inside an archived habit's pause as set aside", () => {
    // The pause, not the current archived flag, is what marks a week as not a
    // record. An open pause covering the review week makes its outcome
    // "paused" instead of an empty week the person never owed.
    const views = derive({
      habits: [habit({ archived: true })],
      checkins: new Map<string, Set<string>>(),
      pauseRows: { h1: [{ startDay: "2025-08-25", endDay: null }] },
    });
    const review = buildWeekReview(views, "2025-09-10", 0)!;
    expect(review.lines).toHaveLength(1);
    expect(review.lines[0]!.outcome).toBe("paused");
    expect(review.pausedCount).toBe(1);
    expect(review.trackedCount).toBe(0);
  });
});
