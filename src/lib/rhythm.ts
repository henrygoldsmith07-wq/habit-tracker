/**
 * Weekly rhythm — *which* days a habit actually happens on.
 *
 * The rest of the app counts how many days a week were met. It never asks
 * which ones. That gap matters: when a 4x/week habit keeps landing on three,
 * the adaptive floor treats the symptom, and the cause is usually a specific
 * day that never works. This module names that day from the log.
 *
 * It is information, not judgement, and it follows the same honesty rules as
 * the resilience ledger:
 *
 * - the current week is excluded — it is still in progress;
 * - weeks before the habit existed are excluded, and the creation week counts
 *   only the weekdays that had actually arrived by then, so a habit created on
 *   a Thursday does not report four missed days it was never asked to do;
 * - below `MIN_OBSERVED_WEEKS` completed weeks nothing is claimed at all.
 *
 * Weekdays are 0 = Sunday .. 6 = Saturday, matching `Date#getDay` and the
 * Sunday-start week the rest of the app uses.
 */

import { addDays, startOfWeekISO } from "./date";

/** Completed weeks required before the profile will describe anything. */
export const MIN_OBSERVED_WEEKS = 4;

/** A weekday is "reliable" at or above this share of the weeks it was available. */
const RELIABLE_RATE = 0.6;

/** A weekday is called out as rarely working at or below this share. */
const RARE_RATE = 0.2;

export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

export interface DayRhythm {
  /** 0 = Sunday .. 6 = Saturday. */
  weekday: number;
  name: string;
  /** Completed weeks in which this weekday was available to be checked in. */
  availableWeeks: number;
  /** Of those, the weeks it was checked in. */
  completedWeeks: number;
  /** completedWeeks / availableWeeks, or null when the day was never available. */
  rate: number | null;
  reliable: boolean;
  rare: boolean;
}

export interface RhythmProfile {
  observedWeeks: number;
  /** False until there are enough completed weeks to say anything at all. */
  sufficient: boolean;
  /** Always seven entries, Sunday first. */
  days: DayRhythm[];
  /** Weekdays at or above the reliable rate, strongest first. */
  reliableDays: number[];
  /** Weekdays at or below the rare rate that were available, weakest first. */
  rareDays: number[];
  /**
   * How many reliable days there are against the long-term target. Negative
   * means the target asks for more days than the log has ever reliably found.
   */
  capacityGap: number;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/**
 * Builds the profile from the raw completed-day log.
 *
 * Takes days rather than week counts because the weekday is the whole point —
 * `weekCounts` has already thrown that away.
 */
export function rhythmProfile(
  targetPerWeek: number,
  completedDays: readonly string[],
  todayISO: string,
  createdAt?: string,
  weeks: number = 8,
): RhythmProfile {
  const normalTarget = clamp(Math.round(targetPerWeek), 1, 7);
  const currentWeekStart = startOfWeekISO(todayISO);
  const createdDay = createdAt ? createdAt.slice(0, 10) : null;
  const createdWeekStart = createdDay ? startOfWeekISO(createdDay) : null;

  // The completed weeks in scope: the most recent `weeks` weeks that ended
  // before this one, never reaching back past the habit's creation week.
  const weekStarts: string[] = [];
  for (let offset = weeks; offset >= 1; offset -= 1) {
    const start = addDays(currentWeekStart, -offset * 7);
    if (createdWeekStart && start < createdWeekStart) continue;
    weekStarts.push(start);
  }

  const done = new Set(completedDays);
  const days: DayRhythm[] = WEEKDAY_NAMES.map((name, weekday) => {
    let availableWeeks = 0;
    let completedWeeks = 0;
    for (const weekStart of weekStarts) {
      const day = addDays(weekStart, weekday);
      // A day before the habit existed was never available to check in.
      if (createdDay && day < createdDay) continue;
      availableWeeks += 1;
      if (done.has(day)) completedWeeks += 1;
    }
    const rate = availableWeeks === 0 ? null : completedWeeks / availableWeeks;
    return {
      weekday,
      name,
      availableWeeks,
      completedWeeks,
      rate,
      reliable: rate !== null && rate >= RELIABLE_RATE,
      rare: rate !== null && rate <= RARE_RATE,
    };
  });

  const observedWeeks = weekStarts.length;
  const sufficient = observedWeeks >= MIN_OBSERVED_WEEKS;

  // Below the evidence floor the per-day counts are still returned — they are
  // just counts — but nothing is characterised as reliable or rare.
  if (!sufficient) {
    return {
      observedWeeks,
      sufficient: false,
      days: days.map((day) => ({ ...day, reliable: false, rare: false })),
      reliableDays: [],
      rareDays: [],
      capacityGap: 0,
    };
  }

  const reliableDays = days
    .filter((day) => day.reliable)
    .sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0) || a.weekday - b.weekday)
    .map((day) => day.weekday);

  const rareDays = days
    .filter((day) => day.rare && day.availableWeeks > 0)
    .sort((a, b) => (a.rate ?? 0) - (b.rate ?? 0) || a.weekday - b.weekday)
    .map((day) => day.weekday);

  return {
    observedWeeks,
    sufficient: true,
    days,
    reliableDays,
    rareDays,
    capacityGap: reliableDays.length - normalTarget,
  };
}

/**
 * One plain sentence describing the rhythm — or an honest refusal.
 *
 * Deliberately never tells the person to change the target. A shortfall
 * between reliable days and the target is stated as an observation, with the
 * two readings it could have, because the log cannot tell which is true.
 */
export function rhythmNote(profile: RhythmProfile, targetPerWeek: number): string {
  if (!profile.sufficient) {
    const remaining = MIN_OBSERVED_WEEKS - profile.observedWeeks;
    return `${remaining} more completed ${remaining === 1 ? "week" : "weeks"} before there is a pattern worth reading.`;
  }

  const names = (weekdays: readonly number[]): string => {
    const list = weekdays.map((weekday) => WEEKDAY_NAMES[weekday]!);
    if (list.length <= 1) return list[0] ?? "";
    return `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
  };

  if (profile.reliableDays.length === 0) {
    return "No weekday stands out yet — the check-ins are spread evenly rather than settled into a routine.";
  }

  const target = clamp(Math.round(targetPerWeek), 1, 7);
  const reliable = `${names(profile.reliableDays)} ${profile.reliableDays.length === 1 ? "is the day" : "are the days"} this usually happens.`;

  if (profile.capacityGap < 0) {
    const short = Math.abs(profile.capacityGap);
    const rare = profile.rareDays.length > 0 ? ` ${names(profile.rareDays.slice(0, 2))} rarely ${profile.rareDays.slice(0, 2).length === 1 ? "works" : "work"}.` : "";
    return `${reliable} That is ${short} short of a target of ${target}.${rare} Either a ${target}th day needs a place to live, or ${profile.reliableDays.length} is the honest number.`;
  }

  if (profile.capacityGap === 0) {
    return `${reliable} That is exactly the target of ${target} — the week has no slack in it.`;
  }

  return `${reliable} That is ${profile.capacityGap} more than the target of ${target}, so there is room for a missed day.`;
}
