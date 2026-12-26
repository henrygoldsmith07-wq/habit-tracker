# Habit

A quiet habit tracker — keep the habit alive through real life.

Habit is a single-person check-in log with weekly targets. Each habit has a
number of days per week you intend to do it (not a daily chain you're set up
to fail); each day you mark it done or not; and the app shows your weekly
streak, your progress against the target, and an 8-week history.

## Why this exists

Most habit apps optimise for the first week — a dopamine curve — and quietly
punish the first miss. The first miss is where habits actually start: the
tool's job is to make a missed day cost nothing except the visible truth that
it happened. So Habit:

- **uses weekly targets, not daily chains.** Three days a week is a legitimate
  habit. The weekly bar is what moves, and streaks are counted in weeks met,
  not days chained.
- **keeps a week's streak alive until the week is over.** A habit short of its
  target on Wednesday hasn't broken anything yet. The History tab draws the
  current week as still open, never as a result.
- **archives rather than deletes.** A habit you dropped can be restored with
  its whole history; deletion is explicit and two-click.
- **shows the history, not a score.** The history table is counts vs target per
  week — information, not judgement. It reports the *weekly* record, not the
  longest run of consecutive days: a steady 3×/week habit has a daily best of
  1 and a weekly record of twenty, and only the second is a true fact about it.
- **adapts the minimum, not the ambition.** When the current week falls behind,
  Habit detects a difficult stretch and creates a temporary floor. A 4-day
  target can become a 2-day floor for that week while the long-term target
  stays 4. When things normalise, the floor steps back up: 2 → 3 → 4.
- **only calls a week difficult when it really is.** "Behind pace" is measured
  against the shape of *your own* recent weeks, so a habit kept on Saturday and
  Sunday is not branded a failure on a Tuesday. A floor is also capped at what
  the days that remain can actually deliver — the app will never promise "3 this
  week" on a Saturday when three are no longer possible, and says plainly when
  the target has become out of reach.
- **records resilience, not just perfection.** The resilience ledger
  distinguishes a target met, a difficult week kept alive by any check-in, and
  an empty week — and records whether the habit *came back* after an empty one,
  how long it stayed alive, and what its longest gap was. Survival alone cannot
  tell a restart from a drift-away.
- **always answers "what now?"** Each habit shows one plain sentence: what is
  still owed, how many days remain, or — when the week is met — "nothing more
  needed until Sunday." It is arithmetic, never a reward.
- **names the sustainable pace when a target stops fitting.** If several recent
  weeks land below your target, Habit says what your weeks have actually been
  averaging and points at Manage. It never lowers your goal behind your back.

The objective is simple: never let a difficult week turn into abandonment.
The adaptive floor is derived from the weekly log, so there is no second target
to maintain and no permanent downgrade hidden in the app.

## Stack

One small server, no platform dependency:

- **Next.js route handlers are the backend** (`src/app/api/*`) — auth, data,
  account deletion.
- **Postgres**, reached over `DATABASE_URL`. With no `DATABASE_URL` the app
  runs [PGlite](https://pglite.dev) — Postgres compiled to WASM — in-process,
  so local development and the test suite need no database service at all.
  Same SQL either way.
- **First-party auth**: email + password hashed with salted scrypt; sessions
  are opaque 32-byte tokens in httpOnly `SameSite=Lax` cookies — only their
  SHA-256 is stored server-side. Every data query is scoped by the session's
  user id in SQL, and credential endpoints are rate limited (50 attempts per
  IP per 10 minutes by default; `HABIT_RATE_LIMIT_MAX` overrides it, and the
  E2E suite is the only thing that should). No auth provider, no SDK: Postgres
  is storage, nothing more.
- **Hosting**: anywhere, including serverless. `DATABASE_URL` is what makes
  that work — the filesystem on Vercel and friends is read-only and wiped
  between invocations, so the PGlite fallback is for development only.

## Running it

```bash
npm install
npm run dev          # http://localhost:3000 — creates ./data/pgdata
```

Create an account from the sign-in screen. That's the whole setup: with no
`DATABASE_URL`, the app boots its own Postgres in-process.

### Deploying

Set **`DATABASE_URL`** in the host's environment. Nothing else is required.

On Supabase, use the **transaction pooler** string (port 6543), not the
direct 5432 one — serverless opens far more connections than a Postgres
server will accept, and the pooler is what absorbs that:

```
postgres://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:6543/postgres
```

Apply every file in `supabase/migrations/` once, in filename order, to create the schema. `0001` only creates the base tables; target history, pauses, the week-start setting, check-in notes, the habit reason and the rhythm columns come from `0002`–`0005`. CI applies them the same way.
The app never creates tables against a real `DATABASE_URL` — schema changes
are deliberate migrations, not a side effect of a request.

Without `DATABASE_URL` a serverless deployment will appear to work and then
lose every account between requests, because the fallback database lives on a
filesystem the platform discards.

## Scheduling semantics

The unit of record is your **local calendar day** (DST-immune arithmetic). A
week runs **Sunday–Saturday by default**, and which weekday starts it is a
setting (Manage tab → "Week starts on") applied consistently to history,
resilience, streaks and the adaptive plan.

Streaks count **consecutive weeks meeting the target**, with the current week
alive until it ends — so a 3×/week habit can actually carry a streak.

### History is never rewritten

A weekly target is a **schedule, not a number**. Each change appends a row to
`habit_targets` `(habit_id, effective_from, target_per_week)`, and a week is
judged by the version in force when that week *started*. So:

- Raising 3/week to 5/week leaves three weeks of exactly 3 as three met weeks.
- Lowering 5/week to 3/week does not retroactively credit weeks kept at 3.
- A change made mid-week applies from the next week — the only defensible
  reading, since the week had already begun under the old goal.

`habits.target_per_week` remains as the current value so existing reads stay
cheap; the schedule is the source of truth.

### Pauses are not failures

Archiving a habit opens an interval in `habit_pauses`; restoring closes it.
Weeks inside one are **excluded**, not counted as zeros — an intentional eight
week break does not produce an eight week "failure gap", a comeback nobody owed,
a broken weekly streak, or an adaptive floor recovered from weeks you were not
trying. A week is
excluded only when at least 4 of its 7 days were paused, so a break that clips a
week does not erase it. The pause rule lives in `updateHabit`, so no caller can
archive a habit without recording it.

Exports carry target history and pauses, so a restore keeps the meaning of every
past week.

### A rhythm is not a bar

A habit is not always "any N days". Sometimes it is gym on Monday, Wednesday and
Friday, a medication every second day, or twenty minutes of reading on any four
days. That shape used to have nowhere to live except the habit's *name*
("Read 20min 3x/wk"), where the app could not see it.

So a habit also carries a **rhythm** (`schedule_kind`, `schedule_days`,
`interval_days`, plus optional `duration_minutes`, `target_quantity`,
`unit_label`), and one rule governs it:

> **A rhythm says when a habit is expected. It never says what counts as
> success.**

`target_per_week` remains the only bar. Adaptive targets, resilience, streaks and
`habit_targets` read it exactly as before, which is what lets a rhythm exist
without disturbing the historical-target work above. Conflating the two would
mean a habit whose days drift starts being re-scored every time the goalposts
move.

Three consequences worth stating plainly:

- Naming days is a **plan, not a fence**. The Today list says how many planned
  days are still to come and adds "any other day counts too". Checking in on a
  Saturday still counts, still meets the weekly bar, and is not remarked on.
- The rhythm only ever *seeds* `target_per_week` when you pick it in the form —
  three named days suggest a three-day bar. It never lowers or raises a bar you
  already set, because that is a decision you make and it is versioned as one.
- The one observation drawn from a rhythm compares check-ins to the days you
  named. When they mostly do not match, it says the weekly count is what counts
  and that the plan is yours to move — it does not call the mismatch a miss.

A half-specified rhythm (named days with no days, an interval of zero) degrades
to the flexible weekly habit rather than being stored, in `normaliseSchedule` and
again as a database constraint. Older exports have no rhythm keys and restore as
the flexible habit they always were.

### A reminder that never leaves the page

Habits with named days (or an interval) can turn on one quiet line
("Today is one of your planned days for Gym. Any other day still counts too"),
shown on the Today tab. It follows the same rules as the evening nudge: there
are no browser notifications, no push, no sound, and no permission prompt —
a sentence in the list, nothing else.

Four conditions gate it, and each is a parameter rather than an environment
assumption (`shouldShowReminder` in `src/lib/reminder.ts`): the person opted
in per habit, today is a day the habit itself planned (`isPlannedToday` —
weekday match for named days, whole multiple of the interval from the
habit's creation day otherwise), today's check-in has not happened, and it is
past noon local time. The line cancels itself on the same render the check-in
flips, because `doneToday` is a live input to the check. A flexible habit is
never offered the toggle at all — there is no honest sense in which today was
"planned" for it, and pretending otherwise would re-introduce the schedule the
person declined.

### Offline

Offline edits queue locally and replay oldest-first; a direct online write
supersedes stale queued ones, deletes purge everything queued about that habit,
and a write failing five times is dropped instead of blocking the queue. See
`src/lib/sync.ts` for the documented rules.

### Reading a habit

`src/lib/insights.ts` derives observations from the check-in log with no model
and no network call: typical week, usual day, where in the week it lands, how
often you return after an empty week, whether the goal sits above your recent
pace, and whether your weeks vary. Each states the numbers behind it, and below
four observed weeks it returns **nothing** rather than a sentence about two data
points. See "What it refuses to say" in its header for the rules.

A check-in can also carry an optional quantity — miles run, pages read — and a
short note. Both are display-only and never scored: no streak, floor, target,
resilience, or insight reads them. `src/lib/amounts.ts` turns the logged
quantities into a plain readout (times logged, typical, best, total) and, once
there are enough of them, a neutral rising/steady/falling comparison of recent
versus earlier amounts — description, never judgement.

### A habit's own words

A habit can carry one short line explaining why it exists, in the person's own
words. It is shown on the check-in screen only when that habit is in trouble —
when a floor is active or nothing has been logged yet this week — because that
is the moment a number stops being enough and the alternative is showing it
always, where it becomes clutter.

It is display-only, like the check-in columns: no streak, floor, target,
resilience, or insight rule reads it, and it is never used to judge, rank, or
prompt anyone. It travels with an export so a restore keeps it.

### A week in review

Once a week has closed, Habit looks back at it on purpose. The morning a new
week opens — and for the rest of that week, until it is dismissed — the Check-in
tab opens with a short reading of how the previous week actually ended: habit by
habit, against the target each was *kept against*, not today's. It reuses the
history table's own words, so a week reads the same here as it does there:

- **met target** — reached that week's bar (the bar in force that week).
- **kept alive below it** — at least one check-in, short of the target.
- **went empty** — no check-ins. Presented as information, never a verdict.
- **set aside** — inside a deliberate pause, so not a record at all.

It also surfaces the two facts the product's thesis turns on: whether a comeback
followed an empty week (aggregated across habits), and — for a habit that went
quiet — the reason the person wrote for it, shown back to them at exactly the
"week that went badly" it was saved for. Every line carries the numbers behind
it. None of it is scored, and none of it carries into the new week: closing the
panel is remembered, so it appears once per week and never blocks the current
week's work. A week nothing can be said about (a brand-new account, or one with
no habits old enough to have a previous week) shows nothing rather than a
placeholder.

Because the ledger and the week-in-review both need history, a new account
would otherwise see none of this for weeks and arrive with a daily-streak
tracker's expectations. So the landing page *shows* a labelled example week
before any account exists, and the Check-in tab carries a one-time primer that
teaches the weekly model until the resilience ledger wakes for real.

### Habit ordering

Check-in and Manage list habits in a stored order (`sort_order`, present since
the first migration). Manage has up/down controls to arrange them by what
matters most; the order is a display concern persisted through `PATCH
/api/habits`, and it applies to the Check-in tab at once. With at most five
active habits, order is the cheapest prioritisation there is.

### Plan the week (optional, forward-looking)

Everything else in Habit is retrospective — this is the deliberate exception.
Toggle "Plan this week" in Manage and the Check-in tab gains a quiet panel
where each habit's days can be sketched for *this week only*: "If everything
goes well, this is the week I'd like." It is a rehearsal, not a commitment:
picks live on this device, expire with the week, and are *never* compared
against the actual log — there is no "missed your plan" state, no score, no
notification of any kind, and carrying the shape forward is a button (seeded
from last week's actual days) rather than an assumption.

## Deleting data

- **Delete a habit** removes its check-ins via cascade, immediately.
- **Delete account** removes all habits/check-ins/sessions plus the user row
  and reports how many habits were removed. The local footprint (Pulse
  mirror, consent flag, offline queue, cache) is wiped too.

## Taking your log with you

"Backup & restore" exports two formats from the same bundle, so they can
never disagree: versioned **JSON** (habits, check-ins, target history,
pauses, settings) is the restore format — importing it merges faithfully;
**CSV** (one row per check-in: habit, day, completion, amount, note) is the
analysis format, opening in any spreadsheet. CSV deliberately cannot be
re-imported: a restore must carry the target schedule and pauses, or every
past week would be re-scored against today's goal.

## Pulse connection

Habit can share its check-ins with Pulse, the personal evidence engine in
this ecosystem, when both apps are served from one origin. Sharing is
**opt-in** and controlled here, where the data originates: the Manage tab has
a "Share habits with Pulse" toggle. While on, habits and check-ins are
mirrored to `localStorage` (`habit-tracker-state-v1`) with a `schemaVersion`
(currently 2), placeholder-free rows, deterministic ordering, and the
recording timezone for event provenance. Turning it off deletes the mirror
and sets the flag Pulse checks — the flow stops at the source. No database
credentials are shared; Pulse reads only what this device's browser holds.

## Optional habit categories (the only third-party call)

Habit can label your habits with a category (study, exercise, sleep, …) for
organisation only. Two paths, and it is worth being precise about which is
which:

- **On-device keywords, always.** A name is matched against a small local
  keyword list. Nothing is sent anywhere. This is the whole feature when the
  toggle below is off.
- **classifier.dev, only if you explicitly opt in.** The Manage tab has a
  "Habit categories" toggle, **off by default**. While on, habit *names* the
  local keyword match could not place are sent to `classifier.dev` through a
  validating proxy. Turning it off deletes every stored label.

What is never sent, in either mode: check-ins, targets, streaks, floors,
exports, ids, or any telemetry. Categories are display-only and are never read
by streak maths, adaptive floors, or the resilience ledger — there is a test
that fails if that ever changes. Nothing needs to be configured: with no env
vars set the cloud path is present but dormant, and stays dormant until you
flip the toggle.

Full boundary, including the guarantees table and the env vars
(`CLASSIFIER_API_KEY`, `CLASSIFIER_TIER`, …), is in
[`docs/CLASSIFIER.md`](docs/CLASSIFIER.md).

## Security headers

The app sends an **enforcing** Content-Security-Policy, not a report-only one.
A report-only policy enforces nothing, so it was retired.

Because Next.js bootstraps the page with inline scripts, the policy needs a
**per-request nonce**: `src/proxy.ts` generates one per request, and Next.js
attaches it to its own framework scripts automatically. The result is that
`script-src` can be strict — no blanket `'unsafe-inline'`, and no
`'unsafe-eval'` in production — while injected scripts still cannot run. The
route renders per request (`await connection()` in the root layout) so the
nonce is always available to apply.

The policy is strict where injection matters and deliberately permissive where
the product genuinely needs it: `style-src` allows inline styles, because a
habit's colour and its weekly progress bar are set through inline style
attributes, and the offline fallback page carries its own stylesheet. CSS
injection is a far milder concern than script injection.

`object-src 'none'`, `base-uri 'self'`, `form-action 'self'` and
`frame-ancestors 'none'` close off whole classes of attack outright. The
service worker is deliberately **excluded** from the policy: a worker's script
is evaluated under the CSP of the response that delivered it, so a
nonce-bearing policy would block the worker itself.

Alongside it: `Strict-Transport-Security`, `X-Content-Type-Options`,
`X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` and
`X-DNS-Prefetch-Control`.

## Tests

```bash
npm run verify         # lint + typecheck + unit tests + Node self-audits
npm run test:security  # standalone security + deploy-skip self-audits
npm run e2e            # Playwright across Chromium/Firefox/WebKit + mobile profiles
```

Unit tests cover streak/week semantics, DST-safe date maths and clock
rollover, the offline replay engine, storage corruption recovery, the versioned
Pulse mirror contract, import/export robustness, backend data isolation
(cross-user access attempts through the query layer), auth primitives, and the
behaviour of an unreachable database. Scheduling is covered at three levels:
`tests/schedule.test.ts` pins the rhythm model and the four habits it exists to
express, `tests/schedule.db.test.ts` drives real SQL to prove a rhythm persists
and that switching rhythm clears what no longer applies, and
`tests/scheduling-ui.test.ts` asserts the copy and control semantics that would
otherwise erode one wording change at a time — including the reminder's silence
conditions and its refusal to speak in debt language. `tests/reminder.test.ts`
pins the reminder's own math: a named-day habit plans exactly its weekdays, an
interval habit plans whole multiples from its anchor and no day before it, and
a flexible habit plans nothing at all. Everything touching the backend
runs against in-process PGlite, so the suite needs no database service and can
never reach a real one. `tests/migrations.test.ts` additionally executes every
file in `supabase/migrations/` against PGlite and asserts the tables, the
target-version backfill, that a pre-existing habit keeps the flexible weekly
rhythm, and that an anonymous role cannot read habit data — a migration that does
not apply is caught in the unit suite rather than at first habit creation in CI.
E2E drives the real app end-to-end — signup, check-ins, offline replay, multi-tab
sync — against a throwaway Postgres service in CI, which applies all migrations
in filename order.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` / `build` | Next.js dev server / production build |
| `npm start` | Serves the production build (run `build` first; needs `DATABASE_URL` like any server run) |
| `npm run verify` | Lint + TypeScript + unit tests + Node self-audits — the explicit verification gate (CI runs this) |
| `npm run lint` / `typecheck` | ESLint and `tsc --noEmit` individually |
| `npm test` / `test:watch` | Unit tests, once or in watch mode |
| `npm run test:security` | Node self-audits: security properties plus deploy-skip glob boundaries |
| `npm run e2e` | Playwright smoke/auth/offline/multi-tab/a11y across the browser matrix (run `e2e:install` first on a fresh checkout to fetch the browsers) |
