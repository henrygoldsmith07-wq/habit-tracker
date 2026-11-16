import { NextResponse, type NextRequest } from "next/server";
import {
  authenticate,
  databaseUnavailable,
  issueSession,
  json,
  rateLimited,
  setSessionCookie,
} from "@/lib/auth-server";
import { readJsonBody } from "@/lib/validation";

export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (rateLimited(ip)) return json({ error: "Too many attempts — try again later" }, 429);

  // A literal `null` body resolves from req.json(), so the old cast handed null
  // through and the first property read threw an HTML 500. The shared reader
  // reduces null/arrays/non-objects to {} so validation answers with a 400.
  const body = await readJsonBody(req);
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
