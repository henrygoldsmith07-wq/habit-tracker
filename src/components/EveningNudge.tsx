"use client";

import { useState } from "react";
import { readEveningNudge, shouldShowEveningNudge } from "@/lib/nudge";

/**
 * The app's only reminder. Inline text, evening only, opt-in — never a
 * browser or push notification.
 */
export function EveningNudgeLine({ undoneCount }: { undoneCount: number }) {
  const [enabled] = useState<boolean>(() => readEveningNudge());
  const visible = shouldShowEveningNudge(enabled, new Date().getHours(), undoneCount);

  if (!visible) return null;
  return (
    <p role="status" className="rounded-xl border border-line bg-surface px-4 py-3 text-sm text-ink2">
      Evening check — did you mean to skip?
    </p>
  );
}
