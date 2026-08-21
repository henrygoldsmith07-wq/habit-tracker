import { describe, expect, it } from "vitest";
import { addDays, lastNDays, msUntilNextLocalMidnight, startOfWeekISO, toISODate, todayISO, isValidISODate } from "../src/lib/date";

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
