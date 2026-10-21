import { NextResponse, type NextRequest } from "next/server";
import { json, requireUser } from "@/lib/auth-server";
import { HABIT_CATEGORIES, MAX_BATCH, MAX_ITEM_LENGTH, isHabitCategory } from "@/lib/categories";

const UPSTREAM = process.env.CLASSIFIER_API_URL?.trim() || "https://classifier.dev/v1/classify";
const API_KEY = process.env.CLASSIFIER_API_KEY?.trim() || "";
const TIER = process.env.CLASSIFIER_TIER?.trim() === "smart" ? "smart" : "fast";
const TIMEOUT_MS = (() => {
  const n = Number(process.env.CLASSIFIER_TIMEOUT_MS);
  return Number.isInteger(n) && n > 0 ? n : 3000;
})();

/**
 * POST /api/classify-habits — privacy-preserving proxy to classifier.dev.
 * Accepts ONLY { inputs: string[] } (habit names). Never accepts check-ins,
 * targets, exports, or free-form telemetry. Requires auth + explicit client
 * opt-in header (X-Category-Opt-In: 1). Batches capped at MAX_BATCH.
 */
export async function POST(req: NextRequest) {
  // Auth is still required (the denial carries the 401/403/503); the user row
  // itself is unused here because classification touches no stored data.
  const { denial } = await requireUser(req);
  if (denial) return denial;
  if (req.headers.get("x-category-opt-in") !== "1") {
    return json({ error: "Category cloud classification needs explicit opt-in." }, 403);
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const inputs = (body as { inputs?: unknown })?.inputs;
  if (!Array.isArray(inputs) || inputs.length === 0 || inputs.length > MAX_BATCH) {
    return json({ error: "inputs must be 1-" + MAX_BATCH + " habit names" }, 400);
  }
  const clean: string[] = [];
  for (const v of inputs) {
    if (typeof v !== "string") return json({ error: "inputs must be strings" }, 400);
    const t = v.trim().slice(0, MAX_ITEM_LENGTH);
    if (!t) return json({ error: "inputs must be non-empty names" }, 400);
    clean.push(t);
  }
  try {
    const upstream = await fetch(UPSTREAM, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(API_KEY ? { authorization: "Bearer " + API_KEY } : {}),
      },
      body: JSON.stringify({ labels: [...HABIT_CATEGORIES], inputs: clean, tier: TIER }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!upstream.ok) return json({ error: "classifier unavailable" }, 502);
    const data = (await upstream.json()) as { results?: Array<{ label?: unknown; confidence?: unknown }> };
    const rows = Array.isArray(data.results) ? data.results : [];
    const results = clean.map((item, i) => {
      const row = (rows[i] ?? {}) as { label?: unknown; confidence?: unknown };
      const label = isHabitCategory(row.label) ? row.label : "other";
      const confidence = typeof row.confidence === "number" && Number.isFinite(row.confidence) ? row.confidence : 0;
      return { item, label, confidence };
    });
    return NextResponse.json({ results });
  } catch {
    return json({ error: "classifier unavailable" }, 502);
  }
}
