"use client";

import type { HabitView } from "@/lib/data";

function weekLabel(weekStart: string): string {
  const [, month, day] = weekStart.split("-").map(Number);
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${names[(month ?? 1) - 1]} ${day}`;
}

export function HistoryTable({ views }: { views: readonly HabitView[] }) {
  const weeks = views[0]?.weeks ?? [];
  const active = views.filter((view) => !view.archived);

  if (active.length === 0) {
    return <p className="rounded-xl border border-line bg-surface p-6 text-ink2">No habits to show.</p>;
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-ink2">
        History keeps the long-term target visible and marks the difference between meeting it, surviving with a
        smaller effort, and having an empty week.
      </p>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink3" aria-label="History legend">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-success" aria-hidden="true" />
          Met target
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-review" aria-hidden="true" />
          Survived week
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-line" aria-hidden="true" />
          Empty week
        </span>
      </div>
      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full text-sm">
          <caption className="sr-only">Weekly check-in history and adaptive plan by habit</caption>
        <thead>
          <tr className="border-b border-line text-xs text-ink3">
            <th scope="col" className="px-4 py-3 text-left font-medium">
              Habit
            </th>
            {weeks.map((week) => (
              <th key={week.weekStart} scope="col" className="px-3 py-3 text-right font-medium">
                {weekLabel(week.weekStart)}
              </th>
            ))}
            <th scope="col" className="px-4 py-3 text-right font-medium">
              Best
            </th>
          </tr>
        </thead>
        <tbody>
          {active.map((view) => (
            <tr key={view.id} className="border-b border-line last:border-0">
              <th scope="row" className="px-4 py-3 text-left font-medium">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: view.colour }} aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="truncate">{view.name}</div>
                    {view.adaptive.state !== "steady" ? (
                      <div className="text-xs font-normal text-review">
                        {view.adaptive.floor}d floor · normal {view.targetPerWeek}d
                      </div>
                    ) : null}
                  </div>
                </div>
              </th>
              {view.weeks.map((week) => {
                const met = week.count >= view.targetPerWeek;
                const survived = week.count > 0;
                const markerClass = met ? "bg-success" : survived ? "bg-review" : "bg-line";
                const markerLabel = met ? "met target" : survived ? "survived below target" : "empty";
                return (
                  <td key={week.weekStart} className="px-3 py-3 text-right tabular-nums">
                    <span className="inline-flex items-center gap-1.5" title={`${week.count}/${view.targetPerWeek}, ${markerLabel}`}>
                      <span className={`h-2 w-2 rounded-full ${markerClass}`} aria-hidden="true" />
                      <span className={met ? "font-semibold text-success" : survived ? "text-review" : "text-ink2"}>
                        {week.count}/{view.targetPerWeek}
                      </span>
                    </span>
                  </td>
                );
              })}
              <td className="px-4 py-3 text-right tabular-nums text-ink2">{view.best}</td>
            </tr>
          ))}
        </tbody>
        </table>
      </div>
    </div>
  );
}
