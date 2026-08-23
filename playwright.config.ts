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
      // Throwaway PGlite directory so runs never see each other's accounts.
      // No DATABASE_URL here on purpose: E2E must never touch a real database.
      HABIT_DB_PATH: ".next-e2e/pgdata",
    },
  },
});
