import { NextResponse, type NextRequest } from "next/server";
import { deleteCheckin, upsertCheckin, type UpsertResult } from "@/lib/db";
import { json, requireUser } from "@/lib/auth-server";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Idempotent upsert — the replay target for offline queue writes. */
export async function PUT(req: NextRequest) {
  const { user, denial } = await requireUser(req);
  if (denial) return denial;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const habitId = typeof body.habit_id === "string" ? body.habit_id : "";
  const day = typeof body.day === "string" ? body.day : "";
  if (!habitId) return json({ error: "habit_id required" }, 400);
  if (!DAY.test(day)) return json({ error: "day must be YYYY-MM-DD" }, 400);
  if (typeof body.completed !== "boolean") return json({ error: "completed boolean" }, 400);

  const result: UpsertResult = await upsertCheckin(user.id, {
    habit_id: habitId,
    day,
    completed: body.completed,
  });
  if (result === "unknown-habit") return json({ error: "Habit not found" }, 404);
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const { user, denial } = await requireUser(req);
  if (denial) return denial;

  const url = new URL(req.url);
  const habitId = url.searchParams.get("habit_id") ?? "";
  const day = url.searchParams.get("day") ?? "";
  if (!habitId || !DAY.test(day)) return json({ error: "habit_id and day required" }, 400);

  await deleteCheckin(user.id, habitId, day); // deleting nothing is fine — idempotent
  return NextResponse.json({ ok: true });
}
