import type { NextRequest } from "next/server";
import { deleteUserCascade, getWeekStart, setWeekStart } from "@/lib/db";
import { json, requireUser } from "@/lib/auth-server";
import { toWeekStart } from "@/lib/date";
import { readJsonBody } from "@/lib/validation";

export async function GET(req: NextRequest) {
  const { user, denial } = await requireUser(req);
  if (denial) return denial;
  return json({ weekStartDay: await getWeekStart(user.id) });
}

/**
 * Account-level preferences. Currently only the week boundary: which weekday
 * counts as the first day of a week, applied consistently to history,
 * resilience, streaks and the adaptive plan.
 */
export async function PATCH(req: NextRequest) {
  const { user, denial } = await requireUser(req);
  if (denial) return denial;

  const body = await readJsonBody(req);
  const raw = body.weekStartDay;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > 6) {
    return json({ error: "weekStartDay must be an integer 0-6" }, 400);
  }

  const weekStartDay = toWeekStart(raw);
  await setWeekStart(user.id, weekStartDay);
  return json({ ok: true, weekStartDay });
}

export async function DELETE(req: NextRequest) {
  const { user, denial } = await requireUser(req);
  if (denial) return denial;

  // Habits and their check-ins cascade; sessions die with the user. The
  // verified count is reported rather than assumed.
  const habitsDeleted = await deleteUserCascade(user.id);
  return json({ ok: true, habitsDeleted });
}
