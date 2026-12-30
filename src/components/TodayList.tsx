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
import { StreakRing } from "./StreakRing";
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

  const doneToday = views.filter((view) => view.doneToday).length;

  return (
    <div className="space-y-4">
      {/* The screen's anchor: today, in one ring and one sentence. The ring is
          how many habits are checked in today; the sentence says what is left
          to do, which is the only thing the screen is for. */}
      <section aria-label="Today" className="card-soft flex items-center gap-5 p-5">
        <span
          role="img"
          aria-label={`${doneToday} of ${views.length} habits done today`}
        >
          <StreakRing value={doneToday} max={views.length} size={96} stroke={9}>
            <span className="text-3xl font-semibold leading-none tabular-nums">
              {doneToday}
              <span className="text-base font-normal text-ink3">/{views.length}</span>
            </span>
          </StreakRing>
        </span>
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-ink3">Today</p>
          <p className="mt-1 text-xl font-semibold tracking-tight">
            {doneToday === views.length ? "All done for today" : `${views.length - doneToday} still to go`}
          </p>
          <p className="mt-1 text-sm text-ink2">
            {doneToday === views.length
              ? "Nothing more is needed until tomorrow."
              : "Tap the circle on a habit when you have done it."}
          </p>
        </div>
      </section>
      <EveningNudgeLine undoneCount={views.filter((view) => !view.doneToday).length} />
      <ul className="space-y-3">
        {views.map((view) => {
          const adapting = view.adaptive.state !== "steady";
          const metTarget = view.adaptive.remainingToTarget === 0;
          return (
            <li key={view.id} className="card-soft p-4">
              <div className="flex items-start gap-3">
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
                  {/* The one next action worth taking, in plain words. Shown for
                      every habit so the app always answers "what now?" —
                      including when the answer is that nothing more is needed. */}
                  <p className="mt-0.5 text-sm text-ink2">{nextStep(view.adaptive)}</p>
                  {/* Only for a habit whose days were named. A flexible habit
                      has no planned days, so there is nothing here to report. */}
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
                  {/* Backfill any earlier day of this week — the ✓ above only
                      ever logs today, and forgetting a Tuesday should be
                      recoverable. */}
                  <DayStrip view={view} today={today} weekStart={weekStart} toggle={toggle} />
                  {/* The reason this habit exists, shown only when it is in
                      trouble. A floor active or nothing logged yet is exactly
                      the moment the number stops being enough. */}
                  {view.why.trim().length > 0 && view.adaptive.state !== "steady" ? (
                    <p className="mt-1 text-sm italic text-ink2">Why: {view.why.trim()}</p>
                  ) : null}
                </div>

                {/* The week, as a ring around its count. One glance answers
                    "how is this habit doing this week?" without reading a
                    line; the sr-only live text keeps the change announced. */}
                <div className="flex shrink-0 flex-col items-center gap-1">
                  <span
                    role="img"
                    aria-label={`${view.weekCount} of ${view.targetPerWeek} this week for ${view.name}`}
                  >
                    <StreakRing
                      value={view.weekCount}
                      max={view.targetPerWeek}
                      size={52}
                      stroke={5}
                      colour={metTarget ? "var(--success)" : view.colour}
                    >
                      <span
                        className={`text-lg font-semibold leading-none tabular-nums ${metTarget ? "text-success" : ""}`}
                      >
                        {view.weekCount}
                        <span className="text-xs font-normal text-ink3">/{view.targetPerWeek}</span>
                      </span>
                    </StreakRing>
                  </span>
                  <span className="text-[0.65rem] text-ink3">this week</span>
                  <span className="sr-only" aria-live="polite">
                    {view.weekCount} of {view.targetPerWeek} this week
                  </span>
                </div>
              </div>
              {/* The long view sits under the whole row, not inside the
                  narrow text column, so the year-in-dots grid has the card's
                  full width on a phone. */}
              <HabitDetail
                view={view}
                today={today}
                weekStart={weekStart}
                checkinRows={checkinRows}
                onSaveMetaFor={(day, meta) => toggle(view.id, day, true, meta)}
              />
            </li>
          );
        })}
      </ul>
      <ResilienceSummary views={views} />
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
