import { NextResponse, type NextRequest } from "next/server";
import {
  databaseUnavailable,
  issueSession,
  json,
  rateLimited,
  registerUser,
  setSessionCookie,
} from "@/lib/auth-server";

export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (rateLimited(ip)) return json({ error: "Too many attempts — try again later" }, 429);

  const body = (await req.json().catch(() => ({}))) as { email?: string; password?: string };
  try {
    const result = await registerUser(body.email ?? "", body.password ?? "");
    if (result.error || !result.user) return json({ error: result.error ?? "Signup failed" }, 400);

    const { token, maxAge } = await issueSession(result.user.id);
    const response = NextResponse.json({ user: { id: result.user.id, email: result.user.email } });
    setSessionCookie(response, token, maxAge);
    return response;
  } catch (err) {
    const denial = databaseUnavailable(err);
    if (denial) return denial;
    throw err;
  }
}
