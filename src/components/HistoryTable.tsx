"use client";

import type { HabitView } from "@/lib/data";

function weekLabel(weekStart: string): string {
  const [, month, day] = weekStart.split("-").map(Number);
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${names[(month ?? 1) - 1]} ${day}`;
}

/**
 * The history table answers "what has this habit actually been like?", so every
 * number in it is a weekly one. The longest run of consecutive *days* is
 * deliberately absent: it reads as a score for a habit whose whole point is
 * that the weekly bar is what moves, and a steady 3x/week habit would show a
 * "best" of 1 while being perfectly kept.
 *
 * The final column is the weekly record, and the current week is drawn as
 * open rather than as a result — a week that has not ended cannot have failed.
 */
export function HistoryTable({ views }: { views: readonly HabitView[] }) {
  const weeks = views[0]?.weeks ?? [];
  const active = views.filter((view) => !view.archived);

  if (active.length === 0) {
    return <p className="rounded-xl border border-line bg-surface p-6 text-ink2">No habits to show.</p>;
  }

  const currentWeekStart = active[0]?.adaptive.currentWeekStart;

  return (
    <div className="space-y-3">
      <p className="text-sm text-ink2">
        History keeps the long-term target visible and marks the difference between meeting it, surviving with a
        smaller effort, and having an empty week. The current week is still open — it is not counted as a result.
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
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full border border-dashed border-ink3" aria-hidden="true" />
          Week still open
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
                  {week.weekStart === currentWeekStart ? `${weekLabel(week.weekStart)} *` : weekLabel(week.weekStart)}
                </th>
              ))}
              <th scope="col" className="px-4 py-3 text-right font-medium">
                Weeks met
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
                {view.weeks.map((week, weekIndex) => {
                  const isOpen = week.weekStart === currentWeekStart;
                  // Each week is judged against the target that applied *that*
                  // week, not today's. Changing a goal must not repaint the past.
                  const bar = view.weekTargets[weekIndex] ?? view.targetPerWeek;
                  const met = week.count >= bar;
                  const survived = week.count > 0;
                  const changedBar = bar !== view.targetPerWeek;
                  // An open week is never styled as a result in either direction.
                  const markerClass = isOpen
                    ? "border border-dashed border-ink3"
                    : met
                      ? "bg-success"
                      : survived
                        ? "bg-review"
                        : "bg-line";
                  const markerLabel = isOpen
                    ? "week still open"
                    : met
                      ? "met target"
                      : survived
                        ? "survived below target"
                        : "empty";
                  return (
                    <td key={week.weekStart} className="px-3 py-3 text-right tabular-nums">
                      <span
                        className="inline-flex items-center gap-1.5"
                        title={`${week.count}/${bar}, ${markerLabel}${changedBar ? ` (target was ${bar} that week)` : ""}`}
                      >
                        <span className={`h-2 w-2 rounded-full ${markerClass}`} aria-hidden="true" />
                        <span className={isOpen ? "text-ink2" : met ? "font-semibold text-success" : survived ? "text-review" : "text-ink2"}>
                          {week.count}/{bar}
                          {isOpen ? <span className="sr-only"> (week still open)</span> : null}
                          {changedBar && !isOpen ? (
                            <span className="sr-only"> (target was {bar} that week)</span>
                          ) : null}
                        </span>
                      </span>
                    </td>
                  );
                })}
                {/* The weekly record — the number this product actually lives in. */}
                <td className="px-4 py-3 text-right tabular-nums text-ink2">
                  {view.weekStreak}
                  <span className="text-xs text-ink3"> / {view.bestWeekStreak} best</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-ink3">
        * the current week is still open. “Weeks met” counts consecutive weeks that reached the target; the current week
        is not counted until it ends. Each week is shown against the target that applied at the time — changing a goal
        today never repaints last month.
      </p>
    </div>
  );
}