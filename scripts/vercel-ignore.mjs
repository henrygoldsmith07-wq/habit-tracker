#!/usr/bin/env node

/**
 * Vercel Ignore Command for the standalone habit-tracker repo.
 *
 * Vercel runs this before building. Exit codes:
 *   0 -> skip this deployment (nothing runtime-relevant changed)
 *   1 -> continue with the deployment
 *
 * Single-project contract: deploy unless the diff touches only
 * documentation/CI metadata. Deliberately fail-open — when git cannot
 * produce a reliable diff (shallow checkout, missing ref), deploying is
 * always safer than serving stale code.
 */

import { execFileSync } from "node:child_process";

/** Paths that never justify a deployment on their own. */
const IGNORED = [
  "*.md",
  "docs/**",
  "LICENSE",
  ".gitignore",
  ".env.example",
  "e2e/**",
  "playwright.config.ts",
  ".github/**",
];

function normalize(value) {
  return String(value ?? "")
    .replaceAll("\\", "/")
    .replace(/^\.\//, "")
    .replace(/\/+/g, "/")
    .replace(/\/$/, "");
}

function escapeRegex(value) {
  return value.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
}

function matchesGlob(filePath, pattern) {
  const file = normalize(filePath);
  const glob = normalize(pattern);
  let source = "";
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i];
    if (char !== "*") {
      source += char === "?" ? "[^/]" : escapeRegex(char);
      continue;
    }
    if (glob[i + 1] === "*") {
      i += 1;
      if (glob[i + 1] === "/") {
        i += 1;
        source += "(?:.*/)?";
      } else {
        source += ".*";
      }
    } else {
      source += "[^/]*";
    }
  }
  // Anchor at BOTH ends. Without the leading ^, a pattern like `e2e/**` also
  // matched `src/e2e/helpers.ts`; without the trailing $, it matched
  // `e2e-old/helpers.ts`. Either mistake could skip a deployment that changed
  // runtime code, serving stale code while the build is green.
  return new RegExp(`^${source}$`).test(file);
}

function isIgnored(filePath) {
  return IGNORED.some((pattern) => matchesGlob(filePath, pattern));
}

function changedPaths(base, head) {
  const output = execFileSync("git", ["diff", "--name-only", base, head, "--"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return String(output).split(/\r?\n/).map(normalize).filter(Boolean);
}

function main() {
  let base = process.env.VERCEL_GIT_PREVIOUS_SHA;
  let head = process.env.VERCEL_GIT_COMMIT_SHA;
  try {
    base ||= execFileSync("git", ["rev-parse", "HEAD^"], { encoding: "utf8" }).trim();
    head ||= execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    const paths = changedPaths(base, head);
    const runtime = paths.filter((p) => !isIgnored(p));
    if (runtime.length === 0) {
      console.log(`vercel-ignore: habit-tracker skip (${paths.length} doc/metadata-only change(s))`);
      return 0;
    }
    console.log(`vercel-ignore: habit-tracker deploy (${runtime.length} runtime change(s))`);
    return 1;
  } catch (error) {
    console.error(`vercel-ignore: unable to establish a reliable diff; deploying (${error.message})`);
    return 1;
  }
}

process.exitCode = main();
