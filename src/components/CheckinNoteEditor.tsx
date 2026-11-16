"use client";

/**
 * Optional note and amount on a check-in, for any day of the current week.
 *
 * Not every habit is binary: "ran 5k" or "read 20 pages" is richer than a
 * checkmark, and the columns for it already exist. Saving logs the day as done
 * and attaches the metadata in one write, through the same serialised,
 * offline-capable path as the ✓ button — so a note made on the train syncs with
 * everything else.
 *
 * Both fields are optional and display-only. Saving always sends both keys, so
 * emptying a field and saving is an explicit clear (present-and-null on the
 * server), and a "Clear" button removes them outright. Until you save, editing
 * one field never erases what is stored.
 *
 * The fields are seeded from the props once, and the parent remounts this
 * component when the day being edited changes — copying incoming props into
 * state with an effect would render twice and could fight a just-saved value.
 */

import { useId, useState } from "react";
import { parseAmountInput } from "@/lib/amounts";
import type { CheckinMeta } from "@/lib/data";
import { WEEKDAY_NAMES, weekdayOf } from "@/lib/date";

interface CheckinNoteEditorProps {
  habitName: string;
  /** The day this editor writes to. */
  day: string;
  /** Today, so the wording can say "today" rather than a weekday name. */
  today: string;
  /** Current stored amount, to prefill. */
  value: number | null;
  /** Current stored note, to prefill. */
  note: string | null;
  onSave: (meta: CheckinMeta) => void | Promise<void>;
}

export function CheckinNoteEditor({ habitName, day, today, value, note, onSave }: CheckinNoteEditorProps) {
  const amountId = useId();
  const noteId = useId();
  const [amount, setAmount] = useState(value == null ? "" : String(value));
  const [text, setText] = useState(note ?? "");
  const [flash, setFlash] = useState<{ text: string; ok: boolean } | null>(null);
  const hasStored = value != null || note != null;

  const isToday = day === today;
  const dayName = WEEKDAY_NAMES[weekdayOf(day)] ?? day;
  const dayWord = isToday ? "today" : dayName;

  const save = async () => {
    const trimmed = text.trim();
    const parsed = parseAmountInput(amount);
    // Silently turning "5 miles" or "abc" into no amount while saying "Saved"
    // lost what the person typed. Refuse the save and say why instead.
    if (parsed.invalid) {
      setFlash({ text: "Amount must be a non-negative number (e.g. 5 or 3.5).", ok: false });
      return;
    }
    const safeNote = trimmed.length >= 1 && trimmed.length <= 500 ? trimmed : null;
    await onSave({ value: parsed.value, note: safeNote });
    setFlash({ text: `Saved ${habitName} for ${dayWord}.`, ok: true });
  };

  const clear = async () => {
    setAmount("");
    setText("");
    await onSave({ value: null, note: null });
    setFlash({ text: `Cleared ${habitName} for ${dayWord}.`, ok: true });
  };

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-[5.5rem_1fr] gap-2 sm:grid-cols-[6rem_1fr]">
        <div>
          <label htmlFor={amountId} className="sr-only">
            Amount for {habitName} on {dayWord} (optional)
          </label>
          <input
            id={amountId}
            type="text"
            inputMode="decimal"
            placeholder="Amount"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              setFlash(null);
            }}
            className="field text-sm"
          />
        </div>
        <div>
          <label htmlFor={noteId} className="sr-only">
            Note for {habitName} on {dayWord} (optional)
          </label>
          <input
            id={noteId}
            type="text"
            maxLength={500}
            placeholder="Add a note — how much, how it went"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setFlash(null);
            }}
            className="field text-sm"
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void save()} className="btn btn-secondary text-sm">
          {isToday ? "Save today" : `Save ${dayName}`}
        </button>
        {hasStored ? (
          <button
            type="button"
            onClick={() => void clear()}
            className="text-sm text-ink3 underline hover:text-danger"
          >
            Clear
          </button>
        ) : null}
        <span
          role={flash && !flash.ok ? "alert" : "status"}
          aria-live="polite"
          className={`text-xs ${flash && !flash.ok ? "text-danger" : "text-ink3"}`}
        >
          {flash ? flash.text : `Optional. Saving marks ${dayWord} done.`}
        </span>
      </div>
    </div>
  );
}
