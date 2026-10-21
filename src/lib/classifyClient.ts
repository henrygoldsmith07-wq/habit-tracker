import { CLASSIFIER_TIMEOUT_MS, buildClassifyBody, chunkNames, isHabitCategory, localCategories, mergeCloudResults, type CategoryResult } from "./categories";
import { readCategoryLabels, readCategoryOptIn, writeCategoryLabels, type CategoryStore } from "./categoryStore";
export type { CategoryResult };
function cacheKey(name: string): string {
  return name.trim().slice(0, 80).toLowerCase();
}
async function postBatch(names: string[], fetchImpl: typeof fetch): Promise<unknown[]> {
  const res = await fetchImpl("/api/classify-habits", {
    method: "POST",
    headers: { "content-type": "application/json", "x-category-opt-in": "1" },
    body: JSON.stringify(buildClassifyBody(names)),
    signal: AbortSignal.timeout(CLASSIFIER_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error("classify " + res.status);
  const data = (await res.json()) as { results?: unknown };
  return Array.isArray(data.results) ? data.results : [];
}
export async function classifyHabitNames(
  names: readonly string[],
  opts?: { fetchImpl?: typeof fetch; storage?: CategoryStore },
): Promise<CategoryResult[]> {
  const clean = names.map((n) => String(n ?? "").trim().slice(0, 80));
  const local = localCategories(clean);
  if (clean.length === 0) return [];
  let optedIn = false;
  try {
    optedIn = readCategoryOptIn(opts?.storage);
  } catch {
    return local;
  }
  if (!optedIn) return local;
  const cached = readCategoryLabels(opts?.storage);
  const merged: CategoryResult[] = local.map((entry, i) => {
    const hit = cached[cacheKey(clean[i] ?? "")];
    if (typeof hit === "string" && isHabitCategory(hit)) {
      return { item: entry.item, label: hit, confidence: 1, source: "cache" as const };
    }
    return entry;
  });
  const needIdx: number[] = [];
  const needNames: string[] = [];
  merged.forEach((entry, i) => {
    if (entry.source !== "cache" && entry.source !== "keyword") {
      needIdx.push(i);
      needNames.push(clean[i] ?? "");
    }
  });
  if (needNames.length === 0) return merged;
  const fetchImpl = opts?.fetchImpl ?? fetch.bind(globalThis);
  try {
    const chunks = chunkNames(needNames);
    let offset = 0;
    const fresh: CategoryResult[] = [...merged];
    const toCache: Record<string, string> = {};
    for (const chunk of chunks) {
      const rows = await postBatch(chunk, fetchImpl);
      const base = localCategories(chunk);
      const applied = mergeCloudResults(base, rows);
      applied.forEach((r, j) => {
        const globalIdx = needIdx[offset + j];
        if (globalIdx !== undefined) {
          fresh[globalIdx!] = { item: merged[globalIdx!]!.item, label: r.label, confidence: r.confidence, source: r.source === "keyword" ? "keyword" : r.source === "classifier" ? "classifier" : "fallback", reason: r.reason };
          if (r.source === "classifier") toCache[cacheKey(chunk[j] ?? "")] = r.label;
        }
      });
      offset += chunk.length;
    }
    if (Object.keys(toCache).length > 0) {
      try {
        writeCategoryLabels({ ...cached, ...toCache }, opts?.storage);
      } catch { /* labels optional */ }
    }
    return fresh;
  } catch {
    return merged;
  }
}

