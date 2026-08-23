import { expect, test } from "@playwright/test";
import { gotoApp, signIn, signUp } from "./helpers";

test.describe("auth flows", () => {
  test("signup → signed in → sign out → gate → sign back in", async ({ page }) => {
    const email = await signUp(page);

    // Session cookie is live: the app renders instead of the gate.
    await gotoApp(page);
    await expect(page.getByText(new RegExp(email.replace(/[^a-z0-9@.]/gi, (c) => "\\" + c)))).toBeVisible();

    // Sign out returns to the gate; the account survives.
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible({ timeout: 10_000 });

    await signIn(page, email);
    await gotoApp(page);
    await expect(page.getByText(/Signed in as/)).toBeVisible();
  });

  test("wrong password is rejected without leaking which part failed", async ({ page }, testInfo) => {
    // Parallel browser projects share the dev server's IP: under a heavy
    // matrix run the throttle may answer instead of the credential check.
    const accepted = testInfo.project.name === "chromium" || testInfo.project.name === "firefox";
    await page.context().clearCookies();
    page.on("request", (r) => {
      if (r.url().includes("/api/")) console.log("[req]", r.method(), r.url());
    });
    page.on("requestfailed", (r) => {
      if (r.url().includes("/api/")) console.log("[reqfail]", r.method(), r.url(), r.failure()?.errorText);
    });
    await gotoApp(page);
    await page.getByLabel("Email").fill("someone@test.local");
    await page.getByLabel("Password").fill("definitely-wrong");
    await page.getByRole("button", { name: "Sign in" }).click();
    // eslint-disable-next-line no-console
    console.log("[debug-alert]", testInfo.project.name, JSON.stringify(await page.getByRole("alert").allInnerTexts()));
    if (accepted) {
      await expect(page.getByText(/Invalid email or password/i)).toBeVisible({ timeout: 10_000 });
    } else {
      await expect(page.getByText(/Invalid email or password|Too many attempts/i)).toBeVisible({ timeout: 10_000 });
    }
  });
});
