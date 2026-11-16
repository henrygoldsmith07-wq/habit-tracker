-- Scheduling expressiveness: rhythm, kept separate from the weekly bar.
--
-- A habit has always been "N times a week". That is a good default and it
-- stays one. But it is not the only shape a real life has: gym is Monday,
-- Wednesday and Friday; a medication is every second day; reading is twenty
-- minutes, any four days.
--
-- Until now that detail had nowhere to live except the habit's *name*
-- ("Read 20min 3x/wk"), where the app could not help anyone see it, reuse it,
-- or reason about it.
--
-- The rule this schema exists to protect:
--
--   **A rhythm says when a habit is expected. It never says what counts as
--   success.** `target_per_week` remains the single bar, and adaptive targets,
--   resilience, streaks and `habit_targets` continue to read it unchanged.
--
-- Conflating the two would quietly undo the historical-target work: a habit
-- whose days drift would start being re-scored every time someone moved the
-- goalposts. Every column here is additive, defaults to the flexible weekly
-- behaviour, and changes no existing row's meaning.

alter table habits add column if not exists schedule_kind text not null default 'weekly';

-- Named weekdays as JS day indices (0 = Sunday), so they line up with the
-- client-side WeekStart type and need no conversion at the edge.
alter table habits add column if not exists schedule_days integer[] not null default '{}';

-- Days between planned occurrences, for a rhythm like "every 2 days".
alter table habits add column if not exists interval_days integer;

-- Optional effort hints. Stored, displayed, and otherwise inert: they are the
-- person's own description of the habit, not a second target.
alter table habits add column if not exists duration_minutes integer;
alter table habits add column if not exists target_quantity integer;
alter table habits add column if not exists unit_label text;
alter table habits add column if not exists preferred_time text;

-- Constraints are added as NOT VALID so they cannot fail on a table that is
-- being migrated while the app is live; validate once the backfill has run.
-- They mirror the guards in src/lib/schedule.ts, which is the real gate —
-- these exist so a hand-edited row cannot store a state the app cannot render.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'habits_schedule_kind_check'
  ) then
    alter table habits add constraint habits_schedule_kind_check
      check (schedule_kind in ('weekly', 'specific_days', 'interval')) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'habits_interval_days_check'
  ) then
    alter table habits add constraint habits_interval_days_check
      check (interval_days is null or interval_days between 1 and 14) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'habits_duration_minutes_check'
  ) then
    alter table habits add constraint habits_duration_minutes_check
      check (duration_minutes is null or duration_minutes between 1 and 1440) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'habits_target_quantity_check'
  ) then
    alter table habits add constraint habits_target_quantity_check
      check (target_quantity is null or target_quantity between 1 and 10000) not valid;
  end if;
end
$$;

-- A named-day rhythm with no days is the one state the app cannot render, so
-- the database refuses it too. It degrades to 'weekly' client-side; this stops
-- it ever being written in the first place.
--
-- coalesce is load-bearing: array_length('{}', 1) is NULL, and a CHECK
-- constraint *passes* on NULL — so without it this constraint would have looked
-- correct and enforced nothing at all.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'habits_schedule_days_check'
  ) then
    alter table habits add constraint habits_schedule_days_check
      check (
        schedule_kind <> 'specific_days'
        or coalesce(array_length(schedule_days, 1), 0) between 1 and 7
      ) not valid;
  end if;
end
$$;

-- The constraints were added NOT VALID so adding them could not fail on a live
-- table. Every existing row already satisfies them (see the note below), so
-- validate them now: an unvalidated CHECK is still enforced on new writes but
-- stays marked untrusted in pg_constraint forever.
alter table habits validate constraint habits_schedule_kind_check;
alter table habits validate constraint habits_interval_days_check;
alter table habits validate constraint habits_duration_minutes_check;
alter table habits validate constraint habits_target_quantity_check;
alter table habits validate constraint habits_schedule_days_check;

-- Backfill is unnecessary and deliberately so: every existing row already has
-- `schedule_kind = 'weekly'` and an empty day list from the column defaults,
-- which is exactly what a pre-migration habit meant. There is no version of a
-- person's history that this rewrites.

-- RLS status is unchanged: these are columns on `habits`, which already has RLS
-- enabled with no policies, so the anon and authenticated PostgREST roles gain
-- no new access whatsoever. Nothing to revoke.
