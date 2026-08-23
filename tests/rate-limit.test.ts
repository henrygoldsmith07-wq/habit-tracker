import { describe, expect, it, vi } from "vitest";

// The limiter reads its threshold once at module load, so each case needs a
// fresh module registry.
async function limiterWith(value: string | undefined) {
  vi.resetModules();
  if (value === undefined) delete process.env.HABIT_RATE_LIMIT_MAX;
  else process.env.HABIT_RATE_LIMIT_MAX = value;
  delete process.env.DATABASE_URL;
  process.env.HABIT_DB_PATH = "memory://";
  return (await import("../src/lib/auth-server")).rateLimited;
}

/** How many calls for one IP are allowed before the limiter starts refusing. */
function allowedBefore(rateLimited: (ip: string) => boolean, ip: string, cap = 400): number {
  let n = 0;
  while (n < cap && !rateLimited(ip)) n += 1;
  return n;
}

describe("credential rate limiting", () => {
  it("ships a real limit with nothing configured", async () => {
    const rateLimited = await limiterWith(undefined);
    expect(allowedBefore(rateLimited, "default-ip")).toBe(50);
  });

  it("honours an explicit override (how E2E raises it without touching production)", async () => {
    const rateLimited = await limiterWith("120");
    expect(allowedBefore(rateLimited, "override-ip")).toBe(120);
  });

  it("falls back to the default rather than being disabled by a bad value", async () => {
    for (const bogus of ["0", "-1", "abc", "", "NaN"]) {
      const rateLimited = await limiterWith(bogus);
      expect(allowedBefore(rateLimited, `bogus-${bogus}`)).toBe(50);
    }
  });

  it("counts each IP separately", async () => {
    const rateLimited = await limiterWith(undefined);
    allowedBefore(rateLimited, "noisy");
    expect(rateLimited("noisy")).toBe(true);
    expect(rateLimited("quiet")).toBe(false);
  });
});
