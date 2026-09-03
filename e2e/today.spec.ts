import { expect, test } from "@playwright/test";
import { addHabitViaUi, gotoApp, signUp } from "./helpers";

test.describe("authenticated Check-in tab", () => {
  test("signing up lands on the app and lists a habit end to end", async ({ page }) => {
    await signUp(page);
    await gotoApp(page);
    await expect(page.getByText(/Signed in as/)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Habit" })).toBeVisible();

    // Empty state first — then a real add through Manage habits & settings.
    await expect(page.getByText(/No habits yet/i)).toBeVisible();
    await addHabitViaUi(page, "Read 20 pages");

    await page.getByRole("button", { name: "Check-in" }).click();
    await expect(page.getByText("Read 20 pages")).toBeVisible();
  });

  test("toggling a day persists through the network round trip", async ({ page }) => {
    await signUp(page);
    await gotoApp(page);
    await addHabitViaUi(page, "Read 20 pages");
    await page.getByRole("button", { name: "Check-in" }).click();

    await page.getByRole("button", { name: /Mark done today: Read 20 pages/ }).click();
    const undo = page.getByRole("button", { name: /Undo today: Read 20 pages/ });
    await expect(undo).toHaveAttribute("aria-pressed", "true");
    // Still done after a full reload proves it reached the database.
    await page.reload();
    await expect(undo).toHaveAttribute("aria-pressed", "true");
  });

  test("untoggling removes the completion", async ({ page }) => {
    await signUp(page);
    await gotoApp(page);
    await addHabitViaUi(page, "Read 20 pages");
    await page.getByRole("button", { name: "Check-in" }).click();

    await page.getByRole("button", { name: /Mark done today: Read 20 pages/ }).click();
    const undo = page.getByRole("button", { name: /Undo today: Read 20 pages/ });
    await expect(undo).toHaveAttribute("aria-pressed", "true");
    await undo.click();
    await expect(page.getByRole("button", { name: /Mark done today: Read 20 pages/ })).toBeVisible({ timeout: 15_000 });
  });

  test("no serious or critical axe violations on the working app", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "a11y scanned once per suite");
    await signUp(page);
    await gotoApp(page);
    await addHabitViaUi(page, "Read 20 pages");
    const { AxeBuilder } = await import("@axe-core/playwright");
    const results = await new AxeBuilder({ page }).analyze();
    const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    const summary = blocking.map((v) => `${v.id}(${v.impact}): ${v.nodes.length} node(s)`).join("\n");
    expect(blocking, summary).toEqual([]);
  });
});
