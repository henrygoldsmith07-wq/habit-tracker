import { expect, test } from "@playwright/test";
import { addHabitViaUi, checkInTab, gotoApp, signUp } from "./helpers";

/** Today as the local calendar label the app keys everything by. */
function todayISO(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * Correcting history was write-only for a long time: the API accepted any day
 * and the client held every row, but nothing in the UI could reach a day
 * before the current week. These specs pin the affordance that closed it, and
 * drive it through the real route handlers rather than a stubbed store.
 */
test.describe("correcting history", () => {
  test("a week can be corrected from the History table and it persists", async ({ page }) => {
    await signUp(page);
    await gotoApp(page);
    await addHabitViaUi(page, "Read 20 pages");
    await checkInTab(page).click();

    await checkInTab(page).waitFor();
    const historyTab = page
      .getByRole("navigation", { name: "Sections" })
      .getByRole("button", { name: "History", exact: true });
    await historyTab.click();
    // The week cell is the control. A habit created today has lived through
    // exactly one week, so its own column is the last one.
    const weekCell = page.getByRole("button", { name: /Correct the week of .* for Read 20 pages: 0 of 3/ });
    await expect(weekCell.first()).toBeVisible();
    await weekCell.last().click();

    const days = page.getByRole("group", { name: /Correct days in the week of .* for Read 20 pages/ });
    await expect(days).toBeVisible();

    // Seven days are shown, but only the ones that have actually happened can
    // be touched — a habit created today cannot have a check-in on Monday.
    await expect(days.getByRole("button")).toHaveCount(7);
    await expect(days.locator("button[disabled]").first()).toBeDisabled();

    const today = todayISO();
    const add = days.getByRole("button", { name: new RegExp(`Add check-in for \\w+ ${today}$`) });
    await expect(add).toBeEnabled();
    await add.click();

    // The cell re-reads as 1 of 3, and the write survives a full reload, which
    // is the only proof it reached the database rather than component state.
    const corrected = page.getByRole("button", { name: /Correct the week of .* for Read 20 pages: 1 of 3/ });
    await expect(corrected.first()).toBeVisible();

    // The active tab is component state, so a reload lands back on Check-in:
    // walk back to History before reading the table again.
    await page.reload();
    await historyTab.click();
    await expect(
      page.getByRole("button", { name: /Correct the week of .* for Read 20 pages: 1 of 3/ }).first(),
    ).toBeVisible();

    // And the Check-in tab agrees, so the two views can never disagree.
    await checkInTab(page).click();
    await expect(page.getByRole("button", { name: /Undo today: Read 20 pages/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("un-checking a day from History removes the completion", async ({ page }) => {
    await signUp(page);
    await gotoApp(page);
    await addHabitViaUi(page, "Read 20 pages");
    await checkInTab(page).click();
    await page.getByRole("button", { name: /Mark done today: Read 20 pages/ }).click();

    const historyTab = page
      .getByRole("navigation", { name: "Sections" })
      .getByRole("button", { name: "History", exact: true });
    await historyTab.click();
    await page.getByRole("button", { name: /Correct the week of .* for Read 20 pages: 1 of 3/ }).last().click();

    const days = page.getByRole("group", { name: /Correct days in the week of .* for Read 20 pages/ });
    const today = todayISO();
    await days.getByRole("button", { name: new RegExp(`Remove check-in for \\w+ ${today}$`) }).click();

    await expect(
      page.getByRole("button", { name: /Correct the week of .* for Read 20 pages: 0 of 3/ }).first(),
    ).toBeVisible();
    await checkInTab(page).click();
    await expect(page.getByRole("button", { name: /Mark done today: Read 20 pages/ })).toBeVisible();
  });
});
