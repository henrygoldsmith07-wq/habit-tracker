/**
 * Local-calendar date helpers, all working on "YYYY-MM-DD" strings.
 *
 * Everything here is deliberately timezone-safe in the way that matters for a
 * habit log: the *local* calendar day is the unit, not an instant. "Today"
 * comes from the local components of a Date, so it is the day the person is
 * living in, whatever the machine's zone.
 *
 * Calendar arithmetic (addDays, startOfWeekISO, lastNDays) is anchored to UTC
 * internally: a YYYY-MM-DD string maps to exactly one epoch day, and adding
 * whole days to that anchor can never be bent by DST transitions — including
 * zones where local midnight does not exist (or exists twice) on transition
 * nights. The inputs and outputs stay plain local calendar labels.
 */

const MS_PER_DAY = 86_400_000;

const pad = (value: number): string => String(value).padStart(2, "0");

/** The local calendar day of `date`, as "YYYY-MM-DD". */
export function toISODate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Today, in the local calendar. */
export function todayISO(): string {
  return toISODate(new Date());
}

/**
 * The local calendar day on which a stored UTC instant happened.
 *
 * `created_at` is an instant ("2025-09-06T18:30:00.000Z"), not a calendar label.
 * Slicing its first ten characters yields the *UTC* date, which is the wrong day
 * for anyone whose local calendar has already rolled over — and that would put
 * the habit's first week in the wrong bucket for the ledger. The whole log is
 * local-day based, so the creation instant is converted to the local day the
 * person actually created it on.
 *
 * Values that are already "YYYY-MM-DD" labels are passed through untouched.
 */
export function localDayOf(instant: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(instant)) return instant;
  const parsed = new Date(instant);
  if (Number.isNaN(parsed.getTime())) return instant.slice(0, 10);
  return toISODate(parsed);
}

/** Parses "YYYY-MM-DD" as a *local* date (never UTC). */
export function parseISO(iso: string): Date {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year!, month! - 1, day!);
}

/**
 * The single epoch-day anchor for a calendar label. Unlike `parseISO`, this
 * never touches local wall-clock rules, so every string maps to exactly one
 * integer regardless of timezone or DST.
 */
function utcAnchor(iso: string): number {
  const [year, month, day] = iso.split("-").map(Number);
  return Date.UTC(year!, month! - 1, day!);
}

/** Formats an epoch-day anchor back to its "YYYY-MM-DD" label. */
function fromUtcAnchor(anchor: number): string {
  return new Date(anchor).toISOString().slice(0, 10);
}

/** True when `iso` is a real calendar date (rejects, e.g., 2025-02-30). */
export function isValidISODate(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [year, month, day] = iso.split("-").map(Number);
  const utc = new Date(Date.UTC(year!, month! - 1, day!));
  return utc.getUTCFullYear() === year && utc.getUTCMonth() === month! - 1 && utc.getUTCDate() === day;
}

/** Adds `n` days to a local date, crossing month and year boundaries safely. */
export function addDays(iso: string, n: number): string {
  return fromUtcAnchor(utcAnchor(iso) + n * MS_PER_DAY);
}

/**
 * Which weekday a week starts on, as a JS day index (0 = Sunday).
 *
 * Sunday-start is the historical default and stays the default: changing it
 * silently would move every boundary in every existing account's history. It is
 * a parameter now so a person whose week genuinely starts on Monday can say so,
 * and so the rest of the app stops hard-coding the assumption.
 */
export type WeekStart = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export const DEFAULT_WEEK_START: WeekStart = 0;

export const WEEK_START_LABELS: Record<WeekStart, string> = {
  0: "Sunday",
  1: "Monday",
  2: "Tuesday",
  3: "Wednesday",
  4: "Thursday",
  5: "Friday",
  6: "Saturday",
};

/** Coerces arbitrary input to a valid week start, defaulting to Sunday. */
export function toWeekStart(value: unknown): WeekStart {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 6 ? (n as WeekStart) : DEFAULT_WEEK_START;
}

/**
 * The first day of the week containing `iso`.
 *
 * The weekday of a calendar label is zone-free, so this stays exact regardless
 * of the viewer's timezone or a DST transition on the boundary day.
 */
export function startOfWeek(iso: string, weekStart: WeekStart = DEFAULT_WEEK_START): string {
  const anchor = utcAnchor(iso);
  const weekday = new Date(anchor).getUTCDay();
  return fromUtcAnchor(anchor - (((weekday - weekStart + 7) % 7) as number) * MS_PER_DAY);
}

/**
 * Sunday-start weeks, for callers that have not yet been given a week-start
 * preference. Kept as a named alias so every remaining use site is a visible
 * decision rather than an accident.
 */
export function startOfWeekISO(iso: string): string {
  return startOfWeek(iso, DEFAULT_WEEK_START);
}

/** `count` consecutive days ending at `endISO` (inclusive), oldest first. */
export function lastNDays(count: number, endISO: string): string[] {
  const days: string[] = [];
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    days.push(addDays(endISO, -offset));
  }
  return days;
}

/**
 * Milliseconds from `now` until the next local midnight — used by the hook to
 * roll "today" over when a tab is left open across the night. Pure, so tests
 * can pin clocks. Always positive; never zero even at exact midnight.
 */
export function msUntilNextLocalMidnight(now: Date): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
  const delta = next.getTime() - now.getTime();
  return delta > 0 ? delta : delta + MS_PER_DAY;
}
