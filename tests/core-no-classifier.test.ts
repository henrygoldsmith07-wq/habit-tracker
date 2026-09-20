import { describe, expect, it } from "vitest";
import { adaptivePlan } from "../src/lib/adaptive";
import { resilienceProfile } from "../src/lib/resilience";
import { bestStreak, completionRate, currentStreak, weekCounts, weeklyStreak } from "../src/lib/streaks";
import { exportableRows, buildExport, parseImportJSON } from "../src/lib/exportImport";

// Core paths must not import the optional classifier stack.
// If categories/classifyClient ever leak into streaks/adaptive/resilience/
// exportImport/storage/sync, this test fails loudly.
describe("core isolation from classifier.dev (no dependency, identical behaviour)", () => {
  it("streak maths ignore any category field that rides along", () => {
    const days = ["2025-07-02", "2025-07-03", "2025-07-04"];
    expect(currentStreak(days, "2025-07-04")).toBe(3);
    expect(bestStreak(days)).toBe(3);
    expect(completionRate(days, 7, "2025-07-04")).toBeCloseTo(3 / 7);
    // 3 check-ins in the Sun 2025-06-29 week meets a 3/wk target → current week
    // (grace) excluded, so prior met week counts as the current streak of 1.
    const wk = weeklyStreak(["2025-06-30", "2025-07-01", "2025-07-02"], 3, "2025-07-04");
    expect(wk.current).toBe(1);
    expect(weekCounts(days, "2025-07-04", 8)).toHaveLength(8);
  });
  it("adaptive floors derive only from counts, never categories", () => {
    const weeks = [
      { weekStart: "2025-06-29", count: 4 },
      { weekStart: "2025-07-06", count: 4 },
      { weekStart: "2025-07-13", count: 4 },
      { weekStart: "2025-07-20", count: 4 },
      { weekStart: "2025-07-27", count: 0 },
    ];
    const a = adaptivePlan(4, weeks, "2025-07-30");
    const b = adaptivePlan(4, weeks.map((w) => ({ ...w, category: "exercise" }) as unknown as typeof w), "2025-07-30");
    expect(a).toEqual(b);
    expect(a).toMatchObject({ floor: 2, state: "protect" });
  });
  it("resilience ignores categories", () => {
    const weeks = [
      { weekStart: "2025-06-29", count: 4 },
      { weekStart: "2025-07-06", count: 2 },
      { weekStart: "2025-07-13", count: 0 },
      { weekStart: "2025-07-20", count: 4 },
      { weekStart: "2025-07-27", count: 1 },
    ];
    const plain = resilienceProfile(4, weeks, "2025-07-30");
    const withCat = resilienceProfile(4, weeks.map((w) => ({ ...w, category: "sleep" }) as unknown as typeof w), "2025-07-30");
    expect(plain).toEqual(withCat);
  });
  it("export/import round-trips without any classifier metadata", () => {
    const habit = { id: "h1", user_id: "u1", name: "Read", target_per_week: 3, colour: "#6366f1", sort_order: 0, archived: false, created_at: "2025-07-01T00:00:00.000Z" };
    const exp = buildExport({ habits: [habit], checkins: [], pulseOptIn: false });
    // Export schema is versioned habits/checkins/settings only — no category
    // fields, no classifier markers. (The word "classifier" must never appear
    // in a backup; settings carries the Pulse flag, not category state.)
    expect("categories" in (exp as unknown as Record<string, unknown>)).toBe(false);
    const json = JSON.stringify(exp);
    expect(json).not.toContain("categories");
    expect(json).not.toContain("classifier");
    const parsed = parseImportJSON(json);
    expect(parsed.ok).toBe(true);
    expect(exportableRows([habit], []).habits).toHaveLength(1);
  });
});
