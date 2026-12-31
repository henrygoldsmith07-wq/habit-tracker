import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The History screen's anchor. The arc is a sense of shape, not an archive, so
 * the one number it leads with has to be readable at a glance: the count is a
 * large tabular numeral, and the span it is counted over sits beside it. A
 * small grey sentence in the corner read as a caption nobody sees.
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const timeline = read("src/components/HabitTimeline.tsx");

describe("History arc anchor", () => {
  it("leads with the done-day count as a large tabular numeral", () => {
    expect(timeline).toContain('className="text-3xl font-semibold leading-none tabular-nums text-ink">{doneDays}</span>');
  });

  it("keeps the span the count is taken over beside it, in ordinary type", () => {
    expect(timeline).toContain("of {activeDays} active days");
  });

  it("still names the whole arc for assistive tech with the same two numbers", () => {
    expect(timeline).toContain(
      "Daily check-in arc for ${view.name}: ${doneDays} days done out of ${activeDays} active days",
    );
    expect(timeline).toContain('role="img"');
  });
});
