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
  timeout: 30_000,
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: "http://localhost:3000",
    trace: "retain-on-failure",
  },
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
    timeout: 120_000,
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
