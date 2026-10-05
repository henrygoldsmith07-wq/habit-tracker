/**
 * Streak and progress maths — the only interesting logic in the app, and the
 * only part that gets its own tests.
 *
 * A day is completed or it is not; the check-in log is a set of completed
 * days per habit. Everything else (current streak, best streak, completion
 * rate, weekly progress) is derived from that set.
 *
 * Two things are threaded through every function here rather than assumed:
 *
 *  - **Week start.** Sunday unless the person chose otherwise; see date.ts.
 *  - **Historical targets.** A week's bar is the target that was in force *that
 *    week*, not today's. See targets.ts — this is the difference between an
 *    honest ledger and one that rewrites itself every time someone edits a goal.
 */

import { addDays, startOfWeek, type WeekStart } from "./date";
import { scheduleOf, targetForWeek, type TargetSchedule } from "./targets";

function sortedSet(days: readonly string[]): Set<string> {
  return new Set(days);
}

/**
 * Consecutive completed days ending today — or ending yesterday, if today is
 * not done yet. A habit not yet done today should not break its streak until
 * the day is actually over.
 */
export function currentStreak(completedDays: readonly string[], today: string): number {
  const done = sortedSet(completedDays);
  if (done.has(today)) return runBackwards(done, today);
  const yesterday = addDays(today, -1);
  if (done.has(yesterday)) return runBackwards(done, yesterday);
  return 0;
}

/** The longest consecutive completed run in the whole log. */
export function bestStreak(completedDays: readonly string[]): number {
  const done = sortedSet(completedDays);
  const days = [...done].sort();
  let best = 0;
  let run = 0;
  let previous: string | null = null;
  for (const day of days) {
    run = previous !== null && addDays(previous, 1) === day ? run + 1 : 1;
    if (run > best) best = run;
    previous = day;
  }
  return best;
}

/** Share of days completed in the `windowDays` ending at `endISO` (inclusive). */
export function completionRate(completedDays: readonly string[], windowDays: number, endISO: string): number {
  const done = sortedSet(completedDays);
  let completed = 0;
  for (let offset = windowDays - 1; offset >= 0; offset -= 1) {
    if (done.has(addDays(endISO, -offset))) completed += 1;
  }
  return completed / windowDays;
}

/**
 * Completed days per week, for the `weeks` most recent weeks ending at
 * `endISO`, oldest first. Weeks with nothing are included — a zero is
 * information.
 */
export function weekCounts(
  completedDays: readonly string[],
  endISO: string,
  weeks: number,
  weekStart: WeekStart = 0,
): { weekStart: string; count: number }[] {
  const done = sortedSet(completedDays);
  const endWeek = startOfWeek(endISO, weekStart);
  const counts = new Map<string, number>();
  for (let offset = weeks - 1; offset >= 0; offset -= 1) {
    counts.set(addDays(endWeek, -offset * 7), 0);
  }
  for (const day of done) {
    const ws = startOfWeek(day, weekStart);
    if (counts.has(ws)) counts.set(ws, (counts.get(ws) ?? 0) + 1);
  }
  return [...counts.entries()].map(([start, count]) => ({ weekStart: start, count }));
}

/**
 * Streak of WEEKS meeting the weekly target — the metric that matches the
 * product philosophy. A 3×/week habit can finally carry a streak: every week
 * where the count reaches that week's own target extends it, regardless of
 * which days.
 *
 * This is where historical correctness is most visible. A person who ran at
 * 5/week for a month and then dropped to 3/week keeps their 5/week run on the
 * ledger; it is not retroactively "three easy weeks".
 *
 * Grace mirrors the daily rule: the CURRENT week is alive until it ends, so
 * an unmet current week doesn't break the run — it just isn't counted yet.
 *
 * `createdDay` bounds the walk backwards so an account never accrues streak
 * weeks from before the habit existed.
 */
export function weeklyStreak(
  completedDays: readonly string[],
  target: number | TargetSchedule,
  today: string,
  createdDay?: string,
  weekStart: WeekStart = 0,
): { current: number; best: number } {
  const schedule = scheduleOf(target, createdDay ?? "0000-01-01");
  const perWeek = new Map<string, number>();
  for (const day of completedDays) {
    const ws = startOfWeek(day, weekStart);
    perWeek.set(ws, (perWeek.get(ws) ?? 0) + 1);
  }
  if (perWeek.size === 0) return { current: 0, best: 0 };

  const currentWeek = startOfWeek(today, weekStart);
  const earliestWeek = startOfWeek([...perWeek.keys()].sort()[0]!, weekStart);
  // Never walk back before the habit existed.
  const from = createdDay ? maxDay(earliestWeek, startOfWeek(createdDay, weekStart)) : earliestWeek;

  const met: boolean[] = [];
  for (let ws = from; ws <= currentWeek; ws = addDays(ws, 7)) {
    const bar = targetForWeek(schedule, ws);
    met.push((perWeek.get(ws) ?? 0) >= bar);
  }

  let best = 0;
  let run = 0;
  for (const m of met) {
    run = m ? run + 1 : 0;
    if (run > best) best = run;
  }

  let i = met.length - 1;
  if (i >= 0 && !met[i]) i -= 1; // current week still in progress — grace
  let current = 0;
  while (i >= 0 && met[i]) {
    current += 1;
    i -= 1;
  }
  return { current, best };
}

function maxDay(a: string, b: string): string {
  return a > b ? a : b;
}

function runBackwards(done: Set<string>, end: string): number {
  let run = 0;
  let cursor = end;
  while (done.has(cursor)) {
    run += 1;
    cursor = addDays(cursor, -1);
  }
  return run;
}