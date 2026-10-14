"use client";

import { useSyncExternalStore } from "react";

/**
 * The first-few-weeks primer.
 *
 * Habit's intelligence is deliberately gated on evidence: the resilience ledger
 * appears from the fourth completed week, and the week-in-review can only speak
 * about a week that has already closed. That leaves a gap — a brand-new account
 * sees a spare list and none of the reasoning that makes this tracker different,
 * and arrives carrying a daily-streak-tracker's expectations it is about to have
 * wrong. This closes that gap: a calm, one-time explanation of the weekly model,
 * shown only while the resilience ledger is still dormant, and gone for good the
 * moment "Got it" is tapped.
 *
 * It never shows once any habit has enough history for the ledger to speak for
 * itself — the primer yields to the real thing rather than competing with it.
 */

/** Local only. A one-time explainer is not worth a server round-trip. */
const SEEN_KEY = "habit-early-weeks-v1";

// Read through useSyncExternalStore rather than copied into state on mount, the
// same pattern Onboarding uses: no setState-in-effect, correct SSR (the server
// snapshot says "already seen", so the card is never rendered into markup), and
// the `storage` listener dismisses it across tabs.
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function hasSeen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

function hasSeenOnServer(): boolean {
  return true;
}

function markSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, "1");
  } catch {
    /* nothing to do */
  }
  for (const listener of listeners) listener();
}

export function EarlyWeeks() {
  const seen = useSyncExternalStore(subscribe, hasSeen, hasSeenOnServer);
  if (seen) return null;

  return (
    <section
      aria-labelledby="early-weeks-title"
      className="mb-4 rounded-xl border border-line bg-surface p-5"
    >
      <h2 id="early-weeks-title" className="text-base font-semibold">
        Habit counts weeks, not days
      </h2>
      <ul className="mt-3 space-y-2 text-sm text-ink2">
        <li>
          <strong className="font-medium text-ink">A weekly target is a weekly target.</strong> Three
          times a week is three times a week, whenever they fall — you are never behind on a Tuesday.
        </li>
        <li>
          <strong className="font-medium text-ink">A rough week steps the goal down.</strong> If things
          get hard, Habit offers a smaller weekly floor and says so, then walks it back up. Your real
          goal is never changed behind your back.
        </li>
        <li>
          <strong className="font-medium text-ink">Missing a day is information, not a failure.</strong>{" "}
          Coming back always counts as much as a perfect run.
        </li>
      </ul>
      <p className="mt-4 rounded-lg border border-line bg-bg p-3 text-xs text-ink3">
        As your weeks fill in: from your fourth week a <strong className="text-ink2">resilience ledger</strong>{" "}
        appears here, and each new week opens by showing how the last one really went — both drawn only
        from what you have actually logged.
      </p>
      <button
        type="button"
        onClick={markSeen}
        className="mt-4 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-onaccent hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        Got it
      </button>
    </section>
  );
}
