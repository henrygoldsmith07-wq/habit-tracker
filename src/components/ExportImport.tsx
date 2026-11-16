"use client";

import { useRef, useState } from "react";
import { classifyHabitNames } from "@/lib/classifyClient";
import { readCategoryOptIn } from "@/lib/categoryStore";
import { parseImportJSON, serializeExport, buildCheckinsCsv } from "@/lib/exportImport";
import { todayISO } from "@/lib/date";
import type { HabitExportV1 } from "@/lib/types";

interface Props {
  exportData: () => Promise<HabitExportV1>;
  importData: (json: string) => Promise<{ ok: boolean; habits?: number; checkins?: number; error?: string }>;
}

export function ExportImport({ exportData, importData }: Props) {
  const [status, setStatus] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const doExport = async () => {
    const data = await exportData();
    const blob = new Blob([serializeExport(data)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    // Named by the local calendar day — the same unit the log itself uses.
    a.download = `habit-export-${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatus(`Exported ${data.habits.length} habits, ${data.checkins.length} check-ins (v${data.version})`);
  };

  const doExportCsv = async () => {
    // The analysis format, not the restore format: opens in any spreadsheet.
    // Derived from the same bundle as the JSON export, so the two never agree
    // on different facts.
    const data = await exportData();
    const blob = new Blob([buildCheckinsCsv(data.habits, data.checkins)], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `habit-checkins-${todayISO()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setStatus(`Exported ${data.checkins.length} check-ins as CSV (opens in any spreadsheet; restore from JSON)`);
  };

  const doImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const result = await importData(text);
    if (result.ok) {
      let suffix = "";
      // Optional import enrichment: classify habit NAMES only (never check-ins),
      // only when the user explicitly opted in. Local fallback otherwise.
      // Display-only; never affects the imported streaks/targets.
      try {
        if (readCategoryOptIn()) {
          const parsed = parseImportJSON(text);
          if (parsed.ok) {
            const names = parsed.data.habits.map((h) => h.name);
            const labelled = await classifyHabitNames(names);
            const confident = labelled.filter((r) => r.source === "classifier").length;
            const fallback = labelled.length - confident;
            suffix =
              labelled.length > 0
                ? ` Categories (optional): ${confident} cloud-labelled, ${fallback} on-device — display only.`
                : "";
          }
        }
      } catch {
        suffix = "";
      }
      setStatus(
        `Import successful — ${result.habits ?? 0} habit${result.habits === 1 ? "" : "s"}, ${
          result.checkins ?? 0
        } check-in${result.checkins === 1 ? "" : "s"} merged.${suffix}`,
      );
    } else {
      setStatus(`Import failed: ${result.error}`);
    }
    if (fileRef.current) fileRef.current.value = "";
  };

  return (
    <section aria-labelledby="export-import-title" className="rounded-xl border border-line bg-surface p-4">
      <h2 id="export-import-title" className="text-sm font-semibold">Backup &amp; restore</h2>
      <p className="mt-1 text-xs text-ink3">Export is a versioned JSON bundle (habits, check-ins, settings). Validate before importing.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={doExport} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-onaccent hover:opacity-90">
          Export JSON
        </button>
        <button type="button" onClick={doExportCsv} className="rounded-lg border border-line bg-bg px-3 py-1.5 text-sm font-medium hover:bg-line">
          Export CSV
        </button>
        <label className="rounded-lg border border-line bg-bg px-3 py-1.5 text-sm font-medium cursor-pointer hover:bg-line focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus">
          Import JSON
          {/* sr-only, not hidden: a display:none file input is not focusable,
              which made import impossible for keyboard-only users. */}
          <input ref={fileRef} type="file" accept="application/json" onChange={doImport} className="sr-only" />
        </label>
      </div>
      {status ? <p role="status" className="mt-2 text-xs text-ink2">{status}</p> : null}
    </section>
  );
}
