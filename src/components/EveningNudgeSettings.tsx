"use client";

import { useState } from "react";
import { readEveningNudge, writeEveningNudge } from "@/lib/nudge";

/**
 * Buried opt-in for the single evening line. Off by default; lives in Manage
 * next to the other quiet settings, never on the check-in screen itself.
 */
export function EveningNudgeSettings() {
  const [enabled, setEnabled] = useState<boolean>(() => readEveningNudge());

  return (
    <section aria-labelledby="evening-nudge-title" className="rounded-xl border border-line bg-surface p-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 id="evening-nudge-title" className="text-sm font-semibold">
            Evening check-in reminder
          </h2>
          <p className="mt-1 text-xs text-ink3">
            Off by default. When on, the check-in screen shows a quiet evening line after 6pm
            naming how many habits are still open — an invitation, never a prod. No notifications, ever.
          </p>
        </div>
        <label className="relative inline-flex shrink-0 cursor-pointer items-center">
          <span className="sr-only">Evening check-in reminder</span>
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => {
              setEnabled(event.target.checked);
              writeEveningNudge(event.target.checked);
            }}
            className="peer sr-only"
          />
          <span
            aria-hidden="true"
            className="h-6 w-11 rounded-full bg-line transition-colors peer-checked:bg-accent after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-bg after:transition-transform peer-checked:after:translate-x-5"
          />
        </label>
      </div>
    </section>
  );
}
