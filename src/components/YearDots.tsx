"use client";

/**
 * A year in dots — one dot per day, a year of them, so the shape of a habit
 * can be seen at a glance rather than read week by week.
 *
 * This is the "year in dots" pattern from Life Dots, applied to the same data
 * the timeline already reads: filled = a day you showed up (in the habit's own
 * colour), quiet = a day you did not, dashed = a day inside a pause, blank =
 * before the habit existed or after today. Nothing here is graded and the
 * mosaic can never disagree with the ledger because it reads the same set.
 */
import { addDays, localDayOf, startOfWeek, type WeekStart } from "@/lib/date";
import type { HabitView } from "@/lib/data";
import { isPaused } from "@/lib/pauses";

/** 53 week-columns is a year with the current week's edges included. */
export const YEAR_DOTS_WEEKS = 53;

type DayState = "done" | "empty" | "paused" | "before" | "future";

export function YearDots({
  view,
  today,
  weekStart,
}: {
  view: HabitView;
  /** The app's rolling local day; nothing after it is counted. */
  today: string;
  weekStart: WeekStart;
}) {
  const createdDay = localDayOf(view.createdAt);
  const currentWeekStart = startOfWeek(today, weekStart);
  const firstWeekStart = addDays(currentWeekStart, -(YEAR_DOTS_WEEKS - 1) * 7);

  const weeks: string[] = [];
  for (let ws = firstWeekStart; ws <= currentWeekStart; ws = addDays(ws, 7)) weeks.push(ws);

  const stateOf = (day: string): DayState => {
    if (day < createdDay) return "before";
    if (day > today) return "future";
    if (isPaused(view.pauses, day)) return "paused";
    return view.completedDays.has(day) ? "done" : "empty";
  };

  let doneDays = 0;
  for (const ws of weeks) {
    for (let i = 0; i < 7; i += 1) if (stateOf(addDays(ws, i)) === "done") doneDays += 1;
  }

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <h4 className="text-xs font-medium uppercase tracking-wide text-ink3">Year in dots</h4>
        <span className="text-xs tabular-nums text-ink3">{doneDays} days</span>
      </div>
      <div
        className="mt-2"
        role="img"
        aria-label={`Year in dots for ${view.name}: ${doneDays} days checked in over the last 12 months. Filled dots are days checked in; quiet dots are days not checked in; dashed dots are paused days.`}
      >
        <div
          className="grid grid-flow-col gap-[2px]"
          style={{ gridTemplateRows: "repeat(7, 3px)" }}
          aria-hidden="true"
        >
          {weeks.map((ws) =>
            Array.from({ length: 7 }, (_, offset) => {
              const day = addDays(ws, offset);
              const state = stateOf(day);
              return (
                <span
                  key={day}
                  className={`h-[3px] w-[3px] rounded-full ${dotClass(state)}`}
                  style={state === "done" ? { backgroundColor: view.colour } : undefined}
                />
              );
            }),
          )}
        </div>
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[0.7rem] text-ink3" aria-label="Year dots legend">
        <li className="inline-flex items-center gap-1.5">
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: view.colour }}
            aria-hidden="true"
          />
          Checked in
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-surface2" aria-hidden="true" />
          Not checked in
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full border border-dashed border-ink3" aria-hidden="true" />
          Paused
        </li>
      </ul>
    </div>
  );
}

function dotClass(state: DayState): string {
  switch (state) {
    case "done":
      return "";
    case "empty":
      return "bg-surface2";
    case "paused":
      return "border border-dashed border-ink3";
    case "future":
      return "opacity-30";
    case "before":
      return "opacity-0";
  }
}
