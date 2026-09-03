/**
 * The only reminder Habit ever sends — and it never leaves the page.
 *
 * There are no push notifications, emails, or Notification API calls anywhere
 * in this app. The single exception is an opt-in, inline evening line on the
 * check-in screen ("did you mean to skip?"), shown only after 6pm local time
 * when at least one habit is still undone. Default off, toggled in Manage.
 */

export const EVENING_NUDGE_KEY = "habit-tracker-evening-nudge";
export const EVENING_NUDGE_HOUR = 18;

export function readEveningNudge(explicit?: Pick<Storage, "getItem"> | null): boolean {
  try {
    const storage = explicit ?? globalThis.localStorage ?? null;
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
}

/** Pure check so tests can pass an hour without mocking clocks. */
export function shouldShowEveningNudge(
  enabled: boolean,
  hour24: number,
  undoneCount: number,
): boolean {
  return enabled && hour24 >= EVENING_NUDGE_HOUR && undoneCount > 0;
}
