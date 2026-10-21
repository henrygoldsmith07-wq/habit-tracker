/**
 * Intentional inactivity, as first-class intervals rather than a boolean.
 *
 * A habit that someone deliberately set aside for six weeks is not a habit that
 * failed for six weeks. The old model had only `archived: boolean`, so a
 * restored habit carried a six-week hole in its ledger: the longest-gap metric
 * read "6", the comeback rate counted a return the person never had to make,
 * and the adaptive floor drew a recovery step off weeks they were not trying.
 *
 * Pauses are intervals of local calendar days during which the habit was not
 * expected to do anything. Weeks fully or mostly inside a pause are *not
 * observed*: they are excluded rather than scored as zero. Nothing about the
 * habit's target or history is changed by pausing.
 */

export interface PauseInterval {
  /** First inactive local day, inclusive. */
  startDay: string;
  /** Last inactive local day, inclusive. Null while the pause is still open. */
  endDay: string | null;
}

export type PauseList = readonly PauseInterval[];

function validDay(day: unknown): day is string {
  return typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day);
}

/**
 * Drops malformed intervals and orders the rest chronologically.
 *
 * An interval that ends before it starts is malformed, not merely unusual: no
 * day can belong to it, and keeping it would let a corrupt row exclude a range
 * of weeks from someone's ledger for no reason at all.
 */
export function normalisePauses(pauses: readonly PauseInterval[]): PauseList {
  return pauses
    .filter((p) => p && validDay(p.startDay))
    .map((p) => ({ startDay: p.startDay, endDay: validDay(p.endDay) ? p.endDay : null }))
    .filter((p) => p.endDay === null || p.endDay >= p.startDay)
    .sort((a, b) => (a.startDay < b.startDay ? -1 : a.startDay > b.startDay ? 1 : 0));
}

/** True when `day` falls inside any pause. An open pause extends to the end of time. */
export function isPaused(pauses: PauseList, day: string): boolean {
  return normalisePauses(pauses).some((p) => day >= p.startDay && (p.endDay === null || day <= p.endDay));
}

/** How many days of `weekStart`'s week are not paused. Range 0-7. */
export function activeDaysInWeek(pauses: PauseList, weekStart: string, weekEnd: string): number {
  let active = 0;
  // The caller supplies a 7-day window; walk it without importing date helpers
  // here so this module stays a pure interval helper.
  const startMs = Date.parse(`${weekStart}T00:00:00Z`);
  for (let offset = 0; offset < 7; offset += 1) {
    const day = new Date(startMs + offset * 86_400_000).toISOString().slice(0, 10);
    if (day > weekEnd) break;
    if (!isPaused(pauses, day)) active += 1;
  }
  return active;
}

/**
 * A week counts as intentionally inactive — and is therefore excluded from the
 * ledger — when most of it was paused. A week that overlaps a pause by only a
 * day or two is still a real week: the person was around for it.
 */
export function isPausedWeek(pauses: PauseList, weekStart: string, weekEnd: string): boolean {
  const active = activeDaysInWeek(pauses, weekStart, weekEnd);
  return active < 4;
}