import { expect, type Page } from "@playwright/test";

/**
 * Shared helpers for specs driving the real backend. Each test signs up a
 * fresh account through the actual /api/auth/signup route handler — the
 * session cookie lands in the browser context and every later navigation is
 * signed in. Unique emails per call keep parallel workers isolated even
 * though they share one dev server (and one database).
 */

const PASSWORD = "e2e-password-123";

/**
 * Navigate and wait until the app is actually interactive: useAuth fires
 * /api/me from its first effect, so that response proves hydration finished
 * and React handlers are attached — WebKit in particular clicks faster than
 * some hydrations complete.
 */
export async function gotoApp(page: Page): Promise<void> {
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/me"), { timeout: 30_000 }).catch(() => undefined),
    page.goto("/"),
  ]);
}

export async function signUp(page: Page): Promise<string> {
  const email = `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.local`;
  const res = await page.request.post("/api/auth/signup", {
    data: { email, password: PASSWORD },
  });
  if (!res.ok()) throw new Error(`signup failed: ${res.status()} ${await res.text()}`);
  return email;
}

export async function signIn(page: Page, email: string): Promise<void> {
  const res = await page.request.post("/api/auth/signin", {
    data: { email, password: PASSWORD },
  });
  if (!res.ok()) throw new Error(`signin failed: ${res.status()}`);
}

export async function addHabitViaUi(page: Page, name: string, why?: string): Promise<void> {
  const nameField = page.locator("#habit-name");
  const manageLink = page.getByRole("button", { name: "Manage habits & settings" });

  // Works from either tab: the first-run prompt dismisses straight to Manage,
  // where the footer link is not rendered at all. Wait for one of the two to
  // exist before deciding which state we are in, so this cannot race the
  // initial load the way a bare isVisible() would.
  await nameField.or(manageLink).first().waitFor();
  if (!(await nameField.isVisible())) {
    await manageLink.click();
  }

  await nameField.fill(name);
  // Scoped by id: "Habit" also labels the section wrapper.
  await page.getByLabel("Days per week").selectOption("3");
  if (why !== undefined) await page.getByLabel(/Why does this matter/).fill(why);
  await page.getByRole("button", { name: "Add habit" }).click();
  await expect(page.getByText(name)).toBeVisible({ timeout: 15_000 });
}

/**
 * The Check-in tab in the header navigation.
 *
 * Scoped to the nav rather than matched by name alone: the Manage screen also
 * renders a "← Back to check-in" button, and `getByRole` name matching is a
 * case-insensitive substring, so an unscoped "Check-in" matches both and fails
 * Playwright's strict-mode check the moment a spec lands on the Manage tab.
 */
export function checkInTab(page: Page) {
  return page
    .getByRole("navigation", { name: "Sections" })
    .getByRole("button", { name: "Check-in", exact: true });
}

/**
 * The footer link to the Manage screen. It is only rendered when the current
 * tab is not already Manage, so it is a reliable way back from Check-in or
 * History (and it is the same control addHabitViaUi uses).
 */
export function manageTab(page: Page) {
  return page.getByRole("button", { name: "Manage habits & settings" });
}
