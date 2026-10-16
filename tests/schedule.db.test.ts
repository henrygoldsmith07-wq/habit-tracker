import { afterAll, beforeAll, describe, expect, it } from "vitest";

// In-process PGlite, nothing on disk and no service to stand up: the same
// Postgres the app runs in production, minus the network. Pinned before the
// first import so no query can escape to a real DATABASE_URL.
delete process.env.DATABASE_URL;
process.env.HABIT_DB_PATH = "memory://";

const { closeDb, createUser, getClient, getHabit, insertHabit, listHabitTargets, updateHabit } =
  await import("../src/lib/db");
const { normaliseSchedule } = await import("../src/lib/schedule");
const { scheduleFromRow } = await import("../src/lib/scheduleRow");

/**
 * These run against the same PGlite instance the app falls back to when
 * DATABASE_URL is unset, so they exercise real SQL — a column that is not
 * actually persisted passes every unit test and fails here.
 */

// createUser generates the id, so it is captured rather than assumed.
let USER = "";

// Booting Postgres-in-WASM takes a few seconds; pay it once rather than
// charging it to whichever test happens to query first.
beforeAll(async () => {
  await getClient();
  USER = (await createUser("sched@example.com", "scrypt:aa:bb")).id;
}, 30_000);

afterAll(async () => {
  await closeDb();
});

const newHabit = (over: Partial<NonNullable<Parameters<typeof insertHabit>[1]>> = {}) =>
  insertHabit(USER, {
    name: "Gym",
    target_per_week: 3,
    colour: "#6366f1",
    createdDay: "2025-09-01",
    ...over,
  });

describe("scheduling rhythm persists", () => {
  it("a habit created with named days reads them back", async () => {
    const created = await newHabit({
      schedule: normaliseSchedule({ kind: "specific_days", days: [1, 3, 5] }),
    });
    const stored = await getHabit(USER, created.id);
    expect(scheduleFromRow(stored)).toMatchObject({ kind: "specific_days", days: [1, 3, 5] });
    // The rhythm is not the bar: a three-day rhythm is a three-day goal.
    expect(stored!.target_per_week).toBe(3);
  });

  it("an interval survives the round trip as a number", async () => {
    const created = await newHabit({
      schedule: normaliseSchedule({ kind: "interval", intervalDays: 2, durationMinutes: 20 }),
    });
    const stored = await getHabit(USER, created.id);
    expect(scheduleFromRow(stored)).toMatchObject({
      kind: "interval",
      intervalDays: 2,
      durationMinutes: 20,
    });
  });

  it("defaults to a flexible weekly habit when no rhythm is sent", async () => {
    const created = await newHabit();
    const stored = await getHabit(USER, created.id);
    expect(scheduleFromRow(stored)).toEqual({
      kind: "weekly",
      days: [],
      intervalDays: null,
      durationMinutes: null,
      targetQuantity: null,
      unitLabel: null,
      preferredTime: null,
    });
  });

  it("a unit and quantity persist", async () => {
    const created = await newHabit({
      schedule: normaliseSchedule({ targetQuantity: 3, unitLabel: "glasses" }),
    });
    const stored = await getHabit(USER, created.id);
    expect(scheduleFromRow(stored)).toMatchObject({ targetQuantity: 3, unitLabel: "glasses" });
  });
});

describe("switching rhythm clears what no longer applies", () => {
  it("going from an interval back to named days drops the interval", async () => {
    const created = await newHabit({
      schedule: normaliseSchedule({ kind: "interval", intervalDays: 3 }),
    });
    await updateHabit(USER, created.id, {
      schedule: normaliseSchedule({ kind: "specific_days", days: [2, 4] }),
    });
    const stored = await getHabit(USER, created.id);
    expect(scheduleFromRow(stored)).toEqual(
      expect.objectContaining({ kind: "specific_days", days: [2, 4], intervalDays: null }),
    );
  });

  it("going from named days back to flexible drops the day list", async () => {
    const created = await newHabit({
      schedule: normaliseSchedule({ kind: "specific_days", days: [1, 3, 5] }),
    });
    await updateHabit(USER, created.id, { schedule: normaliseSchedule({ kind: "weekly" }) });
    const stored = await getHabit(USER, created.id);
    expect(scheduleFromRow(stored)).toEqual(expect.objectContaining({ kind: "weekly", days: [] }));
  });

  it("clears a duration rather than leaving the old one behind", async () => {
    const created = await newHabit({
      schedule: normaliseSchedule({ durationMinutes: 45, unitLabel: "pages" }),
    });
    await updateHabit(USER, created.id, { schedule: normaliseSchedule({ durationMinutes: null }) });
    const stored = await getHabit(USER, created.id);
    expect(scheduleFromRow(stored).durationMinutes).toBeNull();
  });
});

describe("a rhythm never disturbs the historical target", () => {
  it("changing the rhythm adds no target version and moves no bar", async () => {
    const created = await newHabit({ target_per_week: 3 });
    const before = await listHabitTargets(USER, created.id);

    await updateHabit(USER, created.id, {
      schedule: normaliseSchedule({ kind: "specific_days", days: [1, 3, 5] }),
    });

    const after = await listHabitTargets(USER, created.id);
    expect(after).toEqual(before);
    // The bar is still the one the person chose, not the one the rhythm implies.
    expect((await getHabit(USER, created.id))!.target_per_week).toBe(3);
  });

  it("renaming a habit leaves its target history alone", async () => {
    const created = await newHabit();
    const before = await listHabitTargets(USER, created.id);
    await updateHabit(USER, created.id, {
      name: "Gym (morning)",
      schedule: normaliseSchedule({ kind: "specific_days", days: [1, 3, 5] }),
    });
    expect(await listHabitTargets(USER, created.id)).toEqual(before);
  });
});

describe("ownership", () => {
  it("another account cannot change the rhythm", async () => {
    const created = await newHabit({
      schedule: normaliseSchedule({ kind: "specific_days", days: [1, 3, 5] }),
    });
    const result = await updateHabit("someone-else", created.id, {
      schedule: normaliseSchedule({ kind: "interval", intervalDays: 1 }),
    });
    expect(result).toBeUndefined();
    expect(scheduleFromRow(await getHabit(USER, created.id)).kind).toBe("specific_days");
  });
});
