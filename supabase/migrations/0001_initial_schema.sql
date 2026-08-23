-- Habit tracker schema, ported from the first-party SQLite backend.
--
-- Ownership is enforced in SQL by the application: every read and write is
-- scoped by user_id. These tables are additionally NEVER reachable through
-- PostgREST — see the RLS block at the bottom.

create table if not exists users (
  id text primary key,
  email text not null unique,
  password_hash text not null,
  created_at text not null
);

create table if not exists sessions (
  id text primary key,
  user_id text not null references users (id) on delete cascade,
  expires_at bigint not null,
  created_at text not null
);
create index if not exists sessions_user_idx on sessions (user_id);

create table if not exists habits (
  id text primary key,
  user_id text not null references users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  target_per_week integer not null check (target_per_week between 1 and 7),
  colour text not null default '#6366f1' check (colour ~ '^#[0-9A-Fa-f]{6}$'),
  sort_order integer not null default 0,
  archived boolean not null default false,
  created_at text not null
);
create index if not exists habits_user_idx on habits (user_id, sort_order, created_at);

create table if not exists checkins (
  id text primary key,
  habit_id text not null references habits (id) on delete cascade,
  day text not null check (day ~ '^\d{4}-\d{2}-\d{2}$'),
  completed boolean not null default true,
  created_at text not null,
  unique (habit_id, day)
);
create index if not exists checkins_habit_day_idx on checkins (habit_id, day desc);

-- Row Level Security with NO policies: the anon/authenticated PostgREST roles
-- can read nothing at all. The app connects over the Postgres connection
-- string as the table owner, which bypasses RLS — so this closes the public
-- API surface without the app needing a single policy. Password hashes and
-- session tokens live in these tables; they must never be reachable with a
-- publishable key.
alter table users enable row level security;
alter table sessions enable row level security;
alter table habits enable row level security;
alter table checkins enable row level security;

revoke all on users, sessions, habits, checkins from anon, authenticated;
