"use client";
import { useEffect, useState } from "react";
import { readCategoryLabels, readCategoryOptIn, writeCategoryOptIn } from "@/lib/categoryStore";
import { localCategory } from "@/lib/categories";

/** Opt-in toggle for optional cloud enrichment of habit categories. */
export function CategorySettings() {
  const [enabled, setEnabled] = useState<boolean>(() => {
    try {
      return readCategoryOptIn();
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      setEnabled(readCategoryOptIn());
    } catch { /* off */ }
  }, []);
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
            onChange={(event) => {
              setEnabled(event.target.checked);
              try {
                writeCategoryOptIn(event.target.checked);
              } catch { /* stays off */ }
            }}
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

export function CategoryBadge({ name }: { name: string }) {
  const [label, setLabel] = useState<string>(() => {
    try {
      return localCategory(name).label;
    } catch {
      return "other";
    }
  });
  useEffect(() => {
    let live = true;
    try {
      const stored = readCategoryLabels();
      const hit = stored[name.trim().toLowerCase()];
      const next = typeof hit === "string" && hit ? hit : localCategory(name).label;
      if (live) setLabel(next);
    } catch {
      if (live) {
        try {
          setLabel(localCategory(name).label);
        } catch {
          setLabel("other");
        }
      }
    }
    return () => {
      live = false;
    };
  }, [name]);
  return (
    <span className="rounded-full border border-line bg-bg px-2 py-0.5 text-[11px] text-ink3" title="Optional organisation label — never affects streaks or targets">
      {label}
    </span>
  );
}
