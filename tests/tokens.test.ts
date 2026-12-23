import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Design-token class contract.
 *
 * le-studio.css exposes its tokens to Tailwind through `@theme inline`:
 * `--color-surface2` becomes `bg-surface2`, `--color-ink3` becomes `text-ink3`.
 * A class written with the CSS variable's own spelling (`bg-surface-2`,
 * `text-ink-3`) compiles to nothing — Tailwind emits no rule and the element
 * silently loses its background or colour. That is how the "Example" badge and
 * the timeline legend swatches lost their surface tint. This test parses the
 * colour tokens from the stylesheets and fails on any token-like utility class
 * in src/ that is not backed by one.
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

const studioCss = read("src/app/le-studio.css");
const globalsCss = read("src/app/globals.css");

const colorTokens = new Set(
  [studioCss, globalsCss].flatMap((css) => [...css.matchAll(/--color-([a-z0-9-]+):/g)].map((match) => match[1])),
);

// The stems that mark a utility as a design-token class rather than a stock
// Tailwind utility (`text-sm`, `border-b`, `bg-cover`, …). Longest first so
// `surface2` is matched before `surface`.
const tokenStems = [...new Set([...studioCss.matchAll(/--color-([a-z0-9]+):/g)].map((match) => match[1]))].sort(
  (a, b) => b.length - a.length,
);

const prefixes = [
  "ring-offset",
  "placeholder",
  "decoration",
  "outline",
  "divide",
  "border",
  "stroke",
  "accent",
  "caret",
  "text",
  "ring",
  "fill",
  "bg",
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

function tokenClasses(source: string): string[] {
  const found: string[] = [];
  for (const raw of source.split(/[\s"'`{}()]+/)) {
    if (!raw) continue;
    let token = raw.replace(/^!/, "");
    const variant = token.lastIndexOf(":");
    if (variant >= 0) token = token.slice(variant + 1);
    token = token.replace(/\/.*$/, "");
    const prefix = prefixes.find((p) => token.startsWith(`${p}-`));
    if (!prefix) continue;
    const suffix = token.slice(prefix.length + 1);
    if (suffix.startsWith("[")) continue;
    if (!tokenStems.some((stem) => suffix.startsWith(stem))) continue;
    if (!colorTokens.has(suffix)) found.push(raw);
  }
  return found;
}

describe("design-token utility classes", () => {
  it("only uses classes backed by a --color-* token", () => {
    const missing = sourceFiles(join(process.cwd(), "src")).flatMap((file) =>
      tokenClasses(readFileSync(file, "utf8")).map((cls) => `${relative(process.cwd(), file)}: ${cls}`),
    );
    expect([...new Set(missing)]).toEqual([]);
  });

  it("recognises the real token utilities and rejects the hyphenated spelling", () => {
    // Guards the guard: the parser must accept the tokens the app relies on
    // and reject the CSS-variable spelling that compiles to nothing.
    expect(
      tokenClasses("bg-surface2 text-ink3 border-line hover:bg-danger/10 ring-offset-surface outline-focus"),
    ).toEqual([]);
    expect(tokenClasses("bg-surface-2 text-ink-3")).toEqual(["bg-surface-2", "text-ink-3"]);
  });
});
