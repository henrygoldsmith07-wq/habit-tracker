import { startOfWeekISO } from "./date";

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
  const createdWeekStart = createdAt ? startOfWeekISO(createdAt.slice(0, 10)) : null;
  const observed = weeks
    .filter((week) => week.weekStart < currentWeekStart)
    .filter((week) => !createdWeekStart || week.weekStart >= createdWeekStart)
    .slice(-8);
  const survivedWeeks = observed.filter((week) => week.count > 0).length;
  const metWeeks = observed.filter((week) => week.count >= normalTarget).length;
  const difficultWeeks = observed.filter((week) => week.count > 0 && week.count < normalTarget).length;

  return {
    observedWeeks: observed.length,
    survivedWeeks,
    metWeeks,
    difficultWeeks,
    survivalRate: observed.length === 0 ? 0 : survivedWeeks / observed.length,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
