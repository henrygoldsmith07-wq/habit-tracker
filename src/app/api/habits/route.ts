import { NextResponse, type NextRequest } from "next/server";
import { countActiveHabits, insertHabit, toClient } from "@/lib/db";
import { json, requireUser } from "@/lib/auth-server";
import { MAX_ACTIVE_HABITS } from "@/lib/limits";
import { isValidISODate, localDayOf } from "@/lib/date";
import { normaliseSchedule } from "@/lib/schedule";

const HEX = /^#[0-9A-Fa-f]{6}$/;

export async function POST(req: NextRequest) {
  const { user, denial } = await requireUser(req);
  if (denial) return denial;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 80) return json({ error: "Habit name must be 1-80 characters" }, 400);
  const target = body.target_per_week;
  if (!Number.isInteger(target) || (target as number) < 1 || (target as number) > 7) {
    return json({ error: "target_per_week must be 1-7" }, 400);
  }
  const colour = typeof body.colour === "string" && HEX.test(body.colour) ? body.colour : "#6366f1";
  // The client's calendar day, when it sends a well-formed one: the habit's
  // first target version is anchored to the day the person created it, in the
  // calendar they actually live in.
  let createdDay = localDayOf(new Date().toISOString());
  if (body.created_day !== undefined) {
    if (typeof body.created_day !== "string" || !isValidISODate(body.created_day)) {
      return json({ error: "created_day must be YYYY-MM-DD" }, 400);
    }
    createdDay = body.created_day;
  }

  // The cap is on *active* habits — archiving frees a slot, deleting is not required.
  if ((await countActiveHabits(user.id)) >= MAX_ACTIVE_HABITS) {
    return json(
      { error: `Active habit limit (${MAX_ACTIVE_HABITS}) reached — archive one to make room.` },
      400,
    );
  }

  // Rhythm: when the habit is expected. normaliseSchedule is the trust
  // boundary — a hand-crafted body with interval_days: 0 or schedule_days: [99]
  // degrades to the flexible weekly habit rather than being stored.
  const schedule = normaliseSchedule(body.schedule);

  const habit = await insertHabit(user.id, {
    name,
    target_per_week: target as number,
    colour,
    sort_order: typeof body.sort_order === "number" && Number.isFinite(body.sort_order) ? (body.sort_order as number) : undefined,
    createdDay,
    schedule,
  });
  return NextResponse.json(toClient(habit), { status: 201 });
}
