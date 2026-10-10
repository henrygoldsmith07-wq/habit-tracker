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
 * Both fields are optional and display-only. Saving always sends both keys, so
 * emptying a field and saving is an explicit clear (present-and-null on the
 * server), and a "Clear" button removes them outright. Until you save, editing
 * one field never erases what is stored.
 */

import { useEffect, useId, useState } from "react";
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
  const amountId = useId();
  const noteId = useId();
  const [amount, setAmount] = useState(value == null ? "" : String(value));
  const [text, setText] = useState(note ?? "");
  const [flash, setFlash] = useState<string | null>(null);
  const hasStored = value != null || note != null;

  // Re-seed the fields only when the day/habit context changes — never when
  // our own save updates the stored value, or the effect would immediately
  // clear the inputs and wipe the flash out from under the user.
  useEffect(() => {
    setAmount(value == null ? "" : String(value));
    setText(note ?? "");
    setFlash(null);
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
    setFlash(`Saved ${habitName} for ${day}.`);
  };

  const clear = async () => {
    setAmount("");
    setText("");
    await onSave({ value: null, note: null });
    setFlash(`Cleared ${habitName} for ${day}.`);
  };

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-[5.5rem_1fr] gap-2 sm:grid-cols-[6rem_1fr]">
        <div>
          <label htmlFor={amountId} className="sr-only">
            Amount for {habitName} on {day} (optional)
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
            Note for {habitName} on {day} (optional)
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
          Save today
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
        <span aria-live="polite" className="text-xs text-ink3">
          {flash ?? "Optional. Saving marks today done."}
        </span>
      </div>
    </div>
  );
}
