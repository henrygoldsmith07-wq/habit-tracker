import { parseISO, startOfWeekISO } from "./date";

export type AdaptiveState = "steady" | "protect" | "recover";

export interface AdaptiveWeek {
  weekStart: string;
  count: number;
}

export interface AdaptivePlan {
  /** The long-term target chosen by the person. This never changes. */
  normalTarget: number;
  /** The minimum to aim for in the current week. */
  floor: number;
  state: AdaptiveState;
  /** The next step on the way back to the normal target, if there is one. */
  nextFloor: number | null;
  currentWeekStart: string;
}

/**
 * Derives Habit's temporary minimum viable habit from the weekly log.
 *
 * The normal target remains aspirational and is never overwritten. A floor is
 * only lowered once the current week has enough signal (Wednesday onward) and
 * its pace has fallen below the target. Once a difficult week is complete,
 * recovery climbs one completed day at a time: 2 -> 3 -> 4.
 */
export function adaptivePlan(
  targetPerWeek: number,
  weeks: readonly AdaptiveWeek[],
  todayISO: string,
  createdAt?: string,
): AdaptivePlan {
  const normalTarget = clamp(Math.round(targetPerWeek), 1, 7);
  const currentWeekStart = startOfWeekISO(todayISO);
  const createdWeekStart = createdAt ? startOfWeekISO(createdAt.slice(0, 10)) : null;
  const inScope = weeks.filter((week) => !createdWeekStart || week.weekStart >= createdWeekStart);
  const currentWeek = inScope.find((week) => week.weekStart === currentWeekStart) ?? {
    weekStart: currentWeekStart,
    count: 0,
  };
  const completedWeeks = inScope.filter((week) => week.weekStart < currentWeekStart).slice(-4);

  const steady = (): AdaptivePlan => ({
    normalTarget,
    floor: normalTarget,
    state: "steady",
    nextFloor: null,
    currentWeekStart,
  });

  if (normalTarget <= 1 || completedWeeks.length === 0) return steady();

  const lastCompleted = completedWeeks.at(-1)!;
  const recoveryFloor = clamp(lastCompleted.count + 1, 1, normalTarget);
  const elapsedDays = parseISO(todayISO).getDay() + 1;
  // Use the recovery step as the pace while rebuilding. This keeps a person
  // from being pulled back down just because 2/3 is not yet 4/4.
  const paceTarget = lastCompleted.count < normalTarget ? recoveryFloor : normalTarget;
  const behindPace = elapsedDays >= 3 && currentWeek.count < Math.ceil((paceTarget * elapsedDays) / 7);

  if (behindPace) {
    const recentCapacity = lowerQuartile(completedWeeks.map((week) => Math.max(0, week.count)));
    const halfTarget = Math.ceil(normalTarget / 2);
    const floor = clamp(Math.min(Math.max(1, recentCapacity), halfTarget), 1, normalTarget - 1);
    return {
      normalTarget,
      floor,
      state: "protect",
      nextFloor: Math.min(normalTarget, floor + 1),
      currentWeekStart,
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
    };
  }

  return steady();
}

function lowerQuartile(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * 0.25)] ?? 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
