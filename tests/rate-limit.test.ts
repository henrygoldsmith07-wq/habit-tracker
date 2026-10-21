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

/**
 * Regression guard for unbounded growth. An unauthenticated caller controls the
 * limiter's key (x-forwarded-for), so without eviction every request from a new
 * forged IP permanently added an entry — a trivial memory-exhaustion lever.
 */
describe("rate limiter does not grow without bound", () => {
  it("evicts expired windows and keeps the map bounded", async () => {
    vi.resetModules();
    delete process.env.HABIT_RATE_LIMIT_MAX;
    delete process.env.DATABASE_URL;
    process.env.HABIT_DB_PATH = "memory://";
    const { rateLimited, sweepExpired, rateLimiterTrackedIps } = await import(
      "../src/lib/auth-server"
    );

    // 500 distinct "IPs", each opening a window that is live *now*.
    for (let i = 0; i < 500; i += 1) rateLimited(`10.0.0.${i % 256}-${i}`);
    expect(rateLimiterTrackedIps()).toBe(500);

    // Nothing has expired yet, so a sweep must not free anything.
    expect(sweepExpired(Date.now())).toBe(0);
    expect(rateLimiterTrackedIps()).toBe(500);

    // Past the window, every entry is reclaimable.
    expect(sweepExpired(Date.now() + 11 * 60 * 1000)).toBe(500);
    expect(rateLimiterTrackedIps()).toBe(0);
  });

  it("reclaiming a window does not hand a throttled IP a free pass mid-window", async () => {
    vi.resetModules();
    delete process.env.HABIT_RATE_LIMIT_MAX;
    delete process.env.DATABASE_URL;
    process.env.HABIT_DB_PATH = "memory://";
    const { rateLimited, sweepExpired, rateLimiterTrackedIps } = await import(
      "../src/lib/auth-server"
    );

    allowedBefore(rateLimited, "repeat-offender");
    expect(rateLimited("repeat-offender")).toBe(true);

    // A sweep inside the live window must preserve the counter, not reset it.
    expect(sweepExpired(Date.now())).toBe(0);
    expect(rateLimiterTrackedIps()).toBe(1);
    expect(rateLimited("repeat-offender")).toBe(true);
  });
});
