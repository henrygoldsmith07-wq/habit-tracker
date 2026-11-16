/**
 * Explicit cloud opt-in + local category labels.
 * Off by default. Anything other than "1" is off.
 * Labels are display-only; never read by streaks/targets/floors.
 */
import { notifyStoredFlag } from "./storedFlag";

export const CATEGORY_OPT_IN_KEY = "habit-tracker-category-opt-in";
export const CATEGORY_LABELS_KEY = "habit-tracker-category-labels-v1";

export interface CategoryStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

function resolve(explicit?: CategoryStore): CategoryStore | null {
  if (explicit !== undefined) return explicit;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readCategoryOptIn(explicit?: CategoryStore): boolean {
  const s = resolve(explicit);
  if (!s) return false;
  try {
    return s.getItem(CATEGORY_OPT_IN_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeCategoryOptIn(enabled: boolean, explicit?: CategoryStore): void {
  const s = resolve(explicit);
  if (!s) return;
  try {
    s.setItem(CATEGORY_OPT_IN_KEY, enabled ? "1" : "0");
    if (!enabled) s.removeItem(CATEGORY_LABELS_KEY);
    // The settings panel and every badge read these keys. Without the
    // notification, opting out says "stored labels deleted" while badges keep
    // showing the old cloud label until a reload.
    notifyStoredFlag(CATEGORY_OPT_IN_KEY);
    if (!enabled) notifyStoredFlag(CATEGORY_LABELS_KEY);
  } catch {
    /* blocked storage: stays off */
  }
}

export type CategoryMap = Record<string, string>;

export function readCategoryLabels(explicit?: CategoryStore): CategoryMap {
  const s = resolve(explicit);
  if (!s) return {};
  try {
    const raw = s.getItem(CATEGORY_LABELS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null) return {};
    const out: CategoryMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string") out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function writeCategoryLabels(map: CategoryMap, explicit?: CategoryStore): void {
  const s = resolve(explicit);
  if (!s) return;
  try {
    s.setItem(CATEGORY_LABELS_KEY, JSON.stringify(map));
    // Badges derive from this map and must refresh when a classification lands.
    notifyStoredFlag(CATEGORY_LABELS_KEY);
  } catch {
    /* quota/blocked: labels are optional */
  }
}
