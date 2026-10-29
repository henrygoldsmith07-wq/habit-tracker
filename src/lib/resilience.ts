import { addDays, localDayOf, startOfWeek, type WeekStart } from "./date";
import { isPausedWeek, normalisePauses, type PauseList } from "./pauses";
import { scheduleOf, targetForWeek, type TargetSchedule } from "./targets";

export interface ResilienceWeek {
  weekStart: string;
  count: number;
}

export interface ResilienceProfile {
  /** Number of completed, non-paused weeks included in the ledger. */
  observedWeeks: number;
  /** Weeks with at least one check-in — the habit stayed alive. */
  survivedWeeks: number;
  /** Weeks that reached the target that applied in that week. */
  metWeeks: number;
  /** Weeks with a check-in that fell short of that week's own target. */
  difficultWeeks: number;
  /** Survived weeks divided by observed weeks, from 0 to 1. */
  survivalRate: number;
  /** The longest run of consecutive observed weeks the habit stayed alive. */
  longestAliveRun: number;
  /** The longest run of consecutive observed weeks with no check-in at all. */
  longestGap: number;
  /** Weeks excluded from the ledger because the habit was deliberately paused. */
  pausedWeeks: number;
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
 *
 * Weeks inside an intentional pause are excluded outright. They are not zeros:
 * excluding them is the difference between "you drifted for six weeks" and "you
 * paused for six weeks", which are completely different facts about a person.
 */
export function resilienceProfile(
  target: number | TargetSchedule,
  weeks: readonly ResilienceWeek[],
  todayISO: string,
  createdAt?: string,
  pauses: PauseList = [],
  weekStartDay: WeekStart = 0,
): ResilienceProfile {
  const schedule = scheduleOf(target, createdDayOf(createdAt));
  const currentWeekStart = startOfWeek(todayISO, weekStartDay);
  const createdWeekStart = createdAt ? startOfWeek(localDayOf(createdAt), weekStartDay) : null;
  const pauseList = normalisePauses(pauses);

  // Weeks this habit existed for, before its own timeline was cut. Paused
  // weeks are removed from `inLedger` but counted here first — comparing a
  // filtered array against its own slice would report how much the window
  // truncated, not how much was paused.
  // Aggregates can come from a cache, import, or another caller rather than
  // the normal oldest-first query. Sort before taking the rolling window and
  // deriving runs so the ledger describes calendar order, not arrival order.
  const withinTimeline = weeks
    .slice()
    .sort((a, b) => a.weekStart.localeCompare(b.weekStart))
    .filter((week) => week.weekStart < currentWeekStart)
    .filter((week) => !createdWeekStart || week.weekStart >= createdWeekStart);
  const inLedger = withinTimeline.filter(
    (week) => !isPausedWeek(pauseList, week.weekStart, addDays(week.weekStart, 6)),
  );
  const pausedWeeks = withinTimeline.length - inLedger.length;
  const observed = inLedger.slice(-8);

  const barFor = (weekStart: string): number => targetForWeek(schedule, weekStart);
  const survivedWeeks = observed.filter((week) => week.count > 0).length;
  const metWeeks = observed.filter((week) => week.count >= barFor(week.weekStart)).length;
  const difficultWeeks = observed.filter(
    (week) => week.count > 0 && week.count < barFor(week.weekStart),
  ).length;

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
    pausedWeeks,
    returnedAfterMissWeeks,
    returnableMissWeeks,
  };
}

function createdDayOf(createdAt?: string): string {
  return createdAt ? localDayOf(createdAt) : "0000-01-01";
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