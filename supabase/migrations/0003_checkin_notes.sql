-- Optional quantity and notes on a check-in (additive, backward-compatible).
--
-- `value` is a non-negative number for logging *more* than "done today" —
-- miles run, pages read. It is NULL for a plain boolean check-in, so every
-- existing read (which counts DISTINCT completed days) is unchanged, and so a
-- person who never touches it behaves exactly as before.
--
-- `note` is a short free-text scratch space (1-500 chars) for the day.
--
-- The invariant these columns carry: both are DISPLAY-ONLY. No streak, floor,
-- target, resilience, or insight rule reads either one. The honest ledger
-- measures *days completed*, never *how much* or *how you felt* — so a test
-- in the unit suite asserts that adding a value/note never changes a week's
-- met/survived classification. If you ever wire these into scoring, you break
-- the product's core honesty guarantee; don't.

alter table checkins add column if not exists value numeric null check (value >= 0);
alter table checkins add column if not exists note text null check (char_length(btrim(note)) between 1 and 500);

-- Supports "most recent check-ins with a value" without scanning the history.
create index if not exists checkins_habit_value_idx on checkins (habit_id, day desc) where value is not null;
