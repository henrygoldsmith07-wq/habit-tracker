import { expect, test, type Page } from "@playwright/test";
import { addHabitViaUi, checkInTab, gotoApp, settleAnimations, signUp } from "./helpers";

/**
 * The week in review closes the week that just ended. Seeding it end-to-end
 * needs a habit that genuinely *existed* last week — the ledger deliberately
 * refuses to show a week a habit did not live through — so these specs import a
 * backdated history through the real /api/habits/import route (which persists
 * created_at and target history) rather than adding a habit created today.
 *
 * Dates are computed from the same host clock the browser runs on: the config
 * pins no timezone, so the review's client-side "today" and this arithmetic
 * agree on which week is "last week".
 */

const pad = (n: number): string => String(n).padStart(2, "0");
const iso = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** The Sunday-start week that ended most recently, as ISO labels. */
function lastWeek(): { start: string; days: string[]; createdBefore: string } {
  const now = new Date();
  const thisWeekStart = new Date(now);
  thisWeekStart.setDate(now.getDate() - now.getDay()); // back to Sunday
  const start = new Date(thisWeekStart);
  start.setDate(thisWeekStart.getDate() - 7);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return iso(d);
  });
  const created = new Date(start);
  created.setDate(start.getDate() - 28); // four weeks before, so it plainly lived last week
  return { start: iso(start), days, createdBefore: iso(created) };
}

const MET = "Read 20 pages";
const EMPTY = "Piano practice";
const WHY = "so the recital piece stops haunting me";

/** Imports one met habit and one empty habit (carrying a reason) for last week. */
async function seedLastWeek(page: Page): Promise<void> {
  const { createdBefore, days } = lastWeek();
  const metId = `rev-met-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const emptyId = `rev-empty-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const res = await page.request.post("/api/habits/import", {
    data: {
      habits: [
        {
          id: metId,
          name: MET,
          target_per_week: 3,
          colour: "#6366f1",
          sort_order: 0,
          archived: false,
          why: "",
          created_at: `${createdBefore}T09:00:00Z`,
          targets: [],
          pauses: [],
        },
        {
          id: emptyId,
          name: EMPTY,
          target_per_week: 3,
          colour: "#0ea5e9",
          sort_order: 1,
          archived: false,
          why: WHY,
          created_at: `${createdBefore}T09:00:00Z`,
          targets: [],
          pauses: [],
        },
      ],
      checkins: [
        { habit_id: metId, day: days[0]!, completed: true },
        { habit_id: metId, day: days[1]!, completed: true },
        { habit_id: metId, day: days[2]!, completed: true },
      ],
    },
  });
  expect(res.ok(), `import failed: ${res.status()} ${await res.text()}`).toBe(true);
}

function reviewRegion(page: Page) {
  return page.getByRole("region", { name: "How last week closed" });
}

test.describe("the week in review", () => {
  test("closes last week honestly and dismisses for the rest of it", async ({ page }) => {
    await signUp(page);
    await gotoApp(page);
    await seedLastWeek(page);
    await page.reload();
    await gotoApp(page);

    const review = reviewRegion(page);
    await expect(review).toBeVisible({ timeout: 15_000 });

    // The honest per-habit read, in the history table's own words.
    await expect(review.getByText(MET)).toBeVisible();
    await expect(review.getByText("3/3 · met target")).toBeVisible();
    await expect(review.getByText(EMPTY)).toBeVisible();
    await expect(review.getByText("0/3 · empty week")).toBeVisible();
    // The reason a habit that went quiet should read back on the bad week.
    await expect(review.getByText(`Why: ${WHY}`)).toBeVisible();
    // The tally chips (met target / went empty) state the week at a glance.
    const tally = review.getByRole("list", { name: "Week summary" });
    await expect(tally.getByText("met target")).toBeVisible();
    await expect(tally.getByText("went empty")).toBeVisible();

    // Nothing here criticises: the empty habit is presented as information,
    // and the panel reassures that the week is closed and nothing carries over.
    await expect(review.getByText(/None of this carries into this week/i)).toBeVisible();

    // Dismiss removes it for the rest of this week — including after a reload,
    // because the dismissal is remembered (not just locally unmounted).
    await review.getByRole("button", { name: "Dismiss the week in review" }).click();
    await expect(reviewRegion(page)).toBeHidden();
    await page.reload();
    await gotoApp(page);
    await expect(reviewRegion(page)).toBeHidden();
  });

  test("links through to the History tab", async ({ page }) => {
    await signUp(page);
    await gotoApp(page);
    await seedLastWeek(page);
    await page.reload();
    await gotoApp(page);

    const review = reviewRegion(page);
    await expect(review).toBeVisible({ timeout: 15_000 });
    await review.getByRole("button", { name: "See it in History" }).click();
    // The History tab opens, where the week can be corrected in full.
    await expect(page.getByText(/History keeps the long-term target visible/i)).toBeVisible();
  });

  test("never appears for a habit added today, which did not exist last week", async ({ page }) => {
    await signUp(page);
    await gotoApp(page);
    await addHabitViaUi(page, MET);
    await checkInTab(page).click();
    await expect(page.getByText(MET)).toBeVisible();
    // The ledger will not fabricate a week the habit was not alive for, so the
    // review has nothing to show and stays gone.
    await expect(reviewRegion(page)).toBeHidden();
  });

  test("has no serious or critical axe violations", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "a11y scanned once per suite");
    await signUp(page);
    await gotoApp(page);
    await seedLastWeek(page);
    await page.reload();
    await gotoApp(page);
    await expect(reviewRegion(page)).toBeVisible({ timeout: 15_000 });
    // The panel fades in; axe blends ancestor opacity into its colour maths,
    // so scan the settled state rather than a frame mid-fade.
    await settleAnimations(page);

    const { AxeBuilder } = await import("@axe-core/playwright");
    const results = await new AxeBuilder({ page }).analyze();
    const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    const summary = blocking.map((v) => `${v.id}(${v.impact}): ${v.nodes.length} node(s)`).join("\n");
    expect(blocking, summary).toEqual([]);
  });
});
