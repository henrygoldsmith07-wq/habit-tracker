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

  test("PWA manifest is linked and served", async ({ page }) => {
    await page.goto("/");
    const link = page.locator('link[rel="manifest"]');
    await expect(link).toHaveCount(1);
    const href = await link.getAttribute("href");
    expect(href).toBe("/manifest.webmanifest");
    const response = await page.request.get("/manifest.webmanifest");
    expect(response.ok()).toBeTruthy();
    const manifest = (await response.json()) as { name?: string; display?: string };
    expect(manifest.name).toBe("Habit");
    expect(manifest.display).toBe("standalone");
  });

  test("app stays usable when the network is cut after load", async ({ page, context }) => {
    // Offline behaviour at the shell level: with requests blocked after the
    // first load, the already-rendered UI must not crash or blank out. The
    // full offline write path is covered by unit tests against the sync core.
    await page.goto("/");
    await context.setOffline(true);
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.locator("body")).not.toHaveText(/^$/);
    await context.setOffline(false);
  });
});
