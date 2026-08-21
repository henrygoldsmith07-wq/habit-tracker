import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

/**
 * Accessibility scans over the states reachable without database credentials:
 * the unconfigured/setup screen. Violations of serious/critical impact fail
 * the run; moderate ones are listed but tolerated so the bar can ratchet.
 */
test.describe("accessibility", () => {
  test("setup screen has no serious or critical axe violations", async ({ page }) => {
    await page.goto("/");
    const results = await new AxeBuilder({ page }).analyze();
    const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    const summary = blocking
      .map((v) => `${v.id}(${v.impact}): ${v.nodes.length} node(s)`)
      .join("\n");
    expect(blocking, summary).toEqual([]);
  });

  test("page landmarks and heading structure", async ({ page }) => {
    await page.goto("/");
    // Exactly one h1 keeps the document outline sane in every state.
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "Habit" })).toBeVisible();
  });
});
