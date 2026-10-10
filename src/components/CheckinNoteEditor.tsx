"use client";

/**
 * Optional note and amount on a check-in.
 *
 * Not every habit is binary: "ran 5k" or "read 20 pages" is richer than a
 * checkmark, and the columns for it already exist. Saving logs the day as done
 * and attaches the metadata in one write, through the same serialised,
 * offline-capable path as the ✓ button — so a note made on the train syncs with
 * everything else.
 *
 * Both fields are optional and display-only. Clearing the amount and saving is
 * fine; the note keeps whatever lasts, because editing one field never silently
 * erases the other.
 */

import { useEffect, useState } from "react";
import type { CheckinMeta } from "@/lib/data";

interface CheckinNoteEditorProps {
  habitName: string;
  day: string;
  /** Current stored amount, to prefill. */
  value: number | null;
  /** Current stored note, to prefill. */
  note: string | null;
  onSave: (meta: CheckinMeta) => void | Promise<void>;
}

export function CheckinNoteEditor({ habitName, day, value, note, onSave }: CheckinNoteEditorProps) {
  const [amount, setAmount] = useState(value == null ? "" : String(value));
  const [text, setText] = useState(note ?? "");
  const [saved, setSaved] = useState(false);

  // Re-seed the fields only when the day/habit context changes — never when
  // our own save updates the stored value, or the effect would immediately
  // clear the inputs and wipe the "Saved" confirmation out from under the user.
  useEffect(() => {
    setAmount(value == null ? "" : String(value));
    setText(note ?? "");
    setSaved(false);
    // value/note are intentionally read but not deps: they change as a result
    // of saving, and re-seeding on that would undo the confirmation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, habitName]);

  const save = async () => {
    const trimmed = text.trim();
    const amountTrimmed = amount.trim();
    const parsed = amountTrimmed === "" ? null : Number(amountTrimmed);
    const safeAmount = parsed != null && Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
    const safeNote = trimmed.length >= 1 && trimmed.length <= 500 ? trimmed : null;
    await onSave({ value: safeAmount, note: safeNote });
    setSaved(true);
  };

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-[5.5rem_1fr] gap-2 sm:grid-cols-[6rem_1fr]">
        <div>
          <label htmlFor={`amount-${habitName}`} className="sr-only">
            Amount for {habitName} on {day} (optional)
          </label>
          <input
            id={`amount-${habitName}`}
            type="text"
            inputMode="decimal"
            placeholder="Amount"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              setSaved(false);
            }}
            className="field text-sm"
          />
        </div>
        <div>
          <label htmlFor={`note-${habitName}`} className="sr-only">
            Note for {habitName} on {day} (optional)
          </label>
          <input
            id={`note-${habitName}`}
            type="text"
            maxLength={500}
            placeholder="Add a note — how much, how it went"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setSaved(false);
            }}
            className="field text-sm"
          />
        </div>
      </div>
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => void save()} className="btn btn-secondary text-sm">
          Save today
        </button>
        <span aria-live="polite" className="text-xs text-ink3">
          {saved ? `Saved ${habitName} for ${day}.` : "Optional. Saving marks today done."}
        </span>
      </div>
    </div>
  );
}
