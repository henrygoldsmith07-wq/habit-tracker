import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Shell-level accessibility contracts. These are asserted against source
 * because rendering the shell needs a browser; each one was a real defect:
 * a styled-but-absent skip link, an unreachable file input, a garbled tooltip,
 * an unnamed region, and a success message announced as an error.
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const layout = read("src/app/layout.tsx");
const home = read("src/components/Home.tsx");
const landing = read("src/components/Landing.tsx");
const importPanel = read("src/components/ExportImport.tsx");
const detail = read("src/components/HabitDetail.tsx");
const account = read("src/components/AccountBar.tsx");
const manage = read("src/components/ManageList.tsx");
const history = read("src/components/HistoryTable.tsx");
const css = read("src/app/le-studio.css");

describe("keyboard and screen-reader shell", () => {
  it("renders a skip link that targets a real main on every shell", () => {
    expect(layout).toContain('<a href="#main-content" className="skip-link">');
    expect(home).toContain('id="main-content" tabIndex={-1}');
    expect(landing).toContain('id="main-content" tabIndex={-1}');
  });

  it("moves focus to main on every tab switch", () => {
    // The button that switches a tab often unmounts with the old view, which
    // otherwise drops focus to <body>.
    expect(home).toContain('document.getElementById("main-content")?.focus()');
    expect(home).not.toMatch(/setTab\((?:entry\.id|"today"|"history"|"manage")\)/);
  });

  it("keeps the import file input in the tab order", () => {
    expect(importPanel).toContain('className="sr-only"');
    expect(importPanel).not.toContain('type="file" accept="application/json" onChange={doImport} className="hidden"');
    expect(importPanel).toContain("focus-within:outline-2");
  });

  it("uses a real em dash in day-picker tooltips and names the timeline region", () => {
    expect(detail).not.toContain("â€”");
    expect(detail).toContain('<section aria-label="Daily check-in arc">');
    expect(detail).not.toContain("aria-labelledby={`${panelId}-arc`}");
  });

  it("announces account-deletion success as status, not an error", () => {
    expect(account).toContain('role={status.ok ? "status" : "alert"}');
    expect(account).not.toContain('<span className="text-danger">{msg}</span>');
  });

  it("defines the focus-outline token that seven controls reference", () => {
    expect(css).toContain("--color-focus: var(--ink)");
  });
});

// WCAG 2.x relative luminance and contrast ratio, so the semantic tokens are
// pinned to the contract stated in le-studio.css: each accent doubles as text
// on its own soft tint and must clear AA (4.5:1) there, not merely on white.
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function tokenBlock(selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  expect(start, `${selector} block missing`).toBeGreaterThanOrEqual(0);
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  const tokens: Record<string, string> = {};
  for (const [, name, value] of css.slice(open + 1, close).matchAll(/--([a-z-]+):\s*(#[0-9a-fA-F]{6});/g)) {
    tokens[name] = value;
  }
  return tokens;
}

describe("semantic colour tokens", () => {
  const themes = [
    ["light", tokenBlock(":root {")],
    ["dark", tokenBlock(".dark,")],
  ] as const;

  for (const [theme, tokens] of themes) {
    it(`${theme}: each accent clears AA as text on its own soft tint`, () => {
      for (const name of ["success", "speak", "review", "danger"]) {
        const fg = tokens[name];
        const bg = tokens[`${name}-soft`];
        expect(fg, `--${name} missing in ${theme}`).toBeDefined();
        expect(bg, `--${name}-soft missing in ${theme}`).toBeDefined();
        // 4.6, not 4.5: a value sitting on the boundary fails axe the moment
        // an entrance fade is a percent short of opaque.
        expect(contrast(fg, bg), `${theme} --${name} on --${name}-soft`).toBeGreaterThanOrEqual(4.6);
      }
    });

    it(`${theme}: accent text clears AA on the page and card surfaces`, () => {
      for (const name of ["success", "review", "danger"]) {
        for (const surface of ["bg", "surface"]) {
          expect(contrast(tokens[name], tokens[surface]), `${theme} --${name} on --${surface}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
  }
});

describe("hover states keep their label contrast", () => {
  it("fills destructive buttons on hover instead of dimming the whole control", () => {
    // hover:opacity-80 on text-danger over bg-dangersoft measured 3.46:1 in
    // CI (3.90:1 on a card): dimming the element dims the label with it.
    // Primer's danger button switches to a solid fill with white text; the
    // app already uses the same filled pattern for success (bg-success
    // text-onaccent), so hover does the same.
    expect(account).toContain("hover:bg-danger hover:text-onaccent");
    expect(manage).toContain("hover:bg-danger hover:text-onaccent");
    expect(account).not.toContain("hover:opacity-80");
    expect(manage).not.toContain("hover:opacity-80");
  });

  it("does not dim the history week control or archived rows with opacity", () => {
    expect(history).not.toContain("hover:opacity-80");
    expect(manage).not.toContain("opacity-70");
  });
});
