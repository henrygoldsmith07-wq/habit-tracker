"use client";

import { addDays, WEEK_START_LABELS, type WeekStart } from "./date";

/**
 * How a habit is meant to happen, beyond "N times a week".
 *
 * "3 times a week" is genuinely flexible and deliberately so. But it is not the
 * only shape a real life has: gym is Monday, Wednesday, Friday; reading is any
 * four days; a medication is every second day. Encoding only the weekly count
 * forces the person to keep that shape in their head and in the habit's *name*
 * ("Read 20min 3x/wk"), where the app cannot help them see it.
 *
 * One invariant governs everything here, and it is the reason this module is
 * separate from targets.ts:
 *
 *   **`target_per_week` stays the only bar.** A rhythm changes when a habit is
 *   *planned*, never what counts as success. Adaptive targets, resilience,
 *   streaks and the historical target schedule all continue to read the weekly
 *   bar exactly as before.
 *
 * That is what lets this ship without touching the correctness work. A rhythm
 * answers "when do I expect to do this?"; the bar answers "am I keeping up?".
 * Conflating them is how a tracker turns a flexible goal into a fixed schedule
 * and then marks you down for the difference.
 */

export type ScheduleKind =
  /** Any `target_per_week` days, whenever they come. The flexible default. */
  | "weekly"
  /** Named weekdays — "Gym on Mon, Wed, Fri". */
  | "specific_days"
  /** A repeating interval — "every 2 days", regardless of weekday. */
  | "interval";

export interface HabitSchedule {
  kind: ScheduleKind;
  /** For `specific_days`: weekday indices 0-6, sorted, unique. Empty otherwise. */
  days: number[];
  /** For `interval`: days between planned occurrences, 1-14. Null otherwise. */
  intervalDays: number | null;
  /** Optional effort hint, e.g. 20 for "Read 20min". Never affects the bar. */
  durationMinutes: number | null;
  /** Optional amount, e.g. 3 with unitLabel "glasses". Never affects the bar. */
  targetQuantity: number | null;
  unitLabel: string | null;
  /** A soft time-of-day hint. Never scheduled, never nagged about. */
  preferredTime: string | null;
}

export const SCHEDULE_KINDS: readonly ScheduleKind[] = ["weekly", "specific_days", "interval"];

/** The neutral schedule: a weekly count and nothing pinned to a day. */
export const DEFAULT_SCHEDULE: HabitSchedule = {
  kind: "weekly",
  days: [],
  intervalDays: null,
  durationMinutes: null,
  targetQuantity: null,
  unitLabel: null,
  preferredTime: null,
};

/** Longest interval worth expressing. Past a fortnight it is just "rarely". */
const MAX_INTERVAL_DAYS = 14;
const MAX_DURATION_MINUTES = 24 * 60;
const MAX_QUANTITY = 10_000;
const MAX_UNIT_LENGTH = 24;

const intInRange = (value: unknown, min: number, max: number): number | null => {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) return null;
  return n;
};

const trimmedOrNull = (value: unknown, maxLength: number): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
};

/**
 * Coerces anything into a usable schedule, discarding what it cannot trust.
 *
 * This runs on values that arrived over an API or inside an imported file, so
 * every field is treated as hostile: an unknown kind falls back to `weekly`,
 * weekday indices are filtered to 0-6 and de-duplicated, and an interval of 0 or
 * -3 is dropped rather than becoming a modulo by zero.
 *
 * A kind whose own required field is missing also degrades to `weekly`. A
 * half-specified rhythm is worse than a flexible one, because the app would
 * then claim to know a schedule it does not have.
 */
export function normaliseSchedule(input: unknown): HabitSchedule {
  const raw = (input ?? {}) as Record<string, unknown>;

  let kind = SCHEDULE_KINDS.includes(raw.kind as ScheduleKind)
    ? (raw.kind as ScheduleKind)
    : "weekly";

  const days = Array.isArray(raw.days)
    ? [...new Set(raw.days.map((d) => intInRange(d, 0, 6)).filter((d): d is number => d !== null))].sort(
        (a, b) => a - b,
      )
    : [];

  const intervalDays = intInRange(raw.intervalDays, 1, MAX_INTERVAL_DAYS);

  // Degrade rather than trust: a rhythm missing its own field is not a rhythm.
  if (kind === "specific_days" && days.length === 0) kind = "weekly";
  if (kind === "interval" && intervalDays === null) kind = "weekly";

  return {
    kind,
    // `weekly` keeps no weekday claim at all, so stale days cannot resurface
    // the moment someone switches back to a flexible habit.
    days: kind === "specific_days" ? days : [],
    intervalDays: kind === "interval" ? intervalDays : null,
    durationMinutes: intInRange(raw.durationMinutes, 1, MAX_DURATION_MINUTES),
    targetQuantity: intInRange(raw.targetQuantity, 1, MAX_QUANTITY),
    unitLabel: trimmedOrNull(raw.unitLabel, MAX_UNIT_LENGTH),
    preferredTime: trimmedOrNull(raw.preferredTime, MAX_UNIT_LENGTH),
  };
}

/**
 * The weekly bar implied by a rhythm, or null when the rhythm implies none.
 *
 * Used to *seed* `target_per_week` when someone picks a shape in the form — a
 * habit with three named days has, by definition, a three-day bar. It is never
 * applied to an existing habit: raising or lowering a bar is a decision the
 * person makes, and is versioned as one.
 */
export function weeklyTargetFor(schedule: HabitSchedule): number | null {
  if (schedule.kind === "specific_days") return schedule.days.length;
  if (schedule.kind === "interval" && schedule.intervalDays) {
    // Every 2 days is about 3-4 a week. Rounding to the nearer whole is
    // honest: the bar exists to be met, not to be technically exact.
    return Math.max(1, Math.min(7, Math.round(7 / schedule.intervalDays)));
  }
  return null;
}

/**
 * The planned day labels within one week.
 *
 * Empty for a `weekly` habit, because any day will do — inventing a set of
 * "planned" days for a flexible habit would be a fiction the UI might present
 * as fact.
 */
export function plannedDaysInWeek(
  schedule: HabitSchedule,
  weekStartISO: string,
  anchorDay: string,
): string[] {
  if (schedule.kind === "specific_days") {
    const planned: string[] = [];
    for (let offset = 0; offset < 7; offset += 1) {
      const day = addDays(weekStartISO, offset);
      if (schedule.days.includes(new Date(`${day}T00:00:00Z`).getUTCDay())) planned.push(day);
    }
    return planned;
  }

  if (schedule.kind === "interval" && schedule.intervalDays) {
    const step = schedule.intervalDays;
    const planned: string[] = [];
    for (let offset = 0; offset < 7; offset += 1) {
      const day = addDays(weekStartISO, offset);
      const elapsed = daysBetween(anchorDay, day);
      // The anchor is where the rhythm starts; a day before it is not yet
      // "due", it simply has not arrived.
      if (elapsed >= 0 && elapsed % step === 0) planned.push(day);
    }
    return planned;
  }

  return [];
}

/** Whole days from `from` to `to`; negative when `to` comes first. */
function daysBetween(from: string, to: string): number {
  const anchor = (iso: string): number => {
    const [y, m, d] = iso.split("-").map(Number);
    return Date.UTC(y!, m! - 1, d!);
  };
  return Math.round((anchor(to) - anchor(from)) / 86_400_000);
}

/** True when this habit claims particular days, so a "left this week" is meaningful. */
export function hasPlannedDays(schedule: HabitSchedule): boolean {
  return schedule.kind === "specific_days" || schedule.kind === "interval";
}

/**
 * A short plain-English description of the rhythm, for the form and detail view.
 *
 * Written to be read, not parsed. It states the expectation and never implies
 * that a day outside it is a loss.
 */
export function describeRhythm(schedule: HabitSchedule, weekStart: WeekStart = 0): string {
  if (schedule.kind === "specific_days") {
    return `On ${schedule.days.map((d) => WEEK_START_LABELS[d as WeekStart]).join(", ")}. Any other day still counts.`;
  }
  if (schedule.kind === "interval" && schedule.intervalDays) {
    return `Every ${schedule.intervalDays} day${schedule.intervalDays === 1 ? "" : "s"}, whatever day that lands on. About ${weeklyTargetFor(schedule)} times a week.`;
  }
  return `Any day of the week, starting ${WEEK_START_LABELS[weekStart]}.`;
}
