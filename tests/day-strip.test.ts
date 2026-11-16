import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The Today strip and the History corrector offer the same action. They must
 * apply the same rule: a day before the habit existed cannot be counted, so it
 * must not look editable. Asserted against source because the component needs
 * a DOM to render.
 */

const strip = readFileSync(
  join(process.cwd(), "src", "components", "DayStrip.tsx"),
  "utf8",
);
const corrector = readFileSync(
  join(process.cwd(), "src", "components", "WeekCorrector.tsx"),
  "utf8",
);

describe("day strip editable days", () => {
  it("anchors the strip to the habit's local creation day", () => {
    expect(strip).toContain("localDayOf(view.createdAt)");
    expect(strip).toContain("const beforeStart = day < createdDay");
  });

  it("disables both future days and days before the habit started", () => {
    expect(strip).toContain("const editable = !isFuture && !beforeStart");
    expect(strip).toContain("disabled={!editable}");
  });

  it("explains the disabled day the same way the History corrector does", () => {
    expect(strip).toContain('beforeStart ? "before this habit started"');
    expect(corrector).toContain('day < createdDay ? "before this habit started"');
  });
});
