"use client";

import { useId, useState } from "react";
import type { CheckinMeta, HabitView } from "@/lib/data";
import type { DbCheckin } from "@/lib/types";
import { HabitTimeline } from "./HabitTimeline";
import { YearDots } from "./YearDots";
import { CheckinNoteEditor } from "./CheckinNoteEditor";
import { amountTrendSentence, formatAmount } from "@/lib/amounts";
import { addDays, loggableDaysOfWeek, monthDayLabel, weekdayOf, WEEKDAY_NAMES, type WeekStart } from "@/lib/date";
import { habitReminderKey, readHabitReminder, reminderOfferable, writeHabitReminder } from "@/lib/reminder";
import { useStoredFlag } from "@/lib/storedFlag";
import { describeRhythm } from "@/lib/schedule";

/**
 * Everything the app knows about one habit, in three plain tiers.
 *
 * The ordering is the point. Someone opening a habit wants, in order: what is
 * happening right now, what the recent shape is, and what they might learn from
 * it. Anything that does not serve one of those tiers is left out, which is why
 * there is no dashboard of tiles here.
 *
 * It is collapsed by default. The Today tab answers "what now?" in one line per
 * habit; this is for someone who has already checked in and wants to understand
 * their habit rather than log it.
 */
export function HabitDetail({
  view,
  today,
  weekStart,
  checkinRows,
  onSaveMetaFor,
}: {
  view: HabitView;
  /** The app's rolling local day; the timeline greys days after it. */
  today: string;
  weekStart: WeekStart;
  /**
   * This habit's completed check-in rows. They carry the optional amount/note
   * that the timeline dots cannot, so the reading layer can show what was
   * actually recorded, and the picker can prefill the day being edited.
   */
  checkinRows: readonly DbCheckin[];
  /** Marks the given day done with the given optional metadata. */
  onSaveMetaFor: (day: string, meta: CheckinMeta) => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [selectedDay, setSelectedDay] = useState(today);
  const reminderOn = useStoredFlag(habitReminderKey(view.id), () => readHabitReminder(view.id));
  const panelId = useId();
  const { reading, resilience, adaptive } = view;

  // Only the days of this week that have happened can be explained after the
  // fact; a week cannot be filled forward. If the week has rolled over since a
  // day was picked, fall back to today rather than editing an invisible day.
  const pickableDays = loggableDaysOfWeek(today, weekStart);
  const day = pickableDays.includes(selectedDay) ? selectedDay : today;
  const habitRows = checkinRows.filter((row) => row.habit_id === view.id);
  const selectedRow = habitRows.find((row) => row.day === day);
  const selectedValue = selectedRow?.value ?? null;
  const selectedNote = selectedRow?.note ?? null;

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={panelId}
        className="rounded text-sm text-ink2 underline decoration-line underline-offset-4 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        {open ? "Hide this habit's history" : "What this habit looks like"}
      </button>

      {open ? (
        <div id={panelId} className="mt-3 space-y-4 rounded-lg border border-line bg-bg p-4">
          {/* A year in dots first: the long shape at a glance, before any
              single number. */}
          <section aria-label="Year in dots">
            <YearDots view={view} today={today} weekStart={weekStart} />
          </section>
          {/* The arc: the honest long-term shape, before any single number. */}
          <section aria-label="Daily check-in arc">
            <HabitTimeline view={view} today={today} weekStart={weekStart} />
          </section>

          {/* Tier 1 — now. */}
          <section aria-labelledby={`${panelId}-now`}>
            <h3 id={`${panelId}-now`} className="text-xs font-medium uppercase tracking-wide text-ink3">
              This week
            </h3>
            <p className="mt-1 text-base">{reading.now}</p>
            <p className="mt-1 text-sm text-ink2">
              Goal {view.targetPerWeek} a week.{" "}
              {adaptive.state === "steady"
                ? "This is your usual pace."
                : `Working at ${adaptive.floor} a week for now — the goal above is unchanged.`}
            </p>
            {/* The rhythm is the person's own stated plan, shown next to the goal
                so the difference between "when" and "how much" is never ambiguous. */}
            <p className="mt-1 text-sm text-ink2">{describeRhythm(view.rhythm)}</p>
            {effort(view) ? <p className="mt-0.5 text-sm text-ink3">{effort(view)}</p> : null}
            <div className="mt-3 space-y-2">
              {/* Which day the note belongs to. Forgetting a Tuesday and only
                  remembering on Thursday should still be recordable. */}
              <div
                className="flex flex-wrap items-center gap-1"
                role="group"
                aria-label={`Pick a day to log detail for ${view.name}`}
              >
                {pickableDays.map((candidate) => {
                  const selected = candidate === day;
                  const weekday = weekdayOf(candidate);
                  const hasMeta = habitRows.some(
                    (row) =>
                      row.day === candidate &&
                      (row.value != null || row.note != null),
                  );
                  const name = WEEKDAY_NAMES[weekday] ?? candidate;
                  return (
                    <button
                      key={candidate}
                      type="button"
                      aria-pressed={selected}
                      aria-label={`Log detail for ${name} ${candidate}${candidate === today ? " (today)" : ""}`}
                      title={`${name}${candidate === today ? " — today" : ""}${hasMeta ? " — has a note" : ""}`}
                      onClick={() => setSelectedDay(candidate)}
                      className={`h-7 rounded-md border px-1.5 text-[0.65rem] font-medium transition-colors ${
                        selected
                          ? "border-success bg-success text-onaccent"
                          : candidate === today
                            ? "border-success bg-bg text-success hover:bg-successsoft"
                            : "border-line bg-bg text-ink3 hover:border-success"
                      }`}
                    >
                      {name.slice(0, 3)}
                    </button>
                  );
                })}
              </div>
              {/* Remounted when the day changes, so the fields reseed from that
                  day's stored values instead of keeping the previous day's. */}
              <CheckinNoteEditor
                key={`${view.id}:${day}`}
                habitName={view.name}
                day={day}
                today={today}
                value={selectedValue}
                note={selectedNote}
                onSave={(meta) => onSaveMetaFor(day, meta)}
              />
            </div>
            {/* Offered only for a habit that named its days: a flexible habit
                has no "planned today" to be true, so there is nothing to remind
                about. It stays quiet rather than pretending to a schedule. */}
            {/* Offered only for a habit that named its days: a flexible habit
                has no "planned today" to be true, so there is nothing to remind
                about. It stays quiet rather than pretending to a schedule. */}
            {reminderOfferable(view.rhythm) ? (
              <label className="mt-2 flex items-center gap-2 text-sm text-ink2">
                <input
                  type="checkbox"
                  checked={reminderOn}
                  onChange={(event) => writeHabitReminder(view.id, event.target.checked)}
                  className="h-4 w-4 rounded border-line text-success focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                />
                Show a quiet line on planned days
              </label>
            ) : null}
          </section>

          {/* Tier 2 — recent pattern. */}
          <section aria-labelledby={`${panelId}-pattern`}>
            <h3 id={`${panelId}-pattern`} className="text-xs font-medium uppercase tracking-wide text-ink3">
              Recent pattern
            </h3>
            <p className="mt-1 text-base">{reading.pattern}</p>
            {reading.tooEarly ? null : (
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
                <Stat label="Typical week" value={typicalWeek(view)} />
                <Stat label="Most common day" value={commonestDay(view)} />
                <Stat label="Longest run" value={`${view.bestWeekStreak} wk`} />
                <Stat label="Longest gap" value={`${resilience.longestGap} wk`} />
              </dl>
            )}
          </section>

          {/* Amounts — only for habits that actually logged a quantity. */}
          {view.amounts.count > 0 ? (
            <section aria-labelledby={`${panelId}-amounts`}>
              <h3 id={`${panelId}-amounts`} className="text-xs font-medium uppercase tracking-wide text-ink3">
                Amounts
              </h3>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
                <Stat label="Times logged" value={`${view.amounts.count}`} />
                <Stat label="Typical" value={view.amounts.typical == null ? "—" : formatAmount(view.amounts.typical)} />
                <Stat label="Best" value={view.amounts.best == null ? "—" : formatAmount(view.amounts.best)} />
                <Stat label="Total" value={view.amounts.total == null ? "—" : formatAmount(view.amounts.total)} />
              </dl>
              {amountTrendSentence(view.amounts) ? (
                <p className="mt-2 text-sm text-ink2">{amountTrendSentence(view.amounts)}</p>
              ) : (
                <p className="mt-2 text-xs text-ink3">
                  A few more logged amounts and this will show whether they are trending up, down, or holding steady.
                </p>
              )}
            </section>
          ) : null}

          {/* Recent check-ins — the notes and amounts a person actually wrote,
              read back chronologically. This is what makes the optional metadata
              a record rather than a write-only field: without it the note and
              amount exist on the way in and are unreachable on the way out.
              Shown for any habit that has a note or amount on a completed day,
              even if that is only today's, so the loop is visibly closed. */}
          <RecentCheckins checkins={habitRows} today={today} idPrefix={panelId} />

          {/* Tier 3 — what can be learned. */}
          <section aria-labelledby={`${panelId}-learn`}>
            <h3 id={`${panelId}-learn`} className="text-xs font-medium uppercase tracking-wide text-ink3">
              What you can learn
            </h3>
            {view.insights.length === 0 && reading.learn === "" ? (
              <p className="mt-1 text-sm text-ink2">{reading.learn || "Nothing stands out yet."}</p>
            ) : (
              <ul className="mt-1 space-y-1.5">
                {view.insights.map((insight) => (
                  <li key={insight.id} className="text-sm">
                    <span>{insight.text}</span>
                    {/* The evidence is always one glance away, so no sentence
                        has to be taken on trust. */}
                    {insight.evidence ? (
                      <span className="text-ink3"> — {insight.evidence}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {reading.learn && view.insights.some((i) => i.kind === "recovery" || i.kind === "sustainability") ? (
              <p className="mt-1.5 text-sm text-ink2">{reading.learn}</p>
            ) : null}
            {resilience.pausedWeeks > 0 ? (
              <p className="mt-2 text-sm text-ink3">
                {resilience.pausedWeeks} paused week{resilience.pausedWeeks === 1 ? "" : "s"} left out of these
                numbers on purpose — you set {resilience.pausedWeeks === 1 ? "it" : "them"} aside, so they are not
                counted as misses.
              </p>
            ) : null}
          </section>
        </div>
      ) : null}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-ink3">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

/** Median weekly completion, or a dash when there are no completed weeks. */
function typicalWeek(view: HabitView): string {
  const kept = view.weeks.filter((week) => week.count > 0).map((week) => week.count);
  if (kept.length === 0) return "—";
  const sorted = [...kept].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
  return String(median);
}

/**
 * The person's own description of the effort, when they gave one.
 *
 * Strictly a label - "about 20 minutes", "3 glasses". It is never compared to
 * anything, because the app cannot know what a "glasses" contains and should
 * not pretend to grade an amount.
 */
function effort(view: HabitView): string | null {
  const { durationMinutes, targetQuantity, unitLabel } = view.rhythm;
  const parts: string[] = [];
  if (durationMinutes !== null) parts.push(`about ${durationMinutes} minutes`);
  if (targetQuantity !== null && unitLabel) parts.push(`${targetQuantity} ${unitLabel}`);
  else if (targetQuantity !== null) parts.push(`${targetQuantity} of whatever it is you are counting`);
  if (parts.length === 0) return null;
  return `You described it as ${parts.join(", ")}.`;
}
/** The weekday this habit lands on most, or a dash when no day leads. */
function commonestDay(view: HabitView): string {
  const counts = Array.from({ length: 7 }, () => 0);
  for (const day of view.completedDays) {
    const weekday = weekdayOf(day);
    counts[weekday] = (counts[weekday] ?? 0) + 1;
  }
  const peak = counts.indexOf(Math.max(...counts));
  return counts[peak]! > 0 ? (WEEKDAY_NAMES[peak] ?? "—") : "—";
}

/** How many annotated check-ins the log shows before it stops listing. */
const CHECKIN_LOG_LIMIT = 8;

/**
 * The optional amount and note a person attached to a check-in, read back in
 * reverse-chronological order.
 *
 * Only completed days that actually carry something are listed — an annotated
 * log with bare checkmarks in it would be noise, and a day with nothing written
 * is already represented by the timeline. Nothing here is scored or judged; it
 * simply returns what was recorded. When nothing has ever been annotated the
 * section is omitted entirely rather than shown empty.
 */
function RecentCheckins({ checkins, today, idPrefix }: { checkins: readonly DbCheckin[]; today: string; idPrefix: string }) {
  const annotated = checkins
    .filter(
      (row) =>
        row.completed &&
        ((row.value != null && Number.isFinite(row.value)) ||
          (typeof row.note === "string" && row.note.trim().length > 0)),
    )
    .slice()
    .sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));

  if (annotated.length === 0) return null;

  const shown = annotated.slice(0, CHECKIN_LOG_LIMIT);
  const remaining = annotated.length - shown.length;

  const titleId = `${idPrefix}-recent-checkins-title`;
  return (
    <section aria-labelledby={titleId}>
      <h3 id={titleId} className="text-xs font-medium uppercase tracking-wide text-ink3">Recent check-ins</h3>
      <ul className="mt-2 space-y-2">
        {shown.map((row) => {
          const hasAmount = row.value != null && Number.isFinite(row.value);
          const note = typeof row.note === "string" && row.note.trim() ? row.note.trim() : null;
          return (
            <li key={`${row.habit_id}:${row.day}`} className="flex items-start gap-2 text-sm">
              <span className="shrink-0 tabular-nums text-ink3">{dayLabel(row.day, today)}</span>
              <span className="min-w-0 flex-1 text-ink2">
                {hasAmount ? (
                  <span className="mr-1.5 font-medium text-ink tabular-nums">{formatAmount(Number(row.value))}</span>
                ) : null}
                {note ? <span>{note}</span> : null}
              </span>
            </li>
          );
        })}
      </ul>
      {remaining > 0 ? (
        <p className="mt-1.5 text-xs text-ink3">
          + {remaining} more annotated check-in{remaining === 1 ? "" : "s"}.
        </p>
      ) : null}
    </section>
  );
}

/**
 * A short, human label for a log day. "Today"/"Yesterday" for the two nearest
 * days (the ones a person is most likely reconciling), otherwise the weekday
 * and date. Computed from the calendar label directly, so it is zone-free and
 * matches the day the log is keyed by.
 */
function dayLabel(day: string, today: string): string {
  if (day === today) return "Today";
  if (day === addDays(today, -1)) return "Yesterday";
  return `${(WEEKDAY_NAMES[weekdayOf(day)] ?? day).slice(0, 3)} ${monthDayLabel(day)}`;
}
