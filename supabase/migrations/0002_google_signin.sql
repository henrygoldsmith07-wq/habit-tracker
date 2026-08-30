-- Google sign-in (Auth.js).
--
-- Accounts can now be reached two ways — email+password, or Google — but there
-- is still exactly one `users` row behind either, so every habit and check-in
-- keeps its owner. Signing in with Google using the address of an existing
-- password account LINKS the two rather than creating a second, empty account.
--
-- All additive. Existing rows keep their password hash and get NULL Google
-- columns, which is precisely "this account has no Google link yet".

-- A Google-only account has no password to store.
alter table users alter column password_hash drop not null;

-- Google's stable subject claim. Preferred over email when matching, because
-- it survives the user changing the address on their Google account.
alter table users add column if not exists google_sub text;
alter table users add column if not exists name text;
alter table users add column if not exists image text;

-- One Google identity may back at most one account.
create unique index if not exists users_google_sub_idx on users (google_sub);

-- The `sessions` table is no longer read or written: Auth.js keeps the session
-- in a signed JWT cookie instead of an opaque database token. It is left in
-- place (rather than dropped) so this migration is reversible and so a rollback
-- to the previous release still finds its table. Existing rows are inert —
-- everyone signs in again once after deploy.
comment on table sessions is
  'Unused since the Auth.js migration; sessions are JWT cookies. Safe to drop.';
