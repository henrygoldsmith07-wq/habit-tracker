"use client";
import { readCategoryLabels, readCategoryOptIn, writeCategoryOptIn, CATEGORY_LABELS_KEY, CATEGORY_OPT_IN_KEY } from "@/lib/categoryStore";
import { localCategory } from "@/lib/categories";
import { useStoredFlag, useStoredValue } from "@/lib/storedFlag";

/** Opt-in toggle for optional cloud enrichment of habit categories. */
export function CategorySettings() {
  // Reactive, like the other opt-ins: flipping the toggle here must update an
  // already-open settings panel, and the storage event covers other tabs.
  const enabled = useStoredFlag(CATEGORY_OPT_IN_KEY, readCategoryOptIn);
  return (
    <section aria-labelledby="category-settings-title" className="rounded-xl border border-line bg-surface p-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 id="category-settings-title" className="text-sm font-semibold">Habit categories (optional)</h2>
          <p className="mt-1 text-xs text-ink3">
            {enabled
              ? "On. New and imported habit names may be sent to classifier.dev for an organisation label only. Check-ins, streaks and targets never leave this device for this. Turn off to stop and delete stored labels."
              : "Off. Categories use an on-device keyword guess only and nothing is sent anywhere. Categories never affect streaks, targets, or floors."}
          </p>
        </div>
        <label className="relative inline-flex shrink-0 cursor-pointer items-center">
          <span className="sr-only">Enable cloud habit categories</span>
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => writeCategoryOptIn(event.target.checked)}
            className="peer sr-only"
          />
          <span
            aria-hidden="true"
            className="h-6 w-11 rounded-full bg-line transition-colors peer-checked:bg-accent after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-bg after:transition-transform peer-checked:after:translate-x-5"
          />
        </label>
      </div>
    </section>
  );
}

export function CategoryLabel({ name }: { name: string }) {
  // The label is a pure function of `name` plus the stored map — but the map
  // changes when a classification lands or when someone opts out, which
  // deletes every stored label. A mount-time snapshot kept showing the old
  // cloud label after both. Reading through useStoredValue makes the label
  // follow the map, while keeping the local guess as the honest fallback.
  const storedLabel = useStoredValue(
    CATEGORY_LABELS_KEY,
    () => {
      try {
        return readCategoryLabels()[name.trim().toLowerCase()] ?? "";
      } catch {
        return ""; // blocked or corrupted storage falls through to the guess
      }
    },
    "",
  );
  let label: string;
  try {
    label = localCategory(name).label;
  } catch {
    label = "other";
  }
  if (storedLabel) label = storedLabel;
  // Plain text, not a pill: a category is a normal state on every row, and
  // badges are reserved for exceptions (DESIGN_RULES.md rule 6).
  return (
    <span className="shrink-0 text-[11px] text-ink3" title="Optional organisation label — never affects streaks or targets">
      {label}
    </span>
  );
}
