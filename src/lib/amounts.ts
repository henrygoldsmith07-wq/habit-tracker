/**
 * Quantity ("how much", not "did I") — a deterministic read of the `value` a
 * person optionally attaches to a check-in: miles run, pages read, minutes
 * meditated.
 *
 * This exists to make the amount feature *pay off*. A stored value nothing
 * reads is a dead column; this turns it into the same kind of evidence-backed,
 * never-judged observation the rest of the app makes. It follows the app's three
 * rules exactly:
 *
 *  - **Evidence or nothing.** A trend needs a real earlier half and a real
 *    recent half (several amounts each). Below that it returns no claim rather
 *    than a sentence about one or two numbers.
 *  - **Description, never verdict.** "Rising", "steady" and "falling" describe
 *    the sequence; none of them is good or bad.
 *  - **No model, no network.** Pure arithmetic over the stored amounts, so it
 *    can be unit-tested without a browser or a database.
 */

import { isValidISODate } from "./date";

export interface AmountEntry {
  /** Local calendar day the amount was recorded on. */
  day: string;
  /** A non-negative quantity. */
  value: number;
}

export type AmountTrend = "rising" | "steady" | "falling" | "unknown";

export interface AmountStats {
  /** How many completed days carried an amount. */
  count: number;
  /** Sum of every logged amount, or null when none. */
  total: number | null;
  /** Median amount across the whole log, or null when none. */
  typical: number | null;
  /** The single largest amount logged, or null. */
  best: number | null;
  /** The most recent amounts, oldest-first and bounded. */
  recent: AmountEntry[];
  /** Median of the amounts before the recent window; null when too few. */
  earlierTypical: number | null;
  /** Median of the recent window; null when too few. */
  recentTypical: number | null;
  trend: AmountTrend;
}

/** How many of the newest amounts make up the "recent" window. */
const RECENT_COUNT = 4;
/** A trend needs at least this many on each side of the split to be a fact. */
const MIN_PER_SIDE = 2;
/**
 * Recent reads as "higher" only above this ratio, and "lower" only below its
 * mirror. The band is deliberately wide: medians taken from a handful of small
 * windows are noisy, and a habit tracker must not cry "rising" over a shift
 * that could be one ordinary day. Anything inside the band is "steady".
 */
const RISE_RATIO = 1.25;
const FALL_RATIO = 0.8;

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function amountStats(entries: readonly AmountEntry[]): AmountStats {
  const clean = entries
    .filter(
      (e): e is AmountEntry =>
        !!e &&
        typeof e.day === "string" &&
        isValidISODate(e.day) &&
        typeof e.value === "number" &&
        Number.isFinite(e.value) &&
        e.value >= 0,
    )
    .slice()
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));

  if (clean.length === 0) {
    return {
      count: 0,
      total: null,
      typical: null,
      best: null,
      recent: [],
      earlierTypical: null,
      recentTypical: null,
      trend: "unknown",
    };
  }

  const values = clean.map((e) => e.value);
  const recent = clean.slice(-RECENT_COUNT);
  const earlier = clean.slice(0, Math.max(0, clean.length - RECENT_COUNT));
  const earlierValues = earlier.map((e) => e.value);
  const recentValues = recent.map((e) => e.value);
  const earlierTypical = earlierValues.length ? round2(median(earlierValues)) : null;
  const recentTypical = recentValues.length ? round2(median(recentValues)) : null;

  let trend: AmountTrend = "unknown";
  if (earlierValues.length >= MIN_PER_SIDE && recentValues.length >= MIN_PER_SIDE && earlierTypical !== null) {
    if (earlierTypical === 0) {
      trend = (recentTypical ?? 0) > 0 ? "rising" : "steady";
    } else {
      const ratio = (recentTypical ?? 0) / earlierTypical;
      trend = ratio >= RISE_RATIO ? "rising" : ratio <= FALL_RATIO ? "falling" : "steady";
    }
  }

  return {
    count: clean.length,
    total: round2(values.reduce((a, b) => a + b, 0)),
    typical: round2(median(values)),
    best: Math.max(...values),
    recent,
    earlierTypical,
    recentTypical,
    trend,
  };
}

/**
 * Parses the free-text amount field. Empty means "no amount"; a non-empty but
 * invalid value is reported so the editor can refuse to save it rather than
 * silently dropping what the person typed.
 */
export function parseAmountInput(raw: string): { value: number | null; invalid: boolean } {
  const trimmed = raw.trim();
  if (trimmed === "") return { value: null, invalid: false };
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return { value: null, invalid: true };
  return { value: parsed, invalid: false };
}

/** Formats a quantity for display: integers stay integer, fractions keep one dot. */
export function formatAmount(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

/**
 * One plain sentence describing the trend, or "" when there is not enough
 * evidence to make a claim. Deliberately neutral wording — this reports the
 * shape of the numbers, it does not grade them.
 */
export function amountTrendSentence(stats: AmountStats): string {
  const { recentTypical, earlierTypical } = stats;
  if (stats.trend === "unknown" || recentTypical === null || earlierTypical === null) return "";
  const recent = formatAmount(recentTypical);
  const earlier = formatAmount(earlierTypical);
  if (stats.trend === "rising") return `Your recent amounts run higher than earlier (${recent} vs ${earlier}).`;
  if (stats.trend === "falling") return `Your recent amounts run lower than earlier (${recent} vs ${earlier}).`;
  return `Your amounts are holding steady around ${formatAmount(stats.typical ?? 0)}.`;
}
