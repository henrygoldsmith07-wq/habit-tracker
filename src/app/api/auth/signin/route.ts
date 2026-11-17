import { NextResponse, type NextRequest } from "next/server";
import {
  authenticate,
  crossOriginDenial,
  databaseUnavailable,
  issueSession,
  json,
  rateLimited,
  setSessionCookie,
} from "@/lib/auth-server";
import { clientIp, readJsonBody } from "@/lib/validation";

export async function POST(req: NextRequest) {
  // Same guard as the data routes: a cross-site form must not be able to log
  // the victim into an account the attacker controls.
  const csrf = crossOriginDenial(req);
  if (csrf) return csrf;
  const ip = clientIp(req.headers);
  if (rateLimited(ip)) return json({ error: "Too many attempts — try again later" }, 429);

  // A literal `null` body resolves from req.json(), so the old cast handed null
  // through and the first property read threw an HTML 500. The shared reader
  // reduces null/arrays/non-objects to {} so validation answers with a 400.
  const body = await readJsonBody(req);
  try {
    // readJsonBody only promises unknown values: a JSON number or object here
    // would otherwise reach authenticate's email.trim() and throw a 500.
    const email = typeof body.email === "string" ? body.email : "";
    const password = typeof body.password === "string" ? body.password : "";
    const user = await authenticate(email, password);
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
