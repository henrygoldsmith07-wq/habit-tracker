import { describe, expect, it } from "vitest";
import { amountStats, amountTrendSentence, formatAmount, parseAmountInput } from "../src/lib/amounts";

const entry = (day: string, value: number) => ({ day, value });

describe("amount field parsing", () => {
  it("treats an empty field as no amount", () => {
    expect(parseAmountInput("  ")).toEqual({ value: null, invalid: false });
  });

  it("accepts whole and fractional non-negative numbers", () => {
    expect(parseAmountInput("5")).toEqual({ value: 5, invalid: false });
    expect(parseAmountInput(" 3.5 ")).toEqual({ value: 3.5, invalid: false });
  });

  it("rejects text and negatives rather than silently dropping them", () => {
    expect(parseAmountInput("abc").invalid).toBe(true);
    expect(parseAmountInput("5 miles").invalid).toBe(true);
    expect(parseAmountInput("-2").invalid).toBe(true);
    expect(parseAmountInput("Infinity").invalid).toBe(true);
  });
});

describe("amount statistics", () => {
  it("returns an empty read when nothing is logged", () => {
    const stats = amountStats([]);
    expect(stats).toMatchObject({ count: 0, total: null, typical: null, best: null, recent: [], trend: "unknown" });
    expect(amountTrendSentence(stats)).toBe("");
  });

  it("ignores non-positive, non-finite and malformed entries", () => {
    const stats = amountStats([
      entry("2025-09-01", 5),
      { day: "2025-09-02", value: -3 } as { day: string; value: number }, // negative -> dropped
      { day: "2025-09-03", value: 4 },
      { day: "bad", value: 2 }, // bad day -> dropped
    ]);
    expect(stats.count).toBe(2);
    expect(stats.total).toBe(9);
    expect(stats.typical).toBe(4.5);
    expect(stats.best).toBe(5);
  });

  it("reports total, typical and best over the whole log", () => {
    const stats = amountStats([
      entry("2025-09-01", 2),
      entry("2025-09-02", 4),
      entry("2025-09-03", 4),
      entry("2025-09-04", 4),
      entry("2025-09-05", 4),
      entry("2025-09-06", 6),
    ]);
    expect(stats.count).toBe(6);
    expect(stats.total).toBe(24);
    expect(stats.typical).toBe(4); // median
    expect(stats.best).toBe(6);
    expect(stats.recent).toHaveLength(4); // bounded recent window
    expect(stats.recent.at(-1)).toEqual({ day: "2025-09-06", value: 6 });
  });

  it("needs enough on both sides of the split before calling a trend", () => {
    // Only the recent window has data -> no earlier half -> no claim.
    const stats = amountStats([entry("2025-09-01", 3), entry("2025-09-02", 4)]);
    expect(stats.trend).toBe("unknown");
    expect(amountTrendSentence(stats)).toBe("");
  });

  it("calls a clear increase rising and a clear drop falling", () => {
    const rising = amountStats([
      entry("2025-08-01", 1),
      entry("2025-08-02", 1),
      entry("2025-08-03", 1),
      entry("2025-09-01", 6),
      entry("2025-09-02", 6),
      entry("2025-09-03", 6),
    ]);
    expect(rising.trend).toBe("rising");
    expect(amountTrendSentence(rising)).toContain("higher than earlier");

    const falling = amountStats([
      entry("2025-08-01", 9),
      entry("2025-08-02", 9),
      entry("2025-08-03", 9),
      entry("2025-09-01", 1),
      entry("2025-09-02", 1),
      entry("2025-09-03", 1),
    ]);
    expect(falling.trend).toBe("falling");
    expect(amountTrendSentence(falling)).toContain("lower than earlier");
  });

  it("calls a flat sequence steady, with neutral wording", () => {
    const steady = amountStats([
      entry("2025-08-01", 4),
      entry("2025-08-02", 5),
      entry("2025-08-03", 4),
      entry("2025-09-01", 4),
      entry("2025-09-02", 5),
      entry("2025-09-03", 4),
    ]);
    expect(steady.trend).toBe("steady");
    expect(amountTrendSentence(steady)).toContain("holding steady");
  });

  it("formats integers plainly and keeps one decimal otherwise", () => {
    expect(formatAmount(5)).toBe("5");
    expect(formatAmount(4.5)).toBe("4.5");
    expect(formatAmount(4.25)).toBe("4.25");
  });
});
