import { NextResponse, type NextRequest } from "next/server";
import {
  getWeekStart,
  listCheckins,
  listHabits,
  listPausesForUser,
  listTargetsForUser,
  toClient,
} from "@/lib/db";
import { requireUser } from "@/lib/auth-server";
import { normalisePauses } from "@/lib/pauses";

/**
 * One roundtrip for the whole signed-in dataset.
 *
 * Target history and pause intervals travel with it because the client cannot
 * derive them: without them every past week would be scored against today's
 * goal, which is precisely the reinterpretation this app must never perform.
 */
export async function GET(req: NextRequest) {
  const { user, denial } = await requireUser(req);
  if (denial) return denial;
  const [habits, checkins, targets, pauses, weekStartDay] = await Promise.all([
    listHabits(user.id),
    listCheckins(user.id),
    listTargetsForUser(user.id),
    listPausesForUser(user.id),
    getWeekStart(user.id),
  ]);

  return NextResponse.json({
    habits: habits.map((h) => toClient(h)),
    checkins: checkins.map((c) => toClient(c)),
    targets: Object.fromEntries(
      Object.entries(targets).map(([habitId, rows]) => [
        habitId,
        rows.map((t) => ({ effectiveFrom: t.effective_from, targetPerWeek: t.target_per_week })),
      ]),
    ),
    pauses: Object.fromEntries(
      Object.entries(pauses).map(([habitId, rows]) => [
        habitId,
        normalisePauses(rows.map((p) => ({ startDay: p.start_day, endDay: p.end_day }))),
      ]),
    ),
    weekStartDay,
  });
}