# Design rules — the 10 unslop rules

Source: @gkurttech, "How to unslop your UI, part 1 — 10 things that make an interface look AI-generated, and how to fix each one" — https://x.com/gkurttech/status/2136014514784989589 (adopted by Henry, 24 Dec 2026). Every screen in this app is audited against them; `tests/unslop-ui.test.ts` pins the mechanical ones so a later change cannot quietly bring a violation back.

| # | Rule | How Habit follows it |
|---|------|----------------------|
| 1 | No colored left borders | No accent bars on cards, rows or callouts; state is carried by a dot, a fill or plain text (`TodayList`, `HistoryTable`, `WeekReview`). |
| 2 | Delete extra text | One sentence per idea. The history intro and footer do not repeat each other; the timeline legend replaces a closing paragraph; helper text under a field only says what the label cannot. |
| 3 | Never nest modals | There are no modals at all. Detail opens inline (`HabitDetail`), week correction expands in its table row (`WeekCorrector`), onboarding is a card on the page. |
| 4 | Write plain copy | Short, concrete words; no "seamlessly", "unlock", "supercharge", no exclamation marks. Copy tests in `tests/onboarding.test.ts` and `tests/reminder.test.ts` already ban verdict language. |
| 5 | Critique it, then delete more | Each round re-reads the screen after the first pass and removes what still does not earn its place. |
| 6 | Badges are for exceptions | Pills only mark an exception ("Example" on the landing preview). Category labels and "Last 8 completed weeks" are plain muted text; status is a dot or a word. |
| 7 | No layout shift | The loading state is a skeleton with the habit row's own height (`Skeleton.tsx`); the week-start status line reserves its line (`min-h-4`); the note editor keeps its status line. |
| 8 | Make the full row clickable | In Manage, the whole name-and-stats area of a row is the edit target (and the whole archived row restores it); in History the whole week cell is the button. |
| 9 | Study real apps | Patterns follow Linear (row-as-button lists, plain-text metadata), Vercel/Linear (one list skeleton), Stripe/Notion (plain text instead of pills for normal state). |
| 10 | Use one skeleton | `src/components/Skeleton.tsx` is the only skeleton; nothing else uses `animate-pulse`. |
