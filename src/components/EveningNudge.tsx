"use client";

import { readEveningNudge, shouldShowEveningNudge, EVENING_NUDGE_KEY } from "@/lib/nudge";
import { useStoredFlag } from "@/lib/storedFlag";

/**
 * The app's only reminder. Inline text, evening only, opt-in — never a
 * browser or push notification.
 */
export function EveningNudgeLine({ undoneCount }: { undoneCount: number }) {
  // Reactive: flipping the toggle in Manage shows/hides this without a reload.
  const enabled = useStoredFlag(EVENING_NUDGE_KEY, () => readEveningNudge());
  const visible = shouldShowEveningNudge(enabled, new Date().getHours(), undoneCount);

  if (!visible) return null;
  return (
    <p role="status" className="rounded-xl border border-line bg-surface px-4 py-3 text-sm text-ink2">
      Evening check — {undoneCount === 1 ? "1 habit is" : `${undoneCount} habits are`} still open this week, if
      today feels like a day for {undoneCount === 1 ? "it" : "them"}.
    </p>
  );
}
