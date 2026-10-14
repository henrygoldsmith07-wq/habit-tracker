import { expect, test, type Page } from "@playwright/test";
import { addHabitViaUi, checkInTab, gotoApp, signUp } from "./helpers";

/**
 * The first-few-weeks primer: it teaches the weekly model during the window
 * before the resilience ledger (which needs four completed weeks) takes over.
 * These specs confirm it appears for a new habit, dismisses for good, and —
 * importantly — yields to the real ledger once there is enough history, rather
 * than explaining the model forever.
 */

const REGION = "Habit counts weeks, not days";

function primer(page: Page) {
  return page.getByRole("region", { name: REGION });
}

test.describe("the first-few-weeks primer", () => {
  test("teaches the model for a new habit and dismisses for good", async ({ page }) => {
    await signUp(page);
    await gotoApp(page);
    await addHabitViaUi(page, "Read 20 pages");
    await checkInTab(page).click();

    const card = primer(page);
    await expect(card).toBeVisible();
    await expect(card.getByText(/counts weeks, not days/i).first()).toBeVisible();
    await expect(card.getByText(/A weekly target is a weekly target/i)).toBeVisible();

    await card.getByRole("button", { name: "Got it" }).click();
    await expect(primer(page)).toBeHidden();
    // Gone for good, not just unmounted until the next render.
    await page.reload();
    await gotoApp(page);
    await checkInTab(page).click();
    await expect(primer(page)).toBeHidden();
  });

  test("yields to the resilience ledger once there is enough history", async ({ page }) => {
    await signUp(page);
    await gotoApp(page);
    // Six weeks of existence puts the ledger over its four-week threshold, so
    // the real ledger should be shown and the primer should not redundantly
    // explain the model on top of it.
    await page.request.post("/api/habits/import", {
      data: {
        habits: [
          {
            id: `mature-${Date.now()}`,
            name: "Read 20 pages",
            target_per_week: 3,
            colour: "#6366f1",
            sort_order: 0,
            archived: false,
            why: "",
            created_at: `${new Date(Date.now() - 6 * 7 * 86_400_000).toISOString().slice(0, 10)}T09:00:00Z`,
            targets: [],
            pauses: [],
          },
        ],
        checkins: [],
      },
    });
    await page.reload();
    await gotoApp(page);
    await checkInTab(page).click();

    await expect(page.getByRole("region", { name: "Consistency that survives real life" })).toBeVisible();
    await expect(primer(page)).toBeHidden();
  });
});
