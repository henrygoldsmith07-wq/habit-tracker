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
