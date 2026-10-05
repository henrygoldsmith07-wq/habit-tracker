-- Historical targets, intentional pauses, and a configurable week start.
--
-- Three additions, all additive. Existing rows keep working and are backfilled
-- so that nothing is reinterpreted:
--
--  1. habit_targets — a habit's weekly target is a *versioned* fact. Changing
--     it today must not re-score last month. The initial version is backfilled
--     from the habit's existing target_per_week, effective from the week it was
--     created, so every historical week keeps exactly the meaning it had.
--  2. habit_pauses — archiving is not "the habit failed". A pause is an
--     explicit interval of intentional inactivity; weeks inside one are excluded
--     from the ledger instead of being recorded as zeros.
--  3. users.week_start_day — Sunday stays the default so nobody's existing
--     history silently moves; Monday-start is now expressible.
--
-- habits.target_per_week remains the *current* target (a denormalised copy of
-- the newest habit_targets row) so the existing read paths stay cheap.

alter table users add column if not exists week_start_day integer not null default 0;

create table if not exists habit_targets (
  habit_id text not null references habits (id) on delete cascade,
  effective_from text not null check (effective_from ~ '^\d{4}-\d{2}-\d{2}$'),
  target_per_week integer not null check (target_per_week between 1 and 7),
  created_at text not null,
  primary key (habit_id, effective_from)
);
create index if not exists habit_targets_habit_idx on habit_targets (habit_id, effective_from);

create table if not exists habit_pauses (
  habit_id text not null references habits (id) on delete cascade,
  start_day text not null check (start_day ~ '^\d{4}-\d{2}-\d{2}$'),
  end_day text check (end_day ~ '^\d{4}-\d{2}-\d{2}$'),
  created_at text not null,
  primary key (habit_id, start_day)
);
create index if not exists habit_pauses_habit_idx on habit_pauses (habit_id, start_day);

-- Backfill: every existing habit gets its current target as the version that
-- applied from the day it was created. substr() takes the UTC date from the
-- stored instant; for pre-existing rows this can differ from the creator's
-- local day by at most one, and only ever affects the habit's very first week.
insert into habit_targets (habit_id, effective_from, target_per_week, created_at)
select h.id, substr(h.created_at, 1, 10), h.target_per_week, h.created_at
from habits h
on conflict (habit_id, effective_from) do nothing;

-- RLS, matching the existing tables: enabled with NO policies, so the anon and
-- authenticated PostgREST roles cannot read a habit's targets or pause history
-- at all. The app connects as the owning role.
alter table habit_targets enable row level security;
alter table habit_pauses enable row level security;

do $$
declare
  role_name text;
begin
  foreach role_name in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('revoke all on habit_targets, habit_pauses from %I', role_name);
    end if;
  end loop;
end
$$;