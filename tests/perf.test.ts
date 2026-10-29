import { describe, expect, it } from "vitest";
import { bestStreak, completionRate, currentStreak, weekCounts } from "../src/lib/streaks";
import { buildLocalMirror } from "../src/lib/mirror";
import { buildCheckinsCsv, exportableRows } from "../src/lib/exportImport";
import { deriveViews } from "../src/lib/derive";
import type { DbCheckin, DbHabit } from "../src/lib/types";

/**
 * Performance guards for large histories — years of daily check-ins across
 * many habits. Thresholds are generous on purpose: they exist to catch
 * accidental O(n²) rewrites of the streak/week maths, not to measure speed.
 */

function largeHistory(habits: number, days: number): {
  habitRows: DbHabit[];
  checkinRows: DbCheckin[];
  completedByHabit: Map<string, string[]>;
  today: string;
} {
  const today = new Date(Date.UTC(2025, 11, 31)).toISOString().slice(0, 10);
  const habitRows: DbHabit[] = [];
  const checkinRows: DbCheckin[] = [];
  const completedByHabit = new Map<string, string[]>();
  const start = new Date(Date.UTC(2020, 0, 1));
  for (let h = 0; h < habits; h += 1) {
    const id = `h${h}`;
    habitRows.push({
      id,
      user_id: "u-perf",
      name: `Habit ${h}`,
      target_per_week: 3,
      colour: "#6366f1",
      sort_order: h,
      archived: false,
      created_at: start.toISOString(),
    });
    const done: string[] = [];
    for (let d = 0; d < days; d += 1) {
      // Every third day done — a realistic, gappy log.
      if (d % 3 === 0) {
        const day = new Date(start.getTime() + d * 86_400_000).toISOString().slice(0, 10);
        done.push(day);
        checkinRows.push({ id: `${id}:${d}`, habit_id: id, day, completed: true, created_at: `${day}T09:00:00.000Z` });
      }
    }
    completedByHabit.set(id, done);
  }
  return { habitRows, checkinRows, completedByHabit, today };
}

const SIX_YEARS_DAILY = { habits: 20, days: 2192 };

describe("large histories (20 habits × ~6 years)", () => {
  it("streak maths stays linear enough to be instant", () => {
    const { completedByHabit, today } = largeHistory(SIX_YEARS_DAILY.habits, SIX_YEARS_DAILY.days);

    // Best-of-N rather than a single wall-clock sample. CI runners are shared
    // and a loaded machine inflates one measurement by 20%+; taking the fastest
    // run removes that noise. A genuine O(n²) rewrite slows *every* iteration,
    // so the guard still fires, while ordinary jitter no longer fails the build.
    const RUNS = 3;
    let elapsed = Number.POSITIVE_INFINITY;
    let total = 0;
    for (let run = 0; run < RUNS; run += 1) {
      const t0 = performance.now();
      total = 0;
      for (const done of completedByHabit.values()) {
        total += currentStreak(done, today) + bestStreak(done) + completionRate(done, 365, today);
        total += weekCounts(done, today, 8).length;
      }
      elapsed = Math.min(elapsed, performance.now() - t0);
    }
    expect(total).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(500); // pathological rewrite would blow past this
  });

  it("mirror building and export filtering handle thousands of rows", () => {
    const { habitRows, checkinRows } = largeHistory(SIX_YEARS_DAILY.habits, SIX_YEARS_DAILY.days);
    const t0 = performance.now();
    const mirror = buildLocalMirror(habitRows, checkinRows, "2025-12-31");
    const clean = exportableRows(habitRows, checkinRows);
    const csv = buildCheckinsCsv(habitRows, checkinRows);
    const elapsed = performance.now() - t0;
    expect(mirror.habits).toHaveLength(20);
    expect(clean.habits).toHaveLength(20);
    // ~7k rows, one line each plus the header.
    expect(csv.split("\n")).toHaveLength(checkinRows.length + 2);
    expect(elapsed).toBeLessThan(1000);
  });

  it("the full view derivation stays linear in the history it reads", () => {
    // deriveViews is what every render of the Check-in tab runs. It must read
    // each habit's completed-day log a bounded number of times: the evidence
    // walk behind the insights and the reading used to run twice per habit
    // (and the walk itself re-bucketed the log twice), which multiplied the
    // whole derivation by four on long histories.
    const { habitRows, completedByHabit, today } = largeHistory(SIX_YEARS_DAILY.habits, SIX_YEARS_DAILY.days);
    const checkins = new Map<string, Set<string>>();
    for (const [id, done] of completedByHabit) checkins.set(id, new Set(done));

    const RUNS = 3;
    let elapsed = Number.POSITIVE_INFINITY;
    let checksum = 0;
    for (let run = 0; run < RUNS; run += 1) {
      const t0 = performance.now();
      const views = deriveViews({ habits: habitRows, checkins, targetRows: {}, pauseRows: {}, today, weekStart: 0 });
      checksum += views.reduce((sum, view) => sum + view.insights.length + view.reading.now.length, 0);
      elapsed = Math.min(elapsed, performance.now() - t0);
    }
    expect(checksum).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(1000); // doubled evidence walks would blow past this
  });
});
