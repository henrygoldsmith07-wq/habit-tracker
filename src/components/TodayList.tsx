"use client";

import type { CheckinMeta, HabitView } from "@/lib/data";
import type { DbCheckin } from "@/lib/types";
import { DayStrip } from "./DayStrip";
import { AdaptiveSummary } from "./AdaptiveSummary";
import { EveningNudgeLine } from "./EveningNudge";
import { HabitDetail } from "./HabitDetail";
import { nextStep } from "@/lib/nextstep";
import { habitReminderKey, readHabitReminder, reminderLine, shouldShowReminder } from "@/lib/reminder";
import { useStoredFlag } from "@/lib/storedFlag";
import { ResilienceSummary } from "./ResilienceSummary";
import type { WeekStart } from "@/lib/date";

interface TodayListProps {
  views: readonly HabitView[];
  /** The hook's rolling local day — stays correct when the tab crosses midnight. */
  today: string;
  /** Which weekday the week starts on, so the day strip buckets consistently. */
  weekStart: WeekStart;
  toggle: (habitId: string, day: string, completed: boolean, meta?: CheckinMeta) => Promise<void>;
  /** Raw check-in rows, so each habit's note/amount for today can be shown. */
  checkinRows: readonly DbCheckin[];
  /** The person's local hour, 0-23, so tests need not mock a clock. */
  hour?: number;
}

export function TodayList({ views, today, weekStart, toggle, checkinRows, hour }: TodayListProps) {
  if (views.length === 0) {
    return (
      <p className="rounded-xl border border-line bg-surface p-6 text-ink2">
        Nothing here yet. Add a habit under <strong>Manage habits &amp; settings</strong> — start with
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
          const metTarget = view.adaptive.remainingToTarget === 0;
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
                <p
                  className={`mt-1 text-lg font-semibold tabular-nums ${metTarget ? "text-success" : ""}`}
                  aria-live="polite"
                >
                  {view.weekCount}/{view.targetPerWeek} this week
                </p>
                {/* The one next action worth taking, in plain words. Shown for every
                    habit so the app always answers "what now?" — including when the
                    answer is that nothing more is needed. */}
                <p className="mt-0.5 text-sm text-ink2">{nextStep(view.adaptive)}</p>
                {/* Only for a habit whose days were named. A flexible habit has
                    no planned days, so there is nothing here to report — and
                    inventing "0 of 0 days left" would turn a habit into a
                    to-do list, which is the thing this app exists not to be. */}
                {view.plannedLeftThisWeek > 0 ? (
                  <p className="mt-0.5 text-xs text-ink3">
                    {view.plannedLeftThisWeek} of your planned days still to come this week. Any other
                    day counts too.
                  </p>
                ) : null}
                {/* The opt-in reminder. One quiet line, only on a day the
                    habit itself planned, only while it is undone, only after
                    the person asked for it. Cancels itself the moment the
                    check-in happens. */}
                <ReminderLine
                  view={view}
                  hour={hour ?? new Date().getHours()}
                />
                {adapting && view.adaptive.state === "recover" && view.adaptive.nextFloor !== null ? (
                  <p className="mt-0.5 text-xs text-ink3">
                    Next step back up: {view.adaptive.nextFloor} a week, then {view.adaptive.normalTarget}.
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
                {/* Backfill any earlier day of this week — the ✓ above only ever
                    logs today, and forgetting a Tuesday should be recoverable. */}
                <DayStrip view={view} today={today} weekStart={weekStart} toggle={toggle} />
                {/* The reason this habit exists, shown only when it is in
                    trouble. A floor active or nothing logged yet is exactly the
                    moment the number stops being enough, and the alternative to
                    showing it here is showing it always — where it is clutter. */}
                {view.why.trim().length > 0 && view.adaptive.state !== "steady" ? (
                  <p className="mt-1 text-sm italic text-ink2">Why: {view.why.trim()}</p>
                ) : null}
                <HabitDetail
                  view={view}
                  today={today}
                  weekStart={weekStart}
                  checkinRows={checkinRows}
                  onSaveMetaFor={(day, meta) => toggle(view.id, day, true, meta)}
                />
              </div>
            </li>
          );
        })}
      </ul>
      <AdaptiveSummary views={views} />
    </div>
  );
}

/**
 * The quiet per-habit reminder line.
 *
 * Reads the same opt-in toggle the detail view sets. Reading it here per
 * render (rather than threading a second settings tree) keeps the reminder a
 * property of the habit, not a global setting to keep in sync.
 */
function ReminderLine({ view, hour }: { view: HabitView; hour: number }) {
  const enabled = useStoredFlag(habitReminderKey(view.id), () => readHabitReminder(view.id));
  if (!shouldShowReminder(enabled, view.plannedToday, view.doneToday, hour)) return null;
  return (
    <p role="status" className="mt-0.5 text-sm text-ink2">
      {reminderLine(view.name, view.rhythm.kind)}
    </p>
  );
}
