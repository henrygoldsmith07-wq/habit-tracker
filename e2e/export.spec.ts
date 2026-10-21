import { expect, test } from "@playwright/test";
import { addHabitViaUi, checkInTab, manageTab, gotoApp, signUp } from "./helpers";
import * as fs from "node:fs";

/**
 * The CSV export is the analysis counterpart to the JSON restore bundle: one
 * row per check-in, opening in any spreadsheet. This proves the button
 * downloads a real file with the header and the logged habit in it — not just
 * that the button renders.
 */
test.describe("csv export", () => {
  test("downloads a check-in log that names the habit", async ({ page }) => {
    await signUp(page);
    await gotoApp(page);
    await addHabitViaUi(page, "Read 20 pages");
    await checkInTab(page).click();
    await page.getByRole("button", { name: /Mark done today: Read 20 pages/ }).click();
    await expect(page.getByRole("button", { name: /Undo today: Read 20 pages/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await manageTab(page).click();
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export CSV" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^habit-checkins-\d{4}-\d{2}-\d{2}\.csv$/);

    const path = await download.path();
    const body = fs.readFileSync(path!, "utf8");
    const lines = body.trim().split("\n");
    expect(lines[0]).toBe("habit_name,day,completed,value,note");
    // The habit just checked off appears with today's completion.
    expect(lines.some((l) => l.startsWith("Read 20 pages,") && l.includes(",true,"))).toBe(true);
  });
});
