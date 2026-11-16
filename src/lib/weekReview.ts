import { addDays, monthDayLabel, startOfWeek, type WeekStart } from "./date";
import { isPausedWeek, normalisePauses } from "./pauses";
import { targetForWeek } from "./targets";
import type { HabitView } from "./derive";

/** Where the dismissed week is remembered. Shared with the local-footprint wipe. */
export const REVIEW_SEEN_KEY = "habit-week-review-seen-v1";

/**
 * How one habit's just-ended week actually went, against the target that was
 * in force that week. Never a grade — the four states are the same distinction
 * the history table draws, read back one week at a time.
 */
export type HabitWeekOutcome =
  // count reached that week's own target
  | "met"
  // at least one check-in, below that week's target — the week stayed alive
  | "survived"
  // no check-ins at all — information, not a verdict
  | "empty"
  // the week was deliberately set aside (paused), so it is not a record
  | "paused";

export interface HabitWeekReviewLine {
  id: string;
  name: string;
  colour: string;
  count: number;
  target: number;
  outcome: HabitWeekOutcome;
  /** The person's own reason for the habit. Display-only, copied verbatim. */
  why: string;
}

export interface WeekReview {
  /** The just-completed week being reviewed. */
  weekStart: string;
  /** Its final day, `weekStart + 6`. */
  weekEnd: string;
  /** "Aug 4 – Aug 10", for a heading. */
  label: string;
  /** One line per habit that existed that week, in the order given. */
  lines: HabitWeekReviewLine[];
  metCount: number;
  survivedCount: number;
  emptyCount: number;
  pausedCount: number;
  /** met + survived — the habits that stayed alive. */
  aliveCount: number;
  /** met + survived + empty — habits that were actually being tracked. */
  trackedCount: number;
  /**
   * Aggregated across habits that had a chance to come back. Null when no habit
   * had an empty week with a following observed week to return in, because then
   * there is nothing honest to say about it.
   */
  comeback: { returned: number; returnable: number } | null;
}

/**
 * The tally for a review — one entry per outcome that actually occurred, in the
 * order the history legend reads (met → survived → empty → set aside), so the
 * review and the history table describe a week in the same words. Only non-zero
 * counts appear: a "0 empty" chip would only add noise.
 */
export function weekTally(review: WeekReview): { kind: HabitWeekOutcome; label: string; count: number }[] {
  const rows: { kind: HabitWeekOutcome; label: string; count: number }[] = [
    { kind: "met", label: "met target", count: review.metCount },
    { kind: "survived", label: "kept alive below it", count: review.survivedCount },
    { kind: "empty", label: "went empty", count: review.emptyCount },
    { kind: "paused", label: "set aside", count: review.pausedCount },
  ];
  return rows.filter((row) => row.count > 0);
}

/**
 * Builds the review of the week immediately before `today`'s week from the
 * already-derived habit views. Returns null when no habit existed that week —
 * a brand-new account, or one that was created later in the current week, has
 * nothing to review and must not be shown an empty panel.
 *
 * Everything here reuses the app's own rules rather than restating them: each
 * week is judged against `targetForWeek` (so a goal changed since cannot
 * repaint it), a paused week is detected by the same `isPausedWeek` threshold
 * the ledger uses, and the "why" travels through untouched. The current week is
 * never reviewed — it is still open, and an open week has no result.
 */
export function buildWeekReview(
  views: readonly HabitView[],
  today: string,
  weekStart: WeekStart,
): WeekReview | null {
  const currentWeekStart = startOfWeek(today, weekStart);
  const weekToReview = addDays(currentWeekStart, -7);
  const weekEnd = addDays(weekToReview, 6);

  const lines: HabitWeekReviewLine[] = [];
  let returned = 0;
  let returnable = 0;

  for (const view of views) {
    // Present in `weeks` means the habit lived this week (`weeks` is filtered
    // to weeks the habit existed for). Absent means it did not exist yet.
    // This is the only existence test. A habit archived *after* this week was
    // still live in it, so excluding it just because it is archived today
    // would erase a week the person actually lived. Its pause interval, not
    // the current `archived` flag, decides whether that week was "set aside".
    const thatWeek = view.weeks.find((week) => week.weekStart === weekToReview);
    if (!thatWeek) continue;

    const paused = isPausedWeek(normalisePauses(view.pauses), weekToReview, weekEnd);
    // `targetSchedule` is the versioned bar history; the habit's `rhythm` is
    // the plan of when it is expected, and never decides what a week is
    // judged against.
    const target = targetForWeek(view.targetSchedule, weekToReview);
    const outcome: HabitWeekOutcome = paused
      ? "paused"
      : thatWeek.count >= target
        ? "met"
        : thatWeek.count > 0
          ? "survived"
          : "empty";

    lines.push({
      id: view.id,
      name: view.name,
      colour: view.colour,
      count: thatWeek.count,
      target,
      outcome,
      why: view.why,
    });

    // The comeback figure is the aggregate of each habit's own resilience
    // record — the fact the product's thesis turns on, given a visible home.
    returned += view.resilience.returnedAfterMissWeeks;
    returnable += view.resilience.returnableMissWeeks;
  }

  if (lines.length === 0) return null;

  const metCount = lines.filter((l) => l.outcome === "met").length;
  const survivedCount = lines.filter((l) => l.outcome === "survived").length;
  const emptyCount = lines.filter((l) => l.outcome === "empty").length;
  const pausedCount = lines.filter((l) => l.outcome === "paused").length;

  return {
    weekStart: weekToReview,
    weekEnd,
    label: `${monthDayLabel(weekToReview)} – ${monthDayLabel(weekEnd)}`,
    lines,
    metCount,
    survivedCount,
    emptyCount,
    pausedCount,
    aliveCount: metCount + survivedCount,
    trackedCount: metCount + survivedCount + emptyCount,
    comeback: returnable >= 1 ? { returned, returnable } : null,
  };
}
