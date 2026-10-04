import { addDays, localDayOf, parseISO, startOfWeekISO } from "./date";
import { weekCounts } from "./streaks";

export type AdaptiveState = "steady" | "protect" | "recover";

export interface AdaptivePlan {
  /** The long-term target chosen by the person. This never changes. */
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
   * True when several recent weeks all landed below the target. The target is
   * never rewritten automatically, but a person deserves to be told when the
   * bar has drifted above what their life currently sustains, so they can
   * decide whether to keep it.
   */
  targetAboveRecentPace: boolean;
  /** The recent completed-week counts this judgement was drawn from, oldest first. */
  recentWeekCounts: number[];
}

/** How many recent completed weeks the floor and pace are read from. */
const RECENT_WEEKS = 4;
/** Consecutive below-target weeks before the target is flagged as above pace. */
const ABOVE_PACE_WEEKS = 3;
/**
 * Do not call a week difficult before Wednesday. Early in a Sunday-start week a
 * habit is routinely "behind" a straight-line pace without anything being wrong
 * — many weekly rhythms front-load or back-load their check-ins.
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
 * Three rules keep the floor honest, because a floor the person cannot actually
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
 */
export function adaptivePlan(
  targetPerWeek: number,
  completedDays: readonly string[],
  todayISO: string,
  createdAt?: string,
): AdaptivePlan {
  const normalTarget = clamp(Math.round(targetPerWeek), 1, 7);
  const currentWeekStart = startOfWeekISO(todayISO);
  const createdWeekStart = createdAt ? startOfWeekISO(localDayOf(createdAt)) : null;

  const allWeeks = weekCounts(completedDays, todayISO, RECENT_WEEKS + 1);
  const inScope = allWeeks.filter((week) => !createdWeekStart || week.weekStart >= createdWeekStart);
  const currentWeek = inScope.find((week) => week.weekStart === currentWeekStart) ?? {
    weekStart: currentWeekStart,
    count: 0,
  };
  const completedWeeks = inScope.filter((week) => week.weekStart < currentWeekStart).slice(-RECENT_WEEKS);

  // Sunday-start week, today included: Sunday has 7 days left, Saturday has 1.
  const elapsedDays = parseISO(todayISO).getDay() + 1;
  const daysLeftInWeek = 8 - elapsedDays;
  const remainingToTarget = Math.max(0, normalTarget - currentWeek.count);
  const targetUnreachable = remainingToTarget > daysLeftInWeek;
  const recentWeekCounts = completedWeeks.map((week) => week.count);
  const targetAboveRecentPace =
    completedWeeks.length >= ABOVE_PACE_WEEKS && completedWeeks.every((week) => week.count < normalTarget);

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
  });

  if (normalTarget <= 1 || completedWeeks.length === 0) return steady();

  // Nothing has been kept yet: there is no history to read a floor or a recovery
  // step from, and inventing one would judge a brand-new habit by a standard it
  // has never had the chance to meet. Leave the goal intact.
  if (!recentWeekCounts.some((count) => count > 0)) return steady();

  const lastCompleted = completedWeeks.at(-1)!;
  const recoveryFloor = clamp(lastCompleted.count + 1, 1, normalTarget);
  const expectedByNow = expectedByElapsed(completedDays, currentWeekStart, todayISO, elapsedDays, normalTarget);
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
    };
  }

  if (lastCompleted.count < normalTarget) {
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