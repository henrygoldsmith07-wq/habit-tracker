"use client";

/**
 * A one-week strip of tappable days, so a missed day can be backfilled instead
 * of silently counting against the week.
 *
 * The backend has always accepted any local `day`; the only thing that stopped
 * someone logging "I did this on Tuesday, I just forgot" was that the UI
 * offered today alone. This is that affordance, kept deliberately small: seven
 * compact cells that share the big ✓ button's state.
 *
 * Future days are disabled — the week cannot be filled forward. Today is
 * ringed so the strip answers "which day is now?" without a legend.
 */

import { addDays, localDayOf, startOfWeek, WEEKDAY_INITIALS, WEEKDAY_NAMES, weekdayOf, type WeekStart } from "@/lib/date";
import type { HabitView } from "@/lib/data";

interface DayStripProps {
  view: HabitView;
  /** The hook's rolling local day — stays correct when the tab crosses midnight. */
  today: string;
  weekStart: WeekStart;
  toggle: (habitId: string, day: string, completed: boolean) => Promise<void>;
}

export function DayStrip({ view, today, weekStart, toggle }: DayStripProps) {
  const weekStartDay = startOfWeek(today, weekStart);
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStartDay, i));
  // The History corrector already refuses days before the habit existed. Offer
  // the same rule here: a check-in before creation is stored but can never be
  // counted, because the weekly target starts on the creation day.
  const createdDay = localDayOf(view.createdAt);

  return (
    <div className="mt-2 flex items-center gap-1" role="group" aria-label={`Days for ${view.name}`}>
      {days.map((day) => {
        const done = view.completedDays.has(day);
        const isFuture = day > today;
        const beforeStart = day < createdDay;
        const editable = !isFuture && !beforeStart;
        const isToday = day === today;
        const weekday = weekdayOf(day);
        const label = `${done ? "Unmark" : "Mark"} ${WEEKDAY_NAMES[weekday]} ${day} for ${view.name}`;
        const reason = isFuture ? "still to come" : beforeStart ? "before this habit started" : null;
        return (
          <button
            key={day}
            type="button"
            disabled={!editable}
            aria-pressed={done}
            aria-label={label}
            title={`${WEEKDAY_NAMES[weekday]} ${day}${reason ? ` — ${reason}` : isToday ? " — today" : ""}`}
            onClick={() => void toggle(view.id, day, !done)}
            className={`flex h-7 w-7 flex-col items-center justify-center rounded-md border text-[0.65rem] font-medium transition-colors ${
              done
                ? "border-success bg-success text-onaccent"
                : !editable
                  ? "border-line bg-transparent text-ink3 opacity-40"
                  : isToday
                    ? "border-success bg-bg text-success hover:bg-successsoft"
                    : "border-line bg-bg text-ink3 hover:border-success"
            } ${isToday && !done ? "ring-1 ring-success ring-offset-0" : ""}`}
          >
            <span aria-hidden="true">{WEEKDAY_INITIALS[weekday]}</span>
          </button>
        );
      })}
    </div>
  );
}
