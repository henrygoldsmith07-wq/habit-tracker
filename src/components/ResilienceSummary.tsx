"use client";

import type { HabitView } from "@/lib/data";
import { RESILIENCE_MIN_WEEKS } from "@/lib/limits";

/**
 * The resilience ledger.
 *
 * Buried by design: it only appears once there are enough completed weeks for
 * continuity to mean anything (week 4+). Before that it returns nothing — no
 * empty states, no teasers.
 *
 * Its job is to record whether a habit survived interruptions, so it leads with
 * the facts that matter for survival rather than a score: how long the habit
 * stayed alive, and whether it came back after an empty week. Survival alone
 * cannot tell a restart from a drift-away, and scoring those two people
 * identically is what makes a habit tracker feel punitive.
 */
export function ResilienceSummary({ views }: { views: readonly HabitView[] }) {
  const withHistory = views.filter((view) => view.resilience.observedWeeks >= RESILIENCE_MIN_WEEKS);
  if (withHistory.length === 0) return null;

  return (
    <section aria-labelledby="resilience-ledger-title" className="rounded-xl border border-success/40 bg-successsoft/50 p-5">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-success">Resilience ledger</p>
          <h2 id="resilience-ledger-title" className="mt-1 text-lg font-semibold">
            Consistency that survives real life
          </h2>
          <p className="mt-1 max-w-xl text-sm text-ink2">
            A check-in keeps a difficult week alive, and coming back after an empty one counts just as much. This is a
            record of continuity, not another streak to protect.
          </p>
        </div>
        <span className="shrink-0 rounded-full bg-surface px-2.5 py-1 text-xs font-medium text-success">
          Last 8 completed weeks
        </span>
      </div>

      <ul className="mt-4 grid gap-2 sm:grid-cols-2">
        {withHistory.map((view) => {
          const { observedWeeks, survivedWeeks, metWeeks, difficultWeeks, longestAliveRun, longestGap, returnedAfterMissWeeks, returnableMissWeeks } =
            view.resilience;
          return (
            <li key={view.id} className="rounded-lg border border-success/30 bg-surface/80 px-3 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-sm">
                <span className="flex min-w-0 items-center gap-2 font-medium">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: view.colour }} aria-hidden="true" />
                  <span className="truncate">{view.name}</span>
                </span>
                <span className="text-xs font-semibold text-success">
                  {survivedWeeks}/{observedWeeks} survived
                </span>
              </div>
              <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs text-ink2">
                <div className="flex justify-between gap-1">
                  <dt>Longest alive</dt>
                  <dd className="tabular-nums font-medium text-ink">{longestAliveRun}w</dd>
                </div>
                <div className="flex justify-between gap-1">
                  <dt>Longest gap</dt>
                  <dd className="tabular-nums font-medium text-ink">{longestGap}w</dd>
                </div>
                <div className="flex justify-between gap-1">
                  <dt>Came back</dt>
                  <dd className="tabular-nums font-medium text-ink">
                    {returnableMissWeeks === 0 ? "—" : `${returnedAfterMissWeeks}/${returnableMissWeeks}`}
                  </dd>
                </div>
                <div className="flex justify-between gap-1">
                  <dt>Met target</dt>
                  <dd className="tabular-nums font-medium text-ink">{metWeeks}w</dd>
                </div>
              </dl>
              <p className="mt-1.5 text-xs text-ink3">
                {difficultWeeks > 0
                  ? `${difficultWeeks} difficult ${difficultWeeks === 1 ? "week" : "weeks"} still counted as alive.`
                  : `${metWeeks} ${metWeeks === 1 ? "week" : "weeks"} reached the normal target.`}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}