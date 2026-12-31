"use client";

/**
 * The longitudinal arc — a guilt-free heatmap of the last N weeks.
 *
 * Habit's whole thesis is that a missed day costs nothing except the visible
 * truth that it happened, and that continuity is what matters rather than a
 * perfect chain. An 8-row table of counts says whether weeks were met; it says
 * nothing about the *shape* of the habit over time. This makes that shape
 * visible, one square per day:
 *
 *  - filled = a day you showed up,
 *  - neutral = a day you did not (never red — a miss is not a failure here),
 *  - dashed  = a day inside an intentional pause (set aside, not a gap),
 *  - faint   = before the habit existed, or later today (greyed, not counted).
 *
 * It is descriptive, not a score: nothing in it is graded, and it reads the
 * same completed-day set every other rule does, so it can never disagree with
 * the streak or the ledger. Rows are weeks aligned to the account's week start,
 * which is why both `today` and `weekStart` are passed in from the app rather
 * than derived here.
 */

import { addDays, localDayOf, startOfWeek, type WeekStart } from "@/lib/date";
import type { HabitView } from "@/lib/data";
import { isPaused } from "@/lib/pauses";

/** How many weeks the arc covers. Bounded: a heatmap is a sense of shape, not an archive. */
export const TIMELINE_WEEKS = 12;

const WEEKDAY_INITIALS = ["S", "M", "T", "W", "T", "F", "S"];
const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

type DayState = "done" | "empty" | "paused" | "before" | "future";

interface HabitTimelineProps {
  view: HabitView;
  /** The app's rolling local day, so days after now are greyed, never counted. */
  today: string;
  weekStart: WeekStart;
}

export function HabitTimeline({ view, today, weekStart }: HabitTimelineProps) {
  const createdDay = localDayOf(view.createdAt);
  const pauses = view.pauses;
  const currentWeekStart = startOfWeek(today, weekStart);
  const earliestWeek = startOfWeek(createdDay, weekStart);
  const windowEarliest = addDays(currentWeekStart, -(TIMELINE_WEEKS - 1) * 7);
  const firstWeekStart = windowEarliest > earliestWeek ? windowEarliest : earliestWeek;

  const weeks: string[] = [];
  for (let ws = firstWeekStart; ws <= currentWeekStart; ws = addDays(ws, 7)) {
    weeks.push(ws);
  }

  const stateOf = (day: string): DayState => {
    if (day < createdDay) return "before";
    if (day > today) return "future";
    if (isPaused(pauses, day)) return "paused";
    return view.completedDays.has(day) ? "done" : "empty";
  };

  // Honest summary for assistive tech: what was counted, over what span.
  let doneDays = 0;
  let activeDays = 0;
  for (const ws of weeks) {
    for (let i = 0; i < 7; i += 1) {
      const day = addDays(ws, i);
      const state = stateOf(day);
      if (state === "done") doneDays += 1;
      if (state === "done" || state === "empty") activeDays += 1;
    }
  }

  const weekdayHeader = Array.from({ length: 7 }, (_, i) => (weekStart + i) % 7);

  return (
    <div>
      <div>
        <h4 className="text-xs font-medium uppercase tracking-wide text-ink3">Last {TIMELINE_WEEKS} weeks</h4>
        <p className="mt-1 flex items-baseline gap-1.5">
          <span className="text-3xl font-semibold leading-none tabular-nums text-ink">{doneDays}</span>
          <span className="text-sm text-ink3">of {activeDays} active days</span>
        </p>
      </div>

      <div
        className="mt-2"
        role="img"
        aria-label={`Daily check-in arc for ${view.name}: ${doneDays} days done out of ${activeDays} active days over the last ${TIMELINE_WEEKS} weeks. Filled squares are days checked in; neutral squares are days not checked in; dashed squares are paused days.`}
      >
        {/* Weekday header, aligned to the account's week start. */}
        <div className="mb-1 grid grid-cols-7 gap-1" aria-hidden="true">
          {weekdayHeader.map((weekday) => (
            <span key={weekday} className="text-center text-[0.6rem] text-ink3">
              {WEEKDAY_INITIALS[weekday]}
            </span>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1">
          {weeks.map((ws) =>
            Array.from({ length: 7 }, (_, i) => {
              const day = addDays(ws, i);
              const state = stateOf(day);
              return (
                <span
                  key={`${ws}-${i}`}
                  title={
                    state === "before" || state === "future"
                      ? undefined
                      : `${WEEKDAY_NAMES[new Date(`${day}T00:00:00Z`).getUTCDay()]} ${day} — ${stateLabel(state, view.name)}`
                  }
                  className={`h-4 w-full rounded-sm ${cellClass(state)}`}
                />
              );
            }),
          )}
        </div>
      </div>

      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[0.7rem] text-ink3" aria-label="Timeline legend">
        <Legend swatch="bg-success" label="Checked in" />
        <Legend swatch="bg-surface2 border border-line" label="Not checked in" />
        <Legend swatch="border border-dashed border-ink3" label="Paused" />
      </ul>

      <p className="mt-1 text-[0.7rem] text-ink3">
        A sense of shape over time — nothing here is scored. A gap is just a gap; a pause is on purpose.
      </p>
    </div>
  );
}

function stateLabel(state: DayState, name: string): string {
  switch (state) {
    case "done":
      return `did ${name}`;
    case "paused":
      return "paused";
    default:
      return "not checked in";
  }
}

function cellClass(state: DayState): string {
  switch (state) {
    case "done":
      return "bg-success";
    case "empty":
      return "bg-surface2 border border-line";
    case "paused":
      return "border border-dashed border-ink3";
    case "future":
      return "bg-surface2 opacity-40";
    case "before":
      return "bg-transparent opacity-30";
  }
}

function Legend({ swatch, label }: { swatch: string; label: string }) {
  return (
    <li className="inline-flex items-center gap-1.5">
      <span className={`h-2.5 w-2.5 rounded-sm ${swatch}`} aria-hidden="true" />
      {label}
    </li>
  );
}
