/**
 * Historical weekly targets.
 *
 * A habit's target is a *versioned* fact, not a mutable field. Changing a target
 * from 3/week to 5/week is a decision made today; it says nothing about how the
 * three weeks before today should be read. Re-scoring last month against this
 * week's goal would quietly rewrite the person's history, and this app's whole
 * claim to honesty rests on that history being stable.
 *
 * So a habit carries a schedule of versions: `{ effectiveFrom, targetPerWeek }`,
 * each effective from a local calendar day onward. "The target for this week" is
 * the newest version whose effective day is on or before the week's start day.
 *
 * Functions across the app accept either a plain number (a habit that has never
 * changed its target — which is a one-version schedule) or a full schedule.
 */

import { addDays, startOfWeek, type WeekStart } from "./date";

export interface TargetVersion {
  /** Local calendar day, "YYYY-MM-DD", from which this target applies. */
  effectiveFrom: string;
  targetPerWeek: number;
}

export type TargetSchedule = readonly TargetVersion[];

/** The target used when nothing else is known. Matches the schema's floor. */
export const MIN_TARGET = 1;
export const MAX_TARGET = 7;

export function clampTarget(value: number): number {
  if (!Number.isFinite(value)) return MIN_TARGET;
  return Math.min(MAX_TARGET, Math.max(MIN_TARGET, Math.round(value)));
}

/**
 * Normalises loose input into a schedule that is sorted, deduplicated, and
 * guaranteed to start at the habit's creation day.
 *
 * Duplicates on the same effective day are resolved in favour of the LAST value
 * seen, because that is the one the person most recently chose.
 */
export function normaliseSchedule(
  versions: readonly TargetVersion[],
  createdDay: string,
): TargetSchedule {
  const byDay = new Map<string, number>();
  let earliest = createdDay;
  for (const v of versions) {
    if (!v || typeof v.effectiveFrom !== "string" || !v.effectiveFrom) continue;
    const day = v.effectiveFrom.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    byDay.set(day, clampTarget(v.targetPerWeek));
    if (day < earliest) earliest = day;
  }
  // A habit must have a target from the day it was created, even if the stored
  // history is empty or starts later — otherwise every week before the first
  // version would have no target at all.
  if (!byDay.has(earliest)) byDay.set(earliest, MIN_TARGET);
  return [...byDay.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([effectiveFrom, targetPerWeek]) => ({ effectiveFrom, targetPerWeek }));
}

/** Treats a bare number as "this target, from the beginning, forever". */
export function scheduleOf(
  target: number | TargetSchedule,
  createdDay = "0000-01-01",
): TargetSchedule {
  if (typeof target === "number") {
    return [{ effectiveFrom: createdDay, targetPerWeek: clampTarget(target) }];
  }
  return normaliseSchedule(target, createdDay);
}

/**
 * The target in force on a given local day.
 *
 * Days before the first version fall back to the earliest version rather than
 * to a default — a week is never silently judged against a target the person
 * did not hold. Callers that must not evaluate a pre-existence week should use
 * `hasTargetFrom` instead and skip it.
 */
export function targetOn(schedule: TargetSchedule, day: string): number {
  if (schedule.length === 0) return MIN_TARGET;
  let result = schedule[0]!.targetPerWeek;
  for (const version of schedule) {
    if (version.effectiveFrom <= day) result = version.targetPerWeek;
    else break;
  }
  return result;
}

/** Convenience: the target in force for the week that starts on `weekStart`. */
export function targetForWeek(schedule: TargetSchedule, weekStart: string): number {
  return targetOn(schedule, weekStart);
}

/**
 * True once the habit actually had a target on this day — i.e. the habit existed.
 * Used so an account is never judged against weeks before its own beginning.
 */
export function hasTargetFrom(schedule: TargetSchedule, day: string): boolean {
  return schedule.length > 0 && schedule[0]!.effectiveFrom <= day;
}

/**
 * Records a new target, returning the schedule to persist.
 *
 * Changing the target on the same day it was last set simply replaces that
 * version — a person correcting themselves twice in one day should not grow a
 * phantom week.
 */
export function withTarget(
  schedule: TargetSchedule,
  effectiveFrom: string,
  targetPerWeek: number,
): TargetSchedule {
  const day = effectiveFrom.slice(0, 10);
  const target = clampTarget(targetPerWeek);
  const filtered = schedule.filter((v) => v.effectiveFrom !== day);
  return normaliseSchedule([...filtered, { effectiveFrom: day, targetPerWeek: target }], day);
}

/**
 * The local day a target change made on `today` actually takes effect on.
 *
 * A week is judged against the target in force when it *started*, so a change
 * made mid-week cannot apply to the week already running — it would re-score
 * days the person has already logged against a goal they did not hold at the
 * time. It therefore takes effect from the next week, unless today is already
 * the week's first day, in which case it applies now.
 */
export function targetChangeEffectiveDay(today: string, weekStart: WeekStart): string {
  const weekStartDay = startOfWeek(today, weekStart);
  return today === weekStartDay ? today : addDays(weekStartDay, 7);
}