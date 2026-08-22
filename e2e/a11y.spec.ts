import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

/**
 * Accessibility scans. The public sign-in screen runs in every browser
 * project; the working app (post-signup) is scanned once per suite.
 */
test.describe("accessibility", () => {
  test("sign-in screen has no serious or critical axe violations", async ({ page }) => {
    await page.goto("/");
    const results = await new AxeBuilder({ page }).analyze();
    const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    const summary = blocking.map((v) => `${v.id}(${v.impact}): ${v.nodes.length} node(s)`).join("\n");
    expect(blocking, summary).toEqual([]);
  });

  test("exactly one h1 keeps the document outline sane", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "Habit", level: 1 })).toBeVisible();
  });
});
