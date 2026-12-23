import { expect, test } from "@playwright/test";
import { addHabitViaUi, checkInTab, gotoApp, settleAnimations, signUp } from "./helpers";

test.describe("authenticated Check-in tab", () => {
  test("signing up lands on the app and lists a habit end to end", async ({ page }) => {
    await signUp(page);
    await gotoApp(page);
    await expect(page.getByText(/Signed in as/)).toBeVisible();
    // exact, because the first-run card below also has "Habit" in its heading
    // and a substring match would resolve to two elements.
    await expect(page.getByRole("heading", { name: "Habit", exact: true })).toBeVisible();

    // A new account is told what makes this different before it is asked to
    // do anything, and the prompt leads straight to the add form.
    const prompt = page.getByRole("region", { name: "Habit counts weeks, not days" });
    await expect(prompt).toBeVisible();
    await expect(prompt.getByText(/A missed day is not a failure/i)).toBeVisible();
    await prompt.getByRole("button", { name: "Add my first habit" }).click();

    // The prompt dismisses itself — it is not a gate in front of the app.
    await expect(prompt).toBeHidden({ timeout: 15_000 });

    await addHabitViaUi(page, "Read 20 pages");

    await checkInTab(page).click();
    await expect(page.getByText("Read 20 pages")).toBeVisible();
  });

  test("toggling a day persists through the network round trip", async ({ page }) => {
    await signUp(page);
    await gotoApp(page);
    await addHabitViaUi(page, "Read 20 pages");
    await checkInTab(page).click();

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
    await checkInTab(page).click();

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
    await settleAnimations(page);
    const { AxeBuilder } = await import("@axe-core/playwright");
    const results = await new AxeBuilder({ page }).analyze();
    const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    const summary = blocking.map((v) => `${v.id}(${v.impact}): ${v.nodes.length} node(s)`).join("\n");
    expect(blocking, summary).toEqual([]);
  });

  test("no serious or critical axe violations with the primer and reorder controls", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "a11y scanned once per suite");
    await signUp(page);
    await gotoApp(page);
    // Two active habits so the Manage list shows its reorder controls; the
    // Check-in tab will show the early-weeks primer over them.
    await addHabitViaUi(page, "Read 20 pages");
    await addHabitViaUi(page, "Walk 15 minutes");
    await settleAnimations(page);
    const { AxeBuilder } = await import("@axe-core/playwright");
    const results = await new AxeBuilder({ page }).analyze();
    const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    const summary = blocking.map((v) => `${v.id}(${v.impact}): ${v.nodes.length} node(s)`).join("\n");
    expect(blocking, summary).toEqual([]);
  });

  test("no serious or critical axe violations with the weekly focus on", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "a11y scanned once per suite");
    await signUp(page);
    await gotoApp(page);
    await addHabitViaUi(page, "Read 20 pages");
    // Opt in from localStorage directly (the settings toggle lives on the
    // Manage tab, not here) and land back on Check-in with the planner shown.
    await page.evaluate(() => localStorage.setItem("habit-tracker-weekly-focus", "1"));
    await page.reload();
    await gotoApp(page);
    await checkInTab(page).click();
    await expect(page.getByRole("region", { name: "This week's shape" })).toBeVisible();
    await settleAnimations(page);
    const { AxeBuilder } = await import("@axe-core/playwright");
    const results = await new AxeBuilder({ page }).analyze();
    const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    const summary = blocking.map((v) => `${v.id}(${v.impact}): ${v.nodes.length} node(s)`).join("\n");
    expect(blocking, summary).toEqual([]);
  });

  test("destructive controls keep AA contrast while hovered", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "a11y scanned once per suite");
    await signUp(page);
    await gotoApp(page);
    await addHabitViaUi(page, "Read 20 pages");
    // Hover is a real state: dimming the whole control with opacity drops the
    // label below AA even though the resting colours pass.
    await page.getByRole("button", { name: "Delete account" }).hover();
    await settleAnimations(page);
    const { AxeBuilder } = await import("@axe-core/playwright");
    const results = await new AxeBuilder({ page }).analyze();
    const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    const summary = blocking.map((v) => `${v.id}(${v.impact}): ${v.nodes.length} node(s)`).join("\n");
    expect(blocking, summary).toEqual([]);
  });
});
