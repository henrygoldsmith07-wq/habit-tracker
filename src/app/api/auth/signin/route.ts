import { NextResponse, type NextRequest } from "next/server";
import {
  authenticate,
  databaseUnavailable,
  issueSession,
  json,
  rateLimited,
  setSessionCookie,
} from "@/lib/auth-server";

export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (rateLimited(ip)) return json({ error: "Too many attempts — try again later" }, 429);

  const body = (await req.json().catch(() => ({}))) as { email?: string; password?: string };
  try {
    const user = await authenticate(body.email ?? "", body.password ?? "");
    if (!user) return json({ error: "Invalid email or password" }, 401);

    const { token, maxAge } = await issueSession(user.id);
    const response = NextResponse.json({ user: { id: user.id, email: user.email } });
    setSessionCookie(response, token, maxAge);
    return response;
  } catch (err) {
    const denial = databaseUnavailable(err);
    if (denial) return denial;
    throw err;
  }
}
