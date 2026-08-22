import { NextResponse, type NextRequest } from "next/server";
import { listCheckins, listHabits, toClient } from "@/lib/db";
import { requireUser } from "@/lib/auth-server";

/** One roundtrip for the whole signed-in dataset (habits + their check-ins). */
export async function GET(req: NextRequest) {
  const { user, denial } = await requireUser(req);
  if (denial) return denial;
  return NextResponse.json({
    habits: listHabits(user.id).map((h) => toClient(h)),
    checkins: listCheckins(user.id).map((c) => toClient(c)),
  });
}
