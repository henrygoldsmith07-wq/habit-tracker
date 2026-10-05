import type { AdaptivePlan } from "./adaptive";

/**
 * The single next thing worth doing this week, in one calm sentence.
 *
 * This is the app's answer to "what should I do now?", and it is deliberately
 * not a reward or a streak: it describes the remaining, honest state of the
 * week. Three ideas drive the wording:
 *
 *  - A week that has already met its target says so and stops. Telling someone
 *    what is left when nothing is left is how a weekly tracker quietly becomes
 *    a daily to-do list.
 *  - A week the target can no longer reach says that plainly and points at what
 *    is still within reach, rather than implying the week is still winnable.
 *  - Impossibility is stated as arithmetic, never as a verdict. "3 is out of
 *    reach" is a fact about the calendar; "you failed" is a judgement about the
 *    person, and this app does not make those.
 *
 * The order of the branches matters and is load-bearing: the unreachable check
 * comes before the state-specific ones, because `protect`, `recover` and
 * `steady` can *all* co-occur with an unreachable target, and every one of them
 * would otherwise produce a message implying the normal target is still live.
 */
export function nextStep(plan: AdaptivePlan, habitName?: string): string {
  const prefix = habitName ? `${habitName}: ` : "";
  const { normalTarget, floor, daysLeftInWeek, remainingToTarget, targetUnreachable, state } = plan;

  const have = normalTarget - remainingToTarget;
  const days = daysLeftInWeek === 1 ? "1 day left" : `${daysLeftInWeek} days left`;

  // Week's target is already met: say done and release them.
  if (remainingToTarget === 0) {
    return `${prefix}target met this week — nothing more needed until the week ends.`;
  }

  // The normal target can't be reached with the days left. This branch is
  // deliberately ahead of the state branches: a person whose week is arithmetically
  // lost must never be told to go and get the target, whichever adaptive state
  // they happen to be in.
  if (targetUnreachable) {
    const toFloor = Math.max(0, floor - have);
    if (toFloor <= 0) {
      return `${prefix}${normalTarget} is out of reach for this week — it already holds ${have}. ${days}.`;
    }
    return `${prefix}${normalTarget} is out of reach for this week — ${toFloor} more keeps it alive (${days}).`;
  }

  // A floor is active (protect or recover): lead with the floor, note the path.
  if (state === "protect" || state === "recover") {
    const toFloor = Math.max(0, floor - have);
    const base = toFloor === 0 ? `floor of ${floor} is already met` : `${toFloor} more hits the floor of ${floor}`;
    return `${prefix}${base} (${days}). Goal stays ${normalTarget}.`;
  }

  // Steady: the honest, unpressured arithmetic.
  const noun = remainingToTarget === 1 ? "check-in" : "check-ins";
  return `${prefix}${remainingToTarget} ${noun} to reach ${normalTarget} this week — ${days}.`;
}

/**
 * A short, non-judgemental note about whether the target looks sustainable, shown
 * only when the data genuinely suggests it. Deliberately advisory: it never
 * rewrites the person's goal, it just names what their own weeks have been.
 */
export function targetPaceNote(plan: AdaptivePlan): string | null {
  if (!plan.targetAboveRecentPace) return null;
  const counts = plan.recentWeekCounts;
  if (counts.length === 0 || !counts.some((count) => count > 0)) return null;
  const median = [...counts].sort((a, b) => a - b)[Math.floor((counts.length - 1) / 2)] ?? counts[0];
  return `Your recent weeks have landed around ${median}. ${plan.normalTarget} is still the goal — change it in Manage if that no longer fits.`;
}