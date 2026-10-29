import { addDays, type WeekStart } from "./date";
import { isPausedWeek, normalisePauses, type PauseList } from "./pauses";
import { targetForWeek, type TargetSchedule } from "./targets";

/**
 * Behavioural insights: deterministic observations derived from the stored log.
 *
 * The rules this module is written against:
 *
 *  - **Evidence or nothing.** Every insight states what it counted and over
 *    what window. Anything below the evidence threshold returns nothing rather
 *    than a confident-sounding sentence about two data points.
 *  - **Description, never causation.** The app knows when someone checked in,
 *    not why, and it has no data about sleep, mood, work or illness. So it does
 *    not say "you sleep more on days you exercise". It says "you usually do
 *    this later in the week", which is a fact about the log.
 *  - **No verdicts.** An insight is a pattern, not a grade. Nothing here calls a
 *    week good, bad, a failure, or a success.
 *
 * Each insight carries the numbers behind it so the UI can show its working
 * rather than asking to be believed.
 */

export interface Insight {
  /** Stable key, so the UI can order and de-duplicate without string matching. */
  id: string;
  /** One sentence, plain English, present tense. */
  text: string;
  /** The count behind the claim, for a supporting line or a tooltip. */
  evidence?: string;
  /** Which layer of the hierarchy this belongs to. */
  kind: "pattern" | "rhythm" | "recovery" | "sustainability";
}

export interface InsightInput {
  completedDays: readonly string[];
  todayISO: string;
  schedule: TargetSchedule;
  pauses?: PauseList;
  weekStart?: WeekStart;
  habitName?: string;
  /**
   * The weekdays the person said they expect to do this, 0-6.
   *
   * Deliberately just the day list rather than a whole `HabitSchedule`: this is
   * the only part the insight layer reads, and taking the narrower input keeps
   * a caller from thinking the effort hints or the interval affect any claim
   * made here. Empty or absent — the case for every flexible habit — simply
   * skips the observation.
   */
  plannedDays?: readonly number[];
}

/** Below this many observed weeks, no rhythm claim is made. */
const MIN_WEEKS_FOR_PATTERN = 4;
/** Below this many check-ins, a "usual day" claim is not supported. */
const MIN_CHECKINS_FOR_DAY = 8;
/** A weekday is "most common" only if it leads by a clear margin. */
const DOMINANCE_RATIO = 1.5;

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const ORDINALS = ["first", "second", "third", "fourth"];

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? ((sorted[mid - 1]! + sorted[mid]!) / 2) : sorted[mid]!;
}

function weekdayOf(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

/**
 * Completed weeks with their counts and the bar that applied to each, oldest
 * first. Paused weeks are excluded — they are not evidence about a habit.
 */
function observedWeeks(input: InsightInput): { weekStart: string; count: number; target: number }[] {
  const pauses = normalisePauses(input.pauses ?? []);
  const byWeek = new Map<string, number>();
  for (const day of input.completedDays) {
    const ws = startOf(input, day);
    byWeek.set(ws, (byWeek.get(ws) ?? 0) + 1);
  }
  // Walk back from this week's start to the first week containing any activity.
  const currentWeekStart = startOf(input, input.todayISO);
  let earliest: string | null = null;
  for (const ws of byWeek.keys()) if (earliest === null || ws < earliest) earliest = ws;
  if (earliest === null) return [];

  const out: { weekStart: string; count: number; target: number }[] = [];
  for (let ws = earliest; ws <= currentWeekStart; ws = addDays(ws, 7)) {
    if (isPausedWeek(pauses, ws, addDays(ws, 6))) continue;
    // The current week is still in progress and cannot be called a pattern.
    if (ws === currentWeekStart) continue;
    out.push({ weekStart: ws, count: byWeek.get(ws) ?? 0, target: targetForWeek(input.schedule, ws) });
  }
  return out;
}

function startOf(input: InsightInput, day: string): string {
  const weekStartDay = input.weekStart ?? 0;
  const base = Date.parse(`${day}T00:00:00Z`);
  const weekday = new Date(base).getUTCDay();
  return new Date(base - (((weekday - weekStartDay + 7) % 7) * 86_400_000)).toISOString().slice(0, 10);
}

/**
 * Produces every insight the data actually supports, most useful first.
 *
 * Returns an empty array rather than a placeholder sentence when there is not
 * enough history. Saying nothing is the honest answer; "not enough data yet" is
 * not an insight and would only be noise on a new habit.
 */
export function habitInsights(input: InsightInput): Insight[] {
  const weeks = observedWeeks(input);
  const insights: Insight[] = [];

  // --- typical week ------------------------------------------------------
  if (weeks.length >= MIN_WEEKS_FOR_PATTERN) {
    const counts = weeks.map((w) => w.count);
    const typical = median(counts);
    const kept = counts.filter((c) => c > 0).length;
    insights.push({
      id: "typical-week",
      kind: "pattern",
      text: `Your typical week is about ${round(typical)} check-in${round(typical) === 1 ? "" : "s"}.`,
      evidence: `median of ${weeks.length} weeks, ${kept} of them with at least one`,
    });
  }

  // --- when in the week --------------------------------------------------
  // `observedWeeks` already ran for this call (it buckets every completed
  // day), so the timing hint reuses that result rather than re-walking the
  // whole log — on a years-long history that walk is the expensive part.
  const timing = weekTiming(input, weeks);
  if (timing) insights.push(timing);

  // --- which day ---------------------------------------------------------
  const day = preferredDay(input);
  if (day) insights.push(day);

  // --- coming back --------------------------------------------------------
  const comeback = comebackBehaviour(weeks);
  if (comeback) insights.push(comeback);

  // --- is the goal currently sustainable ----------------------------------
  const sustainability = targetSustainability(input, weeks);
  if (sustainability) insights.push(sustainability);

  // --- does the week land on the days you planned? -----------------------
  const planned = plannedDayObservation(input);
  if (planned) insights.push(planned);

  // --- consistency vs. a single big push ----------------------------------
  const spread = weekSpread(countsOf(weeks));
  if (spread) insights.push(spread);

  return insights;
}

/**
 * How often check-ins actually land on the days the person named.
 *
 * Only exists for a habit with named days — there is nothing to compare against
 * for a flexible one — and only past the same evidence bar as every other claim
 * here.
 *
 * The mismatch branch is deliberately the reassuring one. Someone whose gym
 * drifts to Saturday has not broken anything: the bar is still the weekly
 * count, and the app has no business implying otherwise. So it reports the
 * number and states plainly that the count is what counts.
 */
function plannedDayObservation(input: InsightInput): Insight | null {
  const days = input.plannedDays ?? [];
  if (days.length === 0) return null;
  const completed = [...input.completedDays].sort();
  if (completed.length < MIN_CHECKINS_FOR_DAY) return null;

  const onPlanned = completed.filter((day) => days.includes(weekdayOf(day))).length;
  const share = onPlanned / completed.length;

  if (share >= 0.8) {
    return {
      id: "planned-day-alignment",
      kind: "rhythm",
      text: `Most of your check-ins land on the days you planned (${onPlanned} of ${completed.length}).`,
      evidence: `${onPlanned} of ${completed.length} check-ins fell on a planned day`,
    };
  }
  if (share <= 0.5) {
    return {
      id: "planned-day-alignment",
      kind: "rhythm",
      text: `Your check-ins mostly land on days you did not name (${completed.length - onPlanned} of ${completed.length}). That is fine — the weekly count is what counts, and the plan is yours to move.`,
      evidence: `${onPlanned} of ${completed.length} check-ins fell on a planned day`,
    };
  }
  // In between: no clear pattern, and the honest answer is to say nothing.
  return null;
}

function countsOf(weeks: readonly { count: number }[]): number[] {
  return weeks.map((w) => w.count);
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * "You usually complete this habit later in the week."
 *
 * Measured by where in the week the check-ins land, averaged across the weeks
 * that had any. Only claimed when the pattern is consistent and there is real
 * data behind it.
 */
function weekTiming(input: InsightInput, weeks: readonly { weekStart: string; count: number }[]): Insight | null {
  if (input.completedDays.length < MIN_CHECKINS_FOR_DAY) return null;
  const shares: number[][] = [];
  // The caller passes the weeks it already derived; recomputing them here
  // would bucket the whole completed-day log a second time for nothing.
  for (const ws of weeks) {
    let inWeek = 0;
    const byDay: number[] = [];
    for (let offset = 0; offset < 7; offset += 1) {
      const day = addDays(ws.weekStart, offset);
      if (input.completedDays.includes(day)) {
        inWeek += 1;
        byDay[offset] = 1;
      }
    }
    if (inWeek > 0) shares.push(byDay);
  }
  if (shares.length < MIN_WEEKS_FOR_PATTERN) return null;

  const meanShare = Array.from({ length: 7 }, (_, dayIndex) => {
    const total = shares.reduce((sum, share) => sum + (share[dayIndex] ? 1 : 0), 0);
    return total / shares.length;
  });
  const peak = meanShare.indexOf(Math.max(...meanShare));
  const mean = meanShare.reduce((a, b) => a + b, 0) / 7;
  if (mean <= 0) return null;
  // Only call a rhythm when one part of the week is clearly dominant.
  if (meanShare[peak]! / mean < DOMINANCE_RATIO) return null;

  const position = peak <= 1 ? "early" : peak >= 4 ? "late" : "mid-week";
  return {
    id: "week-timing",
    kind: "rhythm",
    text: `You usually keep this habit ${position} in the week — most often on ${DAY_NAMES[peak]}.`,
    evidence: `${Math.round(meanShare[peak]! * 100)}% of your check-ins land on ${DAY_NAMES[peak]}`,
  };
}

/** "You completed this habit most often on Saturday." */
function preferredDay(input: InsightInput): Insight | null {
  if (input.completedDays.length < MIN_CHECKINS_FOR_DAY) return null;
  const byWeekday = Array.from({ length: 7 }, () => 0);
  for (const day of input.completedDays) byWeekday[weekdayOf(day)] += 1;
  const peak = byWeekday.indexOf(Math.max(...byWeekday));
  const leader = byWeekday[peak]!;
  const runnerUp = Math.max(...byWeekday.filter((_, i) => i !== peak));
  // Only a clear lead counts as "most often".
  if (leader < 3 || runnerUp * DOMINANCE_RATIO > leader) return null;
  return {
    id: "preferred-day",
    kind: "rhythm",
    text: `You keep this habit most often on ${DAY_NAMES[peak]}.`,
    evidence: `${leader} of ${input.completedDays.length} check-ins`,
  };
}

/**
 * "You came back the week after an empty week 3 times out of 4."
 *
 * This is the single most important pattern the app measures, because it is
 * what separates a restart from a drift-away — the difference between "I fell
 * off for a bit" and "I stopped".
 */
function comebackBehaviour(weeks: readonly { count: number }[]): Insight | null {
  let returns = 0;
  let chances = 0;
  for (let i = 0; i < weeks.length - 1; i += 1) {
    if (weeks[i]!.count > 0) continue;
    chances += 1;
    if (weeks[i + 1]!.count > 0) returns += 1;
  }
  if (chances < 2) return null;
  if (returns === chances) {
    return {
      id: "comeback",
      kind: "recovery",
      text: `You came back every time — all ${chances} empty week${chances === 1 ? "" : "s"} were followed by a kept one.`,
      evidence: `${returns}/${chances}`,
    };
  }
  if (returns === 0) {
    return {
      id: "comeback",
      kind: "recovery",
      text: `Your empty weeks have not been followed by a kept one yet.`,
      evidence: `0/${chances}`,
    };
  }
  return {
    id: "comeback",
    kind: "recovery",
    text: `You came back the week after an empty week ${returns} time${returns === 1 ? "" : "s"} out of ${chances}.`,
    evidence: `${returns}/${chances}`,
  };
}

/**
 * "Your current target is above your recent normal pace."
 *
 * Advisory only. The goal is never changed from here — the person decides.
 */
function targetSustainability(input: InsightInput, weeks: readonly { count: number; target: number }[]): Insight | null {
  const keptWeeks = weeks.filter((w) => w.count > 0);
  if (keptWeeks.length < MIN_WEEKS_FOR_PATTERN) return null;
  const typical = median(keptWeeks.map((w) => w.count));
  const current = targetForWeek(input.schedule, input.todayISO);
  if (typical >= current) return null;
  if (typical === 0) return null;
  return {
    id: "target-sustainability",
    kind: "sustainability",
    text: `Your recent weeks have landed around ${round(typical)}. Your goal is still ${current} a week.`,
    evidence: `${keptWeeks.length} weeks with at least one check-in`,
  };
}

/**
 * "Some of your weeks are big and some are small."
 *
 * Only offered when it is plainly true, because a habit with a steady rhythm
 * should not be told it is irregular.
 */
function weekSpread(counts: readonly number[]): Insight | null {
  const kept = counts.filter((c) => c > 0);
  if (kept.length < MIN_WEEKS_FOR_PATTERN) return null;
  const low = Math.min(...kept);
  const high = Math.max(...kept);
  if (high - low < 2) return null;
  const lowCount = kept.filter((c) => c === low).length;
  if (lowCount === kept.length) return null;
  return {
    id: "week-spread",
    kind: "pattern",
    text: `Your weeks vary — between ${low} and ${high} check-ins.`,
    evidence: `range across ${kept.length} weeks with at least one`,
  };
}

/**
 * The three-tier reading used by the habit detail view. Kept here so the
 * interpretation and the numbers behind it cannot drift apart.
 */
export interface HabitReading {
  /** What is happening now. */
  now: string;
  /** What the recent pattern is. */
  pattern: string;
  /** What the person can learn from it, or why we cannot say yet. */
  learn: string;
  /** True when there is genuinely not enough history to interpret. */
  tooEarly: boolean;
}

/**
 * The three-tier reading used by the habit detail view. Kept here so the
 * interpretation and the numbers behind it cannot drift apart.
 *
 * `insights` is optional so a caller that just derived them can pass its own
 * result: derive.ts reads both the insights and this reading for every habit,
 * and without the hand-off the whole evidence walk runs twice per habit.
 */
export function readHabit(
  input: InsightInput,
  currentCount: number,
  currentTarget: number,
  insights?: Insight[],
): HabitReading {
  const weeks = observedWeeks(input);
  const derived = insights ?? habitInsights(input);

  const now =
    currentCount >= currentTarget
      ? `This week's goal is met — ${currentCount} of ${currentTarget}.`
      : `${currentCount} of ${currentTarget} this week so far.`;

  if (weeks.length < MIN_WEEKS_FOR_PATTERN) {
    return {
      now,
      pattern: `There ${weeks.length === 1 ? "is 1 completed week" : `are ${weeks.length} completed weeks`} of history.`,
      learn: "Not enough history yet to read a pattern. Keep going and this will fill in.",
      tooEarly: true,
    };
  }

  const pattern = derived.find((i) => i.kind === "pattern" || i.kind === "rhythm")?.text ?? "A steady pattern of weekly check-ins.";
  const learn = derived.find((i) => i.kind === "recovery" || i.kind === "sustainability")?.text ?? "";

  return { now, pattern, learn, tooEarly: false };
}

export { DAY_NAMES, ORDINALS };