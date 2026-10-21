"use client";

import { useSyncExternalStore } from "react";

/**
 * First run only, and only for an account with no habits yet.
 *
 * The brief for this app is one sentence: keep the habit alive through real
 * life. Every tracker opens by warning you about the streak you are about to
 * lose, which is exactly the wrong opening for someone whose life does not run
 * to a schedule. So this says what is different, in three lines, and gets out
 * of the way.
 *
 * There is no tutorial, no carousel, and no modal to dismiss before use. The
 * fastest useful path is: understand the premise, add one habit, check in.
 */

/** Local only. This is a one-time prompt, not something worth a server round-trip. */
const SEEN_KEY = "habit-onboarded-v1";

/**
 * localStorage is external mutable state, so it is read through
 * useSyncExternalStore rather than copied into component state on mount.
 * That removes the setState-in-effect entirely, and gets correct SSR for free:
 * the server snapshot says "already seen", so the card is never rendered into
 * markup and cannot cause a hydration mismatch. The `storage` listener also
 * means dismissing it in one tab dismisses it in the other.
 */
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
    // Blocked storage: show it every visit rather than never. Annoying is
    // better than a first-run experience nobody ever sees.
    return false;
  }
}

/** The server has no storage, and must not emit the card into the markup. */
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

export function Onboarding({ onDismiss }: { onDismiss: () => void }) {
  const seen = useSyncExternalStore(subscribe, hasSeen, hasSeenOnServer);

  if (seen) return null;

  return (
    <section
      aria-labelledby="onboarding-title"
      className="mb-6 rounded-xl border border-line bg-surface p-5"
    >
      <h2 id="onboarding-title" className="text-base font-semibold">
        Habit counts weeks, not days
      </h2>
      <ul className="mt-3 space-y-2 text-sm text-ink2">
        <li>
          <strong className="font-medium text-ink">A missed day is not a failure.</strong> Set a
          weekly target — three times a week is three times a week, whenever they fall.
        </li>
        <li>
          <strong className="font-medium text-ink">Your goal adapts.</strong> If life gets busy,
          Habit suggests a smaller weekly floor and says so. It never lowers your goal behind your
          back, and past weeks keep the target they were actually kept against.
        </li>
        <li>
          <strong className="font-medium text-ink">Coming back counts.</strong> An empty week is
          information, not a verdict. Setting a habit aside is a pause — those weeks are left out
          of your record on purpose.
        </li>
      </ul>
      <p className="mt-4 text-sm text-ink3">
        Start with something small enough to do on a bad day.
      </p>
      <button
        type="button"
        onClick={() => {
          markSeen();
          onDismiss();
        }}
        className="mt-3 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-onaccent hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        Add my first habit
      </button>
    </section>
  );
}

/**
 * Clears the first-run prompt so it can be shown again. Not currently called:
 * the prompt is deliberately one-shot, so nothing in the UI re-opens it. Kept
 * because removing it would leave the storage key with no escape hatch.
 */
export function resetOnboarding(): void {
  try {
    localStorage.removeItem(SEEN_KEY);
  } catch {
    /* nothing to do */
  }
}