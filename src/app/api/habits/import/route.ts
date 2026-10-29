import { NextResponse, type NextRequest } from "next/server";
import { listHabits, upsertCheckin, upsertImportedHabit, withTransaction } from "@/lib/db";
import { json, requireUser } from "@/lib/auth-server";
import { MAX_ACTIVE_HABITS } from "@/lib/limits";
import { isValidISODate } from "@/lib/date";
import { findDuplicateCheckin } from "@/lib/exportImport";
import { HABIT_ID, HEX_COLOUR, readJsonBody } from "@/lib/validation";

/**
 * Bulk import of a validated export bundle. Ids are preserved so restoring a
 * backup merges faithfully instead of duplicating. Transactional: a bad row
 * aborts the whole batch rather than half-applying.
 */
export async function POST(req: NextRequest) {
  const { user, denial } = await requireUser(req);
  if (denial) return denial;

  const body = await readJsonBody(req);
  const rawHabits = body.habits;
  const rawCheckins = body.checkins;
  if (!Array.isArray(rawHabits) || !Array.isArray(rawCheckins)) {
    return json({ error: "habits and checkins arrays required" }, 400);
  }

  const habits: Array<{
    id: string;
    name: string;
    target_per_week: number;
    colour: string;
    sort_order: number;
    archived: boolean;
    /** Optional: v1 bundles predate the column. Absent becomes "". */
    why?: string;
    created_at: string;
    targets: Array<{ effectiveFrom: string; targetPerWeek: number }>;
    pauses: Array<{ startDay: string; endDay: string | null }>;
  }> = [];
  for (const raw of rawHabits) {
    const h = raw as Record<string, unknown>;
    if (typeof h.id !== "string" || !HABIT_ID.test(h.id) || h.id.startsWith("temp-")) {
      return json({ error: "habit id invalid" }, 400);
    }
    if (typeof h.name !== "string" || !h.name.trim() || h.name.trim().length > 80) {
      return json({ error: "habit name must be 1-80 characters" }, 400);
    }
    if (!Number.isInteger(h.target_per_week) || (h.target_per_week as number) < 1 || (h.target_per_week as number) > 7) {
      return json({ error: "target_per_week must be 1-7" }, 400);
    }
    if (typeof h.colour !== "string" || !HEX_COLOUR.test(h.colour)) return json({ error: "colour hex" }, 400);
    if (typeof h.sort_order !== "number" || !Number.isFinite(h.sort_order)) return json({ error: "sort_order number" }, 400);
    if (typeof h.archived !== "boolean") return json({ error: "archived boolean" }, 400);
    if (h.why !== undefined && (typeof h.why !== "string" || h.why.trim().length > 200)) {
      return json({ error: "why at most 200 characters" }, 400);
    }
    if (typeof h.created_at !== "string" || Number.isNaN(Date.parse(h.created_at))) {
      return json({ error: "created_at ISO" }, 400);
    }
    // Target history and pause intervals are optional (v1 bundles predate
    // them) but validated strictly when present: a malformed version would
    // silently change the meaning of weeks the person already lived through.
    const targets: Array<{ effectiveFrom: string; targetPerWeek: number }> = [];
    if (h.targets !== undefined) {
      if (!Array.isArray(h.targets)) return json({ error: "targets must be an array" }, 400);
      for (const t of h.targets as unknown[]) {
        const v = t as Record<string, unknown>;
        if (typeof v?.effectiveFrom !== "string" || !isValidISODate(v.effectiveFrom)) {
          return json({ error: "target effectiveFrom must be YYYY-MM-DD" }, 400);
        }
        if (!Number.isInteger(v.targetPerWeek) || (v.targetPerWeek as number) < 1 || (v.targetPerWeek as number) > 7) {
          return json({ error: "target targetPerWeek must be 1-7" }, 400);
        }
        targets.push({ effectiveFrom: v.effectiveFrom, targetPerWeek: v.targetPerWeek as number });
      }
    }
    const pauses: Array<{ startDay: string; endDay: string | null }> = [];
    if (h.pauses !== undefined) {
      if (!Array.isArray(h.pauses)) return json({ error: "pauses must be an array" }, 400);
      for (const p of h.pauses as unknown[]) {
        const v = p as Record<string, unknown>;
        if (typeof v?.startDay !== "string" || !isValidISODate(v.startDay)) {
          return json({ error: "pause startDay must be YYYY-MM-DD" }, 400);
        }
        const endDay = v.endDay === null || v.endDay === undefined ? null : v.endDay;
        if (endDay !== null && (typeof endDay !== "string" || !isValidISODate(endDay))) {
          return json({ error: "pause endDay must be YYYY-MM-DD" }, 400);
        }
        if (typeof endDay === "string" && endDay < v.startDay) {
          return json({ error: "pause endDay must not precede startDay" }, 400);
        }
        pauses.push({ startDay: v.startDay, endDay });
      }
    }
    habits.push({
      id: h.id,
      name: (h.name as string).trim(),
      target_per_week: h.target_per_week as number,
      colour: h.colour as string,
      sort_order: h.sort_order as number,
      archived: h.archived as boolean,
      why: typeof h.why === "string" ? h.why.trim().slice(0, 200) : "",
      created_at: h.created_at as string,
      targets,
      pauses,
    });
  }

  // Optional columns are accepted with the same rules PUT /api/checkins
  // enforces, so a bundle and a live write cannot disagree about what the
  // columns may hold. Presence is meaning here too: a key that is absent
  // leaves whatever is already stored (a restore merges rather than wipes),
  // while a present key — including an explicit null — is set authoritatively,
  // which is what "this bundle is the record" has to mean.
  const checkins: Array<{ habit_id: string; day: string; completed: boolean; value?: number | null; note?: string | null }> = [];
  for (const raw of rawCheckins) {
    const c = raw as Record<string, unknown>;
    if (typeof c.habit_id !== "string" || typeof c.day !== "string") {
      return json({ error: "checkin habit_id/day required" }, 400);
    }
    if (!isValidISODate(c.day) || typeof c.completed !== "boolean") {
      return json({ error: "checkin day/completed invalid" }, 400);
    }
    const checkin: { habit_id: string; day: string; completed: boolean; value?: number | null; note?: string | null } = {
      habit_id: c.habit_id as string,
      day: c.day as string,
      completed: c.completed as boolean,
    };
    if ("value" in c) {
      const v = c.value;
      if (v !== null && (typeof v !== "number" || !Number.isFinite(v) || v < 0)) {
        return json({ error: "checkin value must be a non-negative number or null" }, 400);
      }
      checkin.value = v === null ? null : (v as number);
    }
    if ("note" in c) {
      const n = c.note;
      if (n !== null && (typeof n !== "string" || n.trim().length < 1 || n.trim().length > 500)) {
        return json({ error: "checkin note must be 1-500 characters or null" }, 400);
      }
      checkin.note = n === null ? null : (n as string).trim();
    }
    checkins.push(checkin);
  }
  const duplicate = findDuplicateCheckin(checkins);
  if (duplicate) return json({ error: `duplicate checkin for ${duplicate}` }, 400);

  const knownIds = new Set(habits.map((h) => h.id));
  for (const c of checkins) {
    if (!knownIds.has(c.habit_id)) return json({ error: `checkin references unknown habit ${c.habit_id}` }, 400);
  }

  // Imports must not smuggle the active set past the cap. Archived rows are
  // always fine; only *new* active habits consume slots.
  const existing = await listHabits(user.id);
  const existingById = new Map(existing.map((h) => [h.id, h]));
  const existingActive = existing.filter((h) => !h.archived).length;
  const newActive = habits.filter((h) => h.archived === false && !existingById.has(h.id)).length;
  const reactivating = habits.filter((h) => {
    const current = existingById.get(h.id);
    return h.archived === false && current?.archived === true;
  }).length;
  if (existingActive + newActive + reactivating > MAX_ACTIVE_HABITS) {
    return json(
      { error: `Import would exceed the active habit limit (${MAX_ACTIVE_HABITS}) — archive habits first.` },
      400,
    );
  }

  let importedHabits = 0;
  let importedCheckins = 0;

  // The helper re-keys ids that another account already owns; track those
  // remappings so the bundle's check-ins follow their habit.
  const idMap = new Map<string, string>();

  await withTransaction(async (tx) => {
    for (const h of habits) {
      const effective = await upsertImportedHabit(user.id, h, tx);
      if (effective.id !== h.id) idMap.set(h.id, effective.id);
      importedHabits += 1;
    }
    for (const c of checkins) {
      // Ownership derives from the just-imported habits; failures here can
      // only mean the bundle referenced a habit that failed validation.
      const habitId = idMap.get(c.habit_id) ?? c.habit_id;
      if ((await upsertCheckin(user.id, { ...c, habit_id: habitId }, tx)) === "applied") {
        importedCheckins += 1;
      }
    }
  });

  return NextResponse.json({ ok: true, habits: importedHabits, checkins: importedCheckins });
}
