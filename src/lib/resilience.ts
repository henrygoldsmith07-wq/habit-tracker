import { localDayOf, startOfWeekISO } from "./date";

export interface ResilienceWeek {
  weekStart: string;
  count: number;
}

export interface ResilienceProfile {
  /** Number of completed weeks included in the resilience ledger. */
  observedWeeks: number;
  /** Weeks with at least one check-in — the habit stayed alive. */
  survivedWeeks: number;
  /** Weeks that reached the person's normal target. */
  metWeeks: number;
  /** Weeks with a check-in that fell short of the normal target. */
  difficultWeeks: number;
  /** Survived weeks divided by observed weeks, from 0 to 1. */
  survivalRate: number;
  /** The longest run of consecutive weeks the habit stayed alive. */
  longestAliveRun: number;
  /** The longest run of consecutive weeks with no check-in at all. */
  longestGap: number;
  /**
   * Of the weeks that followed an empty one, how many came back to life.
   *
   * This is the fact the product's thesis actually turns on: a difficult week
   * should not end the habit. Survival alone cannot tell a restart from a
   * drift-away, and scoring those two people identically is what makes a
   * tracker feel punitive.
   */
  returnedAfterMissWeeks: number;
  /** Empty weeks that had a following observed week to return in. */
  returnableMissWeeks: number;
}

/**
 * Measures continuity without turning it into another streak score.
 *
 * The current week is intentionally excluded: it is still in progress. The
 * profile uses the most recent eight completed weeks and respects the habit's
 * creation week so an account never gets credit for time before the habit
 * existed.
 */
export function resilienceProfile(
  targetPerWeek: number,
  weeks: readonly ResilienceWeek[],
  todayISO: string,
  createdAt?: string,
): ResilienceProfile {
  const normalTarget = clamp(Math.round(targetPerWeek), 1, 7);
  const currentWeekStart = startOfWeekISO(todayISO);
  const createdWeekStart = createdAt ? startOfWeekISO(localDayOf(createdAt)) : null;
  const observed = weeks
    .filter((week) => week.weekStart < currentWeekStart)
    .filter((week) => !createdWeekStart || week.weekStart >= createdWeekStart)
    .slice(-8);
  const survivedWeeks = observed.filter((week) => week.count > 0).length;
  const metWeeks = observed.filter((week) => week.count >= normalTarget).length;
  const difficultWeeks = observed.filter((week) => week.count > 0 && week.count < normalTarget).length;

  const { longestAliveRun, longestGap } = runsOf(observed);
  // A miss only has a "return" in it when a later observed week existed to come
  // back into — the most recent empty week is not yet owed a comeback.
  let returnedAfterMissWeeks = 0;
  let returnableMissWeeks = 0;
  for (let i = 0; i < observed.length - 1; i += 1) {
    if ((observed[i]?.count ?? 0) > 0) continue;
    returnableMissWeeks += 1;
    if ((observed[i + 1]?.count ?? 0) > 0) returnedAfterMissWeeks += 1;
  }

  return {
    observedWeeks: observed.length,
    survivedWeeks,
    metWeeks,
    difficultWeeks,
    survivalRate: observed.length === 0 ? 0 : survivedWeeks / observed.length,
    longestAliveRun,
    longestGap,
    returnedAfterMissWeeks,
    returnableMissWeeks,
  };
}

/** Longest run of consecutive survived weeks, and longest run of empty ones. */
function runsOf(observed: readonly ResilienceWeek[]): { longestAliveRun: number; longestGap: number } {
  let longestAliveRun = 0;
  let longestGap = 0;
  let alive = 0;
  let gap = 0;
  for (const week of observed) {
    if (week.count > 0) {
      alive += 1;
      gap = 0;
    } else {
      gap += 1;
      alive = 0;
    }
    if (alive > longestAliveRun) longestAliveRun = alive;
    if (gap > longestGap) longestGap = gap;
  }
  return { longestAliveRun, longestGap };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}