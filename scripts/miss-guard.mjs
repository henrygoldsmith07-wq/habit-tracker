#!/usr/bin/env node
/**
 * Miss guard — the recurring miss classes this repo has shipped before,
 * checked by one script so a review is "run it, read pass/fail", not a
 * fresh audit every round.
 *
 * Two classes are already vitest cases inside `npm test`:
 *   - contrast of token pairings (tests/a11y-shell.test.ts)
 *   - token-class spelling, e.g. bg-surface-2 vs bg-surface2 (tests/tokens.test.ts)
 *
 * The one-line checklist a build brief must prove before a PR:
 *   [ ] the screen is mounted (see check 2)
 *   [ ] no off-token light palette (check 1)
 *   [ ] no dead CSS property (check 3)
 *   [ ] contrast + token-class tests pass (npm test)
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.cwd();
const srcDir = join(root, "src");

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

const all = walk(srcDir);
const code = all.filter((f) => /\.(ts|tsx)$/.test(f));
const styles = all.filter((f) => f.endsWith(".css"));
const read = (f) => readFileSync(f, "utf8");
const where = (f) => relative(root, f);

const checks = [
  {
    name: "no off-token light palette in a themed UI",
    run() {
      const pattern = /\b(?:bg|text|border|ring|from|via|to|fill|stroke)-(?:white|black|gray|grey|slate|zinc|neutral|stone)(?:-\d{2,3})?\b/g;
      const hits = [];
      for (const file of code) {
        for (const match of read(file).matchAll(pattern)) hits.push(`${where(file)}: ${match[0]}`);
      }
      return hits;
    },
  },
  {
    name: "every exported component is mounted somewhere",
    run() {
      const hits = [];
      for (const file of all.filter((f) => /src[\\/]components[\\/]/.test(f) && /\.tsx$/.test(f))) {
        const source = read(file);
        const names = [...source.matchAll(/export (?:default )?(?:function|const) ([A-Z][A-Za-z0-9]*)/g)].map((m) => m[1]);
        if (!names.length) continue;
        const used = names.some((name) =>
          code.some((other) => other !== file && new RegExp(`\\b${name}\\b`).test(read(other))),
        );
        if (!used) hits.push(`${where(file)}: ${names.join(", ")}`);
      }
      return hits;
    },
  },
  {
    name: "no dead CSS property",
    run() {
      const dead = ["-webkit-overflow-scrolling"];
      const hits = [];
      for (const file of styles) {
        const lines = read(file).split(/\r?\n/);
        lines.forEach((line, index) => {
          for (const prop of dead) {
            if (line.includes(prop)) hits.push(`${where(file)}:${index + 1}: ${line.trim()}`);
          }
        });
      }
      return hits;
    },
  },
];

let failed = 0;
for (const check of checks) {
  const hits = check.run();
  if (hits.length) {
    failed += 1;
    console.log(`FAIL  ${check.name}`);
    for (const hit of hits) console.log(`        ${hit}`);
  } else {
    console.log(`pass  ${check.name}`);
  }
}
console.log("note  contrast + token-class spelling are vitest cases (npm test)");

if (failed) {
  console.log(`\n${failed} miss class(es) present.`);
  process.exit(1);
}
console.log("\nNo known miss classes. Clean.");
