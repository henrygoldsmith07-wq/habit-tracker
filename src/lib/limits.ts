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
 * The resilience ledger stays hidden until there is enough history for it
 * to mean anything: 4 completed weeks.
 */
export const RESILIENCE_MIN_WEEKS = 4;
