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

  // Metadata is managed by PRESENCE, not value: an absent key leaves whatever
  // is stored (so a plain ✓ never wipes a note); a present key is set
  // authoritatively, and an explicit null clears it. Validate strictly, so a
  // malformed value can neither crash nor silently clear a real note.
  const upsertInput: { habit_id: string; day: string; completed: boolean; value?: number | null; note?: string | null } = {
    habit_id: habitId,
    day,
    completed: body.completed,
  };
  if ("value" in body) {
    const raw = body.value;
    if (raw !== null && (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0)) {
      return json({ error: "value must be a non-negative number or null" }, 400);
    }
    upsertInput.value = raw === null ? null : (raw as number);
  }
  if ("note" in body) {
    const raw = body.note;
    if (raw !== null && (typeof raw !== "string" || raw.trim().length < 1 || raw.trim().length > 500)) {
      return json({ error: "note must be 1-500 characters or null" }, 400);
    }
    upsertInput.note = raw === null ? null : (raw as string).trim();
  }

  const result: UpsertResult = await upsertCheckin(user.id, upsertInput);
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
