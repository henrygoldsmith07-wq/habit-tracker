import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The week boundary is the one setting that re-buckets years of history. Its
 * control must show that a save is in flight and say so when the save fails;
 * otherwise the optimistic value reverts with no explanation. These are
 * asserted against source because the component needs a DOM to render.
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const settings = read("src/components/WeekStartSettings.tsx");
const home = read("src/components/Home.tsx");

describe("week-start save feedback", () => {
  it("awaits the save before clearing the pending state", () => {
    expect(settings).toContain("onChange: (next: WeekStart) => Promise<boolean>");
    const handler = settings.slice(settings.indexOf("onChange={async (event)"), settings.indexOf("className=\"mt-2"));
    expect(handler).toContain("const saved = await onChange(next)");
    expect(handler.indexOf("setPending(true)")).toBeLessThan(handler.indexOf("await onChange"));
    expect(handler.indexOf("await onChange")).toBeLessThan(handler.indexOf("setPending(false)"));
  });

  it("reports a failed save instead of reverting silently", () => {
    expect(settings).toContain("if (!saved) setError(");
    expect(settings).toContain("your previous setting is back");
  });

  it("is wired to the hook's real result, not a fire-and-forget call", () => {
    expect(home).toContain("onChange={data.changeWeekStart}");
    expect(home).not.toContain("void data.changeWeekStart");
  });
});
