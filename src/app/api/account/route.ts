import type { NextRequest } from "next/server";
import { deleteUserCascade } from "@/lib/db";
import { json, requireUser } from "@/lib/auth-server";

export async function DELETE(req: NextRequest) {
  const { user, denial } = await requireUser(req);
  if (denial) return denial;

  // Habits and their check-ins cascade; sessions die with the user. The
  // verified count is reported rather than assumed.
  const habitsDeleted = await deleteUserCascade(user.id);
  return json({ ok: true, habitsDeleted });
}
