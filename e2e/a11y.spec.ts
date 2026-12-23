import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { addHabitViaUi, checkInTab, gotoApp, settleAnimations, signUp } from "./helpers";

/**
 * Accessibility scans. The public sign-in screen runs in every browser
 * project; the working app (post-signup) is scanned once per suite.
 */
test.describe("accessibility", () => {
  test("sign-in screen has no serious or critical axe violations", async ({ page }) => {
    await page.goto("/");
    await settleAnimations(page);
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

  // The History tab turns read-only cells into controls and opens a panel of
  // toggle buttons inside a table, which is the easiest place in this app to
  // produce a nested-control or label problem. Scanned with it open.
  test("the History week corrector has no serious or critical axe violations", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "a11y scanned once per suite");
    // Axe's colour-contrast rule is far slower on this page than on the others:
    // the corrector adds a panel of seven styled buttons to an already wide
    // table. The scan is legitimate; it just needs a longer budget.
    test.setTimeout(120_000);
    await signUp(page);
    await gotoApp(page);
    await addHabitViaUi(page, "Read 20 pages");
    await checkInTab(page).click();
    await page
      .getByRole("navigation", { name: "Sections" })
      .getByRole("button", { name: "History", exact: true })
      .click();

    await page.getByRole("button", { name: /Correct the week of .* for Read 20 pages/ }).last().click();
    await expect(page.getByRole("group", { name: /Correct days in the week of/ })).toBeVisible();
    await settleAnimations(page);

    const results = await new AxeBuilder({ page }).analyze();
    const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    const summary = blocking.map((v) => `${v.id}(${v.impact}): ${v.nodes.length} node(s)`).join("\n");
    expect(blocking, summary).toEqual([]);
  });
});
