import { expect, test, type Page } from "@playwright/test";
import { checkInTab, gotoApp, signUp } from "./helpers";

test.describe("offline replay", () => {
  test("a toggle made offline queues, then replays on reconnect without loss", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "network simulation runs once");
    await signUp(page);
    await gotoApp(page);
    // Seed one habit through the real Manage flow.
    await page.getByRole("button", { name: "Manage habits & settings" }).click();
    await page.locator("#habit-name").fill("Run");
    await page.getByRole("button", { name: "Add habit" }).click();
    // Exact: the manage form carries the hint "Your week runs from Sunday.",
    // and a loose match on "Run" would also hit that copy.
    await expect(page.getByText("Run", { exact: true })).toBeVisible({ timeout: 15_000 });

    await checkInTab(page).click();
    await page.context().setOffline(true);
    await page.getByRole("button", { name: /Mark done today: Run/ }).click();
    await expect(page.getByRole("status").filter({ hasText: /queued/i }).first()).toBeVisible();

    // Back online: the browser's own online event drains the queue.
    await page.context().setOffline(false);
    const undo = page.getByRole("button", { name: /Undo today: Run/ });
    await expect(undo).toHaveAttribute("aria-pressed", "true", { timeout: 15_000 });
    // The stale offline notice must clear once its situation resolves.
    await expect(page.getByRole("status").filter({ hasText: /queued/i })).toHaveCount(0);
  });

  test("a reason edited offline replays without loss", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "network simulation runs once");
    await signUp(page);
    await gotoApp(page);
    await page.getByRole("button", { name: "Manage habits & settings" }).click();
    await page.locator("#habit-name").fill("Read");
    await page.getByLabel(/Why does this matter/).fill("original reason");
    await page.getByRole("button", { name: "Add habit" }).click();
    await expect(page.getByText("Read", { exact: true })).toBeVisible({ timeout: 15_000 });

    // Rewrite the reason with no connection: the edit must queue, and the
    // replay must carry it — an earlier build dropped `why` on replay, so the
    // offline edit silently vanished the moment the queue drained.
    await page.context().setOffline(true);
    await page.getByRole("button", { name: "Edit" }).first().click();
    await page.getByLabel(/Why does this matter/).fill("edited while offline");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("status").filter({ hasText: /queued/i }).first()).toBeVisible();

    await page.context().setOffline(false);
    await expect(page.getByRole("status").filter({ hasText: /queued/i })).toHaveCount(0, { timeout: 15_000 });

    // A full reload proves the replayed value reached the database.
    await page.reload();
    await gotoApp(page);
    await page.getByRole("button", { name: "Manage habits & settings" }).click();
    await page.getByRole("button", { name: "Edit" }).first().click();
    await expect(page.getByLabel(/Why does this matter/)).toHaveValue("edited while offline");
  });
});

test.describe("multi-tab consistency", () => {
  function markDone(p: Page) {
    return p.getByRole("button", { name: /Mark done today: Read 20 pages/ });
  }

  test("a toggle in one tab appears in another via the change heartbeat", async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "multi-tab runs once");
    const context = await browser.newContext();
    const pageA = await context.newPage();

    // One account, two tabs: signup sets a context-wide session cookie.
    await signUp(pageA);
    await gotoApp(pageA);
    await pageA.getByRole("button", { name: "Manage habits & settings" }).click();
    await pageA.locator("#habit-name").fill("Read 20 pages");
    await pageA.getByRole("button", { name: "Add habit" }).click();
    await expect(pageA.getByText("Read 20 pages")).toBeVisible({ timeout: 15_000 });
    await checkInTab(pageA).click();

    const pageB = await context.newPage();
    await gotoApp(pageB);
    await expect(pageB.getByText("Read 20 pages")).toBeVisible({ timeout: 10_000 });

    // Toggle in tab A…
    await markDone(pageA).click();
    await expect(pageA.getByRole("button", { name: /Undo today: Read 20 pages/ })).toHaveAttribute("aria-pressed", "true");

    // …tab B hears the storage heartbeat and re-syncs without any reload.
    const undoB = pageB.getByRole("button", { name: /Undo today: Read 20 pages/ });
    await expect(undoB).toBeVisible({ timeout: 10_000 });
    await expect(undoB).toHaveAttribute("aria-pressed", "true");
    await context.close();
  });
});
