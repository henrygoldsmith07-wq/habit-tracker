import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The service worker's contract is a privacy contract: it may cache code, it
 * may never cache a person's habits.
 *
 * This is asserted against the source rather than by exercising a browser,
 * because the failure mode is invisible at runtime — a cached habit name looks
 * exactly like a correct one, right up until the wrong person uses the device.
 */
describe("offline shell", () => {
  const raw = readFileSync(join(process.cwd(), "public", "sw.js"), "utf8");
  // The worker explains its own decisions in comments, several of which name
  // the very calls being asserted absent. Assert on code, not prose.
  const source = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  it("never caches the user's data", () => {
    // Every /api path returns straight through, unconditionally and early.
    expect(source).toMatch(/if \(url\.pathname\.startsWith\("\/api\/"\)\) return;/);
    // No response from /api is ever written to a cache.
    expect(source).not.toMatch(/cache\.put\([^)]*\/api\//);
  });

  it("never serves a cached HTML document as if it were the app", () => {
    // Navigations are network-first; the cache is only the failure fallback.
    const navigate = source.slice(source.indexOf('request.mode === "navigate"'));
    expect(navigate).toContain("fetch(request).catch(");
    expect(navigate.indexOf("fetch(request)")).toBeLessThan(navigate.indexOf("caches.match"));
  });

  it("only caches immutable build output", () => {
    expect(source).toContain('url.pathname.startsWith("/_next/static/")');
    // Writes are never intercepted, so an offline replay is untouched.
    expect(source).toContain('if (request.method !== "GET") return;');
  });

  it("drops only this app's stale caches on activation", () => {
    expect(source).toContain("caches.delete(key)");
    // Other apps share this origin. A blanket delete would remove their
    // offline caches when this worker activates, so the filter must be scoped
    // to Habit's own namespace as well as excluding the current version.
    expect(source).toMatch(/key\.startsWith\(CACHE_PREFIX\) && !key\.startsWith\(VERSION\)/);
    expect(source).toContain('const CACHE_PREFIX = "habit-"');
  });

  it("leaves an already-open tab alone rather than swapping its responses mid-session", () => {
    expect(source).not.toContain("clients.claim");
  });

  it("has an offline page that explains itself without pretending to hold data", () => {
    const offline = readFileSync(join(process.cwd(), "public", "offline.html"), "utf8");
    expect(offline).toContain("You&rsquo;re offline");
    // It must reassure about queued check-ins rather than implying data is there.
    expect(offline).toContain("queued check-ins replay");
    expect(offline).not.toMatch(/api\//);
  });
});