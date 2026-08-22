# Habit

A quiet habit tracker — do the thing, keep the streak.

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
  target on Wednesday hasn't broken anything yet.
- **archives rather than deletes.** A habit you dropped can be restored with
  its whole history; deletion is explicit and two-click.
- **shows the history, not a score.** The 8-week table is counts vs target per
  week — information, not judgement.

## Stack

One small server, no platform dependency:

- **Next.js route handlers are the backend** (`src/app/api/*`) — auth, data,
  account deletion. No external service calls at runtime.
- **SQLite via better-sqlite3**, stored at `data/habit.db` (WAL mode) by
  default; move it with `HABIT_DB_PATH`. The schema is created on first run.
- **First-party auth**: email + password hashed with salted scrypt; sessions
  are opaque 32-byte tokens in httpOnly `SameSite=Lax` cookies — only their
  SHA-256 is stored server-side. Every data query is scoped by the session's
  user id in SQL (the RLS replacement), and credential endpoints are rate
  limited.
- **Hosting**: needs a long-lived Node process (VPS/Fly/Railway/a plain
  `npm run build && npm start`). Serverless platforms wipe SQLite files
  between requests — don't deploy there without moving the database first.

## Running it

```bash
npm install
npm run dev          # http://localhost:3000 — creates ./data/habit.db
```

Create an account from the sign-in screen. That's the whole setup.

## Scheduling semantics

The unit of record is your **local calendar day** (DST-immune arithmetic); a
week runs Sunday–Saturday. Streaks count **consecutive weeks meeting the
target**, with the current week alive until it ends — so a 3×/week habit can
actually carry a streak. Offline edits queue locally and replay oldest-first;
a direct online write supersedes stale queued ones, deletes purge everything
queued about that habit, and a write failing five times is dropped instead of
blocking the queue. See `src/lib/sync.ts` for the documented rules.

## Deleting data

- **Delete a habit** removes its check-ins via cascade, immediately.
- **Delete account** removes all habits/check-ins/sessions plus the user row
  and reports how many habits were removed. The local footprint (Pulse
  mirror, consent flag, offline queue, cache) is wiped too.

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

## Tests

```bash
npm run verify         # lint + typecheck + unit tests
npm run test:security  # standalone security self-audit
npm run e2e            # Playwright across Chromium/Firefox/WebKit + mobile profiles
```

Unit tests cover streak/week semantics, DST-safe date maths and clock
rollover, the offline replay engine, storage corruption recovery, the versioned
Pulse mirror contract, import/export robustness, backend data isolation
(cross-user access attempts through the query layer), and auth primitives.
E2E drives the real app end-to-end — signup, check-ins, offline replay,
multi-tab sync — against a throwaway SQLite database.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` / `build` | Next.js dev server / production build |
| `npm run verify` | Lint + TypeScript + unit tests — the explicit verification gate (CI runs this) |
| `npm run lint` / `typecheck` | ESLint and `tsc --noEmit` individually |
| `npm test` | Unit tests |
| `npm run test:security` | Security self-audit of auth, isolation, headers, config |
| `npm run e2e` | Playwright smoke/auth/offline/multi-tab/a11y across the browser matrix |
