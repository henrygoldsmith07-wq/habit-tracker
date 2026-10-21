/**
 * The only reminder Habit ever sends — and it never leaves the page.
 *
 * There are no push notifications, emails, or Notification API calls anywhere
 * in this app. The single exception is an opt-in, inline evening line on the
 * check-in screen (naming how many habits are still open, as an invitation),
 * shown only after 6pm local time when at least one habit is still undone.
 * Default off, toggled in Manage.
 */

import { notifyStoredFlag } from "./storedFlag";

export const EVENING_NUDGE_KEY = "habit-tracker-evening-nudge";
export const EVENING_NUDGE_HOUR = 18;

/**
 * Resolves which storage to read, honouring an explicit override.
 *
 * `explicit !== undefined` rather than `explicit ?? …`: with `??`, passing an
 * explicit `null` to mean "no storage" would fall through to
 * `globalThis.localStorage` and read the real thing. Every other storage helper
 * in this app (`mirror.resolveStorage`, `safeStorage`) treats an explicit
 * value as authoritative, and tests rely on being able to pass `null`.
 */
function nudgeStorage(explicit?: Pick<Storage, "getItem"> | null): Pick<Storage, "getItem"> | null {
  if (explicit !== undefined) return explicit;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readEveningNudge(explicit?: Pick<Storage, "getItem"> | null): boolean {
  try {
    const storage = nudgeStorage(explicit);
    return storage?.getItem(EVENING_NUDGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeEveningNudge(enabled: boolean): void {
  try {
    globalThis.localStorage?.setItem(EVENING_NUDGE_KEY, enabled ? "1" : "0");
  } catch {
    // Blocked storage — the nudge simply stays off.
  }
  // Same-tab readers subscribe rather than re-read, so the write notifies.
  notifyStoredFlag(EVENING_NUDGE_KEY);
}

/** Pure check so tests can pass an hour without mocking clocks. */
export function shouldShowEveningNudge(
  enabled: boolean,
  hour24: number,
  undoneCount: number,
): boolean {
  return enabled && hour24 >= EVENING_NUDGE_HOUR && undoneCount > 0;
}
