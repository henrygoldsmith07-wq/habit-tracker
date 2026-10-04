import type { AdaptivePlan } from "./adaptive";

/**
 * The single next thing worth doing this week, in one calm sentence.
 *
 * This is the app's answer to "what should I do now?", and it is deliberately
 * not a reward or a streak: it describes the remaining, honest state of the
 * week. Two ideas drive the wording:
 *
 *  - A week that has already met its target says so and stops. Telling someone
 *    what is left when nothing is left is how a weekly tracker quietly becomes
 *    a daily to-do list.
 *  - A week the target can no longer reach says that plainly and points at what
 *    is still within reach, rather than implying it is still winnable.
 *
 * `steady` weeks get the plainest possible phrasing: how many are still owed and
 * how many days remain. No pressure beyond the arithmetic.
 */
export function nextStep(plan: AdaptivePlan, habitName?: string): string {
  const prefix = habitName ? `${habitName}: ` : "";
  const { normalTarget, floor, daysLeftInWeek, remainingToTarget, targetUnreachable, state } = plan;

  // Week's target is already met: say done and release them.
  if (remainingToTarget === 0) {
    return `${prefix}target met this week — nothing more needed until Sunday.`;
  }

  // The normal target can't be reached with the days left. Say so honestly and
  // point at the reachable minimum instead of pretending the bar is live.
  if (targetUnreachable) {
    const toFloor = Math.max(0, floor - (normalTarget - remainingToTarget));
    if (state === "protect") {
      const reach =
        toFloor <= 0
          ? `the week already holds ${normalTarget - remainingToTarget}`
          : `${toFloor} more keeps it alive`;
      return `${prefix}${normalTarget} is out of reach for this week — ${reach}.`;
    }
  }

  // A floor is active (protect or recover): lead with the floor, note the path.
  if (state === "protect" || state === "recover") {
    const have = normalTarget - remainingToTarget;
    const toFloor = Math.max(0, floor - have);
    const base = toFloor === 0 ? `floor of ${floor} is already met` : `${toFloor} more hits the floor of ${floor}`;
    const days = daysLeftInWeek === 1 ? "1 day left" : `${daysLeftInWeek} days left`;
    return `${prefix}${base} (${days}). Goal stays ${normalTarget}.`;
  }

  // Steady: the honest, unpressured arithmetic.
  const noun = remainingToTarget === 1 ? "check-in" : "check-ins";
  const days = daysLeftInWeek === 1 ? "day" : "days";
  return `${prefix}${remainingToTarget} ${noun} to reach ${normalTarget} this week — ${daysLeftInWeek} ${days} left.`;
}

/**
 * A short, non-judgemental note about whether the target looks sustainable, shown
 * only when the data genuinely suggests it. Deliberately advisory: it never
 * rewrites the person's goal, it just names what their own weeks have been.
 */
export function targetPaceNote(plan: AdaptivePlan): string | null {
  if (!plan.targetAboveRecentPace) return null;
  const recent = plan.recentWeekCounts.filter((count) => count > 0);
  if (recent.length === 0) return null;
  const median = [...recent].sort((a, b) => a - b)[Math.floor((recent.length - 1) / 2)] ?? recent[0];
  return `Your recent weeks have averaged ${median}. ${plan.normalTarget} is still the goal — change it in Manage if that no longer fits.`;
}