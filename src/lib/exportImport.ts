import type { DbCheckin, DbHabitExport, HabitExportV1 } from "./types";
import { isValidISODate } from "./date";
import { normaliseSchedule } from "./schedule";

/** The export bundle version this build writes. Imports accept exactly this. */
export const EXPORT_SCHEMA_VERSION = 1;

/**
 * Rows safe to put in a durable backup. Offline placeholders (temp- ids)
 * are optimistic guesses, not facts — exporting one would let an import
 * elsewhere create a habit whose primary key is a placeholder forever.
 */
export function exportableRows(
  habits: readonly DbHabitExport[],
  checkins: readonly DbCheckin[],
): { habits: DbHabitExport[]; checkins: DbCheckin[] } {
  const ids = new Set(habits.filter((h) => !h.id.startsWith("temp-")).map((h) => h.id));
  return {
    habits: habits.filter((h) => ids.has(h.id)),
    checkins: checkins.filter((c) => ids.has(c.habit_id)),
  };
}

/**
 * Build a structured export containing habits, checkins, settings, version.
 * The export is the user's durable backup and import source.
 *
 * `user_id` is deliberately not carried into the bundle. The top-level field is
 * already omitted by callers (the file should be portable across accounts and
 * devices), and the import path already re-keys any id another account owns, so
 * a per-habit account id would be pure leakage with no behaviour depending on
 * it. Each habit row keeps its stable habit `id`, which is what makes restoring
 * a backup merge rather than duplicate.
 */
export function buildExport(args: {
  habits: DbHabitExport[];
  checkins: DbCheckin[];
  pulseOptIn: boolean;
  weekStartDay?: number;
  userId?: string | null;
  exportedAt?: string;
}): HabitExportV1 {
  return {
    version: EXPORT_SCHEMA_VERSION,
    exportedAt: args.exportedAt ?? new Date().toISOString(),
    // Ignored by design even when supplied: an export is a portable bundle, so
    // no account identifier is written at either level. Kept in the signature
    // so an existing caller passing it is not a type error.
    userId: undefined,
    habits: args.habits.map(sanitizeHabit),
    checkins: args.checkins.map(sanitizeCheckin),
    settings: {
      pulseOptIn: Boolean(args.pulseOptIn),
      weekStartDay: clampInt(args.weekStartDay, 0, 6, 0),
    },
  };
}

export function serializeExport(exp: HabitExportV1): string {
  return JSON.stringify(exp, null, 2);
}

export type ImportResult =
  | { ok: true; data: HabitExportV1 }
  | { ok: false; error: string };

export function validateImport(raw: unknown): ImportResult {
  if (typeof raw !== "object" || raw === null) return { ok: false, error: "export must be an object" };
  const o = raw as Record<string, unknown>;
  if (o.version !== 1) return { ok: false, error: "unsupported version (expected 1)" };
  if (typeof o.exportedAt !== "string" || Number.isNaN(Date.parse(o.exportedAt))) {
    return { ok: false, error: "exportedAt must be an ISO date" };
  }
  if (!Array.isArray(o.habits)) return { ok: false, error: "habits must be an array" };
  if (!Array.isArray(o.checkins)) return { ok: false, error: "checkins must be an array" };
  if (typeof o.settings !== "object" || o.settings === null) return { ok: false, error: "settings missing" };
  const settings = o.settings as Record<string, unknown>;
  if (typeof settings.pulseOptIn !== "boolean") return { ok: false, error: "settings.pulseOptIn must be boolean" };
  if (
    settings.weekStartDay !== undefined &&
    (!Number.isInteger(settings.weekStartDay) || (settings.weekStartDay as number) < 0 || (settings.weekStartDay as number) > 6)
  ) {
    return { ok: false, error: "settings.weekStartDay must be 0-6" };
  }

  for (const h of o.habits) {
    const err = validateHabit(h);
    if (err) return { ok: false, error: `habit: ${err}` };
  }
  for (const c of o.checkins) {
    const err = validateCheckin(c, o.habits as DbHabitExport[]);
    if (err) return { ok: false, error: `checkin: ${err}` };
  }

  const duplicate = findDuplicateCheckin(o.checkins as DbCheckin[]);
  if (duplicate) return { ok: false, error: `duplicate checkin for ${duplicate}` };

  return { ok: true, data: o as unknown as HabitExportV1 };
}

/** Return the first duplicate habit/day identity in import order, if any. */
export function findDuplicateCheckin(
  checkins: readonly Pick<DbCheckin, "habit_id" | "day">[],
): string | null {
  const seen = new Set<string>();
  for (const checkin of checkins) {
    const key = `${checkin.habit_id}:${checkin.day}`;
    if (seen.has(key)) return key;
    seen.add(key);
  }
  return null;
}

export function parseImportJSON(json: string): ImportResult {
  try {
    const parsed = JSON.parse(json);
    return validateImport(parsed);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "invalid JSON" };
  }
}

function sanitizeHabit(h: DbHabitExport): DbHabitExport {
  return {
    id: String(h.id),
    // Emptied rather than omitted: `DbHabit` requires the field, and an empty
    // string is the honest value for "this bundle belongs to no account". The
    // import route reassigns ownership to whoever imports, and the import
    // validator already treats `user_id` as optional.
    user_id: "",
    name: String(h.name).trim().slice(0, 80),
    target_per_week: clampInt(h.target_per_week, 1, 7, 3),
    colour: isHexColor(h.colour) ? h.colour : "#6366f1",
    sort_order: Number.isFinite(h.sort_order) ? h.sort_order : 0,
    archived: Boolean(h.archived),
    // The reason travels too. An older bundle without one becomes an empty
    // reason rather than a dropped field, so re-importing is lossless either way.
    why: typeof h.why === "string" ? h.why.trim().slice(0, 200) : "",
    created_at: isISODate(h.created_at) ? h.created_at : new Date().toISOString(),
    // Target history travels with the habit: a backup that kept only today's
    // target would silently re-score every week the person ever lived through.
    targets: Array.isArray(h.targets)
      ? h.targets
          .filter((t) => t && typeof t.effectiveFrom === "string" && isValidISODate(t.effectiveFrom))
          .map((t) => ({ effectiveFrom: t.effectiveFrom, targetPerWeek: clampInt(t.targetPerWeek, 1, 7, 1) }))
          .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : a.effectiveFrom > b.effectiveFrom ? 1 : 0))
      : [],
    pauses: Array.isArray(h.pauses)
      ? h.pauses
          .filter((p) => p && typeof p.startDay === "string" && isValidISODate(p.startDay))
          .map((p) => ({
            startDay: p.startDay,
            endDay: typeof p.endDay === "string" && isValidISODate(p.endDay) ? p.endDay : null,
          }))
          .sort((a, b) => (a.startDay < b.startDay ? -1 : 1))
      : [],
    // Rhythm travels too, so a backup restores *when* a habit was expected and
    // not only how often. A file written before this existed has no schedule
    // keys, and normaliseSchedule reads that as the flexible weekly habit it
    // always was.
    schedule: normaliseSchedule(h.schedule),
  };
}

function sanitizeCheckin(c: DbCheckin): DbCheckin {
  const clean: DbCheckin = {
    id: String(c.id),
    habit_id: String(c.habit_id),
    day: String(c.day),
    completed: Boolean(c.completed),
    created_at: isISODate(c.created_at) ? c.created_at : new Date().toISOString(),
  };
  // The optional columns travel too. The CSV export has always carried them,
  // so the JSON restore format must not be the lossier of the two: a backup
  // that silently dropped every amount and note would thin the very log it
  // exists to preserve. A key is written only when there is something real to
  // restore, so "absent" means "nothing was logged", never "clear this".
  if (typeof c.value === "number" && Number.isFinite(c.value) && c.value >= 0) {
    clean.value = c.value;
  }
  if (typeof c.note === "string") {
    const note = c.note.trim().slice(0, 500);
    if (note) clean.note = note;
  }
  return clean;
}

function validateHabit(h: unknown): string | null {
  if (typeof h !== "object" || h === null) return "must be object";
  const o = h as Record<string, unknown>;
  if (typeof o.id !== "string" || !o.id) return "id required";
  if (o.id.startsWith("temp-")) return "id is an offline placeholder, not an importable fact";
  if (typeof o.name !== "string" || o.name.trim().length === 0 || o.name.trim().length > 80) return "name 1-80 chars";
  if (!Number.isInteger(o.target_per_week) || (o.target_per_week as number) < 1 || (o.target_per_week as number) > 7) return "target_per_week 1-7";
  if (typeof o.colour !== "string" || !isHexColor(o.colour)) return "colour hex";
  if (typeof o.sort_order !== "number" || !Number.isFinite(o.sort_order)) return "sort_order number";
  if (typeof o.archived !== "boolean") return "archived boolean";
  // Optional and string-or-absent: an older bundle that never had the field
  // must still import, and a capped one must never trip a check constraint.
  if (o.why !== undefined && (typeof o.why !== "string" || o.why.trim().length > 200)) return "why at most 200 chars";
  if (typeof o.created_at !== "string" || Number.isNaN(Date.parse(o.created_at))) return "created_at ISO";
  // user_id optional on import: will be reassigned to importing user
  if (o.user_id !== undefined && typeof o.user_id !== "string") return "user_id string";
  // Target history is optional (v1 exports predate it) but must be well-formed
  // when present: a malformed version would corrupt every past week's meaning.
  if (o.targets !== undefined) {
    if (!Array.isArray(o.targets)) return "targets must be an array";
    for (const t of o.targets as unknown[]) {
      const v = t as Record<string, unknown>;
      if (typeof v?.effectiveFrom !== "string" || !isValidISODate(v.effectiveFrom)) {
        return "target effectiveFrom YYYY-MM-DD";
      }
      if (!Number.isInteger(v.targetPerWeek) || (v.targetPerWeek as number) < 1 || (v.targetPerWeek as number) > 7) {
        return "target targetPerWeek 1-7";
      }
    }
  }
  if (o.pauses !== undefined) {
    if (!Array.isArray(o.pauses)) return "pauses must be an array";
    for (const p of o.pauses as unknown[]) {
      const v = p as Record<string, unknown>;
      if (typeof v?.startDay !== "string" || !isValidISODate(v.startDay)) return "pause startDay YYYY-MM-DD";
      if (v.endDay !== null && v.endDay !== undefined && (typeof v.endDay !== "string" || !isValidISODate(v.endDay))) {
        return "pause endDay YYYY-MM-DD";
      }
      if (typeof v.endDay === "string" && v.endDay < v.startDay) return "pause endDay before startDay";
    }
  }
  return null;
}

function validateCheckin(c: unknown, habits: DbHabitExport[]): string | null {
  if (typeof c !== "object" || c === null) return "must be object";
  const o = c as Record<string, unknown>;
  if (typeof o.id !== "string" || !o.id) return "id required";
  if (typeof o.habit_id !== "string" || !o.habit_id) return "habit_id required";
  if (typeof o.day !== "string" || !isValidISODate(o.day)) return "day YYYY-MM-DD";
  if (typeof o.completed !== "boolean") return "completed boolean";
  if (typeof o.created_at !== "string" || Number.isNaN(Date.parse(o.created_at))) return "created_at ISO";
  // Optional columns must be well-formed when present, under the same rules the
  // import route and PUT /api/checkins enforce. Absent stays legal: v1 bundles
  // never carried them, and "no key" means "leave what is stored" on import.
  if (o.value !== undefined && o.value !== null && (typeof o.value !== "number" || !Number.isFinite(o.value) || o.value < 0)) {
    return "value non-negative number or null";
  }
  if (
    o.note !== undefined &&
    o.note !== null &&
    (typeof o.note !== "string" || o.note.trim().length < 1 || o.note.trim().length > 500)
  ) {
    return "note 1-500 characters or null";
  }
  if (!habits.some((h) => h.id === o.habit_id)) return `habit_id ${o.habit_id} not in habits`;
  return null;
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  if (typeof v !== "number" || !Number.isInteger(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}
function isHexColor(s: unknown): boolean {
  return typeof s === "string" && /^#[0-9A-Fa-f]{6}$/.test(s);
}
function isISODate(s: unknown): boolean {
  return typeof s === "string" && !Number.isNaN(Date.parse(s));
}

/**
 * The check-in log as CSV — the portability counterpart to the JSON bundle.
 *
 * JSON is the restore format (it round-trips ids, target history, and pauses);
 * CSV is the *analysis* format: one row per check-in, human-readable, opening
 * in any spreadsheet. It deliberately carries no ids that matter and cannot
 * be re-imported — a backup that only existed as CSV could silently lose the
 * meaning of every past week, which is the one thing this app promises never
 * to do. Rows follow habit order then day, deterministically.
 */
export function buildCheckinsCsv(
  habits: readonly { id: string; name: string }[],
  checkins: readonly DbCheckin[],
): string {
  const names = new Map(habits.map((h) => [h.id, h.name]));
  // Habit position is looked up once per row, not twice per comparison: the
  // old comparator called findIndex inside the sort, which made the ordering
  // O(checkins × habits) — the export of a years-long log paid for it every
  // single time it was taken.
  const order = new Map(habits.map((h, i) => [h.id, i]));
  const rows = [...checkins].sort((a, b) => {
    const orderA = order.get(a.habit_id) ?? habits.length;
    const orderB = order.get(b.habit_id) ?? habits.length;
    if (orderA !== orderB) return orderA - orderB;
    return a.day < b.day ? -1 : a.day > b.day ? 1 : 0;
  });
  const lines = ["habit_name,day,completed,value,note"];
  for (const c of rows) {
    lines.push(
      [
        names.get(c.habit_id) ?? "",
        c.day,
        c.completed ? "true" : "false",
        c.value == null ? "" : String(c.value),
        typeof c.note === "string" ? c.note : "",
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\n") + "\n";
}

/** RFC 4180 quoting: quote when the cell contains a comma, quote, or newline. */
function csvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}
