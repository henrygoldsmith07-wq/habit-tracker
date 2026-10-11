-- The reason a habit exists, in the person's own words.
--
-- A weekly target says *how often*; the first empty week of a difficult stretch
-- is what makes people stop. Nothing in a number answers "why did I bother
-- starting this", and this app's whole premise is that a bad week should cost
-- nothing except the visible truth that it happened — which is exactly the
-- moment one sentence of intent is worth more than any statistic.
--
-- Invariant, same as the check-in columns: `why` is DISPLAY-ONLY. No streak,
-- floor, target, resilience, or insight rule reads it. It is never used to
-- judge, rank, or nudge anyone, and it is never sent anywhere except in the
-- person's own export.
--
-- Empty string is the value for "not written yet", so every existing row works
-- unchanged and a NULL is never a third state to reason about. Capped short so
-- it stays a sentence rather than an essay.

alter table habits add column if not exists why text not null default '' check (char_length(why) <= 200);
