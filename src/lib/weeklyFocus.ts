/**
 * A gentle, optional plan for this week — display only, local only.
 *
 * The app is otherwise purely retrospective: it tells you what happened, never
 * what to do next beyond the week's remaining arithmetic. This is the deliberate
 * exception — an opt-in panel on the Check-in tab that lets a person say "this
 * week I'd like to run on Tuesday and Thursday", rendered as a quiet rehearsal
 * that is never compared against what actually happens.
 *
 * The rules, and they are load-bearing:
 *  - **Local only.** Picks live in localStorage on this device. The week's
 *    actual record is server-side truth; mixing a throwaway intent into that
 *    would corrupt the ledger, and sending an intent anywhere would violate the
 *    product's "no prompts, no tracking" guarantee.
 *  - **Never evaluated.** Nothing in the app reads the picks except the panel
 *    itself. There is no "missed your plan" state, no streak bonus, no score.
 *  - **Per-week keying.** The picks belong to one seven-day window. A new week
 *    starts blank unless the picks are deliberately carried over — which is a
 *    button the person presses, never an assumption.
 *  - **Opt-in.** Default off, toggled in Manage, following the EveningNudge
 *    precedent (inline calm text, never a push/email/browser notification).
 */

import { addDays, startOfWeek, weekdayOf, WEEKDAY_NAMES, type WeekStart } from "./date";
import { notifyStoredFlag } from "./storedFlag";

/** Opt-in flag. Stored as `"1"`/`"0"`, default off (absent = off). */
export const WEEKLY_FOCUS_KEY = "habit-tracker-weekly-focus";
/** Picks for one week: habit id → up to 7 ISO day labels. */
export const WEEKLY_FOCUS_PLAN_KEY = "habit-tracker-weekly-focus-plan";
/** The week-start the saved picks belong to. */
export const WEEKLY_FOCUS_WEEK_KEY = "habit-tracker-weekly-focus-week";

export function readWeeklyFocusOptIn(): boolean {
  try {
    return globalThis.localStorage?.getItem(WEEKLY_FOCUS_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeWeeklyFocusOptIn(enabled: boolean): void {
  try {
    globalThis.localStorage?.setItem(WEEKLY_FOCUS_KEY, enabled ? "1" : "0");
  } catch {
    // Blocked storage — the focus simply stays off.
  }
  // Same-tab readers subscribe rather than re-read, so the write notifies.
  notifyStoredFlag(WEEKLY_FOCUS_KEY);
}

/** The week of ISO days a focus belongs to, used to reset on week rollover. */
export function currentFocusWeek(today: string, weekStart: WeekStart): string {
  return startOfWeek(today, weekStart);
}

/** All seven days of the week containing `weekStart`, oldest first. */
export function weekDays(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
}

export type WeeklyFocusPlan = Record<string, string[]>;

function readRaw(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/**
 * The saved picks, or `{}` when there are none for this week. A plan saved for
 * a *different* week is not returned — carrying anything forward is the review
 * step's explicit choice, never an accident — so a stale bundle expires
 * silently rather than haunting the new week.
 */
export function readWeeklyFocusPlan(weekStart: string): WeeklyFocusPlan {
  if (readRaw(WEEKLY_FOCUS_WEEK_KEY) !== weekStart) return {};
  try {
    const raw = readRaw(WEEKLY_FOCUS_PLAN_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const plan: WeeklyFocusPlan = {};
    for (const [id, days] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof id !== "string" || !Array.isArray(days)) continue;
      const valid = days.filter((d): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d));
      plan[id] = [...new Set(valid)].sort();
    }
    return plan;
  } catch {
    return {};
  }
}

/**
 * Replaces the saved picks for `weekStart`. `days` outside that week are
 * dropped rather than persisted — a plan day must belong to the week it plans.
 */
export function writeWeeklyFocusPlan(weekStart: string, plan: WeeklyFocusPlan): void {
  const days = new Set(weekDays(weekStart));
  const clean: WeeklyFocusPlan = {};
  for (const [id, picked] of Object.entries(plan)) {
    if (typeof id !== "string") continue;
    clean[id] = [...new Set(picked)].filter((d) => days.has(d)).sort();
  }
  try {
    globalThis.localStorage?.setItem(WEEKLY_FOCUS_PLAN_KEY, JSON.stringify(clean));
    globalThis.localStorage?.setItem(WEEKLY_FOCUS_WEEK_KEY, weekStart);
  } catch {
    // Blocked storage — the plan simply does not persist.
  }
}

/** Short weekday label for a day, e.g. "Tue". */
export function shortDayLabel(day: string): string {
  return (WEEKDAY_NAMES[weekdayOf(day)] ?? day).slice(0, 3);
}

/** "Tue, Thu" — the days picked for one habit, or "" when none. */
export function pickedDaysSummary(days: readonly string[]): string {
  if (days.length === 0) return "";
  return days.map(shortDayLabel).join(", ");
}
