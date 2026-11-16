import { NextResponse, type NextRequest } from "next/server";
import {
  crossOriginDenial,
  databaseUnavailable,
  issueSession,
  json,
  rateLimited,
  registerUser,
  setSessionCookie,
} from "@/lib/auth-server";
import { readJsonBody } from "@/lib/validation";

export async function POST(req: NextRequest) {
  const csrf = crossOriginDenial(req);
  if (csrf) return csrf;
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (rateLimited(ip)) return json({ error: "Too many attempts — try again later" }, 429);

  // Same boundary as sign-in: req.json() resolves to null for a literal null
  // body, which used to throw on property access. readJsonBody degrades it to
  // an empty object so the normal validation gives a clean 400.
  const body = await readJsonBody(req);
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
