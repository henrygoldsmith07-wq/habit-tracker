/**
 * HabitJob product limits — keep a few habits alive through a bad week.
 *
 * The active-habit cap is the forcing function: at most 5 habits can be
 * active at once, so pruning happens through archiving (history preserved)
 * instead of endless accumulation. Server routes enforce this; the UI
 * explains it.
 */
export const MAX_ACTIVE_HABITS = 5;

/**
 * One-line difficult-week explanation. The floor is temporary, the goal
 * never moves. Example: floor 2, normal 4 ->
 * "this week 2 is enough; the goal stays 4".
 */
export function floorLine(floor: number, normalTarget: number): string {
  return `this week ${floor} is enough; the goal stays ${normalTarget}`;
}

/**
 * The resilience ledger stays hidden until there is enough history for it
 * to mean anything: 4 completed weeks.
 */
export const RESILIENCE_MIN_WEEKS = 4;
