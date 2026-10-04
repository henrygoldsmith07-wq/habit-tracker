"use client";

import type { HabitView } from "@/lib/data";
import { targetPaceNote } from "@/lib/nextstep";

/**
 * The difficult-week panel: a short, honest explanation for every habit whose
 * plan is currently active. It never implies the goal has moved — the long-term
 * target stays exactly where the person put it.
 *
 * It also carries the one advisory note the app will ever make about a target:
 * when someone's own recent weeks have sat well below it for long enough, the
 * app says so and points at Manage. It does not lower the goal behind their back.
 */
export function AdaptiveSummary({ views }: { views: readonly HabitView[] }) {
  const adapting = views.filter((view) => view.adaptive.state !== "steady");
  const notes = views.map((view) => ({ view, note: targetPaceNote(view.adaptive) })).filter((entry) => entry.note);
  if (adapting.length === 0 && notes.length === 0) return null;

  return (
    <section aria-label="Difficult-week floors" className="space-y-2">
      <ul className="space-y-2">
        {adapting.map((view) => {
          const { floor, normalTarget, nextFloor, state, targetUnreachable } = view.adaptive;
          return (
            <li key={view.id} className="rounded-xl border border-line bg-surface px-4 py-3 text-sm text-ink2">
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: view.colour }} aria-hidden="true" />
              <span className="ml-2 font-medium text-ink">{view.name}: </span>
              {state === "protect" && !targetUnreachable ? (
                <>this week {floor} is enough; the goal stays {normalTarget}.</>
              ) : null}
              {state === "protect" && targetUnreachable ? (
                <>
                  {normalTarget} is out of reach this week — {floor === 1 ? "1 still counts" : `${floor} is a real week`}. The goal
                  stays {normalTarget}.
                </>
              ) : null}
              {state === "recover" ? (
                <>
                  rebuilding — {floor} this week
                  {nextFloor !== null && nextFloor < normalTarget ? `, then ${nextFloor}, then ${normalTarget}` : ""}.
                </>
              ) : null}
            </li>
          );
        })}
      </ul>
      {notes.length > 0 ? (
        <ul className="space-y-2">
          {notes.map(({ view, note }) => (
            <li key={`pace-${view.id}`} className="rounded-xl border border-line bg-surface px-4 py-3 text-sm text-ink3">
              <span className="ml-2">{note}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}