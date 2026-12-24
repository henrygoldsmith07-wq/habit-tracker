/**
 * The local Pulse mirror and its opt-in flag.
 *
 * Habit keeps its rows in its own database, so unlike the other first-party
 * apps there is no native localStorage state for Pulse to read. Instead the
 * hook mirrors every loaded habit and check-in under a shared key
 * (`habit-tracker-state-v1`), and Pulse's same-origin connector reads that
 * key — same as Forq, just written rather than intrinsic. The `day` field is
 * this device's local today at mirror time; Pulse uses it to stop
 * synthesising before the day is over.
 *
 * The mirror is gated by an opt-in flag under its own key, so revoking it
 * stops the data flow at the source: the flag is what Pulse's connector
 * checks before reading anything, and revoking also deletes the mirror
 * outright. Consent lives in the app and is read by Pulse — one source of
 * truth, never two that can disagree.
 *
 * Schema contract. The consuming reader is Pulse's
 * `createHabitSameOriginConnector`, which lives in the Pulse app's own
 * repository (apps/pulse/src/connectors/habit.ts) — this repository is the
 * standalone habit-tracker and does not contain that path:
 *  - Row shapes are exactly what Pulse's reader expects: habits keep
 *    snake_case columns; checkins keep {habit_id, day, completed}.
 *  - `schemaVersion` is additive: readers that predate it ignore it, and it
 *    lets future readers detect which quality rules produced the mirror.
 *  - Quality rules enforced here (v2): no optimistic placeholders (temp ids),
 *    only real completions (`completed !== false`), and deterministic ordering
 *    so consumers see stable diffs between mirrors.
 *
 * This file owns both shapes. Change both apps or neither.
 */

import type { DbCheckin, DbHabit } from "./types";
import { CACHE_KEY, DATA_CHANGED_KEY, QUEUE_KEY } from "./storage";
import { CATEGORY_LABELS_KEY, CATEGORY_OPT_IN_KEY } from "./categoryStore";
import { EARLY_WEEKS_SEEN_KEY, ONBOARDING_SEEN_KEY } from "./firstRun";
import { REVIEW_SEEN_KEY } from "./weekReview";
import { WEEKLY_FOCUS_KEY, WEEKLY_FOCUS_PLAN_KEY, WEEKLY_FOCUS_WEEK_KEY } from "./weeklyFocus";
import { EVENING_NUDGE_KEY } from "./nudge";
import { HABIT_REMINDER_KEY } from "./reminder";

/** Shared with Pulse's `HABIT_STORAGE_KEY`. Change both or neither. */
export const HABIT_STORAGE_KEY = "habit-tracker-state-v1";

/** Shared with Pulse's `HABIT_PULSE_OPT_IN_KEY`. Change both or neither. */
export const PULSE_OPT_IN_KEY = "habit-tracker-pulse-opt-in";

/**
 * Version of the mirrored payload shape. v2 adds `schemaVersion`, filters
 * placeholder rows, and guarantees ordering. Bump only with a documented
 * consumer update in Pulse's habit connector.
 */
export const MIRROR_SCHEMA_VERSION = 2;

/** Every storage key this app writes locally — used when wiping the footprint. */
export const LOCAL_KEYS = [
  HABIT_STORAGE_KEY,
  PULSE_OPT_IN_KEY,
  QUEUE_KEY,
  CACHE_KEY,
  CATEGORY_OPT_IN_KEY,
  CATEGORY_LABELS_KEY,
  // Planning and review state is local, but it still belongs to the account
  // that created it. Leaving it behind on a shared browser would let the next
  // person inherit a plan or a suppressed week review.
  WEEKLY_FOCUS_KEY,
  WEEKLY_FOCUS_PLAN_KEY,
  WEEKLY_FOCUS_WEEK_KEY,
  REVIEW_SEEN_KEY,
  ONBOARDING_SEEN_KEY,
  EARLY_WEEKS_SEEN_KEY,
  // The evening nudge is an opt-in like any other: the next account on this
  // browser must not inherit it. Per-habit reminder flags live under dynamic
  // keys (`habit-tracker-reminder:<id>`) and are swept by prefix in
  // clearLocalFootprint.
  EVENING_NUDGE_KEY,
] as const;

/** The slice of storage this module needs, so tests can pass a fake. */
export interface MirrorStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  /** Optional enumeration, so prefix-scoped keys (per-habit reminders) can be swept. */
  readonly length?: number;
  key?(index: number): string | null;
}

function resolveStorage(explicit?: MirrorStorageLike): MirrorStorageLike | null {
  if (explicit !== undefined) return explicit;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export interface HabitLocalMirror {
  schemaVersion: typeof MIRROR_SCHEMA_VERSION;
  /** Real persisted habits only — no offline placeholders. Sorted by sort_order. */
  habits: DbHabit[];
  /** Real completions only — sorted by (day, habit_id) for stable diffs. */
  checkins: DbCheckin[];
  /** The app's local calendar day at mirror time, YYYY-MM-DD. */
  day: string;
  /** IANA zone `day` (and every check-in) was recorded in — event provenance. */
  timezone: string;
  /** When this snapshot was written, for freshness probes. */
  mirroredAt: string;
}

/** Optimistic offline rows carry synthetic ids; they are not facts yet. */
function isPlaceholder(habit: DbHabit): boolean {
  return habit.id.startsWith("temp-");
}

/** Best available IANA zone; always falls back to UTC. */
function deviceTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function buildLocalMirror(
  rawHabits: readonly DbHabit[],
  rawCheckins: readonly DbCheckin[],
  day: string,
  mirroredAt?: string,
): HabitLocalMirror {
  const habits = rawHabits
    .filter((h) => !isPlaceholder(h))
    .slice()
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const checkins = rawCheckins
    .filter((c) => c.completed !== false)
    .slice()
    .sort((a, b) =>
      a.day < b.day ? -1 : a.day > b.day ? 1 : a.habit_id < b.habit_id ? -1 : a.habit_id > b.habit_id ? 1 : 0,
    );
  return {
    schemaVersion: MIRROR_SCHEMA_VERSION,
    habits,
    checkins,
    day,
    timezone: deviceTimezone(),
    mirroredAt: mirroredAt ?? new Date().toISOString(),
  };
}

/** Best-effort write; a blocked or full storage must never break the app. */
export function writeLocalMirror(mirror: HabitLocalMirror, explicit?: MirrorStorageLike): void {
  const storage = resolveStorage(explicit);
  if (!storage) return;
  try {
    storage.setItem(HABIT_STORAGE_KEY, JSON.stringify(mirror));
  } catch {
    // Storage can be blocked (Safari private mode) or full; the app keeps
    // working, Pulse just has no mirror to read.
  }
}

/** Delete the mirror — what revoking consent means for the data itself. */
export function clearLocalMirror(explicit?: MirrorStorageLike): void {
  const storage = resolveStorage(explicit);
  if (!storage) return;
  try {
    storage.removeItem(HABIT_STORAGE_KEY);
  } catch {
    // Nothing sensible to do if removal is blocked; the flag gate still holds.
  }
}

/** Read the opt-in flag. Anything other than the explicit on-value is off. */
export function readPulseOptIn(explicit?: MirrorStorageLike): boolean {
  const storage = resolveStorage(explicit);
  if (!storage) return false;
  try {
    return storage.getItem(PULSE_OPT_IN_KEY) === "1";
  } catch {
    return false;
  }
}

/** Set the flag. Revoking also removes the mirror, so the flow stops now. */
export function writePulseOptIn(enabled: boolean, explicit?: MirrorStorageLike): void {
  const storage = resolveStorage(explicit);
  if (!storage) return;
  try {
    storage.setItem(PULSE_OPT_IN_KEY, enabled ? "1" : "0");
    if (!enabled) storage.removeItem(HABIT_STORAGE_KEY);
  } catch {
    // Blocked storage cannot hold the flag; the reader treats absence as off.
  }
}

/**
 * Wipe every local trace of the app: mirror, consent flag, offline queue,
 * cache. Called on sign-out and account deletion so the next user of this
 * browser starts from nothing.
 */
export function clearLocalFootprint(explicit?: MirrorStorageLike): void {
  const storage = resolveStorage(explicit);
  if (!storage) return;
  for (const key of [...LOCAL_KEYS, DATA_CHANGED_KEY]) {
    try {
      storage.removeItem(key);
    } catch {
      // Blocked removal cannot be forced; the flag gate still holds.
    }
  }
  // Per-habit reminder flags are stored under `habit-tracker-reminder:<id>`,
  // so they cannot be listed in LOCAL_KEYS; sweep every key with the prefix.
  try {
    if (typeof storage.length === "number" && typeof storage.key === "function") {
      const reminderKeys: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key !== null && key.startsWith(`${HABIT_REMINDER_KEY}:`)) reminderKeys.push(key);
      }
      for (const key of reminderKeys) storage.removeItem(key);
    }
  } catch {
    // Blocked enumeration cannot be forced; the flag gate still holds.
  }
}
