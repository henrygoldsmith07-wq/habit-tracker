"use client";

import { useState } from "react";
import type { HabitInput } from "@/lib/data";
import {
  DEFAULT_SCHEDULE,
  describeRhythm,
  normaliseSchedule,
  weeklyTargetFor,
  type HabitSchedule,
  type ScheduleKind,
} from "@/lib/schedule";
import { WEEK_START_LABELS, monthDayLabel, type WeekStart } from "@/lib/date";
import { targetChangeEffectiveDay } from "@/lib/targets";

const COLOURS = ["#6366f1", "#0ea5e9", "#10b981", "#f59e0b", "#ef4444", "#a855f7"];
const DAY_LABELS = ["S", "M", "T", "W", "T", "F", "S"] as const;
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** One input row, so a number field and its unit can be announced together. */
function NumberField({
  id,
  label,
  value,
  min,
  max,
  unit,
  onChange,
}: {
  id: string;
  label: string;
  value: number | null;
  min: number;
  max: number;
  unit: string;
  onChange: (value: number | null) => void;
}) {
  return (
    <p>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      <span className="flex items-center gap-2">
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          value={value ?? ""}
          onChange={(event) => {
            const raw = event.target.value;
            onChange(raw === "" ? null : Number(raw));
          }}
          className="w-24 rounded-lg border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-accent"
        />
        <span className="text-sm text-ink3">{unit}</span>
      </span>
    </p>
  );
}

interface HabitFormProps {
  /** When set, the form edits this habit instead of creating one. */
  initial?: HabitInput;
  submitLabel?: string;
  /** Today, so a target change can say which week it starts from. */
  today: string;
  /** The person's week boundary, for the one hint that names it. */
  weekStart: WeekStart;
  onSubmit: (input: HabitInput) => void;
  onCancel?: () => void;
}

export function HabitForm({ initial, submitLabel = "Add habit", today, weekStart, onSubmit, onCancel }: HabitFormProps) {
  const [name, setName] = useState(initial?.name ?? "");
  const [schedule, setSchedule] = useState<HabitSchedule>(
    normaliseSchedule(initial?.schedule ?? DEFAULT_SCHEDULE),
  );
  const [colour, setColour] = useState(initial?.colour ?? COLOURS[0]!);
  const [why, setWhy] = useState(initial?.why ?? "");

  // A rhythm implies its own weekly count, but only as a *starting* value.
  // Once someone has saved, changing days is an edit they made deliberately,
  // and the bar stays whatever they last chose rather than sliding under them.
  const implied = weeklyTargetFor(schedule);
  const [targetPerWeek, setTargetPerWeek] = useState(initial?.targetPerWeek ?? implied ?? 3);

  // Changing the bar is the single most consequential edit in this app, so it
  // states its own consequence rather than leaving the person to guess whether
  // last month is about to be re-scored: it is not, and here is when it lands.
  const targetChanged = initial !== undefined && targetPerWeek !== initial.targetPerWeek;
  const effectiveDay = targetChangeEffectiveDay(today, weekStart);

  const setKind = (kind: ScheduleKind): void => {
    const next = normaliseSchedule({ ...schedule, kind });
    const seeded = weeklyTargetFor(next);
    setSchedule(next);
    if (seeded !== null) setTargetPerWeek(seeded);
  };

  const toggleDay = (day: number): void => {
    const days = schedule.days.includes(day)
      ? schedule.days.filter((d) => d !== day)
      : [...schedule.days, day].sort((a, b) => a - b);
    const next = normaliseSchedule({ ...schedule, kind: "specific_days", days });
    setSchedule(next);
    // Ticking a fourth day off and a third day back on re-seeds both ways, so
    // the count and the named days can never disagree.
    if (next.kind === "specific_days") setTargetPerWeek(next.days.length);
  };

  const submit = (event: React.FormEvent): void => {
    event.preventDefault();
    if (!name.trim()) return;
    onSubmit({ name: name.trim(), targetPerWeek, colour, why: why.trim().slice(0, 200), schedule });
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
          placeholder="e.g. Read"
          className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-accent"
          required
        />
      </p>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">When</legend>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["weekly", "Any days"],
              ["specific_days", "Certain days"],
              ["interval", "Every few days"],
            ] as [ScheduleKind, string][]
          ).map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              aria-pressed={schedule.kind === kind}
              onClick={() => setKind(kind)}
              className={`rounded-lg border px-3 py-1.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 ${
                schedule.kind === kind
                  ? "border-accent bg-accent/10 font-medium"
                  : "border-line hover:border-ink3"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {schedule.kind === "specific_days" ? (
          <div className="flex gap-1.5" role="group" aria-label="Days you plan to do this">
            {DAY_LABELS.map((letter, day) => (
              <button
                key={day}
                type="button"
                aria-label={DAY_NAMES[day]}
                aria-pressed={schedule.days.includes(day)}
                onClick={() => toggleDay(day)}
                className={`h-9 w-9 rounded-lg border text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 ${
                  schedule.days.includes(day)
                    ? "border-accent bg-accent font-medium text-onaccent"
                    : "border-line hover:border-ink3"
                }`}
              >
                {letter}
              </button>
            ))}
          </div>
        ) : null}

        {schedule.kind === "interval" ? (
          <p>
            <label htmlFor="habit-interval" className="mb-1 block text-sm font-medium">
              Every
            </label>
            <span className="flex items-center gap-2">
              <input
                id="habit-interval"
                type="number"
                inputMode="numeric"
                min={1}
                max={14}
                value={schedule.intervalDays ?? ""}
                onChange={(event) => {
                  const raw = event.target.value;
                  const next = normaliseSchedule({
                    ...schedule,
                    kind: "interval",
                    intervalDays: raw === "" ? null : Number(raw),
                  });
                  // A cleared interval drops back to flexible rather than
                  // sitting in an interval field with nothing in it.
                  if (next.kind === "interval") setTargetPerWeek(weeklyTargetFor(next) ?? targetPerWeek);
                  else setTargetPerWeek(implied ?? targetPerWeek);
                  setSchedule(next);
                }}
                className="w-24 rounded-lg border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-accent"
              />
              <span className="text-sm text-ink3">day{schedule.intervalDays === 1 ? "" : "s"}</span>
            </span>
          </p>
        ) : null}

        {/* Read back what was chosen, so the effect is visible before saving. */}
        <p className="text-sm text-ink3">{describeRhythm(schedule)}</p>
      </fieldset>

      <div className="flex flex-wrap gap-6">
        <p>
          <label htmlFor="habit-target" className="mb-1 block text-sm font-medium">
            Days per week
          </label>
          <select
            id="habit-target"
            value={targetPerWeek}
            disabled={implied !== null}
            onChange={(event) => setTargetPerWeek(Number(event.target.value))}
            aria-describedby="habit-target-hint"
            className="rounded-lg border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-accent disabled:opacity-70"
          >
            {[1, 2, 3, 4, 5, 6, 7].map((n) => (
              <option key={n} value={n}>
                {n} day{n === 1 ? "" : "s"}
              </option>
            ))}
          </select>
          <span id="habit-target-hint" className="mt-1 block text-xs text-ink3">
            {implied !== null
              ? `Set by your ${implied === 1 ? "day" : "days"} above.`
              : `Your week runs from ${WEEK_START_LABELS[weekStart]}.`}
          </span>
        </p>

        <NumberField
          id="habit-duration"
          label="Roughly"
          value={schedule.durationMinutes}
          min={1}
          max={1440}
          unit="minutes"
          onChange={(value) => setSchedule(normaliseSchedule({ ...schedule, durationMinutes: value }))}
        />

        <NumberField
          id="habit-quantity"
          label="Or"
          value={schedule.targetQuantity}
          min={1}
          max={10000}
          unit="of a thing"
          onChange={(value) => setSchedule(normaliseSchedule({ ...schedule, targetQuantity: value }))}
        />

        <p>
          <label htmlFor="habit-unit" className="mb-1 block text-sm font-medium">
            Unit
          </label>
          <input
            id="habit-unit"
            type="text"
            value={schedule.unitLabel ?? ""}
            onChange={(event) =>
              setSchedule(normaliseSchedule({ ...schedule, unitLabel: event.target.value }))
            }
            placeholder="e.g. pages"
            className="w-32 rounded-lg border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-accent"
          />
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
                className={`h-7 w-7 rounded-full transition-transform focus-visible:outline-2 focus-visible:outline-offset-2 ${colour === swatch ? "ring-2 ring-ink ring-offset-2 ring-offset-surface" : ""}`}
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
          className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-onaccent transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2"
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
