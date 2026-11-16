import { addDays, localDayOf, startOfWeek, type WeekStart } from "./date";
import { isPausedWeek, normalisePauses, type PauseList } from "./pauses";
import { weekCounts } from "./streaks";
import { scheduleOf, targetForWeek, type TargetSchedule } from "./targets";

export type AdaptiveState = "steady" | "protect" | "recover";

export interface AdaptiveOptions {
  /** Intentional inactivity. Weeks inside a pause are not evidence about pace. */
  pauses?: PauseList;
  /** Which weekday the week starts on. Default Sunday. */
  weekStart?: WeekStart;
}

export interface AdaptivePlan {
  /** The long-term target in force today. This never changes on its own. */
  normalTarget: number;
  /** The minimum to aim for in the current week. */
  floor: number;
  state: AdaptiveState;
  /** The next step on the way back to the normal target, if there is one. */
  nextFloor: number | null;
  currentWeekStart: string;
  /** Days left in the current week, counting today. */
  daysLeftInWeek: number;
  /** Check-ins still needed to reach the normal target this week. */
  remainingToTarget: number;
  /**
   * True when the normal target can no longer be reached with the days left in
   * this week. This is arithmetic, not judgement — the app says so plainly
   * rather than implying the week is still winnable.
   */
  targetUnreachable: boolean;
  /**
   * True when several recent weeks all landed below their own target. The
   * target is never rewritten automatically, but a person deserves to be told
   * when the bar has drifted above what their life currently sustains, so they
   * can decide whether to keep it.
   */
  targetAboveRecentPace: boolean;
  /** The recent completed-week counts this judgement was drawn from, oldest first. */
  recentWeekCounts: number[];
  /** The target each of those weeks was measured against, oldest first. */
  recentWeekTargets: number[];
}

/** How many recent completed weeks the floor and pace are read from. */
const RECENT_WEEKS = 4;
/** Consecutive below-target weeks before the target is flagged as above pace. */
const ABOVE_PACE_WEEKS = 3;
/**
 * Do not call a week difficult before Wednesday. Early in the week a habit is
 * routinely "behind" a straight-line pace without anything being wrong — many
 * weekly rhythms front-load or back-load their check-ins.
 */
const EARLIEST_JUDGEMENT_DAY = 2;

/**
 * Derives Habit's temporary minimum viable habit from the weekly log.
 *
 * The normal target remains aspirational and is never overwritten. A floor is
 * only lowered once the current week has enough signal (Wednesday onward) and
 * its pace has genuinely fallen behind. Once a difficult week is complete,
 * recovery climbs one completed day at a time: 2 -> 3 -> 4.
 *
 * Four rules keep the floor honest, because a floor the person cannot actually
 * reach is worse than no floor at all — it turns a bad week into a verdict:
 *
 *  1. **Rhythm-aware pace.** "Behind pace" is measured against the shape of
 *     *this person's own* recent weeks rather than a straight line across the
 *     week. A habit kept on Saturday and Sunday is on pace every other day; a
 *     uniform line would brand that Tuesday a failure.
 *  2. **A floor is never unreachable.** The floor is capped at what the days
 *     that remain can still deliver, so the app never promises "3 this week" on
 *     a Saturday when three are no longer possible.
 *  3. **Recovery reads the last completed week**, so the floor steps up one
 *     finished day at a time from where the person actually left off (2 -> 3 -> 4).
 *  4. **Weeks are judged by the target that applied to them.** A week kept at
 *     5 when the bar was 3 is a met week; a week kept at 3 when the bar was 5
 *     is a difficult one. Re-scoring history against today's number would
 *     silently rewrite the person's record every time they adjusted a goal.
 */
export function adaptivePlan(
  target: number | TargetSchedule,
  completedDays: readonly string[],
  todayISO: string,
  createdAt?: string,
  opts: AdaptiveOptions = {},
): AdaptivePlan {
  const weekStartDay = opts.weekStart ?? 0;
  // `created_at` is an instant, not a calendar label. Slicing its first ten
  // characters would anchor the schedule to the UTC day; every other ledger
  // rule uses the local day the person actually created the habit on. Keep
  // them identical so a boundary habit is not judged by a day it never lived.
  const createdLocalDay = createdAt ? localDayOf(createdAt) : "0000-01-01";
  const schedule = scheduleOf(target, createdLocalDay);
  const currentWeekStart = startOfWeek(todayISO, weekStartDay);
  // A mid-week target change is dated after this week began, so scoring the
  // week from `todayISO` would jump the bar early and contradict the history
  // table, which correctly judges the week by the target it started with.
  const normalTarget = targetForWeek(schedule, currentWeekStart);
  const createdWeekStart = createdAt ? startOfWeek(createdLocalDay, weekStartDay) : null;
  const pauseList = normalisePauses(opts.pauses ?? []);

  const allWeeks = weekCounts(completedDays, todayISO, RECENT_WEEKS + 1, weekStartDay);
  const inScope = allWeeks
    .filter((week) => !createdWeekStart || week.weekStart >= createdWeekStart)
    // A paused week is not a zero; it is simply not evidence about this habit.
    .filter((week) => !isPausedWeek(pauseList, week.weekStart, addDays(week.weekStart, 6)));
  const currentWeek = inScope.find((week) => week.weekStart === currentWeekStart) ?? {
    weekStart: currentWeekStart,
    count: 0,
  };
  const completedWeeks = inScope.filter((week) => week.weekStart < currentWeekStart).slice(-RECENT_WEEKS);

  // Days elapsed in the current week, counting today. Week-start aware: on a
  // Monday-start week, Monday is day 1 and Sunday is day 7.
  const weekday = new Date(`${todayISO}T00:00:00Z`).getUTCDay();
  const elapsedDays = ((weekday - weekStartDay + 7) % 7) + 1;
  const daysLeftInWeek = 8 - elapsedDays;
  const remainingToTarget = Math.max(0, normalTarget - currentWeek.count);
  const targetUnreachable = remainingToTarget > daysLeftInWeek;
  const recentWeekCounts = completedWeeks.map((week) => week.count);
  const recentWeekTargets = completedWeeks.map((week) => targetForWeek(schedule, week.weekStart));
  const targetAboveRecentPace =
    // A habit with no kept weeks at all has no pace to be above. Without this
    // guard every brand-new habit is told its own goal is unrealistic on the
    // strength of three empty weeks it was never given a chance to fill.
    recentWeekCounts.some((count) => count > 0) &&
    completedWeeks.length >= ABOVE_PACE_WEEKS &&
    completedWeeks.every((week, i) => week.count < (recentWeekTargets[i] ?? normalTarget));

  const steady = (): AdaptivePlan => ({
    normalTarget,
    floor: normalTarget,
    state: "steady",
    nextFloor: null,
    currentWeekStart,
    daysLeftInWeek,
    remainingToTarget,
    targetUnreachable,
    targetAboveRecentPace,
    recentWeekCounts,
    recentWeekTargets,
  });

  if (normalTarget <= 1 || completedWeeks.length === 0) return steady();

  // Nothing has been kept yet: there is no history to read a floor or a recovery
  // step from, and inventing one would judge a brand-new habit by a standard it
  // has never had the chance to meet. Leave the goal intact.
  if (!recentWeekCounts.some((count) => count > 0)) return steady();

  const lastCompleted = completedWeeks.at(-1)!;
  const lastCompletedBar = targetForWeek(schedule, lastCompleted.weekStart);
  const recoveryFloor = clamp(lastCompleted.count + 1, 1, normalTarget);
  const expectedByNow = expectedByElapsed(
    completedDays,
    currentWeekStart,
    todayISO,
    elapsedDays,
    normalTarget,
    weekStartDay,
  );
  const behindPace = elapsedDays > EARLIEST_JUDGEMENT_DAY && currentWeek.count < expectedByNow;
  // Being behind your rhythm is normal early in a back-loaded week. What makes a
  // week hard is having more still to do than the remaining days comfortably
  // cover — roughly when fewer than two days remain per check-in still owed.
  const timeIsTight = daysLeftInWeek < 2 * remainingToTarget;

  if (targetUnreachable || (behindPace && timeIsTight)) {
    const recentCapacity = lowerQuartile(recentWeekCounts);
    const halfTarget = Math.ceil(normalTarget / 2);
    const wanted = clamp(Math.min(Math.max(1, recentCapacity), halfTarget), 1, normalTarget - 1);
    // Cap at what the remaining days can still deliver so the floor is reachable.
    const reachable = currentWeek.count + daysLeftInWeek;
    const floor = clamp(Math.min(wanted, reachable), 1, Math.max(1, normalTarget - 1));
    return {
      normalTarget,
      floor,
      state: "protect",
      nextFloor: Math.min(normalTarget, floor + 1),
      currentWeekStart,
      daysLeftInWeek,
      remainingToTarget,
      targetUnreachable,
      targetAboveRecentPace,
      recentWeekCounts,
      recentWeekTargets,
    };
  }

  if (lastCompleted.count < lastCompletedBar) {
    if (recoveryFloor >= normalTarget) return steady();
    return {
      normalTarget,
      floor: recoveryFloor,
      state: "recover",
      nextFloor: recoveryFloor + 1,
      currentWeekStart,
      daysLeftInWeek,
      remainingToTarget,
      targetUnreachable,
      targetAboveRecentPace,
      recentWeekCounts,
      recentWeekTargets,
    };
  }

  return steady();
}

/**
 * How many check-ins a typical recent week had logged by the end of day
 * `elapsedDays`, scaled to the normal target. Measured on the weeks this person
 * actually kept, so a weekend-shaped habit is judged on a weekend shape.
 * Falls back to an even spread when there is no usable history yet.
 */
function expectedByElapsed(
  completedDays: readonly string[],
  currentWeekStart: string,
  todayISO: string,
  elapsedDays: number,
  normalTarget: number,
  weekStartDay: WeekStart,
): number {
  const done = new Set(completedDays);
  let shareSum = 0;
  let weeksCounted = 0;
  // Three most recent fully-past weeks that have at least one check-in.
  for (let back = 1; back <= 3; back += 1) {
    const weekStart = addDays(currentWeekStart, -back * 7);
    if (weekStart > todayISO) continue;
    const weekEnd = addDays(weekStart, 6);
    // The cutoff belongs to THIS week: "what had they done by this day of the
    // week?". Deriving it from the current week instead would put every past
    // day before the cutoff, making each week look 100% complete and collapsing
    // the estimate to the full target — i.e. no rhythm awareness at all.
    const byNowCutoff = addDays(weekStart, elapsedDays - 1);
    let weekTotal = 0;
    let weekByNow = 0;
    for (const day of done) {
      if (day < weekStart || day > weekEnd) continue;
      weekTotal += 1;
      if (day <= byNowCutoff) weekByNow += 1;
    }
    if (weekTotal === 0) continue;
    shareSum += weekByNow / weekTotal;
    weeksCounted += 1;
  }
  void weekStartDay;
  const share = weeksCounted === 0 ? elapsedDays / 7 : shareSum / weeksCounted;
  return Math.ceil(normalTarget * Math.min(1, share));
}

function lowerQuartile(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * 0.25)] ?? 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}