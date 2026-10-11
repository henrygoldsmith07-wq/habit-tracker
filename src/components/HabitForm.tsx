"use client";

import { useState } from "react";
import type { HabitInput } from "@/lib/data";
import { monthDayLabel } from "@/lib/date";
import { targetChangeEffectiveDay } from "@/lib/targets";
import type { WeekStart } from "@/lib/date";

const COLOURS = ["#6366f1", "#0ea5e9", "#10b981", "#f59e0b", "#ef4444", "#a855f7"];

interface HabitFormProps {
  /** When set, the form edits this habit instead of creating one. */
  initial?: HabitInput;
  submitLabel?: string;
  /** Today, so a target change can say which week it starts from. */
  today: string;
  weekStart: WeekStart;
  onSubmit: (input: HabitInput) => void;
  onCancel?: () => void;
}

export function HabitForm({ initial, submitLabel = "Add habit", today, weekStart, onSubmit, onCancel }: HabitFormProps) {
  const [name, setName] = useState(initial?.name ?? "");
  const [targetPerWeek, setTargetPerWeek] = useState(initial?.targetPerWeek ?? 3);
  const [colour, setColour] = useState(initial?.colour ?? COLOURS[0]!);
  const [why, setWhy] = useState(initial?.why ?? "");
  // Changing the bar is the single most consequential edit in this app, so it
  // states its own consequence rather than leaving the person to guess whether
  // last month is about to be re-scored: it is not, and here is when it lands.
  const targetChanged = initial !== undefined && targetPerWeek !== initial.targetPerWeek;
  const effectiveDay = targetChangeEffectiveDay(today, weekStart);

  const submit = (event: React.FormEvent): void => {
    event.preventDefault();
    if (!name.trim()) return;
    onSubmit({ name: name.trim(), targetPerWeek, colour, why: why.trim().slice(0, 200) });
  };

  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl border border-line bg-surface p-5">
      <p>
        <label htmlFor="habit-name" className="mb-1 block text-sm font-medium">
          Habit
        </label>
        <input
          id="habit-name"
          type="text"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="e.g. Read for 20 minutes"
          className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-accent"
          required
        />
      </p>

      <div className="flex flex-wrap gap-6">
        <p>
          <label htmlFor="habit-target" className="mb-1 block text-sm font-medium">
            Days per week
          </label>
          <select
            id="habit-target"
            value={targetPerWeek}
            onChange={(event) => setTargetPerWeek(Number(event.target.value))}
            className="rounded-lg border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-accent"
          >
            {[1, 2, 3, 4, 5, 6, 7].map((n) => (
              <option key={n} value={n}>
                {n} day{n === 1 ? "" : "s"}
              </option>
            ))}
          </select>
        </p>

        <fieldset>
          <legend className="mb-1 text-sm font-medium">Colour</legend>
          <div className="flex gap-2">
            {COLOURS.map((swatch) => (
              <button
                key={swatch}
                type="button"
                aria-label={`Use colour ${swatch}`}
                aria-pressed={colour === swatch}
                onClick={() => setColour(swatch)}
                className={`h-7 w-7 rounded-full transition-transform ${colour === swatch ? "ring-2 ring-ink ring-offset-2 ring-offset-surface" : ""}`}
                style={{ backgroundColor: swatch }}
              />
            ))}
          </div>
        </fieldset>
      </div>

      <p>
        <label htmlFor="habit-why" className="mb-1 block text-sm font-medium">
          Why does this matter? <span className="font-normal text-ink3">optional</span>
        </label>
        <input
          id="habit-why"
          type="text"
          value={why}
          maxLength={200}
          onChange={(event) => setWhy(event.target.value)}
          placeholder="e.g. so I finish the books I keep buying"
          className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-accent"
        />
        {/* Chosen wording on purpose: this is the one line a person reads back on
            a week that went badly, so it must sound like them and not like a
            prompt. Display-only — it is shown when the habit is struggling and
            never used to judge, rank, or nudge. */}
        <span className="mt-1 block text-xs text-ink3">
          We&apos;ll show this back to you on a week that goes badly. It is never scored or shared.
        </span>
      </p>

      {targetChanged ? (
        <p role="status" className="rounded-lg border border-line bg-bg p-3 text-xs text-ink2">
          Your new target takes effect from <strong className="font-medium text-ink">{monthDayLabel(effectiveDay)}</strong>.
          This week keeps {initial!.targetPerWeek} a week, and every week you have already kept is judged
          against the target it was kept against — changing this never repaints your history.
        </p>
      ) : null}

      <div className="flex items-center gap-3">
        <button
          type="submit"
          className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-onaccent transition-opacity hover:opacity-90"
        >
          {submitLabel}
        </button>
        {onCancel ? (
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg px-3 py-2 text-sm text-ink3 hover:text-ink"
          >
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}
