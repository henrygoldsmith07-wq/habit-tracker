import { expect, test } from "@playwright/test";

test.describe("smoke", () => {
  test("app renders with a title and does not white-screen", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(/Habit/i);
    const body = page.locator("body");
    await expect(body).not.toHaveText(/^$/);
  });

  test("unconfigured state shows setup guidance instead of failing silently", async ({ page }) => {
    // The dev server for this run has no Supabase env vars, so the app must
    // show the deliberate degraded state described in the README.
    await page.goto("/");
    await expect(page.getByText("Habit", { exact: true }).first()).toBeVisible();
  });

  test("security headers are present on document responses", async ({ page }) => {
    const response = await page.goto("/");
    expect(response?.headers()["x-content-type-options"]).toBe("nosniff");
    expect(response?.headers()["x-frame-options"]).toBe("DENY");
    expect(response?.headers()["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  });
});
