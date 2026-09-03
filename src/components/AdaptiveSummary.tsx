"use client";

import type { HabitView } from "@/lib/data";
import { floorLine } from "@/lib/limits";

export function AdaptiveSummary({ views }: { views: readonly HabitView[] }) {
  const adapting = views.filter((view) => view.adaptive.state !== "steady");
  if (adapting.length === 0) return null;

  return (
    <section aria-label="Difficult-week floors" className="space-y-2">
      <ul className="space-y-2">
        {adapting.map((view) => (
          <li
            key={view.id}
            className="rounded-xl border border-line bg-surface px-4 py-3 text-sm text-ink2"
          >
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: view.colour }} aria-hidden="true" />
            <span className="ml-2 font-medium text-ink">{view.name}: </span>
            {floorLine(view.adaptive.floor, view.adaptive.normalTarget)}
          </li>
        ))}
      </ul>
    </section>
  );
}
