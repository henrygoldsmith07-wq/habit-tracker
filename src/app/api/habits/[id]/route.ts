import { NextResponse, type NextRequest } from "next/server";
import {
  countActiveHabits,
  deleteHabit,
  getHabit,
  toClient,
  updateHabit,
  withTransaction,
} from "@/lib/db";
import { json, requireUser } from "@/lib/auth-server";
import { MAX_ACTIVE_HABITS } from "@/lib/limits";
import { isValidISODate, localDayOf } from "@/lib/date";
import { normaliseSchedule } from "@/lib/schedule";
import { HEX_COLOUR, isSortOrder, readJsonBody } from "@/lib/validation";

/**
 * Partial update — rename/recolour/retarget and archiving all go through
 * here. Ownership is enforced by the scoped lookup: another user's habit id
 * is indistinguishable from a nonexistent one.
 *
 * Two things are recorded as *intervals* rather than overwritten:
 *  - A target change starts a new version effective from the day it was made,
 *    so it cannot re-score weeks that already happened.
 *  - Archiving opens a pause interval, and restoring closes it. An archived
 *    habit is one the person deliberately set aside; the weeks it spent
 *    archived are excluded from its ledger rather than recorded as failures.
 */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { user, denial } = await requireUser(req);
  if (denial) return denial;

  const { id } = await ctx.params;
  const body = await readJsonBody(req);
  const fields: Parameters<typeof updateHabit>[2] = {};

  // The client knows which calendar day the person is actually living on; the
  // server only guesses from its own clock. Prefer the client when it sends a
  // well-formed day.
  let effectiveDay = localDayOf(new Date().toISOString());
  if (body.effective_day !== undefined) {
    if (typeof body.effective_day !== "string" || !isValidISODate(body.effective_day)) {
      return json({ error: "effective_day must be YYYY-MM-DD" }, 400);
    }
    effectiveDay = body.effective_day;
  }

  if (body.name !== undefined) {
    if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 80) {
      return json({ error: "name must be 1-80 characters" }, 400);
    }
    fields.name = body.name.trim();
  }
  if (body.target_per_week !== undefined) {
    const t = body.target_per_week;
    if (!Number.isInteger(t) || (t as number) < 1 || (t as number) > 7) {
      return json({ error: "target_per_week must be 1-7" }, 400);
    }
    fields.target_per_week = t as number;
  }
  if (body.colour !== undefined) {
    if (typeof body.colour !== "string" || !HEX_COLOUR.test(body.colour)) return json({ error: "colour hex" }, 400);
    fields.colour = body.colour;
  }
  // The person's own reason. Trimming and capping happen here so a value the
  // client sent oversized can never reach the database and fail a check
  // constraint.
  if (body.why !== undefined) {
    if (typeof body.why !== "string" || body.why.trim().length > 200) {
      return json({ error: "why must be at most 200 characters" }, 400);
    }
    fields.why = body.why.trim();
  }
  if (body.archived !== undefined) {
    if (typeof body.archived !== "boolean") return json({ error: "archived boolean" }, 400);
    fields.archived = body.archived;
  }
  if (body.sort_order !== undefined) {
    if (!isSortOrder(body.sort_order)) return json({ error: "sort_order must be a non-negative integer" }, 400);
    fields.sort_order = body.sort_order;
  }
  if (body.schedule !== undefined) {
    // The whole rhythm is replaced, not merged: a request that sends a
    // specific_days schedule must be able to clear an interval in the same
    // breath, which a per-field merge could not express.
    fields.schedule = normaliseSchedule(body.schedule);
  }

  // Restoring counts as adding: an archived habit re-entering the active set
  // must respect the same cap. Archiving itself is always allowed.
  if (fields.archived === false) {
    const current = await getHabit(user.id, id);
    if (!current) return json({ error: "Habit not found" }, 404);
    if (current.archived && (await countActiveHabits(user.id)) >= MAX_ACTIVE_HABITS) {
      return json(
        { error: `Active habit limit (${MAX_ACTIVE_HABITS}) reached — archive one to make room.` },
        400,
      );
    }
  }

  // The habit row and its interval records move together: a habit can never be
  // archived without a pause, or paused without being archived. updateHabit
  // owns the pause rule so it holds for every caller, not just this route.
  const updated = await withTransaction(async (tx) =>
    updateHabit(user.id, id, fields, { effectiveDay, client: tx }),
  );
  if (!updated) return json({ error: "Habit not found" }, 404);
  return NextResponse.json(toClient(updated));
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { user, denial } = await requireUser(req);
  if (denial) return denial;

  const { id } = await ctx.params;
  // Check-ins, target versions and pause intervals all cascade via foreign keys.
  if (!(await deleteHabit(user.id, id))) return json({ error: "Habit not found" }, 404);
  return NextResponse.json({ ok: true });
}
