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

/**
 * An illustrative week, drawn in the app's own visual language. It is deliberately
 * static and labelled: it shows the *shape* of the week-in-review and adaptive
 * floor so the value is legible before an account exists, without pretending to
 * be anyone's real data. Every element here mirrors what the signed-in app
 * renders from stored rows.
 */
function ExampleWeek() {
  const lines: { name: string; colour: string; readout: string; met: boolean; why?: string }[] = [
    { name: "Read", colour: "#6366f1", readout: "3/3 · met target", met: true },
    { name: "Run", colour: "#0ea5e9", readout: "1/3 · kept alive", met: false, why: "so I can keep up with the dog" },
    { name: "Piano", colour: "#10b981", readout: "0/3 · empty week", met: false },
  ];
  return (
    <section aria-labelledby="landing-example" className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 id="landing-example" className="text-xs font-medium uppercase tracking-wide text-ink3">
          What a week looks like
        </h2>
        <span className="rounded-full border border-line bg-surface-2 px-2 py-0.5 text-[0.65rem] font-semibold text-ink3">
          Example
        </span>
      </div>

      <div className="rounded-xl border border-success/40 bg-successsoft/50 p-5">
        <p className="text-xs font-semibold uppercase tracking-wide text-success">Week in review</p>
        <h3 className="mt-1 text-lg font-semibold">Mar 3 – Mar 9</h3>
        <p className="mt-1 text-sm text-ink2">
          You kept 2 of 3 habits alive — and 1 week went empty, which is allowed.
        </p>
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink2">
          <li className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-success" aria-hidden="true" />
            <span className="tabular-nums font-medium text-ink">1</span> met target
          </li>
          <li className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-review" aria-hidden="true" />
            <span className="tabular-nums font-medium text-ink">1</span> kept alive below it
          </li>
          <li className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-line" aria-hidden="true" />
            <span className="tabular-nums font-medium text-ink">1</span> went empty
          </li>
        </ul>
        <ul className="mt-4 space-y-1.5">
          {lines.map((line) => (
            <li key={line.name} className="text-sm">
              <div className="flex items-center gap-2">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${line.met ? "bg-success" : line.readout.includes("empty") ? "bg-line" : "bg-review"}`}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 truncate">{line.name}</span>
                <span className={`shrink-0 tabular-nums ${line.met ? "text-success" : line.readout.includes("empty") ? "text-ink3" : "text-review"}`}>
                  {line.readout}
                </span>
              </div>
              {line.why ? <p className="mt-0.5 pl-4 text-sm italic text-ink2">Why: {line.why}</p> : null}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-ink2">
          Across your habits, empty weeks were followed by a kept one{" "}
          <span className="tabular-nums font-medium text-ink">2 of 3</span> times. A restart counts as much as a perfect run.
        </p>
        <p className="mt-4 border-t border-success/30 pt-3 text-sm text-ink3">
          None of this carries into this week — a fresh week is already open. No score, no streak to lose.
        </p>
      </div>

      {/* The adaptive floor, the other thing that makes Habit different: the
          goal steps down in a rough week, then walks back up — never silently. */}
      <div className="rounded-xl border border-line bg-surface p-4 text-sm text-ink2">
        <span className="ml-2 font-medium text-ink">Run, mid-slump: </span>
        this week <strong className="font-medium text-ink">2</strong> is enough; the goal stays{" "}
        <strong className="font-medium text-ink">4</strong>. Next step back up: 3 a week, then 4.
      </div>

      <p className="text-xs text-ink3">
        Every line above is the kind of thing Habit writes from your own log. It never shows a streak you could break, a
        grade, or a nag — the point is to keep a habit alive through real life, not to keep a streak alive.
      </p>
    </section>
  );
}

export function Landing({ onAuthenticated }: LandingProps) {
  return (
    <div className="flex flex-1 flex-col bg-bg px-6 py-10 text-ink">
      <div className="mx-auto flex w-full max-w-2xl justify-end">
        <ThemeToggle />
      </div>

      <main id="main-content" tabIndex={-1} className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-10">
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

        <ExampleWeek />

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
