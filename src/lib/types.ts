/**
 * Row shapes as the database returns them (snake_case, as in the schema).
 * These mirror the tables in supabase/migrations/0001_initial_schema.sql.
 */
import type { PauseInterval } from "./pauses";
import type { TargetVersion } from "./targets";

export interface DbHabit {
  id: string;
  user_id: string;
  name: string;
  target_per_week: number;
  colour: string;
  sort_order: number;
  archived: boolean;
  /**
   * The person's own reason for the habit. Optional at this boundary because a
   * row read from a database that predates the column migration has none;
   * `toClient` normalises it to "" so consumers always see a string, and
   * `HabitView.why` is the required form the UI reads. Display-only.
   */
  why?: string;
  created_at: string;
}

export interface DbCheckin {
  id: string;
  habit_id: string;
  /** The local calendar day — stored as "YYYY-MM-DD", never an instant. */
  day: string;
  completed: boolean;
  /** Optional quantity (miles, pages…). Display-only; never scored. */
  value?: number | null;
  /** Optional short note. Display-only; never scored. */
  note?: string | null;
  created_at: string;
}

/**
 * A habit row as it travels in an export, carrying the parts of the domain that
 * are not columns on `habits`: the full weekly-target schedule and any
 * intentional pause intervals. Without these a backup would restore *what* the
 * habit is but lose the meaning of its history.
 */
export interface DbHabitExport extends DbHabit {
  /** Target versions, oldest first. */
  targets?: TargetVersion[];
  /** Intentional inactivity, oldest first. */
  pauses?: PauseInterval[];
}

/** Export bundle shape (versioned) for import/export and backup. */
export interface HabitExportV1 {
  version: 1;
  exportedAt: string;
  userId?: string;
  habits: DbHabitExport[];
  checkins: DbCheckin[];
  settings: {
    pulseOptIn: boolean;
    /** Which weekday weeks start on, as a JS day index. 0 = Sunday. */
    weekStartDay?: number;
  };
}
