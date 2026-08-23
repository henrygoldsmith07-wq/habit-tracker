import { NextResponse, type NextRequest } from "next/server";
import { listCheckins, listHabits, toClient } from "@/lib/db";
import { requireUser } from "@/lib/auth-server";

/** One roundtrip for the whole signed-in dataset (habits + their check-ins). */
export async function GET(req: NextRequest) {
  const { user, denial } = await requireUser(req);
  if (denial) return denial;
  const [habits, checkins] = await Promise.all([listHabits(user.id), listCheckins(user.id)]);
  return NextResponse.json({
    habits: habits.map((h) => toClient(h)),
    checkins: checkins.map((c) => toClient(c)),
  });
}
