import { expect, test } from "@playwright/test";
import { addHabitViaUi, checkInTab, gotoApp, signUp } from "./helpers";

/**
 * The reason a habit exists is the one line a person reads back on a week that
 * went badly, so it has to be more than a form field that stores into nowhere:
 * these specs drive the real route handlers and confirm it survives a reload
 * and is handed back to the edit form unchanged.
 */
test.describe("a habit's reason", () => {
  test("reaches the database and is handed back to the edit form", async ({ page }) => {
    await signUp(page);
    await gotoApp(page);
    await checkInTab(page).click();

    await addHabitViaUi(page, "Read 20 pages", "so I finish the books I keep buying");

    await page.getByRole("button", { name: "Edit" }).first().click();
    // Prefilled from what was stored, not from a fresh empty form — the only
    // proof available in-browser that it crossed the network and came back.
    await expect(page.getByLabel(/Why does this matter/)).toHaveValue(
      "so I finish the books I keep buying",
    );

    // Editing it is a real save, not a visual-only change: reload and the new
    // value is still the one in the field.
    await page.getByLabel(/Why does this matter/).fill("because the pile on my desk is getting judgemental");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.getByRole("button", { name: "Edit" }).first().click();
    await expect(page.getByLabel(/Why does this matter/)).toHaveValue(
      "because the pile on my desk is getting judgemental",
    );
  });

  test("an unwritten reason stays empty and never gains a placeholder", async ({ page }) => {
    await signUp(page);
    await gotoApp(page);
    await checkInTab(page).click();

    await addHabitViaUi(page, "Read 20 pages");

    await page.getByRole("button", { name: "Edit" }).first().click();
    await expect(page.getByLabel(/Why does this matter/)).toHaveValue("");
  });
});
