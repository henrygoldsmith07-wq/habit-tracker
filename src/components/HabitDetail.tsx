"use client";

import { useId, useState } from "react";
import type { CheckinMeta, HabitView } from "@/lib/data";
import { HabitTimeline } from "./HabitTimeline";
import { CheckinNoteEditor } from "./CheckinNoteEditor";
import { amountTrendSentence, formatAmount } from "@/lib/amounts";
import type { WeekStart } from "@/lib/date";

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
  todayValue,
  todayNote,
  onSaveMeta,
}: {
  view: HabitView;
  /** The app's rolling local day; the timeline greys days after it. */
  today: string;
  weekStart: WeekStart;
  /** Today's stored amount/note for this habit, to prefill the editor. */
  todayValue: number | null;
  todayNote: string | null;
  /** Logs today done with the given optional metadata. */
  onSaveMeta: (meta: CheckinMeta) => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const { reading, resilience, adaptive } = view;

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
          {/* The arc first: the honest long-term shape, before any single number. */}
          <section aria-labelledby={`${panelId}-arc`}>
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
            <div className="mt-3">
              <CheckinNoteEditor
                habitName={view.name}
                day={today}
                value={todayValue}
                note={todayNote}
                onSave={onSaveMeta}
              />
            </div>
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

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The weekday this habit lands on most, or a dash when no day leads. */
function commonestDay(view: HabitView): string {
  const counts = Array.from({ length: 7 }, () => 0);
  for (const day of view.completedDays) {
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    counts[weekday] = (counts[weekday] ?? 0) + 1;
  }
  const peak = counts.indexOf(Math.max(...counts));
  return counts[peak]! > 0 ? DAY_NAMES[peak]! : "—";
}