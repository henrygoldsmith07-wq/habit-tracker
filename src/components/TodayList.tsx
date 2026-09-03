"use client";

import type { HabitView } from "@/lib/data";
import { AdaptiveSummary } from "./AdaptiveSummary";
import { EveningNudgeLine } from "./EveningNudge";
import { floorLine } from "@/lib/limits";
import { ResilienceSummary } from "./ResilienceSummary";

interface TodayListProps {
  views: readonly HabitView[];
  /** The hook's rolling local day — stays correct when the tab crosses midnight. */
  today: string;
  toggle: (habitId: string, day: string, completed: boolean) => Promise<void>;
}

export function TodayList({ views, today, toggle }: TodayListProps) {
  if (views.length === 0) {
    return (
      <p className="rounded-xl border border-line bg-surface p-6 text-ink2">
        No habits yet. Add the first one under <strong>Manage habits &amp; settings</strong> below — start with
        something small enough to do on a bad day.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <ResilienceSummary views={views} />
      <EveningNudgeLine undoneCount={views.filter((view) => !view.doneToday).length} />
      <ul className="space-y-3">
        {views.map((view) => {
          const adapting = view.adaptive.state !== "steady";
          const pct = Math.min(100, Math.round((view.weekCount / view.targetPerWeek) * 100));
          return (
            <li key={view.id} className="flex items-center gap-4 rounded-xl border border-line bg-surface p-4">
              <button
                type="button"
                aria-pressed={view.doneToday}
                aria-label={`${view.doneToday ? "Undo" : "Mark done"} today: ${view.name}`}
                onClick={() => void toggle(view.id, today, !view.doneToday)}
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 text-lg font-semibold transition-colors ${
                  view.doneToday
                    ? "border-success bg-success text-onaccent"
                    : "border-line bg-bg text-ink3 hover:border-success"
                }`}
              >
                {view.doneToday ? "✓" : ""}
              </button>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: view.colour }} aria-hidden="true" />
                  <span className="truncate font-medium">{view.name}</span>
                </div>
                <p className="mt-1 text-lg font-semibold tabular-nums" aria-live="polite">
                  {view.weekCount}/{view.targetPerWeek} this week
                </p>
                {adapting ? (
                  <p className="mt-0.5 text-sm text-ink2">
                    {floorLine(view.adaptive.floor, view.adaptive.normalTarget)}
                  </p>
                ) : null}
                <div
                  className="mt-2 h-1.5 overflow-hidden rounded-full bg-line"
                  role="progressbar"
                  aria-valuenow={pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuetext={`${view.weekCount} of ${view.targetPerWeek} days this week`}
                  aria-label={`Weekly target progress for ${view.name}`}
                >
                  <div className="h-full rounded-full bg-success transition-all" style={{ width: `${pct}%` }} />
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <AdaptiveSummary views={views} />
    </div>
  );
}
