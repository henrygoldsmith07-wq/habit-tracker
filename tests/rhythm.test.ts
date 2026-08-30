import { describe, expect, it } from "vitest";
import { MIN_OBSERVED_WEEKS, rhythmNote, rhythmProfile } from "../src/lib/rhythm";
import { addDays, startOfWeekISO } from "../src/lib/date";

// 2026-03-11 is a Wednesday; its week starts Sunday 2026-03-08.
const TODAY = "2026-03-11";
const CURRENT_WEEK = startOfWeekISO(TODAY);

/** The Sunday starting `n` weeks before the current one. */
const weekAgo = (n: number): string => addDays(CURRENT_WEEK, -n * 7);

/** Check-ins on the given weekdays, for the `n` completed weeks before this one. */
function log(weekdays: readonly number[], n: number): string[] {
  const days: string[] = [];
  for (let offset = 1; offset <= n; offset += 1) {
    for (const weekday of weekdays) days.push(addDays(weekAgo(offset), weekday));
  }
  return days;
}

describe("rhythmProfile", () => {
  it("says nothing until there are enough completed weeks", () => {
    const profile = rhythmProfile(4, log([1, 2, 3], MIN_OBSERVED_WEEKS - 1), TODAY, addDays(CURRENT_WEEK, -21));
    expect(profile.sufficient).toBe(false);
    expect(profile.reliableDays).toEqual([]);
    expect(profile.rareDays).toEqual([]);
    expect(profile.days.every((day) => !day.reliable && !day.rare)).toBe(true);
    expect(rhythmNote(profile, 4)).toMatch(/before there is a pattern/);
  });

  it("still reports the raw counts below the evidence floor", () => {
    const profile = rhythmProfile(4, log([1], 2), TODAY, addDays(CURRENT_WEEK, -14));
    // Counts are just counts; only the characterisation is withheld.
    expect(profile.days[1]!.completedWeeks).toBe(2);
    expect(profile.days[1]!.rate).toBe(1);
  });

  it("names the weekdays a habit reliably lands on", () => {
    const profile = rhythmProfile(3, log([1, 3, 5], 6), TODAY, weekAgo(6));
    expect(profile.sufficient).toBe(true);
    expect(profile.observedWeeks).toBe(6);
    expect(profile.reliableDays).toEqual([1, 3, 5]);
    expect(profile.days[1]!.rate).toBe(1);
    expect(profile.days[0]!.rate).toBe(0);
  });

  it("excludes the current week, which is still in progress", () => {
    const days = log([1], 6);
    // A check-in today (Wednesday of the current week) must not create a
    // Wednesday pattern out of a single in-progress week.
    days.push(TODAY);
    const profile = rhythmProfile(2, days, TODAY, weekAgo(6));
    expect(profile.days[3]!.completedWeeks).toBe(0);
    expect(profile.reliableDays).toEqual([1]);
  });

  it("never counts weekdays from before the habit existed", () => {
    // Created on Thursday of the oldest in-scope week: Sunday-Wednesday of
    // that week were never available, so they are not counted as missed.
    const created = addDays(weekAgo(5), 4);
    const profile = rhythmProfile(4, log([1, 2, 3, 4], 5), TODAY, created);
    expect(profile.days[4]!.availableWeeks).toBe(5); // Thursday: available in all five
    expect(profile.days[1]!.availableWeeks).toBe(4); // Monday: not in the creation week
    expect(profile.days[1]!.completedWeeks).toBe(4);
    expect(profile.days[1]!.rate).toBe(1); // and so still reads as fully reliable
  });

  it("marks a day that rarely works", () => {
    // Monday-Thursday every week; Saturday once in six.
    const days = [...log([1, 2, 3, 4], 6), addDays(weekAgo(2), 6)];
    const profile = rhythmProfile(4, days, TODAY, weekAgo(6));
    expect(profile.reliableDays).toEqual([1, 2, 3, 4]);
    expect(profile.rareDays).toContain(6);
    expect(profile.rareDays).toContain(0);
    expect(profile.days[6]!.completedWeeks).toBe(1);
  });

  it("reports a shortfall between reliable days and the target", () => {
    const profile = rhythmProfile(4, log([1, 3, 5], 6), TODAY, weekAgo(6));
    expect(profile.capacityGap).toBe(-1);
    const note = rhythmNote(profile, 4);
    expect(note).toMatch(/1 short of a target of 4/);
    // Never prescribes: both readings are offered.
    expect(note).toMatch(/or 3 is the honest number/);
  });

  it("reports a week with no slack when reliable days equal the target", () => {
    const profile = rhythmProfile(3, log([1, 3, 5], 6), TODAY, weekAgo(6));
    expect(profile.capacityGap).toBe(0);
    expect(rhythmNote(profile, 3)).toMatch(/no slack/);
  });

  it("reports room to miss a day when reliable days exceed the target", () => {
    const profile = rhythmProfile(3, log([1, 2, 3, 4], 6), TODAY, weekAgo(6));
    expect(profile.capacityGap).toBe(1);
    expect(rhythmNote(profile, 3)).toMatch(/room for a missed day/);
  });

  it("refuses to name a pattern when check-ins are spread evenly", () => {
    // One check-in a week, on a different weekday each time: no day reaches
    // the reliable rate, so no routine is claimed.
    const days = [0, 1, 2, 3, 4, 5].map((offset) => addDays(weekAgo(offset + 1), offset));
    const profile = rhythmProfile(1, days, TODAY, weekAgo(6));
    expect(profile.reliableDays).toEqual([]);
    expect(rhythmNote(profile, 1)).toMatch(/No weekday stands out/);
  });

  it("handles an empty log without claiming anything", () => {
    const profile = rhythmProfile(4, [], TODAY);
    expect(profile.observedWeeks).toBe(8);
    expect(profile.sufficient).toBe(true);
    expect(profile.reliableDays).toEqual([]);
    expect(profile.days).toHaveLength(7);
    expect(profile.days.every((day) => day.rate === 0)).toBe(true);
  });

  it("returns a null rate for a weekday that was never available", () => {
    // Created inside the current week: no completed week is in scope at all.
    const profile = rhythmProfile(4, [], TODAY, TODAY);
    expect(profile.observedWeeks).toBe(0);
    expect(profile.sufficient).toBe(false);
    expect(profile.days.every((day) => day.rate === null)).toBe(true);
  });

  it("windows to the requested number of completed weeks", () => {
    const profile = rhythmProfile(4, log([1], 12), TODAY, addDays(CURRENT_WEEK, -120), 8);
    expect(profile.observedWeeks).toBe(8);
    expect(profile.days[1]!.availableWeeks).toBe(8);
  });
});
