import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The mechanical half of DESIGN_RULES.md — the 10 unslop rules from
 * @gkurttech's "How to unslop your UI, part 1". The copy and layout rules are
 * reviewed by eye; the ones a script can hold are pinned here so a later change
 * cannot quietly bring a violation back.
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

function componentFiles(dir = "src/components"): string[] {
  return readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return componentFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

const components = componentFiles().map((path) => ({ path, source: read(path) }));

describe("unslop UI rules", () => {
  it("rule 1: no coloured left borders on cards, rows or callouts", () => {
    const offenders = components.filter(({ source }) => /\bborder-l(-\d+)?\b/.test(source)).map(({ path }) => path);
    expect(offenders).toEqual([]);
  });

  it("rule 3: no nested modals — the app has no dialogs at all", () => {
    const offenders = components
      .filter(({ source }) => /role="dialog"|aria-modal|<dialog\b|fixed inset-0/.test(source))
      .map(({ path }) => path);
    expect(offenders).toEqual([]);
  });

  it("rule 4: no marketing filler in component copy", () => {
    const banned = /\b(seamlessly|effortlessly|supercharge|unlock|game-?changer|revolutionary)\b/i;
    const offenders = components.filter(({ source }) => banned.test(source)).map(({ path }) => path);
    expect(offenders).toEqual([]);
  });

  it("rule 6: badges are for exceptions — no pill on every habit row or on normal state", () => {
    const manage = read("src/components/ManageList.tsx");
    expect(manage).not.toContain("CategoryBadge");
    expect(manage).not.toContain("rounded-full border border-line bg-bg px-2");
    const resilience = read("src/components/ResilienceSummary.tsx");
    expect(resilience).not.toMatch(/rounded-full[^"]*">\s*Last 8 completed weeks/);
    expect(resilience).toContain("Last 8 completed weeks");
  });

  it("rule 7 + 10: one skeleton, matching the habit row, used for the loading state", () => {
    const home = read("src/components/Home.tsx");
    expect(home).toContain("<HabitListSkeleton />");
    expect(home).not.toContain("Loading your habits…</p>");
    const skeleton = read("src/components/Skeleton.tsx");
    expect(skeleton).toContain("animate-pulse");
    expect(skeleton).toContain("motion-reduce:animate-none");
    // One skeleton style across the app: no other component invents its own.
    const others = components.filter(
      ({ path, source }) => path !== "src/components/Skeleton.tsx" && source.includes("animate-pulse"),
    );
    expect(others.map(({ path }) => path)).toEqual([]);
  });

  it("rule 8: the whole Manage row is the edit target, not a small Edit button", () => {
    const manage = read("src/components/ManageList.tsx");
    expect(manage).toContain("aria-label={`Edit ${view.name}`}");
    expect(manage).toContain("aria-label={`Restore ${view.name}`}");
    // The old per-row Edit / Restore button text is gone; the row button carries the action.
    expect(manage).not.toMatch(/>\s*Edit\s*<\/button>/);
    expect(manage).not.toMatch(/>\s*Restore\s*<\/button>/);
  });

  it("rule 2: the history intro and footer do not repeat each other", () => {
    const history = read("src/components/HistoryTable.tsx").replace(/\s+/g, " ");
    expect(history.match(/Tap (any |a )?week to correct/g) ?? []).toHaveLength(1);
    expect(history).toContain("History keeps the long-term target visible");
  });

  it("rule 7: the week-start status line reserves its space", () => {
    expect(read("src/components/WeekStartSettings.tsx")).toContain("min-h-4");
  });
});
