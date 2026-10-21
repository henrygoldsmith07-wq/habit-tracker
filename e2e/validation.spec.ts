import { expect, test } from "@playwright/test";
import { gotoApp, signUp } from "./helpers";

/**
 * API input hardening, driven through the real route handlers.
 *
 * Two rules are pinned here: a JSON `null` body is invalid input (400 with a
 * JSON error), never an HTML 500 from a thrown TypeError; and a check-in day
 * must be a real calendar day, not merely day-shaped text — "2026-13-40"
 * matches YYYY-MM-DD but is no one's Tuesday, and a stored non-day would
 * poison every week-bucketing derivation that reads it.
 */
test.describe("api input validation", () => {
  test("a null JSON body is a 400, not a 500", async ({ page }) => {
    await signUp(page);
    await gotoApp(page);

    for (const init of [
      { url: "/api/checkins", method: "PUT" },
      { url: "/api/habits", method: "POST" },
      { url: "/api/habits", method: "PATCH" },
    ] as const) {
      const res = await page.request.fetch(init.url, { method: init.method, data: "null" });
      expect(res.status(), `${init.method} ${init.url}`).toBe(400);
      expect(res.headers()["content-type"]).toContain("application/json");
    }
  });

  test("a non-calendar check-in day is rejected", async ({ page }) => {
    await signUp(page);
    await gotoApp(page);

    const res = await page.request.put("/api/checkins", {
      data: { habit_id: "h1", day: "2026-13-40", completed: true },
    });
    expect(res.status()).toBe(400);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toMatch(/day/i);
  });
});
