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
import { clientIp, readJsonBody } from "@/lib/validation";

export async function POST(req: NextRequest) {
  const csrf = crossOriginDenial(req);
  if (csrf) return csrf;
  const ip = clientIp(req.headers);
  if (rateLimited(ip)) return json({ error: "Too many attempts — try again later" }, 429);

  // Same boundary as sign-in: req.json() resolves to null for a literal null
  // body, which used to throw on property access. readJsonBody degrades it to
  // an empty object so the normal validation gives a clean 400.
  const body = await readJsonBody(req);
  try {
    // Same boundary as sign-in: only strings may reach the validators.
    const email = typeof body.email === "string" ? body.email : "";
    const password = typeof body.password === "string" ? body.password : "";
    const result = await registerUser(email, password);
    // Never distinguish "email already registered" from other validation
    // failures on the public endpoint: that is an account-enumeration oracle.
    // The form already offers a Sign in toggle for returning users.
    if (result.error || !result.user) return json({ error: "Could not create account with those details" }, 400);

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
