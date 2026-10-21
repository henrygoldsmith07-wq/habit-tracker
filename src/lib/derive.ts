"use client";

/**
 * Derived analytics: stored rows in, everything the UI shows out.
 *
 * This was a `useMemo` inside `useHabitData`, which made it untestable — the
 * rules that decide whether someone's week reads as met, steady or recovering
 * could only be exercised by rendering a component. They are pure functions of
 * rows, a day and a week boundary, so they live here where a test can call
 * them directly.
 *
 * Nothing in this module talks to the network, touches storage, or reads a
 * React hook.
 */

import { adaptivePlan, type AdaptivePlan } from "./adaptive";
import { amountStats, type AmountStats } from "./amounts";
import { addDays, localDayOf, type WeekStart } from "./date";
import { habitInsights, readHabit, type HabitReading, type Insight } from "./insights";
import type { PauseInterval } from "./pauses";
import { resilienceProfile, type ResilienceProfile } from "./resilience";
import { weekCounts, weeklyStreak } from "./streaks";
import { scheduleOf, targetForWeek, targetOn, hasTargetFrom, type TargetSchedule, type TargetVersion } from "./targets";
import type { DbHabit } from "./types";

/** How many past weeks the history table and resilience record cover. */
export const HISTORY_WEEKS = 8;

export interface HabitView {
  id: string;
  name: string;
  colour: string;
  /** The target in force today. The goal, and never silently lowered. */
  targetPerWeek: number;
  /** The habit's full target schedule, so past weeks keep their own bar. */
  schedule: TargetSchedule;
  /** Intentional inactivity: weeks here are excluded, not counted as zeros. */
  pauses: PauseInterval[];
  sortOrder: number;
  archived: boolean;
  /**
   * The person's own reason for this habit, in their words. Empty when unset.
   * Display-only and never read by a scoring rule.
   */
  why: string;
  createdAt: string;
  completedDays: Set<string>;
  doneToday: boolean;
  /** Consecutive weeks that reached the target. The headline metric. */
  weekStreak: number;
  bestWeekStreak: number;
  weekCount: number;
  weeks: { weekStart: string; count: number }[];
  /** The bar each of those weeks was measured against, parallel to `weeks`. */
  weekTargets: number[];
  /** Derived temporary minimum; targetPerWeek remains the long-term target. */
  adaptive: AdaptivePlan;
  /**
   * Quantity ("how much") read from any amounts logged against this habit.
   * Display-only and never scored; empty for a habit with no amounts.
   */
  amounts: AmountStats;
  /** Derived continuity record; never changes the long-term target. */
  resilience: ResilienceProfile;
  /** Evidence-backed observations, each carrying the numbers behind it. */
  insights: Insight[];
  /** The three-tier plain-English reading of this habit. */
  reading: HabitReading;
}

export interface DeriveInput {
  habits: readonly DbHabit[];
  checkins: ReadonlyMap<string, Set<string>>;
  targetRows: Readonly<Record<string, TargetVersion[]>>;
  pauseRows: Readonly<Record<string, PauseInterval[]>>;
  /**
   * Optional quantities per habit id (days with a logged amount). Absent for
   * callers that only care about completion; the amount read simply comes back
   * empty rather than failing.
   */
  amounts?: Readonly<Record<string, readonly { day: string; value: number }[]>>;
  /** The person's local day, from the client. Never the server's. */
  today: string;
  weekStart: WeekStart;
}

/**
 * Builds every habit's view from the stored rows.
 *
 * One function owns the whole derivation, so a rule cannot be applied to the
 * history table and quietly omitted from the streak, which is precisely the
 * inconsistency this data model exists to prevent.
 */
export function deriveViews(input: DeriveInput): HabitView[] {
  const { habits, checkins, targetRows, pauseRows, amounts, today, weekStart } = input;
  return habits.map((habit) => {
    const completedDays = checkins.get(habit.id) ?? new Set<string>();
    const done = [...completedDays];
    const createdDay = localDayOf(habit.created_at);
    // The habit's real target schedule. A habit with no stored history (or a
    // placeholder that has not synced yet) falls back to its current column
    // value, which is what the person last chose.
    const schedule = scheduleOf(targetRows[habit.id] ?? habit.target_per_week, createdDay);
    const pauses = pauseRows[habit.id] ?? [];
    const targetPerWeek = targetOn(schedule, today);
    const weekCount = weekCounts(done, today, 1, weekStart)[0]?.count ?? 0;
    const wk = weeklyStreak(done, schedule, today, createdDay, weekStart);
    // A week the habit did not exist for is not an empty week — it is not the
    // person's record at all. Left in, a habit created on a Wednesday would open
    // its history showing seven missed weeks it never had, which is exactly the
    // quiet dishonesty this ledger exists to avoid. The resilience window keeps
    // its own wider span, since that derivation needs to see what came before.
    const weeks = weekCounts(done, today, HISTORY_WEEKS, weekStart).filter((week) =>
      hasTargetFrom(schedule, addDays(week.weekStart, 6)),
    );
    const resilienceWeeks = weekCounts(done, today, HISTORY_WEEKS + 1, weekStart);
    const context = { completedDays: done, todayISO: today, schedule, pauses, weekStart };

    return {
      id: habit.id,
      name: habit.name,
      colour: habit.colour,
      // The target in force today — the goal, never silently lowered.
      targetPerWeek,
      schedule,
      pauses,
      sortOrder: habit.sort_order,
      archived: Boolean(habit.archived),
      // The habit's reason travels straight through: it is the person's own
      // words, not a derived fact, so nothing here may reinterpret it.
      why: habit.why ?? "",
      createdAt: habit.created_at,
      completedDays,
      doneToday: completedDays.has(today),
      weekStreak: wk.current,
      bestWeekStreak: wk.best,
      weekCount,
      weeks,
      // Per-week bars, so history reads each week against the goal that
      // actually applied then.
      weekTargets: weeks.map((week) => targetForWeek(schedule, week.weekStart)),
      adaptive: adaptivePlan(schedule, done, today, habit.created_at, { pauses, weekStart }),
      // Quantity, kept beside the plan it never influences. A habit with no
      // amounts logged gets an empty read.
      amounts: amountStats(amounts?.[habit.id] ?? []),
      resilience: resilienceProfile(schedule, resilienceWeeks, today, habit.created_at, pauses, weekStart),
      // Deterministic, evidence-backed observations. No AI, no inference of
      // why — only what the stored check-ins actually show.
      insights: habitInsights(context),
      reading: readHabit(context, weekCount, targetPerWeek),
    };
  });
}