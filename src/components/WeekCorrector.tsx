"use client";

/**
 * Correcting a week that has already been counted.
 *
 * History answers "what has this habit actually been like?", and it is the
 * place someone goes when they want the past to be right. Until now it was
 * read-only: the only way to fix a check-in was to open the habit's detail
 * panel and use a day strip that stopped at the current week — so a day missed
 * on Tuesday last week could not be recorded at all, even though the API
 * accepts any day and the client already holds every row. The capability
 * existed; nothing reached it.
 *
 * This is that affordance, anchored to the week in the table you just tapped.
 * It writes through the same serialised, offline-capable `toggle` as the ✓
 * button, so a correction made on a train syncs like anything else.
 *
 * Two kinds of day are offered but locked rather than hidden, so the empty
 * slots are explained rather than mysterious: a day still in the future, and a
 * day from before the habit existed. A week that was deliberately paused is
 * left alone entirely — those weeks are excluded from the record on purpose,
 * and quietly editing them would undo that decision.
 */

import { addDays, correctableDays, localDayOf, monthDayLabel, weekdayOf, WEEKDAY_INITIALS, WEEKDAY_NAMES } from "@/lib/date";
import { isPausedWeek } from "@/lib/pauses";
import type { HabitView } from "@/lib/data";

interface WeekCorrectorProps {
  view: HabitView;
  /** First day of the week being corrected. */
  weekStart: string;
  /** The person's local day; nothing after it can be logged. */
  today: string;
  /** The target in force for this week, so the count reads against the right bar. */
  target: number;
  onToggleDay: (day: string, completed: boolean) => void | Promise<void>;
  onClose: () => void;
}

export function WeekCorrector({
  view,
  weekStart,
  today,
  target,
  onToggleDay,
  onClose,
}: WeekCorrectorProps) {
  const createdDay = localDayOf(view.createdAt);
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const correctable = new Set(correctableDays(weekStart, today, createdDay));
  const logged = days.filter((day) => view.completedDays.has(day)).length;

  // A week mostly inside a pause is excluded from the ledger, not scored zero.
  // It is shown as such so nobody repairs a week that was deliberately set aside.
  const weekEnd = days[6]!;
  const paused = isPausedWeek(view.pauses, weekStart, weekEnd);

  return (
    <div className="rounded-lg border border-line bg-bg p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-sm font-medium">
          Week of {monthDayLabel(weekStart)}
          <span className="ml-2 font-normal text-ink3">
            {logged} of {target} logged
          </span>
        </h4>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg border border-line bg-surface px-2 py-1 text-xs text-ink2 hover:text-ink"
        >
          Done
        </button>
      </div>

      {paused ? (
        <p className="mt-2 text-xs text-ink3">
          You set {view.name} aside for this week, so those days are left out of your record on
          purpose rather than counted as misses. Nothing here to correct.
        </p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-1.5" role="group" aria-label={`Correct days in the week of ${monthDayLabel(weekStart)} for ${view.name}`}>
            {days.map((day) => {
              const done = view.completedDays.has(day);
              const editable = correctable.has(day);
              const weekday = weekdayOf(day);
              const name = WEEKDAY_NAMES[weekday] ?? day;
              const reason = day > today ? "still to come" : day < createdDay ? "before this habit started" : null;
              return (
                <button
                  key={day}
                  type="button"
                  disabled={!editable}
                  aria-pressed={done}
                  aria-label={`${done ? "Remove" : "Add"} check-in for ${name} ${day}`}
                  title={reason ? `${name} ${day} — ${reason}` : `${name} ${day}`}
                  onClick={() => void onToggleDay(day, !done)}
                  className={`flex h-9 w-9 flex-col items-center justify-center rounded-md border text-[0.65rem] font-medium transition-colors ${
                    done
                      ? "border-success bg-success text-onaccent"
                      : editable
                        ? "border-line bg-surface text-ink3 hover:border-success"
                        : "border-dashed border-line bg-transparent text-ink3 opacity-40"
                  }`}
                >
                  <span aria-hidden="true">{WEEKDAY_INITIALS[weekday]}</span>
                  <span aria-hidden="true" className="tabular-nums">
                    {Number(day.slice(8, 10))}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-ink3">
            Days are counted against the {target} a week this habit was kept to then. A dashed day
            cannot have a check-in.
          </p>
        </>
      )}
    </div>
  );
}
