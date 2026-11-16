import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  habitReminderKey,
  isPlannedToday,
  readHabitReminder,
  reminderLine,
  reminderOfferable,
  REMINDER_HOUR,
  shouldShowReminder,
} from "../src/lib/reminder";
import { DEFAULT_SCHEDULE, normaliseSchedule, type HabitSchedule } from "../src/lib/schedule";

/**
 * The reminder is the one feature whose entire risk is showing up when it
 * should not. Every test here pins one way it must stay silent: a habit that
 * never named today, a check-in that already happened, an hour before the
 * day had a chance, or a person who never opted in.
 */

const namedDays = (days: number[]): HabitSchedule =>
  normaliseSchedule({ kind: "specific_days", days, intervalDays: null });

const interval = (n: number): HabitSchedule => normaliseSchedule({ kind: "interval", intervalDays: n });

// 2025-09-06 is a Saturday; 2025-09-08 is a Monday.
const SATURDAY = "2025-09-06";
const MONDAY = "2025-09-08";
const ANCHOR = "2025-09-01";

describe("isPlannedToday", () => {
  it("is true on a weekday the habit named", () => {
    expect(isPlannedToday(namedDays([1, 3, 5]), MONDAY, ANCHOR)).toBe(true);
  });

  it("is false on a weekday the habit did not name", () => {
    expect(isPlannedToday(namedDays([1, 3, 5]), SATURDAY, ANCHOR)).toBe(false);
  });

  it("is never true for a flexible habit, which named no days", () => {
    // No weekday is "planned" when the habit is any-N-days.
    for (let offset = 0; offset < 7; offset += 1) {
      const day = new Date(Date.UTC(2025, 8, 6 + offset)).toISOString().slice(0, 10);
      expect(isPlannedToday(DEFAULT_SCHEDULE, day, ANCHOR)).toBe(false);
    }
  });

  it("plans an every-2-days habit on whole multiples of its interval from the anchor", () => {
    // Anchor 2025-09-01: planned days are 09-01, 09-03, 09-05, 09-07, …
    expect(isPlannedToday(interval(2), "2025-09-03", ANCHOR)).toBe(true);
    expect(isPlannedToday(interval(2), "2025-09-05", ANCHOR)).toBe(true);
    expect(isPlannedToday(interval(2), "2025-09-04", ANCHOR)).toBe(false);
    expect(isPlannedToday(interval(2), "2025-09-06", ANCHOR)).toBe(false);
  });

  it("does not treat a day before the anchor as planned", () => {
    // The rhythm starts at the anchor; before it, the day simply has not
    // arrived, and a modulo would wrap it into a false "planned".
    expect(isPlannedToday(interval(2), "2025-08-30", ANCHOR)).toBe(false);
  });
});

describe("shouldShowReminder", () => {
  it("shows only when opted in, planned, undone, and past the noon floor", () => {
    expect(shouldShowReminder(true, true, false, REMINDER_HOUR)).toBe(true);
  });

  it("stays silent before noon — the day has had no chance yet", () => {
    expect(shouldShowReminder(true, true, false, REMINDER_HOUR - 1)).toBe(false);
  });

  it("stays silent when today's check-in already happened", () => {
    expect(shouldShowReminder(true, true, true, 20)).toBe(false);
  });

  it("stays silent on a day the habit did not plan", () => {
    expect(shouldShowReminder(true, false, false, 20)).toBe(false);
  });

  it("stays silent when the person never opted in", () => {
    expect(shouldShowReminder(false, true, false, 20)).toBe(false);
  });
});

describe("the toggle's storage", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("is off by default and survives a write", async () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    vi.stubGlobal("localStorage", storage);

    const { readHabitReminder, writeHabitReminder } = await import("../src/lib/reminder");
    expect(readHabitReminder("h1")).toBe(false);
    writeHabitReminder("h1", true);
    expect(readHabitReminder("h1")).toBe(true);
    // Opting out removes the key, so the default is indistinguishable from off.
    writeHabitReminder("h1", false);
    expect(readHabitReminder("h1")).toBe(false);

    vi.unstubAllGlobals();
  });

  it("is per-habit: one toggle does not leak into another", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });

    const { readHabitReminder, writeHabitReminder } = await import("../src/lib/reminder");
    writeHabitReminder("a", true);
    expect(readHabitReminder("a")).toBe(true);
    expect(readHabitReminder("b")).toBe(false);

    vi.unstubAllGlobals();
  });

  it("treats blocked storage as off, never as an error", () => {
    // No localStorage at all — the reminder simply cannot be enabled.
    expect(readHabitReminder("h1", null)).toBe(false);
    // And an explicit empty storage is authoritative, not a fallback.
    expect(readHabitReminder("h1", { getItem: () => "1" })).toBe(true);
  });

  it("notifies same-tab readers, so flipping the toggle is not stale", async () => {
    // The detail panel and the Today line both read this flag through
    // useStoredFlag. A write that forgets to notify leaves them showing the
    // old value until a reload — which looks exactly like a broken toggle.
    const notify = vi.fn();
    vi.doMock("../src/lib/storedFlag", () => ({ notifyStoredFlag: notify }));
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });

    const { writeHabitReminder } = await import("../src/lib/reminder");
    writeHabitReminder("h1", true);
    writeHabitReminder("h1", false);
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenCalledWith(habitReminderKey("h1"));

    vi.doUnmock("../src/lib/storedFlag");
    vi.unstubAllGlobals();
  });
});

describe("the reminder's copy", () => {
  it("states the plan without calling anything due or missed", () => {
    for (const line of [
      reminderLine("Gym", "specific_days"),
      reminderLine("Stretch", "interval"),
    ]) {
      expect(line.toLowerCase()).not.toMatch(/missed|due|late|should|must|forgot|don't/i);
    }
  });

  it("says the day still counts, so the plan is never a fence", () => {
    expect(reminderLine("Gym", "specific_days")).toContain("Any other day still counts");
    expect(reminderLine("Stretch", "interval")).toContain("Any day still counts");
  });
});

describe("reminderOfferable", () => {
  it("is offered for habits with named days or an interval", () => {
    expect(reminderOfferable(namedDays([1, 3, 5]))).toBe(true);
    expect(reminderOfferable(interval(2))).toBe(true);
  });

  it("is not offered for a flexible habit, which has no days to remind about", () => {
    expect(reminderOfferable(DEFAULT_SCHEDULE)).toBe(false);
  });
});
