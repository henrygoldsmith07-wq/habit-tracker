"use client";

import { daysBetween } from "./date";
import type { HabitSchedule } from "./schedule";
import { hasPlannedDays } from "./schedule";
import { notifyStoredFlag } from "./storedFlag";

/**
 * A quiet, opt-in reminder for a habit that named its days.
 *
 * This follows the same rules as the evening nudge (`nudge.ts`): it never
 * leaves the page. There are no browser notifications, no push, no sound —
 * a single inline line, shown only when the person asked for it, only on a
 * day the habit was actually planned for, and only while it is still undone.
 *
 * It is offered only for habits with named days or an interval. A flexible
 * habit has no "planned today" to be true, so there is nothing to remind
 * about — inventing one would re-introduce the schedule the person declined.
 *
 * Default off. No permission prompt, no vibration, no badge. The reminder
 * is a sentence in the list, not an interruption.
 */

export const HABIT_REMINDER_KEY = "habit-tracker-reminder";

/** The per-habit storage key, shared by the writer and both reactive readers. */
export function habitReminderKey(habitId: string): string {
  return `${HABIT_REMINDER_KEY}:${habitId}`;
}

/**
 * The hour a reminder may first appear.
 *
 * The morning has had its chance by now, yet the evening still lies ahead —
 * so a reminder is information about the day, not a verdict on it. This is a
 * floor, not a schedule: the reminder simply stays hidden before it.
 */
export const REMINDER_HOUR = 12;

/**
 * Resolves which storage to read, honouring an explicit override.
 *
 * `explicit !== undefined` rather than `explicit ?? …`: with `??`, passing an
 * explicit `null` to mean "no storage" would fall through to the real
 * `localStorage`. Tests rely on being able to pass `null`.
 */
function reminderStorage(explicit?: Pick<Storage, "getItem"> | null): Pick<Storage, "getItem"> | null {
  if (explicit !== undefined) return explicit;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Whether the person asked to be reminded about this habit. Default off. */
export function readHabitReminder(
  habitId: string,
  explicit?: Pick<Storage, "getItem"> | null,
): boolean {
  try {
    return reminderStorage(explicit)?.getItem(habitReminderKey(habitId)) === "1";
  } catch {
    return false;
  }
}

/** Opt in or out for one habit. Storage failures leave the reminder off. */
export function writeHabitReminder(habitId: string, enabled: boolean): void {
  try {
    const store = globalThis.localStorage;
    if (!store) return;
    const key = habitReminderKey(habitId);
    if (enabled) store.setItem(key, "1");
    else store.removeItem(key);
    // The detail panel, the Today line and other tabs all read this flag.
    // Without the notification they kept showing the old value until reload —
    // exactly the stale-toggle bug useStoredFlag exists to prevent.
    notifyStoredFlag(key);
  } catch {
    // Blocked storage — the reminder simply stays off.
  }
}

/**
 * Whether `todayISO` is a day this habit planned, per its own rhythm.
 *
 * A `specific_days` habit planned today when today's weekday is among its
 * named days. An `interval` habit planned today when the days elapsed since
 * its anchor — the day it was created, which is where the rhythm starts — is
 * a whole multiple of the interval.
 *
 * A `weekly` habit never planned any particular day, so the answer is false:
 * there is no honest sense in which today was "planned".
 */
export function isPlannedToday(
  schedule: HabitSchedule,
  todayISO: string,
  anchorDay: string,
): boolean {
  if (schedule.kind === "specific_days") {
    // Weekday from the local calendar day string, not from a Date in a local
    // timezone: the unit of record is the string, so the weekday must come
    // from the string too.
    const weekday = new Date(`${todayISO}T00:00:00Z`).getUTCDay();
    return schedule.days.includes(weekday);
  }
  if (schedule.kind === "interval" && schedule.intervalDays) {
    const elapsed = daysBetween(anchorDay, todayISO);
    // The rhythm starts at the anchor; a day before it simply has not
    // arrived yet, so the modulo must not wrap it into a planned day.
    return elapsed >= 0 && elapsed % schedule.intervalDays === 0;
  }
  return false;
}

/**
 * Pure check for whether the inline reminder line is visible.
 *
 * Every condition is a parameter, so tests never mock a clock. The reminder
 * appears only when: the person opted in, the habit planned today, today's
 * check-in has not happened, the habit has planned days at all, and the day
 * is past noon local time. Any other combination stays silent.
 */
export function shouldShowReminder(
  enabled: boolean,
  plannedToday: boolean,
  doneToday: boolean,
  hour24: number,
): boolean {
  return enabled && plannedToday && !doneToday && hour24 >= REMINDER_HOUR;
}

/**
 * The one sentence the reminder says.
 *
 * Written to the same rules as every other string this feature ships: it
 * states the plan, not a debt. The day is simply not over yet, so the line
 * never frames the habit as behind. The named-day phrasing carries the
 * person's own words back to them.
 */
export function reminderLine(name: string, kind: HabitSchedule["kind"]): string {
  if (kind === "interval") return `Today is one of your every-few-days days for ${name}. Any day still counts.`;
  return `Today is one of your planned days for ${name}. Any other day still counts too.`;
}

/**
 * Whether a reminder is even offerable for this habit.
 *
 * A flexible habit has no days to compare against, so no reminder is
 * offered — the toggle is not merely ignored, it is not shown.
 */
export function reminderOfferable(schedule: HabitSchedule): boolean {
  return hasPlannedDays(schedule);
}
