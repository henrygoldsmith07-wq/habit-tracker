import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * The client/server boundary, checked statically.
 *
 * A module marked `"use client"` cannot have its functions called on the
 * server: Next.js throws "Attempted to call X() from the server but X is on
 * the client", and the route answers 500. Vitest does not model that
 * boundary, so the unit suite stays green while the real app is broken —
 * which is exactly what happened to the habit routes when the scheduling
 * modules were marked `"use client"`.
 *
 * The rule this enforces: shared logic in `src/lib` must not sit behind a
 * client boundary if the server can reach it. Importing a client module for
 * its *types* is fine; importing it for its *values* is not. A server
 * component rendering a client component is also fine, and is not flagged.
 */
const SRC = join(process.cwd(), "src");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

const files = walk(SRC);
const rel = (f: string) => f.slice(process.cwd().length + 1).replace(/\\/g, "/");
const source = new Map(files.map((f) => [f, readFileSync(f, "utf8")]));

/** Modules that are behind a client boundary. */
const clientModules = files.filter((f) => /^\s*["']use client["']/.test(source.get(f)!));

/**
 * Files that run on the server. A route handler always does; a lib module
 * does when it reaches for a server-only module.
 */
function runsOnServer(file: string): boolean {
  const r = rel(file);
  if (/^\s*["']use client["']/.test(source.get(file)!)) return false;
  if (r.startsWith("src/app/api/")) return true;
  if (r.startsWith("src/app/layout.tsx")) return true;
  if (r.startsWith("src/lib/")) {
    return /from ["'](pg|postgres|@electric-sql\/pglite|next\/server|node:\w+)["']/.test(source.get(file)!);
  }
  return false;
}

const serverFiles = files.filter(runsOnServer);

/** Value imports of a given module, as opposed to `import type` ones. */
function valueImports(importer: string, target: string): string[] {
  const src = source.get(importer)!;
  const base = target.split("/").pop()!.replace(/\.tsx?$/, "");
  const pattern = new RegExp(
    `^import\\s+(?!type\\b)[^;]*?from\\s+["'][^"']*${base}["']`,
    "gm",
  );
  return src.match(pattern) ?? [];
}

describe("the client/server boundary", () => {
  it("finds the client modules it is meant to guard", () => {
    // If this ever comes back empty the guard has silently stopped guarding.
    expect(clientModules.length).toBeGreaterThan(0);
    expect(serverFiles.length).toBeGreaterThan(0);
  });

  it("no server module imports a client-marked module for its values", () => {
    const violations: string[] = [];
    for (const server of serverFiles) {
      for (const client of clientModules) {
        // A client component rendered by a server component is legal, and is
        // the one case where the server and the client share a module.
        if (rel(client).startsWith("src/components/")) continue;
        for (const line of valueImports(server, rel(client))) {
          violations.push(`${rel(server)} imports ${rel(client)}: ${line.trim()}`);
        }
      }
    }
    expect(
      violations,
      `Server code must not call into a client module:\n${violations.join("\n")}`,
    ).toEqual([]);
  });

  it("the scheduling modules are shared, not client-only", () => {
    // These are read and written by the database layer and the habit routes,
    // so they must stay on the shared side of the boundary.
    for (const name of ["src/lib/schedule.ts", "src/lib/scheduleRow.ts"]) {
      const src = source.get(join(process.cwd(), name));
      // A guard that skips when its subject is missing protects nothing.
      expect(src, `${name} must exist`).toBeDefined();
      expect(src, `${name} must not sit behind a client boundary`).not.toMatch(
        /^\s*["']use client["']/,
      );
    }
  });
});
