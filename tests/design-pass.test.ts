import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The mechanical half of the design bar: one anchor per screen, big numerals
 * in a ring, a tinted dark theme with a thin light top edge, and an opening
 * question whose answers each have a payoff. The copy and layout judgements
 * stay by eye; the parts a script can hold are pinned here so a later round
 * cannot quietly drop them.
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

const today = read("src/components/TodayList.tsx");
const detail = read("src/components/HabitDetail.tsx");
const ring = read("src/components/StreakRing.tsx");
const dots = read("src/components/YearDots.tsx");
const onboarding = read("src/components/Onboarding.tsx");
const css = read("src/app/le-studio.css");

function darkTokens(): Record<string, string> {
  const start = css.indexOf(".dark,");
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  const block = css.slice(open + 1, close);
  const out: Record<string, string> = {};
  for (const [, name, value] of block.matchAll(/--([a-z-]+):\s*(#[0-9a-fA-F]{6});/g)) out[name] = value;
  return out;
}

describe("design bar — anchors and mechanics", () => {
  it("the Today screen opens with a ring anchor and gives every habit a week ring", () => {
    expect(today).toContain('import { StreakRing } from "./StreakRing"');
    expect(today).toContain('aria-label="Today"');
    // the ring replaced the thin progress bar — the numeral is the readout now
    expect(today).not.toContain('role="progressbar"');
    expect(today).toContain("StreakRing");
    expect(today).toContain("this week");
  });

  it("the ring trims its round caps so a full week closes exactly", () => {
    expect(ring).toContain("strokeLinecap=\"round\"");
    expect(ring).toContain("pct * circumference - stroke");
  });

  it("a habit's history opens with a year in dots", () => {
    expect(detail).toContain('import { YearDots } from "./YearDots"');
    expect(detail).toContain('aria-label="Year in dots"');
    expect(dots).toContain("YEAR_DOTS_WEEKS = 53");
    expect(dots).toContain('role="img"');
  });
});

describe("design bar — dark mode and materials", () => {
  const dark = darkTokens();

  it("the dark background is a tinted black, not a neutral or pure one", () => {
    const bg = dark.bg;
    expect(bg, "dark --bg missing").toBeDefined();
    expect(bg).not.toBe("#000000");
    // a tint means the channels are not all equal
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(bg!.slice(i, i + 2), 16));
    expect(r === g && g === b, `dark --bg ${bg} is neutral, give it a tint`).toBe(false);
  });

  it("the dark text is turned down from pure white", () => {
    const ink = dark.ink;
    expect(ink).toBeDefined();
    expect(ink).not.toBe("#ffffff");
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(ink!.slice(i, i + 2), 16));
    // ~90% white: bright, but not 255 on every channel
    expect(Math.max(r!, g!, b!)).toBeLessThan(250);
    expect(Math.min(r!, g!, b!)).toBeGreaterThan(200);
  });

  it("dark cards get a thin light top edge", () => {
    expect(css).toContain("--card-edge:");
    expect(css).toContain("rgba(255, 255, 255, 0.06)");
    expect(css).toContain(".card-soft {");
    expect(css).toMatch(/\.card-soft \{[^}]*box-shadow: var\(--card-edge\), var\(--shadow-soft\)/);
  });

  it("softer shadows exist for the floating cards", () => {
    expect(css).toContain("--shadow-soft:");
    expect(css).toContain("--shadow-soft: 0 1px 2px rgba(0, 0, 0, 0.45)");
  });
});

describe("design bar — onboarding asks first", () => {
  it("asks what gets in the way before asking for a habit", () => {
    expect(onboarding).toContain("What usually gets in the way?");
    const radios = onboarding.match(/type="radio"/g) ?? [];
    expect(radios.length).toBeGreaterThanOrEqual(3);
  });

  it("every answer carries its own payoff", () => {
    const payoffs = onboarding.match(/peer-checked:block/g) ?? [];
    expect(payoffs.length).toBeGreaterThanOrEqual(3);
  });
});
