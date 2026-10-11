"use client";

import { useState } from "react";
import { HabitForm } from "./HabitForm";
import { CategoryBadge } from "./CategorySettings";
import { MAX_ACTIVE_HABITS } from "@/lib/limits";
import type { HabitInput, HabitView } from "@/lib/data";
import type { WeekStart } from "@/lib/date";

interface ManageListProps {
  active: readonly HabitView[];
  archived: readonly HabitView[];
  addHabit: (input: HabitInput) => Promise<void>;
  updateHabit: (id: string, input: HabitInput) => Promise<void>;
  setArchived: (id: string, archived: boolean) => Promise<void>;
  removeHabit: (id: string) => Promise<void>;
  /** The person's local day, so a target change can say which week it lands in. */
  today: string;
  weekStart: WeekStart;
}

export function ManageList({ active, archived, addHabit, updateHabit, setArchived, removeHabit, today, weekStart }: ManageListProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = active.find((view) => view.id === editingId) ?? archived.find((view) => view.id === editingId);
  const atCap = active.length >= MAX_ACTIVE_HABITS;

  return (
    <div className="space-y-6">
      <section aria-labelledby="new-habit-title">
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
          // re-seeds from what is actually persisted — including a server-side
          // normalisation, which is the honest thing to show.
          key={
            editing
              ? `edit:${editing.id}:${editing.name}:${editing.targetPerWeek}:${editing.colour}:${editing.why ?? ""}`
              : "new"
          }
          initial={editing ? { name: editing.name, targetPerWeek: editing.targetPerWeek, colour: editing.colour, why: editing.why } : undefined}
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
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: view.colour }} aria-hidden="true" />
                {/* Name and stats stack, so the name keeps its width on a narrow
                    phone instead of being squeezed to nothing by its siblings. */}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{view.name}</div>
                  <div className="text-xs text-ink3">
                    {view.targetPerWeek}d/wk · {view.weekStreak} wk record
                  </div>
                </div>
                <CategoryBadge name={view.name} />
                <button
                  type="button"
                  onClick={() => setEditingId(view.id)}
                  className="rounded-lg px-3 py-1.5 text-sm text-ink2 hover:text-ink"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => void setArchived(view.id, true)}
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
              <li key={view.id} className="flex items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 opacity-70">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: view.colour }} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-sm">{view.name}</span>
                <button
                  type="button"
                  onClick={() => void setArchived(view.id, false)}
                  className="rounded-lg px-3 py-1.5 text-sm text-ink2 hover:text-ink"
                >
                  Restore
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`Delete "${view.name}" and all of its check-ins?`)) {
                      void removeHabit(view.id);
                    }
                  }}
                  className="rounded-lg px-3 py-1.5 text-sm text-danger hover:opacity-80"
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
