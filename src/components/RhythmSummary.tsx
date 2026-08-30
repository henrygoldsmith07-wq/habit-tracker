"use client";

import type { HabitView } from "@/lib/data";
import { rhythmNote, WEEKDAY_NAMES } from "@/lib/rhythm";

const INITIALS = ["S", "M", "T", "W", "T", "F", "S"] as const;

function percent(rate: number | null): string {
  return rate === null ? "not available yet" : `${Math.round(rate * 100)}%`;
}

/**
 * Which days of the week a habit actually lands on.
 *
 * The rest of the app counts how many days a week were met; this is the only
 * place that asks which ones. Presented as a record, not a prescription — the
 * note never tells anyone to change their target, because the log cannot tell
 * whether a shortfall means a missing day or an honest number.
 */
export function RhythmSummary({ views }: { views: readonly HabitView[] }) {
  const active = views.filter((view) => !view.archived && view.rhythm.observedWeeks > 0);
  if (active.length === 0) return null;

  return (
    <section aria-labelledby="weekly-rhythm-title" className="rounded-xl border border-line bg-surface p-5">
      <p className="text-xs font-semibold uppercase tracking-wide text-ink3">Weekly rhythm</p>
      <h2 id="weekly-rhythm-title" className="mt-1 text-lg font-semibold">
        Which days this actually happens on
      </h2>
      <p className="mt-1 max-w-xl text-sm text-ink2">
        Counted over completed weeks only, and never over days before the habit existed. A shortfall against the
        target is an observation, not an instruction to change it.
      </p>

      <ul className="mt-4 space-y-3">
        {active.map((view) => {
          const { rhythm } = view;
          return (
            <li key={view.id} className="rounded-lg border border-line bg-bg/40 px-3 py-3">
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-sm">
                <span className="flex min-w-0 items-center gap-2 font-medium">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: view.colour }} aria-hidden="true" />
                  <span className="truncate">{view.name}</span>
                </span>
                <span className="text-xs text-ink3">
                  {rhythm.observedWeeks} completed {rhythm.observedWeeks === 1 ? "week" : "weeks"}
                </span>
              </div>

              <ol
                className="mt-2.5 grid grid-cols-7 gap-1"
                aria-label={`Check-in rate by weekday for ${view.name}`}
              >
                {rhythm.days.map((day) => (
                  <li key={day.weekday} className="text-center">
                    <div
                      className="h-7 rounded-sm border border-line"
                      style={{
                        backgroundColor: view.colour,
                        // Rate drives the fill; an unavailable day stays blank
                        // rather than reading as a day that was never done.
                        opacity: day.rate === null ? 0.06 : 0.12 + day.rate * 0.88,
                      }}
                      title={`${day.name}: ${day.completedWeeks} of ${day.availableWeeks} weeks`}
                    />
                    <span className="mt-1 block text-[11px] text-ink3" aria-hidden="true">
                      {INITIALS[day.weekday]}
                    </span>
                    <span className="sr-only">
                      {WEEKDAY_NAMES[day.weekday]}: {percent(day.rate)}
                      {day.availableWeeks > 0 ? ` (${day.completedWeeks} of ${day.availableWeeks} weeks)` : ""}
                      {rhythm.sufficient && day.reliable ? " — a reliable day" : ""}
                      {rhythm.sufficient && day.rare ? " — rarely happens" : ""}
                    </span>
                  </li>
                ))}
              </ol>

              <p className="mt-2 text-xs text-ink2">{rhythmNote(rhythm, view.targetPerWeek)}</p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
