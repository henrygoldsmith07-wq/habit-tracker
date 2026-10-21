/**
 * Optional habit-name categories — organisation and analytics only.
 * PRIVACY BOUNDARY: categories NEVER determine streaks, targets,
 * adaptive floors, resilience, or scoring. See docs/CLASSIFIER.md.
 */
export type HabitCategory =
  | "study" | "exercise" | "sleep" | "health" | "organisation"
  | "social" | "creative" | "household" | "finance" | "other";
export const HABIT_CATEGORIES: readonly HabitCategory[] = [
  "study", "exercise", "sleep", "health", "organisation",
  "social", "creative", "household", "finance", "other",
];
export const FALLBACK_CATEGORY: HabitCategory = "other";
export const CONFIDENCE_FLOOR = 0.6;
export const MAX_BATCH = 30;
export const MAX_ITEM_LENGTH = 80;
export const CLASSIFIER_TIMEOUT_MS = 3000;
export function isHabitCategory(v: unknown): v is HabitCategory {
  return typeof v === "string" && (HABIT_CATEGORIES as readonly string[]).includes(v);
}
export interface CategoryResult {
  item: string;
  label: HabitCategory;
  confidence: number;
  source: "keyword" | "classifier" | "fallback" | "cache";
  reason?: string;
}

const KEYWORDS: ReadonlyArray<{ label: Exclude<HabitCategory, "other">; words: readonly string[] }> = [
  { label: "study", words: ["study", "read", "book", "learn", "course", "lecture", "exam", "revision", "language", "homework", "tutorial"] },
  { label: "exercise", words: ["run", "jog", "walk", "gym", "yoga", "swim", "cycle", "cycling", "lift", "workout", "pushup", "push-up", "squat", "stretch", "hike", "sport", "football", "tennis"] },
  { label: "sleep", words: ["sleep", "bedtime", "nap", "wake", "lights out", "wind down"] },
  { label: "health", words: ["meditat", "vitamin", "medicine", "pill", "doctor", "dentist", "floss", "brush teeth", "skincare", "hydrate", "diet", "vegetable"] },
  { label: "organisation", words: ["plan", "organise", "organize", "inbox", "journal", "review week", "todo", "to-do", "calendar"] },
  { label: "social", words: ["call mum", "call mom", "call dad", "friend", "family", "date night", "visit", "dinner with", "lunch with"] },
  { label: "creative", words: ["draw", "paint", "write", "blog", "sketch", "photograph", "guitar", "piano", "sing", "knit", "craft", "poem", "novel", "morning pages"] },
  { label: "household", words: ["clean", "laundry", "dishes", "vacuum", "mop", "tidy", "cook", "grocery", "garden", "mow", "rubbish", "trash", "recycling", "repair", "hoover"] },
  { label: "finance", words: ["budget", "save", "invest", "expense", "receipt", "bank", "bill", "debt", "pension", "tax", "no spend", "spending", "rent"] },
];

function normalise(name: string): string {
  return name.trim().slice(0, MAX_ITEM_LENGTH).toLowerCase();
}

export function keywordCategory(name: string): CategoryResult | null {
  const item = String(name).trim().slice(0, MAX_ITEM_LENGTH);
  const hay = ` ${normalise(name)} `;
  for (const entry of KEYWORDS) {
    for (const word of entry.words) {
      if (hay.includes(word.toLowerCase())) {
        return { item, label: entry.label, confidence: 0.55, source: "keyword" };
      }
    }
  }
  return null;
}

export function localCategory(name: string): CategoryResult {
  const item = String(name ?? "").trim().slice(0, MAX_ITEM_LENGTH);
  if (!item) return { item, label: FALLBACK_CATEGORY, confidence: 0, source: "fallback", reason: "empty-name" };
  return keywordCategory(item) ?? { item, label: FALLBACK_CATEGORY, confidence: 0, source: "fallback", reason: "no-keyword-match" };
}

export function localCategories(names: readonly string[]): CategoryResult[] {
  return names.map((n) => localCategory(n));
}

export function chunkNames(names: readonly string[]): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < names.length; i += MAX_BATCH) {
    out.push(names.slice(i, i + MAX_BATCH).map((n) => String(n).slice(0, MAX_ITEM_LENGTH)));
  }
  return out;
}

export function mergeCloudResults(local: readonly CategoryResult[], rows: unknown, floor: number = CONFIDENCE_FLOOR): CategoryResult[] {
  const list = Array.isArray(rows) ? rows : [];
  return local.map((entry, i) => {
    const row = (list[i] ?? {}) as Record<string, unknown>;
    const label = row.label ?? row.class ?? row.category;
    const confidence = typeof row.confidence === "number" ? row.confidence : NaN;
    if (!isHabitCategory(label)) return entry.source === "keyword" ? entry : { ...entry, reason: entry.reason ?? "unknown-label" };
    if (!Number.isFinite(confidence) || confidence < floor) {
      return entry.source === "keyword" ? entry : { ...entry, reason: "low-confidence" };
    }
    return { item: entry.item, label, confidence, source: "classifier" as const };
  });
}

export function buildClassifyBody(names: readonly string[]): { labels: string[]; inputs: string[] } {
  return {
    labels: [...HABIT_CATEGORIES],
    inputs: names.map((n) => String(n).trim().slice(0, MAX_ITEM_LENGTH)),
  };
}

