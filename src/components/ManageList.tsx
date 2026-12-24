"use client";

import { useEffect, useRef, useState } from "react";
import { HabitForm } from "./HabitForm";
import { CategoryLabel } from "./CategorySettings";
import { MAX_ACTIVE_HABITS } from "@/lib/limits";
import { scrollBehavior } from "@/lib/theme";
import type { HabitInput, HabitView } from "@/lib/data";
import type { WeekStart } from "@/lib/date";

interface ManageListProps {
  active: readonly HabitView[];
  archived: readonly HabitView[];
  addHabit: (input: HabitInput) => Promise<void>;
  updateHabit: (id: string, input: HabitInput) => Promise<void>;
  setArchived: (id: string, archived: boolean) => Promise<void>;
  removeHabit: (id: string) => Promise<void>;
  /** Persists a new order for the active habits, given their ids top to bottom. */
  reorderHabits: (orderedIds: string[]) => Promise<void>;
  /** The person's local day, so a target change can say which week it lands in. */
  today: string;
  weekStart: WeekStart;
}

export function ManageList({ active, archived, addHabit, updateHabit, setArchived, removeHabit, reorderHabits, today, weekStart }: ManageListProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = active.find((view) => view.id === editingId) ?? archived.find((view) => view.id === editingId);
  const atCap = active.length >= MAX_ACTIVE_HABITS;
  const formSectionRef = useRef<HTMLElement>(null);

  // Entering edit mode brings the form to the person: on a phone the row
  // tapped is far below the form, and without this the heading silently flips
  // to "Edit habit" off-screen. DOM focus/scroll only — no state — so this
  // effect cannot cascade.
  useEffect(() => {
    if (!editingId) return;
    // CSS reduces animations for this preference, but an explicit smooth
    // scroll bypasses CSS — decide it here so the focus stays accessible.
    formSectionRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
    formSectionRef.current?.querySelector<HTMLInputElement>("#habit-name")?.focus({ preventScroll: true });
  }, [editingId]);

  // Swaps a habit with its neighbour and persists the whole order. Top to
  // bottom here is the order on the Check-in tab, so "up" means "check it off
  // earlier in the week" — the one thing worth controlling with a cap of five.
  const moveHabit = (index: number, direction: -1 | 1): void => {
    const target = index + direction;
    if (target < 0 || target >= active.length) return;
    const ids = active.map((view) => view.id);
    [ids[index], ids[target]] = [ids[target]!, ids[index]!];
    void reorderHabits(ids);
  };

  return (
    <div className="space-y-6">
      <section aria-labelledby="new-habit-title" ref={formSectionRef}>
        <h2 id="new-habit-title" className="mb-3 text-lg font-semibold">
          {editing ? "Edit habit" : "Add a habit"}
        </h2>
        {atCap && !editing ? (
          <p role="status" className="mb-3 rounded-xl border border-line bg-surface p-4 text-sm text-ink2">
            {active.length}/{MAX_ACTIVE_HABITS} active — archive one below to make room. Archiving keeps all
            history.
          </p>
        ) : null}
        <HabitForm
          // Keyed on the stored values, not just the id. An id-only key reuses
          // the mounted form when the row changes underneath it, so a habit
          // edited and immediately reopened could show the value from before
          // the save landed. Including the stored fields means the form always
          // re-seeds from what is actually persisted - including a server-side
          // normalisation, which is the honest thing to show.
          key={
            editing
              ? `edit:${editing.id}:${editing.name}:${editing.targetPerWeek}:${editing.colour}:${editing.why ?? ""}`
              : "new"
          }
          initial={
            editing
              ? {
                  name: editing.name,
                  targetPerWeek: editing.targetPerWeek,
                  colour: editing.colour,
                  why: editing.why,
                  // The habit's own rhythm, so editing shows what it actually is
                  // rather than resetting to the flexible default.
                  schedule: editing.rhythm,
                }
              : undefined
          }
          submitLabel={editing ? "Save changes" : "Add habit"}
          onSubmit={(input) => {
            if (editing) void updateHabit(editing.id, input);
            else void addHabit(input);
            setEditingId(null);
          }}
          onCancel={editing ? () => setEditingId(null) : undefined}
          today={today}
          weekStart={weekStart}
        />
      </section>

      <section aria-labelledby="active-habits-title">
        <h2 id="active-habits-title" className="mb-3 text-lg font-semibold">
          Active ({active.length}/{MAX_ACTIVE_HABITS})
        </h2>
        {active.length === 0 ? (
          <p className="rounded-xl border border-line bg-surface p-5 text-sm text-ink2">
            Nothing active. Add one above, or restore an archived habit below.
          </p>
        ) : (
          <ul className="space-y-2">
            {active.map((view) => (
              <li
                key={view.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line bg-surface px-4 py-3"
              >
                {/* The whole name-and-stats area is the edit target: one row,
                    one primary action, with a hover state — not a small Edit
                    button repeated on every row. */}
                <button
                  type="button"
                  onClick={() => setEditingId(view.id)}
                  aria-label={`Edit ${view.name}`}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1 text-left transition-colors hover:bg-surface2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                >
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: view.colour }} aria-hidden="true" />
                  {/* Name and stats stack, so the name keeps its width on a narrow
                      phone instead of being squeezed to nothing by its siblings. */}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{view.name}</span>
                    <span className="block text-xs text-ink3">
                      {view.targetPerWeek}d/wk · {view.weekStreak} wk record
                    </span>
                  </span>
                </button>
                <CategoryLabel name={view.name} />
                {/* Reorder controls. Buttons rather than drag-and-drop: with a
                    cap of five habits the swap is two taps, works on touch and
                    keyboard, and needs no pointer emulation. The first and last
                    rows disable the direction that would move them off the end. */}
                <span className="flex flex-col">
                  <button
                    type="button"
                    onClick={() => moveHabit(active.indexOf(view), -1)}
                    disabled={active.indexOf(view) === 0}
                    aria-label={`Move ${view.name} up`}
                    className="rounded px-1 text-ink3 transition-colors hover:text-ink disabled:opacity-30 disabled:hover:text-ink3"
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    onClick={() => moveHabit(active.indexOf(view), 1)}
                    disabled={active.indexOf(view) === active.length - 1}
                    aria-label={`Move ${view.name} down`}
                    className="rounded px-1 text-ink3 transition-colors hover:text-ink disabled:opacity-30 disabled:hover:text-ink3"
                  >
                    ▼
                  </button>
                </span>
                <button
                  type="button"
                  onClick={() => void setArchived(view.id, true)}
                  aria-label={`Archive ${view.name}`}
                  className="rounded-lg px-3 py-1.5 text-sm text-ink3 hover:text-ink"
                >
                  Archive
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {archived.length > 0 ? (
        <section aria-labelledby="archived-habits-title">
          <h2 id="archived-habits-title" className="mb-3 text-lg font-semibold">
            Archived ({archived.length})
          </h2>
          <ul className="space-y-2">
            {archived.map((view) => (
              <li key={view.id} className="flex items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3">
                <button
                  type="button"
                  onClick={() => void setArchived(view.id, false)}
                  aria-label={`Restore ${view.name}`}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1 text-left transition-colors hover:bg-surface2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                >
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: view.colour }} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-sm text-ink3">{view.name}</span>
                  <span className="shrink-0 text-xs text-ink3">Restore</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`Delete "${view.name}" and all of its check-ins?`)) {
                      void removeHabit(view.id);
                    }
                  }}
                  aria-label={`Delete ${view.name}`}
                  className="rounded-lg px-3 py-1.5 text-sm text-danger transition-colors hover:bg-danger hover:text-onaccent"
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
