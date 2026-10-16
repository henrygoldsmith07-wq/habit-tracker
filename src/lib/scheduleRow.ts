"use client";

import { normaliseSchedule, type HabitSchedule } from "./schedule";
import type { DbHabit } from "./types";

/**
 * Translation between the stored habit row and the schedule the app reasons
 * about.
 *
 * Stored flat rather than as a JSON blob, for two reasons. A JSON column would
 * have put normalisation on the database — including the decision to degrade a
 * half-specified rhythm to a flexible one, which is a product judgement, not a
 * schema rule. And the columns are checked by constraints, so a hand-edited row
 * cannot describe a schedule the UI is unable to draw.
 */

export function scheduleFromRow(row: Partial<DbHabit> | null | undefined): HabitSchedule {
  return normaliseSchedule({
    kind: row?.schedule_kind,
    days: row?.schedule_days,
    intervalDays: row?.interval_days,
    durationMinutes: row?.duration_minutes,
    targetQuantity: row?.target_quantity,
    unitLabel: row?.unit_label,
    preferredTime: row?.preferred_time,
  });
}

/** The rhythm as the flat columns the database speaks. */
export function scheduleToRow(schedule: HabitSchedule): Record<string, unknown> {
  const safe = normaliseSchedule(schedule);
  return {
    schedule_kind: safe.kind,
    schedule_days: safe.days,
    interval_days: safe.intervalDays,
    duration_minutes: safe.durationMinutes,
    target_quantity: safe.targetQuantity,
    unit_label: safe.unitLabel,
    preferred_time: safe.preferredTime,
  };
}

/**
 * The rhythm columns, in the one order `scheduleToRow` returns them in.
 *
 * The INSERT statements in `db.ts` spell the names out literally rather than
 * building the column list at runtime. That is deliberate: every other query in
 * that file is literal, the SQL stays greppable, and the security audit's
 * no-interpolated-SQL rule keeps meaning something. The cost is that a new
 * column has to be added in two places, so `tests/scheduling-ui.test.ts` pins
 * this list against `scheduleToRow`'s keys and against the SQL itself — adding a
 * column in the wrong order fails a test that names it, instead of quietly
 * writing every value one column to the right.
 */
export const SCHEDULE_COLUMNS = [
  "schedule_kind",
  "schedule_days",
  "interval_days",
  "duration_minutes",
  "target_quantity",
  "unit_label",
  "preferred_time",
] as const;
