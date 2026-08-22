import { describe, expect, it } from "vitest";
import { HABIT_STORAGE_KEY, MIRROR_SCHEMA_VERSION, PULSE_OPT_IN_KEY, buildLocalMirror } from "../src/lib/mirror";
import type { DbCheckin, DbHabit } from "../src/lib/types";

/**
 * The event contract between Habit's mirror and Pulse's habit connector.
 *
 * Pulse lives in its own repo (apps/pulse/src/connectors/habit.ts), so this
 * suite re-states the exact expectations of `selectHabitRecords` there and
 * fails here — at Habit's commit boundary — when either side drifts:
 *   - storage keys must match by value;
 *   - habit rows need id/name/created_at strings, numeric target_per_week;
 *   - checkin rows need habit_id + date-only day + completed;
 *   - the top-level `day` stops Pulse synthesising into the ongoing day;
 *   - schemaVersion is additive and may only move forward.
 */

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const habits: DbHabit[] = [
  { id: "h1", user_id: "u1", name: "Read", target_per_week: 5, colour: "#6366f1", sort_order: 0, archived: false, created_at: "2025-06-01T09:00:00.000Z" },
  { id: "h2", user_id: "u1", name: "Run", target_per_week: 3, colour: "#10b981", sort_order: 1, archived: true, created_at: "2025-06-02T09:00:00.000Z" },
];

const checkins: DbCheckin[] = [
  { id: "c1", habit_id: "h1", day: "2025-06-03", completed: true, created_at: "2025-06-03T20:00:00.000Z" },
  { id: "c2", habit_id: "h2", day: "2025-06-04", completed: true, created_at: "2025-06-04T20:00:00.000Z" },
];

describe("Pulse event contract", () => {
  /**
   * Version negotiation rule (both sides): consumers accept the versions
   * they know and treat unknown HIGHER versions as additive — read what you
   * recognise, ignore the rest, never hard-fail. Lower/unknown shapes only
   * appear if a field is removed, which requires a coordinated bump.
   */
  it("storage key names match what the connector reads, byte for byte", () => {
    expect(HABIT_STORAGE_KEY).toBe("habit-tracker-state-v1");
    expect(PULSE_OPT_IN_KEY).toBe("habit-tracker-pulse-opt-in");
  });

  it("carries the recording timezone so events have provenance", () => {
    const mirror = buildLocalMirror(habits, checkins, "2025-06-10");
    expect(mirror.timezone).toMatch(/^[A-Za-z0-9_+\-/]+$/);
    // The connector maps this onto every emitted event; UTC is the honest floor.
    expect(mirror.timezone.length).toBeGreaterThan(0);
    expect(() => new Intl.DateTimeFormat("en", { timeZone: mirror.timezone })).not.toThrow();
  });

  it("every mirrored habit row satisfies the connector's row guard", () => {
    const mirror = buildLocalMirror(habits, checkins, "2025-06-10");
    for (const h of mirror.habits) {
      expect(typeof h.id).toBe("string");
      expect(typeof h.name).toBe("string");
      expect(typeof h.created_at).toBe("string");
      // The connector slices the creation *date* out of created_at.
      expect(h.created_at.slice(0, 10)).toMatch(DATE_ONLY);
      expect(typeof h.target_per_week).toBe("number");
      expect(Number.isFinite(h.target_per_week)).toBe(true);
      expect(typeof h.archived).toBe("boolean");
    }
  });

  it("every mirrored checkin row parses as one completion event", () => {
    const mirror = buildLocalMirror(habits, checkins, "2025-06-10");
    const habitIds = new Set(mirror.habits.map((h) => h.id));
    for (const c of mirror.checkins) {
      expect(typeof c.habit_id).toBe("string");
      expect(habitIds.has(c.habit_id), `checkin references unknown habit ${c.habit_id}`).toBe(true);
      expect(c.day).toMatch(DATE_ONLY);
      expect(c.completed).toBe(true);
    }
  });

  it("carries the local `day` that bounds Pulse's synthesis window", () => {
    const mirror = buildLocalMirror([], [], "2025-06-10");
    expect(mirror.day).toMatch(DATE_ONLY);
  });

  it("never mirrors placeholder rows as events", () => {
    const temp = { ...habits[0]!, id: "temp-999", user_id: "pending" };
    const mirror = buildLocalMirror([temp], checkins, "2025-06-10");
    expect(mirror.habits.some((h) => h.id.startsWith("temp-"))).toBe(false);
  });

  it("schemaVersion only moves forward and stays additive", () => {
    expect(MIRROR_SCHEMA_VERSION).toBeGreaterThanOrEqual(2);
    expect(Number.isInteger(MIRROR_SCHEMA_VERSION)).toBe(true);
  });
});
