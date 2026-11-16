import { NextResponse, type NextRequest } from "next/server";
import { countActiveHabits, insertHabit, setHabitOrder, toClient } from "@/lib/db";
import { json, requireUser } from "@/lib/auth-server";
import { MAX_ACTIVE_HABITS } from "@/lib/limits";
import { isValidISODate, localDayOf } from "@/lib/date";
import { normaliseSchedule } from "@/lib/schedule";
import { CLIENT_ID, HABIT_ID, HEX_COLOUR, isSortOrder, readJsonBody } from "@/lib/validation";

export async function POST(req: NextRequest) {
  const { user, denial } = await requireUser(req);
  if (denial) return denial;

  const body = await readJsonBody(req);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 80) return json({ error: "Habit name must be 1-80 characters" }, 400);
  const target = body.target_per_week;
  if (!Number.isInteger(target) || (target as number) < 1 || (target as number) > 7) {
    return json({ error: "target_per_week must be 1-7" }, 400);
  }
  // An unbounded number reaches an `integer` column and throws a DB 500, so
  // reject it here with every other field.
  if (body.sort_order !== undefined && !isSortOrder(body.sort_order)) {
    return json({ error: "sort_order must be a non-negative integer" }, 400);
  }
  // A client id makes a retried insert idempotent. It is validated so a
  // malformed value cannot reach the primary key.
  if (body.client_id !== undefined && (typeof body.client_id !== "string" || !CLIENT_ID.test(body.client_id))) {
    return json({ error: "client_id must be a UUID" }, 400);
  }
  const colour = typeof body.colour === "string" && HEX_COLOUR.test(body.colour) ? body.colour : "#6366f1";
  // The person's own reason, capped at the column's length. Optional and empty
  // by default — nobody is asked to write an essay to add a habit.
  const why = typeof body.why === "string" ? body.why.trim().slice(0, 200) : "";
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
    why,
    sort_order: body.sort_order === undefined ? undefined : (body.sort_order as number),
    createdDay,
    schedule,
    clientId: body.client_id as string | undefined,
  });
  return NextResponse.json(toClient(habit), { status: 201 });
}

/**
 * Persists the display order of the caller's habits.
 *
 * `sort_order` has lived in the schema from the first migration, but until now
 * nothing set it beyond "the order habits were added", so the Check-in and
 * Manage lists could not be arranged by what matters. This is a PATCH on the
 * habits collection rather than a nested route: an exact path, so there is no
 * chance of a dynamic-segment route shadowing it.
 *
 * `setHabitOrder` scopes every update to this user, so an id belonging to
 * another account (or one that no longer exists) is a no-op rather than an
 * error, and a habit omitted from the array keeps its stored position.
 */
export async function PATCH(req: NextRequest) {
  const { user, denial } = await requireUser(req);
  if (denial) return denial;

  const body = await readJsonBody(req);
  const order = body.order;
  if (!Array.isArray(order) || order.some((id) => typeof id !== "string" || !HABIT_ID.test(id))) {
    return json({ error: "order must be an array of habit ids" }, 400);
  }
  // A hard cap keeps a malformed client from asking for an unbounded write.
  await setHabitOrder(user.id, (order as string[]).slice(0, 256));

  return NextResponse.json({ ok: true });
}
