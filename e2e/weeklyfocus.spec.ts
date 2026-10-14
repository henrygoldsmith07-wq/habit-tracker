import { expect, test, type Page } from "@playwright/test";
import { addHabitViaUi, checkInTab, manageTab, gotoApp, signUp } from "./helpers";

/**
 * Plan the week is opt-in and forward-looking — the app's one exception to
 * being purely retrospective. These specs prove the promised rules hold in the
 * real browser: default off, toggling on shows the planner, picks are editable
 * and survive a reload, and critically that nothing in the plan is *evaluated*
 * — it is a sketch on the device, never a judgement about the actual log.
 */

const READ = "Read 20 pages";

function focusRegion(page: Page) {
  return page.getByRole("region", { name: "This week's shape" });
}

test.describe("plan the week", () => {
  test("is off by default and toggling on shows a plannable week", async ({ page }) => {
    await signUp(page);
    await gotoApp(page);
    await addHabitViaUi(page, READ);
    await checkInTab(page).click();
    await expect(page.getByText(READ)).toBeVisible();
    // Opt-in, default off: the planner is absent until the person asks for it.
    await expect(focusRegion(page)).toBeHidden();

    await manageTab(page).click();
    // The toggle input is screen-reader-only (its visual span handles pointer
    // events), so the check is forced — the same pattern the existing settings
    // toggles share.
    await page.getByRole("checkbox", { name: "Enable weekly focus planning" }).check({ force: true });
    await checkInTab(page).click();

    const focus = focusRegion(page);
    await expect(focus).toBeVisible();
    await expect(focus.getByText(/If everything goes well/)).toBeVisible();
    await expect(focus.getByRole("group", { name: `Plan days for ${READ}` })).toBeVisible();
  });

  test("picks are editable, survive a reload, and are never scored against", async ({ page }) => {
    await signUp(page);
    await gotoApp(page);
    await addHabitViaUi(page, READ);

    // addHabitViaUi leaves us on the Manage tab (where the footer link is not
    // rendered), so go back to Check-in before returning via the footer link.
    await checkInTab(page).click();
    await manageTab(page).click();
    await page.getByRole("checkbox", { name: "Enable weekly focus planning" }).check({ force: true });
    await checkInTab(page).click();

    const group = focusRegion(page).getByRole("group", { name: `Plan days for ${READ}` });
    // Pick the first enabled (not already-passed) day and verify it sticks.
    const days = group.getByRole("button");
    const count = await days.count();
    expect(count).toBeGreaterThan(0);
    // The last day of this week is never in the past, so it is always enabled.
    const lastDay = days.nth(count - 1);
    await lastDay.click();
    await expect(lastDay).toHaveAttribute("aria-pressed", "true");

    // Survives a reload: the plan is persisted on the device, not held in state.
    await page.reload();
    await gotoApp(page);
    await checkInTab(page).click();
    await expect(focusRegion(page).getByRole("group", { name: `Plan days for ${READ}` }).getByRole("button").nth(count - 1)).toHaveAttribute("aria-pressed", "true");

    // Unpicking works symmetrically — a sketch, never a commitment.
    await focusRegion(page).getByRole("group", { name: `Plan days for ${READ}` }).getByRole("button").nth(count - 1).click();
    await expect(focusRegion(page).getByRole("group", { name: `Plan days for ${READ}` }).getByRole("button").nth(count - 1)).toHaveAttribute("aria-pressed", "false");

    // The plan is never evaluated: the weekly numbers read from the actual
    // log, and nothing says "missed your plan".
    await expect(page.getByText(/missed your plan/i)).toHaveCount(0);
  });
});
