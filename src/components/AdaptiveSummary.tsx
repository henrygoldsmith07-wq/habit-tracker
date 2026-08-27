"use client";

import type { HabitView } from "@/lib/data";

export function AdaptiveSummary({ views }: { views: readonly HabitView[] }) {
  const adapting = views.filter((view) => view.adaptive.state !== "steady");
  if (adapting.length === 0) return null;

  return (
    <section aria-labelledby="adaptive-plan-title" className="rounded-xl border border-review bg-reviewsoft p-5">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-review">Adaptive minimum</p>
          <h2 id="adaptive-plan-title" className="mt-1 text-lg font-semibold">
            A recovery runway, not a reset
          </h2>
          <p className="mt-1 max-w-xl text-sm text-ink2">
            Habit noticed a heavier stretch and lowered the floor temporarily. Your normal target stays intact;
            recovery climbs back one step at a time.
          </p>
        </div>
        <span className="shrink-0 rounded-full bg-surface px-2.5 py-1 text-xs font-medium text-review">
          {adapting.length} adapting
        </span>
      </div>

      <ul className="mt-4 space-y-2">
        {adapting.map((view) => {
          const message =
            view.adaptive.state === "protect"
              ? "This week looks heavier than your recent pace."
              : "You are rebuilding from last week, without changing the long-term target.";
          return (
            <li key={view.id} className="rounded-lg border border-review/40 bg-surface/70 px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: view.colour }} aria-hidden="true" />
                <span className="font-medium">{view.name}</span>
                <span className="rounded-full bg-reviewsoft px-2 py-0.5 text-xs font-semibold text-review">
                  {view.adaptive.floor}d floor
                </span>
                <span className="text-xs text-ink3">normal {view.targetPerWeek}d</span>
              </div>
              <p className="mt-1 text-xs text-ink3">
                {message}
                {view.adaptive.nextFloor !== null ? ` Next step: ${view.adaptive.nextFloor} days.` : ""}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs" aria-label={`Recovery runway for ${view.name}`}>
                <span className="rounded-full bg-reviewsoft px-2 py-0.5 font-semibold text-review">
                  {view.adaptive.floor} now
                </span>
                {view.adaptive.nextFloor !== null && view.adaptive.nextFloor !== view.adaptive.normalTarget ? (
                  <>
                    <span className="text-review" aria-hidden="true">→</span>
                    <span className="rounded-full border border-review/40 px-2 py-0.5 font-medium text-review">
                      {view.adaptive.nextFloor} next
                    </span>
                  </>
                ) : null}
                <span className="text-review" aria-hidden="true">→</span>
                <span className="rounded-full border border-line px-2 py-0.5 font-medium text-ink2">
                  {view.adaptive.normalTarget} normal
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
