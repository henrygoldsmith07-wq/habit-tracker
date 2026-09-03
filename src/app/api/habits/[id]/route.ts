import { NextResponse, type NextRequest } from "next/server";
import { countActiveHabits, deleteHabit, getHabit, toClient, updateHabit } from "@/lib/db";
import { json, requireUser } from "@/lib/auth-server";
import { MAX_ACTIVE_HABITS } from "@/lib/limits";

const HEX = /^#[0-9A-Fa-f]{6}$/;

/**
 * Partial update — rename/recolour/retarget and archiving all go through
 * here. Ownership is enforced by the scoped lookup: another user's habit id
 * is indistinguishable from a nonexistent one.
 */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { user, denial } = await requireUser(req);
  if (denial) return denial;

  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const fields: Parameters<typeof updateHabit>[2] = {};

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
    if (typeof body.colour !== "string" || !HEX.test(body.colour)) return json({ error: "colour hex" }, 400);
    fields.colour = body.colour;
  }
  if (body.archived !== undefined) {
    if (typeof body.archived !== "boolean") return json({ error: "archived boolean" }, 400);
    fields.archived = body.archived;
  }
  if (body.sort_order !== undefined && typeof body.sort_order === "number" && Number.isFinite(body.sort_order)) {
    fields.sort_order = body.sort_order;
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

  const updated = await updateHabit(user.id, id, fields);
  if (!updated) return json({ error: "Habit not found" }, 404);
  return NextResponse.json(toClient(updated));
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { user, denial } = await requireUser(req);
  if (denial) return denial;

  const { id } = await ctx.params;
  // Check-ins cascade via foreign keys.
  if (!(await deleteHabit(user.id, id))) return json({ error: "Habit not found" }, 404);
  return NextResponse.json({ ok: true });
}
