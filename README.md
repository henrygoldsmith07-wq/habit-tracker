# Habit

A quiet habit tracker — do the thing, keep the streak.

Habit is a single-person check-in log with weekly targets. Each habit has a
number of days per week you intend to do it (not a daily chain you're set up
to fail); each day you mark it done or not; and the app shows your current
streak, your best streak, your progress against the weekly target, and an
8-week history.

## Why this exists

Most habit apps optimise for the first week — a dopamine curve — and quietly
punish the first miss. The first miss is where habits actually start: the
tool's job is to make a missed day cost nothing except the visible truth that
it happened. So Habit:

- **uses weekly targets, not daily chains.** Three days a week is a legitimate
  habit. The weekly bar is what moves, not a streak you lose by being ill.
- **keeps a streak alive until the day is over.** A habit not yet done today
  doesn't break its streak until today actually passes.
- **archives rather than deletes.** A habit you dropped can be restored with
  its whole history; deletion is explicit and two-click.
- **shows the history, not a score.** The 8-week table is counts vs target per
  week — information, not judgement.

## Positioning

Habit is deliberately small. It will not grow badges, points, level-ups, or
streak-freeze mechanics — those optimise for opening the app, not doing the
habit. Its job is twofold and nothing more:

1. a quiet personal check-in log with honest weekly targets; and
2. a clean behavioural data source for [Pulse](#pulse-connection): one row per
   habit per day, stable ids, versioned mirror schema, opt-in at the source.
   Everything Pulse needs to ask "do I follow through better on days when…?"
   without the signal being polluted by gamification pressure.

Feature requests are measured against that: if it adds surface without making
the log truer or the data cleaner, it stays out.

## Sync & conflict semantics

Offline edits are queued locally and replayed oldest-first. Conflicts resolve
as **last write wins at the user-action layer**: any mutation you make while
online supersedes stale queued writes for the same target —

- toggling a day online drops pending offline writes for that habit-day;
- renaming online drops pending offline renames (but keeps a pending archive,
  which touches a different field); archiving online drops pending archives;
- deleting online purges every pending write about that habit, including its
  creation, so a delete can never resurrect a ghost habit.

A queued write that fails five times is dropped rather than allowed to block
the queue forever. The database (with RLS) remains the source of truth after
every replay.

## Time model

The unit of record is your **local calendar day**, not an instant. Calendar
arithmetic is anchored so DST transitions cannot bend it — including zones
where local midnight does not exist on spring-forward nights. A tab left open
across midnight rolls over to the new day by itself.

## Deleting data

- **Delete a habit** removes its check-ins via cascade, immediately.
- **Delete account** (in the header bar) removes all habits/check-ins server
  side and, when `SUPABASE_SERVICE_ROLE_KEY` is configured on the server, the
  auth record too.
- **Sign out** wipes every local trace on that browser: the Pulse mirror, the
  consent flag, the offline queue, and any cached state.

## Running it

```bash
npm install
cp .env.example .env.local    # fill in your Supabase project
npm run dev
```

Supabase setup: run `supabase/schema.sql` in the project's SQL editor. The
app runs without configuration and shows setup instructions instead of data —
it never fails silently.

## Tests

The streak and date maths are the only interesting logic, and they are the
only tested logic:

```bash
npm test
```

Tests cover current/best streak semantics (including the "today not yet
done" rule), weekly grouping, timezone/DST-immune day arithmetic and clock
rollover, the offline replay engine (ordering, retry caps, poison drops,
conflict purges), the versioned Pulse mirror + opt-in flag round-tripping
through storage, import/export validation, and a security self-audit of
schema, policies, and configuration.

## Pulse connection

Habit can share its check-ins with Pulse, the personal evidence engine in this
ecosystem, when both apps are served from one origin. Sharing is **opt-in**
and controlled here, where the data originates: the Manage tab has a
"Share habits with Pulse" toggle. While it is on, the app mirrors its habits
and check-ins into `localStorage` (`habit-tracker-state-v1`) for Pulse's
same-origin connector to read. The mirror payload carries a `schemaVersion`
(currently 2) and enforces its own quality rules: no offline placeholder
rows, completions only, deterministic ordering. Turning sharing off deletes
the mirror immediately and sets the opt-in flag Pulse's connector checks, so
the flow stops at the source — even a stale mirror is refused. No Supabase
credentials are shared; Pulse reads only what this device's own browser holds.

## Schema

- `habits` — owner (`user_id`), name, target days per week (1-7), colour,
  sort order, archived.
- `checkins` — one row per habit per day (`unique (habit_id, day)`), so
  re-toggling upserts instead of duplicating.

Every row is owned by an authenticated account: RLS is enabled and forced,
policies scope every read/write to `auth.uid()` (check-ins derive ownership
from their parent habit), ownership columns are immutable after creation, and
anon has no grants at all. Deleting an account removes its habits (check-ins
cascade); with `SUPABASE_SERVICE_ROLE_KEY` set on the server, the auth record
is removed too.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` / `build` | Next.js dev server / production build |
| `npm run verify` | Lint + TypeScript + unit tests — the explicit verification gate (CI runs this) |
| `npm run lint` / `typecheck` | ESLint and `tsc --noEmit` individually |
| `npm test` | Unit tests (streaks, dates/DST, storage, sync engine, mirror, export/import, RLS) |
| `npm run test:security` | Standalone security self-audit of schema/config/env handling |
| `npm run e2e` | Playwright smoke + accessibility (axe) tests against a local server |
