import { expect, test } from "@playwright/test";

/**
 * The Content-Security-Policy is enforcing, not report-only.
 *
 * This used to be a report-only policy, which enforced nothing. The policy
 * now carries a per-request nonce (see `src/proxy.ts`), so the interesting
 * failure mode is not "the header is missing" but "the header is present and
 * the app no longer works" — a nonce that is not attached to Next's bootstrap
 * scripts blocks them, and the page white-screens.
 *
 * So these tests assert both halves: the policy is the strict one we intend,
 * and the app still runs under it with nothing blocked.
 */
test.describe("content security policy", () => {
  test("an enforcing policy with a per-request nonce is served", async ({ page }) => {
    const response = await page.goto("/");
    const headers = response?.headers() ?? {};

    const policy = headers["content-security-policy"];
    expect(policy, "documents must carry an enforcing CSP").toBeTruthy();
    // A report-only header enforces nothing, so it must not be the only one.
    expect(headers["content-security-policy-report-only"], "the report-only policy is retired").toBeFalsy();

    // The directives that actually protect against injection.
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("base-uri 'self'");
    expect(policy).toContain("form-action 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("default-src 'self'");
    // Scripts are the directive that matters: a nonce, not a blanket
    // 'unsafe-inline' that would allow any injected script to run.
    expect(policy).toMatch(/script-src [^;]*'nonce-[^']+'/);
    expect(policy).not.toContain("script-src 'self' 'unsafe-inline'");
  });

  test("the nonce differs between requests", async ({ page, context }) => {
    const first = await page.goto("/");
    const firstNonce = first?.headers()["content-security-policy"]?.match(/'nonce-([^']+)'/)?.[1];
    const second = await context.request.get("/");
    const secondNonce = second.headers()["content-security-policy"]?.match(/'nonce-([^']+)'/)?.[1];

    expect(firstNonce, "a nonce must be present").toBeTruthy();
    expect(secondNonce).toBeTruthy();
    // A reused nonce is a reused secret: it would let an injected script from
    // one response run on the next.
    expect(secondNonce).not.toBe(firstNonce);
  });

  test("the app runs under the policy without blocking anything", async ({ page }) => {
    const violations: string[] = [];
    page.on("console", (msg) => {
      if (/content security policy/i.test(msg.text())) violations.push(msg.text());
    });
    page.on("pageerror", (err) => violations.push(`pageerror: ${err.message}`));

    await page.goto("/");
    // The sign-in gate is rendered by client-side React, so a working page
    // proves the framework scripts were allowed to execute.
    await expect(page.getByRole("heading", { name: "Habit", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();

    expect(violations, `CSP violations:\n${violations.join("\n")}`).toEqual([]);
  });

  test("transport security headers are present", async ({ page }) => {
    const headers = (await page.goto("/"))?.headers() ?? {};
    expect(headers["strict-transport-security"]).toContain("max-age=");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  });

  test("the service worker is not delivered under a policy it cannot satisfy", async ({ page }) => {
    // A service worker's script is evaluated under the CSP of the response
    // that delivered it. A nonce-bearing policy would block the worker
    // itself, so the worker must be served without one.
    const response = await page.request.get("/sw.js");
    expect(response.ok()).toBeTruthy();
    expect(response.headers()["content-security-policy"] ?? "").not.toContain("nonce-");
  });
});
