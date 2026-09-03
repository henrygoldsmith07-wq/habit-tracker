"use client";

import type { HabitView } from "@/lib/data";
import { RESILIENCE_MIN_WEEKS } from "@/lib/limits";

export function ResilienceSummary({ views }: { views: readonly HabitView[] }) {
  // Buried by design: the ledger only appears once there are enough completed
  // weeks for continuity to mean anything (week 4+). Before that it returns
  // nothing — no empty states, no teasers.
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
            A check-in keeps a difficult week alive. This is a record of continuity, not another streak to protect.
          </p>
        </div>
        <span className="shrink-0 rounded-full bg-surface px-2.5 py-1 text-xs font-medium text-success">
          Last 8 completed weeks
        </span>
      </div>

      <ul className="mt-4 grid gap-2 sm:grid-cols-2">
        {withHistory.map((view) => {
          const { observedWeeks, survivedWeeks, metWeeks, difficultWeeks, survivalRate } = view.resilience;
          const width = Math.round(survivalRate * 100);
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
              <div
                className="mt-2 h-1.5 overflow-hidden rounded-full bg-line"
                role="progressbar"
                aria-label={`Resilience ledger for ${view.name}`}
                aria-valuenow={width}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuetext={`${survivedWeeks} of ${observedWeeks} completed weeks survived`}
              >
                <div className="h-full rounded-full bg-success transition-all" style={{ width: `${width}%` }} />
              </div>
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
