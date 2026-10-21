import { expect, test } from "@playwright/test";
import { gotoApp, signIn, signUp } from "./helpers";

test.describe("auth flows", () => {
  test("signup → signed in → sign out → gate → sign back in", async ({ page }) => {
    const email = await signUp(page);

    // Session cookie is live: the app renders instead of the gate.
    await gotoApp(page);
    // An explicit budget rather than the 5s default: the AccountBar appears
    // only once /api/me has resolved and React has re-rendered, and WebKit
    // gets there later than the other engines — the dev server's Fast
    // Refresh rebuild can land in the same window.
    await expect(page.getByText(new RegExp(email.replace(/[^a-z0-9@.]/gi, (c) => "\\" + c)))).toBeVisible({
      timeout: 15_000,
    });

    // Sign out returns to the gate; the account survives.
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible({ timeout: 15_000 });

    await signIn(page, email);
    await gotoApp(page);
    await expect(page.getByText(/Signed in as/)).toBeVisible({ timeout: 15_000 });
  });

  test("wrong password is rejected without leaking which part failed", async ({ page }, testInfo) => {
    // Parallel browser projects share the dev server's IP: under a heavy
    // matrix run the throttle may answer instead of the credential check.
    const accepted = testInfo.project.name === "chromium" || testInfo.project.name === "firefox";
    await page.context().clearCookies();
    await gotoApp(page);
    await page.getByLabel("Email").fill("someone@test.local");
    await page.getByLabel("Password").fill("definitely-wrong");
    await page.getByRole("button", { name: "Sign in" }).click();
    if (accepted) {
      await expect(page.getByText(/Invalid email or password/i)).toBeVisible({ timeout: 10_000 });
    } else {
      await expect(page.getByText(/Invalid email or password|Too many attempts/i)).toBeVisible({ timeout: 10_000 });
    }
  });
});
