import { expect, test } from "@playwright/test";
import { addHabitViaUi, checkInTab, gotoApp, signUp, manageTab } from "./helpers";

/**
 * Habit reordering: `sort_order` was in the schema from the first migration but
 * nothing ever set it beyond "order added", so the Check-in tab could not be
 * arranged by what matters. These specs drive the real reorder route and prove
 * the order survives a reload (the only proof it reached the database rather
 * than component state) and shows up where it matters — the Check-in list.
 */

/** The habit names in the order their today-toggle buttons appear on Check-in. */
async function checkInOrder(page: import("@playwright/test").Page): Promise<string[]> {
  const labels = await page
    .getByRole("button", { name: /^(Mark done|Undo) today:/ })
    .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label") ?? ""));
  return labels.map((label) => label.replace(/^(Mark done|Undo) today: /, ""));
}

const READ = "Read 20 pages";
const WALK = "Walk 15 minutes";

test.describe("habit ordering", () => {
  test("moves a habit up and the order survives a reload", async ({ page }) => {
    await signUp(page);
    await gotoApp(page);
    // Added in this order, so the Check-in list starts Read, then Walk.
    await addHabitViaUi(page, READ);
    await addHabitViaUi(page, WALK);

    await checkInTab(page).click();
    expect(await checkInOrder(page)).toEqual([READ, WALK]);

    // Reorder on Manage: push Walk above Read.
    await manageTab(page).click();
    await page.getByRole("button", { name: `Move ${WALK} up` }).click();

    await checkInTab(page).click();
    expect(await checkInOrder(page)).toEqual([WALK, READ]);

    // A full reload proves the new order is persisted, not just moved in state.
    await page.reload();
    await gotoApp(page);
    await checkInTab(page).click();
    expect(await checkInOrder(page)).toEqual([WALK, READ]);
  });

  test("the ends of the list cannot be moved past their bounds", async ({ page }) => {
    await signUp(page);
    await gotoApp(page);
    await addHabitViaUi(page, READ);

    // A single habit cannot move up or down; both controls are disabled rather
    // than silently no-oping.
    await expect(page.getByRole("button", { name: `Move ${READ} up` })).toBeDisabled();
    await expect(page.getByRole("button", { name: `Move ${READ} down` })).toBeDisabled();
  });
});
