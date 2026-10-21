"use client";

import { useCallback, useSyncExternalStore } from "react";
import { weekTally, type HabitWeekOutcome, type WeekReview as WeekReviewData } from "@/lib/weekReview";

/**
 * A calm closing of the week that just ended.
 *
 * This is the one moment the app looks backwards on purpose. Everything else
 * answers "what now?" about the current week; the Check-in tab is otherwise a
 * live surface. When a new week has begun and its predecessor has not yet been
 * reviewed, this panel shows how that week actually closed — habit by habit,
 * against the target each was kept against — and then gets out of the way.
 *
 * The reason it exists: the app's whole thesis is that an empty week should
 * cost nothing except the visible truth that it happened, and that a comeback
 * counts as much as a perfect run. That thesis is only worth anything at the
 * moment someone is deciding whether to start again, which is exactly the
 * morning a new week opens. Competitors use that moment to show a guilt metric;
 * this shows the honest ledger instead, and closes the week with dignity.
 *
 * It is shown once per week (a dismissal is remembered, never blocking the
 * current week's work) and never for a week with nothing to say.
 */

const REVIEW_SEEN_KEY = "habit-week-review-seen-v1";

// localStorage is external mutable state, so it is read through
// useSyncExternalStore rather than copied into component state on mount —
// the same pattern Onboarding uses. The server snapshot is `true` (already
// seen / hidden), so the panel is never emitted into hydrated markup and
// cannot cause a mismatch; the `storage` listener dismisses it across tabs.
const listeners = new Set<() => void>();

function subscribeReview(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function readSeenWeek(): string {
  try {
    return localStorage.getItem(REVIEW_SEEN_KEY) ?? "";
  } catch {
    return "";
  }
}

function writeSeenWeek(weekStart: string): void {
  try {
    localStorage.setItem(REVIEW_SEEN_KEY, weekStart);
  } catch {
    /* storage unavailable — the panel simply reappears next visit */
  }
  for (const listener of listeners) listener();
}

export function useWeekReviewSeen(weekStart: string | null): { seen: boolean; dismiss: () => void } {
  const seen = useSyncExternalStore(
    subscribeReview,
    () => (weekStart !== null && readSeenWeek() === weekStart),
    () => true,
  );
  const dismiss = useCallback(() => {
    if (weekStart !== null) writeSeenWeek(weekStart);
  }, [weekStart]);
  return { seen, dismiss };
}

/** Outcome styling mirrored from the history legend, so one week reads the
 *  same whether it is shown here or in the full table. */
const OUTCOME: Record<HabitWeekOutcome, { marker: string; count: string; label: (l: WeekReviewData["lines"][number]) => string }> = {
  met: { marker: "bg-success", count: "text-success", label: (l) => `${l.count}/${l.target} · met target` },
  survived: { marker: "bg-review", count: "text-review", label: (l) => `${l.count}/${l.target} · kept alive` },
  empty: { marker: "bg-line", count: "text-ink3", label: (l) => `${l.count}/${l.target} · empty week` },
  paused: { marker: "border border-dashed border-ink3 bg-transparent", count: "text-ink3", label: () => "set aside" },
};

function leadSentence(review: WeekReviewData): string {
  if (review.trackedCount === 0) {
    return "Every habit was set aside that week — nothing to review.";
  }
  if (review.emptyCount === 0) {
    return "Every habit you were tracking stayed alive that week.";
  }
  const word = review.emptyCount === 1 ? "week" : "weeks";
  return `You kept ${review.aliveCount} of ${review.trackedCount} habits alive — and ${review.emptyCount} ${word} went empty, which is allowed.`;
}

export function WeekReview({
  review,
  onDismiss,
  onSeeHistory,
}: {
  review: WeekReviewData;
  onDismiss: () => void;
  /** Switches the shell to the History tab, where the week can be corrected. */
  onSeeHistory: () => void;
}) {
  return (
    <section
      aria-label="How last week closed"
      className="fade-in mb-4 rounded-xl border border-success/40 bg-successsoft/50 p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-success">Week in review</p>
          <h2 className="mt-1 text-lg font-semibold">{review.label}</h2>
          <p className="mt-1 max-w-xl text-sm text-ink2">{leadSentence(review)}</p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss the week in review"
          className="shrink-0 rounded-lg px-2 py-1 text-lg leading-none text-ink3 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          ×
        </button>
      </div>

      {/* The tally, in the history table's own words. */}
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink2" aria-label="Week summary">
        {weekTally(review).map((row) => (
          <li key={row.kind} className="inline-flex items-center gap-1.5">
            <span className={`h-2 w-2 rounded-full ${OUTCOME[row.kind].marker}`} aria-hidden="true" />
            <span className="tabular-nums font-medium text-ink">{row.count}</span>
            <span>{row.label}</span>
          </li>
        ))}
      </ul>

      {/* Habit by habit. Mirrors a history row minus the target-change noise. */}
      <ul className="mt-4 space-y-1.5">
        {review.lines.map((line) => {
          const style = OUTCOME[line.outcome];
          return (
            <li key={line.id} className="text-sm">
              <div className="flex items-center gap-2">
                <span className={`h-2 w-2 shrink-0 rounded-full ${style.marker}`} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{line.name}</span>
                <span className={`shrink-0 tabular-nums ${style.count}`}>{style.label(line)}</span>
              </div>
              {/* The reason surfaces here for a habit that went quiet — the
                  exact "a week that goes badly" the field was written for. */}
              {line.outcome === "empty" && line.why.trim().length > 0 ? (
                <p className="mt-0.5 pl-4 text-sm italic text-ink2">Why: {line.why.trim()}</p>
              ) : null}
            </li>
          );
        })}
      </ul>

      {review.comeback && review.comeback.returnable >= 1 ? (
        <p className="mt-3 text-sm text-ink2">
          Across your habits, empty weeks were followed by a kept one{" "}
          <span className="tabular-nums font-medium text-ink">
            {review.comeback.returned} of {review.comeback.returnable}
          </span>{" "}
          times. A restart counts as much as a perfect run.
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-success/30 pt-3 text-sm text-ink3">
        <span>None of this carries into this week — a fresh week is already open.</span>
        <button
          type="button"
          onClick={onSeeHistory}
          className="underline decoration-line underline-offset-4 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          See it in History
        </button>
      </div>
    </section>
  );
}
