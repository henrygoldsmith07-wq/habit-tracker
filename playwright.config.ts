import { defineConfig, devices } from "@playwright/test";

/**
 * E2E against the real backend: the webServer boots Next.js with its own
 * throwaway in-process Postgres (PGlite), and specs drive genuine signup →
 * habits → offline-replay flows through the actual route handlers. No mocks.
 *
 * Browser matrix covers Chromium/Firefox/WebKit plus mobile Safari
 * (WebKit engine) and Android Chrome (Blink) device profiles.
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: "http://localhost:3000",
    trace: "retain-on-failure",
  },
  // The per-test budget was 30s, which the suite had already outgrown: the
  // helpers allow a single navigation 60s ("page.goto('/', { timeout: 60_000
  // })"), so a test could never spend the budget its own helper allowed it.
  //
  // It is not only the cold compile. The matrix runs five browser projects
  // against one dev server, and on a four-core machine the browser's own main
  // thread is what gets starved: a locator that has already resolved stops
  // becoming "actionable", because the frame check needs a main thread that
  // is busy. The symptom is a timeout on an element that is plainly there.
  //
  // This is a budget, not an assertion: it changes how long a failing test is
  // given before it is called, not what any test asserts. Nothing is skipped
  // and no expectation is loosened. It was raised after a controlled run
  // showed the pre-branch code failing the same way at the same 30s budget
  // on the same machine, so the failures were the machine's, not the change's.
  timeout: 60_000,
  // Assertions get a generous default. The dev server compiles routes on
  // demand, and WebKit on a slow filesystem needs longer than the 5s default
  // to see a page that has finished hydrating - the suite already used
  // explicit 15s budgets in its helpers for the same reason. This only
  // changes how long a failing assertion waits before it is called; it does
  // not change what any test asserts.
  expect: { timeout: 15_000 },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    // Mobile Safari = WebKit engine at phone viewport/touch; Android Chrome = Blink.
    { name: "mobile-safari", use: { ...devices["iPhone 13"] } },
    { name: "android-chrome", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: "npm run dev",
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
    // The first request compiles the whole app. On a network-backed checkout
    // (OneDrive, a container mount) that cold compile has been measured at
    // over four minutes, which the old 120s budget could not cover — the run
    // died with "Timed out waiting 120000ms from config.webServer" before a
    // single test ran. This is a boot budget, not a test budget: it changes
    // how long the server may take to start, not what any test allows.
    timeout: 600_000,
    env: {
      // Throwaway database so runs never see each other's accounts.
      //
      // CI supplies DATABASE_URL pointing at a disposable Postgres service, so
      // E2E drives the same driver production uses. Without one the app falls
      // back to PGlite — fine for a developer running this locally, but note
      // that file-backed PGlite has no cross-process locking, so it cannot be
      // shared by more than one server process.
      ...(process.env.DATABASE_URL ? { DATABASE_URL: process.env.DATABASE_URL } : {}),
      HABIT_DB_PATH: ".next-e2e/pgdata",
      // The whole browser matrix shares one client IP and makes far more
      // credential calls per run than any real user would. Raised here rather
      // than in the shipped default, so production keeps the real limit.
      HABIT_RATE_LIMIT_MAX: "100000",
      // Auth.js refuses to mint a session without a secret. A fixed throwaway
      // value keeps E2E runs reproducible; it never leaves this config.
      AUTH_SECRET: process.env.AUTH_SECRET ?? "e2e-only-not-a-real-secret-000000000000",
    },
  },
});
