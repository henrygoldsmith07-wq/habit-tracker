import { describe, expect, it, vi } from "vitest";
import { CONFIDENCE_FLOOR, buildClassifyBody, chunkNames, isHabitCategory, localCategories, mergeCloudResults } from "../src/lib/categories";
import { classifyHabitNames } from "../src/lib/classifyClient";
import { CATEGORY_LABELS_KEY, CATEGORY_OPT_IN_KEY, readCategoryLabels, readCategoryOptIn, writeCategoryLabels, writeCategoryOptIn } from "../src/lib/categoryStore";

function memStore() {
  const m = new Map<string, string>();
  return {
    store: m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

describe("categories local fallback", () => {
  it("labels obvious names without network", () => {
    const out = localCategories(["Morning run", "Read for 20 minutes", "Pay rent"]);
    expect(out[0]!.label).toBe("exercise");
    expect(out[1]!.label).toBe("study");
    expect(["finance", "household"]).toContain(out[2]!.label);
  });
  it("falls back to other for unknown names", () => {
    const out = localCategories(["xqz blorpt fnord"]);
    expect(out[0]).toMatchObject({ label: "other", source: "fallback" });
  });
  it("validates taxonomy strictly", () => {
    expect(isHabitCategory("exercise")).toBe(true);
    expect(isHabitCategory("Exam")).toBe(false);
    expect(isHabitCategory("")).toBe(false);
  });
  it("chunks batches at MAX_BATCH", () => {
    const names = Array.from({ length: 65 }, (_, i) => "habit " + i);
    const chunks = chunkNames(names);
    expect(chunks).toHaveLength(3);
    expect(chunks[0]).toHaveLength(30);
  });
  it("builds a names-only body (no ids, no checkins)", () => {
    const body = buildClassifyBody(["  Read  "]);
    expect(body).toEqual({ labels: expect.any(Array), inputs: ["Read"] });
    expect(JSON.stringify(body)).not.toContain("habit_id");
  });
});

describe("confidence handling", () => {
  it("discards low-confidence cloud labels", () => {
    const local = localCategories(["Morning run"]);
    const merged = mergeCloudResults(local, [{ label: "finance", confidence: 0.1 }], CONFIDENCE_FLOOR);
    expect(merged[0]!.label).toBe("exercise");
    expect(merged[0]!.source).toBe("keyword");
  });
  it("discards out-of-taxonomy labels", () => {
    const local = localCategories(["mystery thing xyz"]);
    const merged = mergeCloudResults(local, [{ label: " astral", confidence: 0.99 }]);
    expect(merged[0]!.label).toBe("other");
  });
  it("accepts confident in-taxonomy labels", () => {
    const local = localCategories(["mystery thing xyz"]);
    const merged = mergeCloudResults(local, [{ label: "sleep", confidence: 0.9 }]);
    expect(merged[0]).toMatchObject({ label: "sleep", source: "classifier" });
  });
  it("treats null confidence as discard", () => {
    const local = localCategories(["mystery thing xyz"]);
    const merged = mergeCloudResults(local, [{ label: "sleep", confidence: null }]);
    expect(merged[0]!.label).toBe("other");
  });
});

describe("explicit opt-in gate", () => {
  it("defaults off and treats garbage as off", () => {
    const s = memStore();
    expect(readCategoryOptIn(s)).toBe(false);
    s.store.set(CATEGORY_OPT_IN_KEY, "yes");
    expect(readCategoryOptIn(s)).toBe(false);
  });
  it("never fetches when opted out", async () => {
    const s = memStore();
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 500 }));
    const out = await classifyHabitNames(["Morning run"], { fetchImpl: fetchImpl as unknown as typeof fetch, storage: s });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(out[0]!.source).not.toBe("classifier");
  });
  it("fetches only unresolved names when opted in, sends names only", async () => {
    const s = memStore();
    writeCategoryOptIn(true, s);
    const seen: string[] = [];
    const fetchImpl = (async (_url: unknown, init?: { body?: string }) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { inputs: string[]; labels: string[] };
      seen.push(...body.inputs);
      expect(body.inputs).toEqual(["Mystery xyz qqq"]);
      expect(JSON.stringify(body)).not.toContain("completed");
      expect(JSON.stringify(body)).not.toContain("target");
      return { ok: true, json: async () => ({ results: [{ label: "sleep", confidence: 0.92 }] }) };
    }) as unknown as typeof fetch;
    const out = await classifyHabitNames(["Morning run", "Mystery xyz qqq"], { fetchImpl, storage: s });
    expect(seen).toEqual(["Mystery xyz qqq"]);
    expect(out[0]).toMatchObject({ label: "exercise", source: "keyword" });
    expect(out[1]).toMatchObject({ label: "sleep", source: "classifier" });
  });
  it("falls back safely when cloud fails", async () => {
    const s = memStore();
    writeCategoryOptIn(true, s);
    const fetchImpl = (async () => ({ ok: false, status: 502, json: async () => ({}) })) as unknown as typeof fetch;
    const out = await classifyHabitNames(["Mystery xyz qqq"], { fetchImpl, storage: s });
    expect(out[0]!.label).toBe("other");
  });
  it("revoking opt-in deletes stored labels", () => {
    const s = memStore();
    writeCategoryOptIn(true, s);
    writeCategoryLabels({ run: "exercise" }, s);
    expect(s.store.has(CATEGORY_LABELS_KEY)).toBe(true);
    writeCategoryOptIn(false, s);
    expect(s.store.has(CATEGORY_LABELS_KEY)).toBe(false);
    expect(readCategoryLabels(s)).toEqual({});
  });
});

describe("category storage notifications", () => {
  it("wakes the settings panel and badges after every relevant write", async () => {
    // Without these notifications a toggle flipped in one component leaves
    // another showing the old value, and opting out says labels are deleted
    // while badges keep displaying the cloud label until a reload.
    const notify = vi.fn();
    vi.doMock("../src/lib/storedFlag", () => ({ notifyStoredFlag: notify }));
    vi.resetModules();
    const { writeCategoryOptIn, writeCategoryLabels } = await import("../src/lib/categoryStore");
    const s = memStore();

    writeCategoryOptIn(true, s);
    expect(notify).toHaveBeenCalledWith(CATEGORY_OPT_IN_KEY);
    writeCategoryLabels({ run: "exercise" }, s);
    expect(notify).toHaveBeenCalledWith(CATEGORY_LABELS_KEY);
    notify.mockClear();
    writeCategoryOptIn(false, s);
    expect(notify).toHaveBeenCalledWith(CATEGORY_OPT_IN_KEY);
    expect(notify).toHaveBeenCalledWith(CATEGORY_LABELS_KEY);

    vi.doUnmock("../src/lib/storedFlag");
  });
});
