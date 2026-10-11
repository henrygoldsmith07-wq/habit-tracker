import { describe, expect, it } from "vitest";
import {
  addDays,
  correctableDays,
  lastNDays,
  loggableDaysOfWeek,
  monthDayLabel,
  msUntilNextLocalMidnight,
  startOfWeek,
  startOfWeekISO,
  toISODate,
  todayISO,
  weekdayOf,
  isValidISODate,
} from "../src/lib/date";

describe("date helpers", () => {
  it("formats a date in the local calendar", () => {
    // Local components: 2025-07-04 regardless of the machine's timezone.
    expect(toISODate(new Date(2025, 6, 4, 15, 30))).toBe("2025-07-04");
    expect(todayISO()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("adds days across month and year boundaries", () => {
    expect(addDays("2025-07-31", 1)).toBe("2025-08-01");
    expect(addDays("2025-12-31", 1)).toBe("2026-01-01");
    expect(addDays("2025-03-01", -1)).toBe("2025-02-28");
  });

  it("handles leap years", () => {
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(addDays("2024-02-29", 1)).toBe("2024-03-01");
    expect(addDays("2025-02-28", 1)).toBe("2025-03-01");
  });

  it("starts the week on Sunday", () => {
    expect(startOfWeekISO("2025-07-03")).toBe("2025-06-29"); // Thursday -> Sunday
    expect(startOfWeekISO("2025-06-29")).toBe("2025-06-29"); // Sunday itself
  });

  it("returns a window ending at the given day", () => {
    const days = lastNDays(7, "2025-07-04");
    expect(days).toHaveLength(7);
    expect(days[0]).toBe("2025-06-28");
    expect(days.at(-1)).toBe("2025-07-04");
  });

  it("reads the weekday without consulting the host timezone", () => {
    expect(weekdayOf("2025-07-06")).toBe(0); // Sunday
    expect(weekdayOf("2025-07-09")).toBe(3); // Wednesday
    expect(weekdayOf("2025-07-12")).toBe(6); // Saturday
  });
});

describe("loggable days of a week", () => {
  // A day-picker for backfilling a note/amount after the fact. Future days must
  // never be offered: a week cannot be filled forward.

  it("offers every day from the week start up to and including today", () => {
    // 2025-07-09 is a Wednesday; Sunday-start week runs 07-06 .. 07-09.
    expect(loggableDaysOfWeek("2025-07-09", 0)).toEqual([
      "2025-07-06",
      "2025-07-07",
      "2025-07-08",
      "2025-07-09",
    ]);
  });

  it("is just today when today is the first day of the week", () => {
    expect(loggableDaysOfWeek("2025-07-06", 0)).toEqual(["2025-07-06"]);
  });

  it("is the whole week when today is the last day of the week", () => {
    const days = loggableDaysOfWeek("2025-07-12", 0);
    expect(days).toHaveLength(7);
    expect(days[0]).toBe("2025-07-06");
    expect(days.at(-1)).toBe("2025-07-12");
  });

  it("respects a mid-week start day", () => {
    // Monday start on the same Wednesday yields Mon, Tue, Wed.
    expect(loggableDaysOfWeek("2025-07-09", 1)).toEqual(["2025-07-07", "2025-07-08", "2025-07-09"]);
  });

  it("crosses month and year boundaries correctly", () => {
    // 2025-01-01 is a Wednesday; its Sunday-start week begins in 2024.
    expect(loggableDaysOfWeek("2025-01-01", 0)).toEqual([
      "2024-12-29",
      "2024-12-30",
      "2024-12-31",
      "2025-01-01",
    ]);
  });

  it("never offers a future day, whatever the day or week start", () => {
    for (const iso of ["2025-07-06", "2025-07-09", "2025-12-31", "2024-02-28"]) {
      for (const weekStart of [0, 1, 2, 3, 4, 5, 6] as const) {
        const days = loggableDaysOfWeek(iso, weekStart);
        expect(days.length).toBeGreaterThan(0);
        expect(days.at(-1)).toBe(iso);
        expect(days[0]).toBe(startOfWeek(iso, weekStart));
        for (const day of days) expect(day <= iso).toBe(true);
        // Strictly ascending, so the picker's order is week order.
        for (let i = 1; i < days.length; i += 1) expect(days[i]! > days[i - 1]!).toBe(true);
      }
    }
  });

  it("names a day as month and day", () => {
    expect(monthDayLabel("2025-08-12")).toBe("Aug 12");
    expect(monthDayLabel("2025-01-01")).toBe("Jan 1");
    expect(monthDayLabel("2024-12-31")).toBe("Dec 31");
  });
});

describe("correctable days of a past week", () => {
  // Backfilling history. Two edges must never be offered, or the app invites a
  // check-in that could not have been real.

  it("offers the days up to today, never a day still in the future", () => {
    // 2025-07-09 is a Wednesday; its Sunday-start week runs 07-06 .. 07-12.
    expect(correctableDays("2025-07-06", "2025-07-09", "2025-01-01")).toEqual([
      "2025-07-06",
      "2025-07-07",
      "2025-07-08",
      "2025-07-09",
    ]);
  });

  it("offers the whole week once it has ended", () => {
    const days = correctableDays("2025-07-06", "2025-08-01", "2025-01-01");
    expect(days).toHaveLength(7);
    expect(days.at(-1)).toBe("2025-07-12");
  });

  it("excludes days from before the habit existed", () => {
    // Habit created on the Wednesday: Mon and Tue predate it.
    expect(correctableDays("2025-07-06", "2025-07-09", "2025-07-08")).toEqual([
      "2025-07-08",
      "2025-07-09",
    ]);
  });

  it("returns nothing when the week is entirely in the future", () => {
    expect(correctableDays("2025-07-06", "2025-07-02", "2025-01-01")).toEqual([]);
  });

  it("returns nothing when the week predates the habit", () => {
    expect(correctableDays("2025-07-06", "2025-08-01", "2025-08-04")).toEqual([]);
  });

  it("stays chronological and within the week across boundaries", () => {
    const days = correctableDays("2024-12-29", "2025-01-02", "2024-12-01");
    expect(days).toEqual(["2024-12-29", "2024-12-30", "2024-12-31", "2025-01-01", "2025-01-02"]);
  });
});

describe("calendar arithmetic is DST-immune", () => {
  // The maths is UTC-anchored, so these pass in every host timezone: a
  // local-midnight that does not exist (spring-forward at 00:00) or exists
  // twice (fall-back) can never bend a calendar-day calculation.
  it("crosses the US spring-forward night unchanged", () => {
    // America/New_York jumps 2025-03-09T02:00 -> 03:00.
    expect(addDays("2025-03-08", 1)).toBe("2025-03-09");
    expect(addDays("2025-03-09", 1)).toBe("2025-03-10");
    expect(startOfWeekISO("2025-03-09")).toBe("2025-03-09");
  });

  it("crosses the US fall-back night unchanged", () => {
    // America/New_York rewinds 2025-11-02T02:00 -> 01:00.
    expect(addDays("2025-11-01", 1)).toBe("2025-11-02");
    expect(addDays("2025-11-02", 1)).toBe("2025-11-03");
  });

  it("crosses European transition nights unchanged", () => {
    // Europe/London springs forward 2025-03-30T01:00 -> 02:00.
    expect(addDays("2025-03-29", 1)).toBe("2025-03-30");
    expect(addDays("2025-03-30", 1)).toBe("2025-03-31");
    // And falls back 2025-10-26T02:00 -> 01:00.
    expect(addDays("2025-10-25", 1)).toBe("2025-10-26");
    expect(addDays("2025-10-26", 1)).toBe("2025-10-27");
  });

  it("keeps week starts aligned across a DST boundary", () => {
    expect(startOfWeekISO("2025-03-08")).toBe("2025-03-02");
    expect(startOfWeekISO("2025-03-10")).toBe("2025-03-09");
  });

  it("rejects impossible calendar dates", () => {
    expect(isValidISODate("2025-02-30")).toBe(false);
    expect(isValidISODate("2025-13-01")).toBe(false);
    expect(isValidISODate("2025-00-10")).toBe(false);
    expect(isValidISODate("not-a-date")).toBe(false);
    expect(isValidISODate("2024-02-29")).toBe(true);
    expect(isValidISODate("2025-12-31")).toBe(true);
  });
});

describe("clock manipulation", () => {
  it("msUntilNextLocalMidnight lands exactly on the next local day", () => {
    const cases = [
      new Date(2025, 6, 4, 15, 30), // afternoon
      new Date(2025, 6, 4, 23, 59, 59, 999), // one ms before midnight
      new Date(2025, 0, 1, 0, 0, 0, 0), // exact midnight
    ];
    for (const now of cases) {
      const delay = msUntilNextLocalMidnight(now);
      expect(delay).toBeGreaterThan(0);
      const landed = new Date(now.getTime() + delay);
      expect({ h: landed.getHours(), m: landed.getMinutes(), s: landed.getSeconds(), ms: landed.getMilliseconds() }).toEqual({
        h: 0,
        m: 0,
        s: 0,
        ms: 0,
      });
    }
  });

  it("is never zero even at exact midnight (a zero timeout would spin)", () => {
    expect(msUntilNextLocalMidnight(new Date(2025, 5, 10, 0, 0, 0, 0))).toBe(86_400_000);
  });
});
