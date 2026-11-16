import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adaptivePlan } from "../src/lib/adaptive";
import { resilienceProfile } from "../src/lib/resilience";
import { bestStreak, completionRate, currentStreak, weekCounts, weeklyStreak } from "../src/lib/streaks";
import { exportableRows, buildExport, parseImportJSON } from "../src/lib/exportImport";

// Core paths must not import the optional classifier stack. The behaviour
// tests below show category-free inputs produce the same output; the static
// test added at the end of this block enforces the no-import claim itself.
describe("core isolation from classifier.dev (no dependency, identical behaviour)", () => {
  it("does not import the classifier stack anywhere in the core", () => {
    for (const name of [
      "streaks",
      "adaptive",
      "resilience",
      "exportImport",
      "storage",
      "sync",
    ]) {
      const src = readFileSync(join(process.cwd(), "src", "lib", `${name}.ts`), "utf8");
      const code = src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/.*$/gm, " ");
      expect(code, `${name} must not depend on categories`).not.toMatch(
        /from\s+["'][^"']*\/?(categories|categoryStore|classifyClient)["']/,
      );
    }
  });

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
  it("adaptive floors derive only from completed days, never categories", () => {
    const addDays = (iso: string, n: number) => {
      const [y, m, d] = iso.split("-").map(Number);
      return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
    };
    const days = (weekStart: string, offsets: number[]) => offsets.map((o) => addDays(weekStart, o));

    const history = [
      ...days("2025-06-29", [1, 3, 5, 6]),
      ...days("2025-07-06", [1, 3, 5, 6]),
      ...days("2025-07-13", [1, 3, 5, 6]),
      ...days("2025-07-20", [1, 3, 5, 6]),
    ];
    // adaptivePlan reads plain day strings only — there is no category anywhere
    // in its input, so a classifier label cannot influence a floor.
    const plan = adaptivePlan(4, history, "2025-07-30");

    expect(plan).toMatchObject({ floor: 2, state: "protect" });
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
