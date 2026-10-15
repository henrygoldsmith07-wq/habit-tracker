"use client";

import { useState } from "react";
import type { HabitView } from "@/lib/data";
import { addDays, loggableDaysOfWeek, type WeekStart } from "@/lib/date";
import {
  currentFocusWeek,
  pickedDaysSummary,
  readWeeklyFocusOptIn,
  readWeeklyFocusPlan,
  shortDayLabel,
  WEEKLY_FOCUS_KEY,
  weekDays,
  writeWeeklyFocusOptIn,
  writeWeeklyFocusPlan,
  type WeeklyFocusPlan,
} from "@/lib/weeklyFocus";
import { useStoredFlag } from "@/lib/storedFlag";

/**
 * This week's shape — an optional, forward-looking sketch.
 *
 * Display-only and local-only: picks live on this device, expire with the
 * week, and are never compared against the actual log. Nothing here is a
 * commitment, a streak, or a score; it is a rehearsal the person can glance at
 * on Monday and forget by Friday without consequence.
 */
export function WeeklyFocus({ views, today, weekStart }: { views: readonly HabitView[]; today: string; weekStart: WeekStart }) {
  const focusWeek = currentFocusWeek(today, weekStart);
  // Seeded once from this week's saved picks. When the week rolls over the
  // caller remounts with a new `key`, so last week's picks can never leak into
  // the new one — the plan is keyed to its week by construction, not by an
  // effect.
  const [plan, setPlan] = useState<WeeklyFocusPlan>(() => readWeeklyFocusPlan(focusWeek));

  const days = weekDays(focusWeek);
  // Future days of this week (relative to today) are the only ones a plan can
  // name; today itself included. A plan cannot be drawn on days that have
  // already passed — that would be back-dating an intent.

  const toggleDay = (habitId: string, day: string): void => {
    setPlan((current) => {
      const picked = current[habitId] ?? [];
      const next: WeeklyFocusPlan = {
        ...current,
        [habitId]: picked.includes(day) ? picked.filter((d) => d !== day) : [...picked, day].sort(),
      };
      writeWeeklyFocusPlan(focusWeek, next);
      return next;
    });
  };

  const carryOver = (): void => {
    // Copies last week's *actual* check-ins as this week's seeds. A person who
    // ran Tue/Thu last week probably intends something like it — but the panel
    // says so plainly, and every seed stays editable.
    setPlan((current) => {
      const lastWeekStart = addDays(focusWeek, -7);
      const next: WeeklyFocusPlan = { ...current };
      for (const view of views) {
        if (view.archived) continue;
        const seeds = [...view.completedDays]
          .filter((d) => d >= lastWeekStart && d < focusWeek && d <= addDays(today, 6))
          .map((d) => addDays(d, 7))
          .filter((d) => d >= today);
        // Carry only habits with no existing picks: never stomp on the plan.
        if (seeds.length > 0 && (next[view.id] ?? []).length === 0) next[view.id] = [...new Set(seeds)].sort();
      }
      writeWeeklyFocusPlan(focusWeek, next);
      return next;
    });
  };

  const anyPicks = views.some((v) => (plan[v.id] ?? []).length > 0);

  return (
    <section aria-label="This week's shape" className="rounded-xl border border-line bg-surface p-5">
      <p className="text-xs font-semibold uppercase tracking-wide text-ink3">This week&apos;s shape</p>
      <h2 className="mt-1 text-lg font-semibold">If everything goes well</h2>
      <p className="mt-1 max-w-xl text-sm text-ink2">
        Tap the days you&apos;d like each habit to land on — a sketch, never a promise. Nothing here is
        scored, and it all expires with the week.
      </p>

      <ul className="mt-4 space-y-3">
        {views.map((view) => {
          const picked = plan[view.id] ?? [];
          const summary = pickedDaysSummary(picked);
          return (
            <li key={view.id}>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: view.colour }} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{view.name}</span>
                <span className="text-xs text-ink3 tabular-nums" aria-live="polite">
                  {summary}
                </span>
              </div>
              <div
                className="mt-1.5 flex flex-wrap items-center gap-1"
                role="group"
                aria-label={`Plan days for ${view.name}`}
              >
                {days.map((day) => {
                  const past = day < today;
                  const selected = picked.includes(day);
                  const label = shortDayLabel(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      disabled={past}
                      onClick={() => toggleDay(view.id, day)}
                      aria-pressed={selected}
                      aria-label={`Plan ${view.name} for ${label}${day === today ? " (today)" : ""}${past ? " — already passed" : ""}`}
                      className={`h-8 min-w-8 rounded-md border px-1.5 text-xs font-medium transition-colors ${
                        past
                          ? "cursor-not-allowed border-line bg-bg text-ink3 opacity-40"
                          : selected
                            ? "border-accent bg-accent text-onaccent"
                            : "border-line bg-bg text-ink3 hover:border-accent"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </li>
          );
        })}
      </ul>

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3 text-sm">
        <button
          type="button"
          onClick={carryOver}
          className="underline decoration-line underline-offset-4 text-ink3 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          Seed from last week&apos;s actual days
        </button>
        <span className="text-xs text-ink3">
          {anyPicks ? "Edits stay on this device and vanish with the week." : "Only habits with no picks are seeded."}
        </span>
      </div>
    </section>
  );
}

/**
 * Opt-in toggle for the weekly focus, in Manage — following the EveningNudge
 * precedent (inline, local, never a notification).
 */
export function WeeklyFocusSettings() {
  // Read once in the initialiser; no mount-effect cascade needed.
  const [enabled, setEnabled] = useState<boolean>(() => {
    try {
      return readWeeklyFocusOptIn();
    } catch {
      return false;
    }
  });
  return (
    <section aria-labelledby="weekly-focus-settings-title" className="rounded-xl border border-line bg-surface p-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 id="weekly-focus-settings-title" className="text-sm font-semibold">Plan this week (optional)</h2>
          <p className="mt-1 text-xs text-ink3">
            {enabled
              ? "On. Pick which days each habit could land on this week — a gentle sketch, kept on this device, never scored and never shared. Nothing is ever nudged or judged."
              : "Off. Turn on to sketch which days this week's habits could land on. Kept on this device only, never scored, never a notification."}
          </p>
        </div>
        <label className="relative inline-flex shrink-0 cursor-pointer items-center">
          <span className="sr-only">Enable weekly focus planning</span>
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => {
              setEnabled(event.target.checked);
              try {
                writeWeeklyFocusOptIn(event.target.checked);
              } catch {
                /* stays off */
              }
            }}
            className="peer sr-only"
          />
          <span
            aria-hidden="true"
            className="h-6 w-11 rounded-full bg-line transition-colors peer-checked:bg-accent after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-bg after:transition-transform peer-checked:after:translate-x-5"
          />
        </label>
      </div>
    </section>
  );
}

/** Reads the opt-in reactively (the toggle lives in another tab). */
export function WeeklyFocusGate({ views, today, weekStart }: { views: readonly HabitView[]; today: string; weekStart: WeekStart }) {
  // Reactive: flipping the toggle in Manage shows/hides the planner without a
  // reload. Previously this was a useState snapshot, so the feature looked
  // broken the first time anyone turned it on.
  const enabled = useStoredFlag(WEEKLY_FOCUS_KEY, readWeeklyFocusOptIn);
  if (!enabled || views.length === 0) return null;
  // Only future-bearing weeks get a plan: with nothing plannable today there
  // is nothing the picks could say.
  if (loggableDaysOfWeek(today, weekStart).length === 0) return null;
  // Keyed on the week: when it rolls over, the component remounts with a fresh
  // read of storage rather than carrying last week's plan forward.
  return <WeeklyFocus key={currentFocusWeek(today, weekStart)} views={views} today={today} weekStart={weekStart} />;
}
