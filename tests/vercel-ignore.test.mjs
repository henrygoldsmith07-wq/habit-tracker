#!/usr/bin/env node
/**
 * The deploy-skip script decides whether changed code reaches production.
 * A glob that matches too much silently serves stale code while CI is green,
 * so the patterns are pinned here as real paths rather than regexes.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const script = readFileSync(resolve(root, "scripts/vercel-ignore.mjs"), "utf8").replace(/^#![^\n]*\n/, "");

// Evaluate just the pure helpers, without running main()/process.exitCode.
// Strip the ESM imports: `new Function` cannot parse them.
const cleaned = script.replace(/^import [^\n]*\n/gm, "");
const helpers = cleaned.slice(0, cleaned.indexOf("function main()"));
const load = new Function(
  "execFileSync",
  helpers + "\nreturn { normalize, matchesGlob, isIgnored, IGNORED };",
)(execFileSync);
const { normalize, matchesGlob, isIgnored } = load;

describe("vercel ignore globs", () => {
  test("directory patterns match any depth below that exact directory", () => {
    assert.equal(matchesGlob("docs/CLASSIFIER.md", "docs/**"), true);
    assert.equal(matchesGlob("docs/deep/nested/file.md", "docs/**"), true);
    assert.equal(matchesGlob("e2e/helpers.ts", "e2e/**"), true);
    assert.equal(matchesGlob(".github/workflows/habit-tracker.yml", ".github/**"), true);
  });

  test("directory patterns do not match sibling names or nested lookalikes", () => {
    // These used to match because the generated regex had no anchors: a change
    // to runtime code could then skip its deployment entirely.
    assert.equal(matchesGlob("src/e2e/helpers.ts", "e2e/**"), false);
    assert.equal(matchesGlob("e2e-old/helpers.ts", "e2e/**"), false);
    assert.equal(matchesGlob("documentation.md", "docs/**"), false);
  });

  test("file patterns match only that exact path", () => {
    assert.equal(matchesGlob("playwright.config.ts", "playwright.config.ts"), true);
    assert.equal(matchesGlob("src/playwright.config.ts", "playwright.config.ts"), false);
    assert.equal(matchesGlob("LICENSE", "LICENSE"), true);
    assert.equal(matchesGlob("LICENSE.extra", "LICENSE"), false);
  });

  test("markdown pattern is root-only and accepts Windows separators", () => {
    assert.equal(matchesGlob("README.md", "*.md"), true);
    assert.equal(matchesGlob("src/README.md", "*.md"), false);
    assert.equal(normalize("docs\\CLASSIFIER.md"), "docs/CLASSIFIER.md");
    assert.equal(matchesGlob("docs\\CLASSIFIER.md", "docs/**"), true);
  });

  test("a runtime file is never ignored", () => {
    assert.equal(isIgnored("src/lib/data.ts"), false);
    assert.equal(isIgnored("src/app/api/habits/route.ts"), false);
    assert.equal(isIgnored("package-lock.json"), false);
    assert.equal(isIgnored("docs/CLASSIFIER.md"), true);
  });
});
