"use client";

import { useId, useState } from "react";
import { DEFAULT_WEEK_START, WEEK_START_LABELS, toWeekStart, type WeekStart } from "@/lib/date";

/**
 * Which weekday starts a week.
 *
 * Sunday is the default and stays the default, so nobody's existing history
 * shifts under them. Changing it re-buckets every past week, which is a real
 * change to how history is read — so it is stated plainly rather than left as
 * a silent dropdown.
 *
 * There is no "apply to past weeks" choice here on purpose: re-bucketing is the
 * only coherent behaviour. A week boundary that applied from today onwards
 * would leave history measured against a different week length than today, and
 * that is exactly the kind of quiet inconsistency this app does not do.
 */
export function WeekStartSettings({
  value,
  onChange,
}: {
  value: WeekStart;
  /** Resolves to whether the change was saved, so the control can report failure. */
  onChange: (next: WeekStart) => Promise<boolean>;
}) {
  const labelId = useId();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = value !== DEFAULT_WEEK_START;

  return (
    <section aria-labelledby={labelId} className="rounded-xl border border-line bg-surface p-4">
      <label htmlFor={`${labelId}-select`} id={labelId} className="block text-sm font-semibold">
        Week starts on
      </label>
      <p className="mt-1 text-xs text-ink3">
        Every week in your history, your streaks and your weekly target use this boundary.
        {changed ? " Changing it re-groups your past weeks under the new one." : ""}
      </p>
      <select
        id={`${labelId}-select`}
        value={value}
        disabled={pending}
        onChange={async (event) => {
          const next = toWeekStart(Number(event.target.value));
          setPending(true);
          setError(null);
          // Await the save: setting pending false in the same tick meant
          // "Saving…" never appeared, and a failed change (offline or server
          // error) reverted silently because its result was never inspected.
          const saved = await onChange(next);
          setPending(false);
          if (!saved) setError("Could not save that change — your previous setting is back.");
        }}
        className="mt-2 rounded-lg border border-line bg-bg px-3 py-2 text-sm"
      >
        {(Object.keys(WEEK_START_LABELS) as unknown as WeekStart[])
          .sort((a, b) => a - b)
          .map((day) => (
            <option key={day} value={day}>
              {WEEK_START_LABELS[day]}
            </option>
          ))}
      </select>
      {/* Announced rather than shown as an error banner: this is a preference
          the person may change again at any time. */}
      <p aria-live="polite" className="mt-2 min-h-4 text-xs text-ink3">
        {error ?? (pending ? "Saving…" : "")}
      </p>
    </section>
  );
}