"use client";

/**
 * What a visitor meets before they have an account.
 *
 * The product's honest pitch, then the door in. Deliberately plain: no countdown,
 * no invented social proof, no claim the app cannot honour in code. Every line
 * below describes something `src/lib` actually does — adaptive targets in
 * `adaptive.ts`, resilience in `resilience.ts`, the offline queue in `sync.ts`,
 * amounts in `amounts.ts` — so the page cannot drift into advertising.
 */

import { AuthForm } from "./AuthForm";
import { Logo } from "./Logo";
import { ThemeToggle } from "./ThemeToggle";

interface LandingProps {
  /** Called once a session exists, so the shell can re-read auth and data. */
  onAuthenticated: () => void;
}

const POINTS: { title: string; body: string }[] = [
  {
    title: "The target bends with you",
    body: "A bad week steps the goal down to something doable, then walks it back up when you are ready. The number you set is never quietly changed.",
  },
  {
    title: "Resilience, not streak guilt",
    body: "Missed days stay in the record as they were — including weeks you chose to pause. Nothing is scored against you.",
  },
  {
    title: "Works offline",
    body: "Check in with no signal. Changes queue up and sync when you are back, with duplicates ruled out.",
  },
  {
    title: "Notes, not just ticks",
    body: "Log “ran 5k” or “read 20 pages”. The app shows what you recorded and whether it is climbing or holding steady.",
  },
];

export function Landing({ onAuthenticated }: LandingProps) {
  return (
    <div className="flex flex-1 flex-col bg-bg px-6 py-10 text-ink">
      <div className="mx-auto flex w-full max-w-2xl justify-end">
        <ThemeToggle />
      </div>

      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-10">
        <div className="flex flex-col items-center gap-4 text-center">
          <Logo size={56} />
          <h1 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
            Keep the habit alive through real life
          </h1>
          <p className="max-w-lg text-ink2">
            A quiet habit tracker. It does not shout, demand perfection, or punish a missed week —
            it steps the target down and picks the thread back up with you.
          </p>
        </div>

        {/* The door in, above the detail: a returning user should not have to
            scroll past the pitch to reach the form they came for. */}
        <div className="flex flex-col items-center gap-3">
          <AuthForm onSuccess={onAuthenticated} />
          <p className="max-w-sm text-center text-xs text-ink3">
            Private to your account. Export the whole log whenever you like, and it can be deleted
            just as easily.
          </p>
        </div>

        <section aria-labelledby="landing-what" className="space-y-4">
          <h2 id="landing-what" className="text-xs font-medium uppercase tracking-wide text-ink3">
            What it does
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            {POINTS.map((point) => (
              <li key={point.title} className="rounded-xl border border-line bg-surface p-4">
                <h3 className="text-sm font-medium">{point.title}</h3>
                <p className="mt-1 text-sm text-ink2">{point.body}</p>
              </li>
            ))}
          </ul>
        </section>

        <p className="text-center text-xs text-ink3">
          No streak counts to lose, and nothing to pay for.
        </p>
      </main>
    </div>
  );
}
