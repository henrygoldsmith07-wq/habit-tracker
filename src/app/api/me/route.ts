import { NextResponse } from "next/server";
import { currentUser, json } from "@/lib/auth-server";

/** Who am I? 401 (not an error for the client — the signed-out state). */
export async function GET() {
  const user = await currentUser();
  if (!user) return json({ error: "Not authenticated" }, 401);
  return NextResponse.json({ user: { id: user.id, email: user.email } });
}
