import { expect, type Page } from "@playwright/test";

/**
 * Shared helpers for specs driving the real backend. Each test registers a
 * fresh account through the real /api/register handler and then signs it in
 * through the real Auth.js credentials callback — the session cookie lands in
 * the browser context and every later navigation is signed in. Unique emails
 * per call keep parallel workers isolated even though they share one dev
 * server (and one database).
 *
 * The sign-in below is deliberately the same request the browser makes:
 * Auth.js requires a CSRF token minted by /api/auth/csrf and posted back as
 * form data alongside the cookie it sets. Short-circuiting that would test a
 * path no real user takes.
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
  const res = await page.request.post("/api/register", {
    data: { email, password: PASSWORD },
  });
  if (!res.ok()) throw new Error(`signup failed: ${res.status()} ${await res.text()}`);
  // Registration no longer mints a session — the app signs in straight after.
  await signIn(page, email);
  return email;
}

export async function signIn(page: Page, email: string): Promise<void> {
  const csrfRes = await page.request.get("/api/auth/csrf");
  if (!csrfRes.ok()) throw new Error(`csrf fetch failed: ${csrfRes.status()}`);
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };

  const res = await page.request.post("/api/auth/callback/credentials", {
    form: { csrfToken, email, password: PASSWORD, callbackUrl: "/", json: "true" },
  });
  if (!res.ok()) throw new Error(`signin failed: ${res.status()}`);
  // Auth.js answers a rejected credential with 200 + an ?error= redirect URL
  // rather than a non-2xx, so the status alone would not catch a bad login.
  const body = await res.text();
  if (body.includes("error=")) throw new Error(`signin rejected for ${email}: ${body}`);
}

export async function addHabitViaUi(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "Manage" }).click();
  await page.locator("#habit-name").fill(name);
  // Scoped by id: "Habit" also labels the section wrapper.
  await page.getByLabel("Days per week").selectOption("3");
  await page.getByRole("button", { name: "Add habit" }).click();
  await expect(page.getByText(name)).toBeVisible({ timeout: 15_000 });
}
