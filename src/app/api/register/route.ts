import { type NextRequest } from "next/server";
import { databaseUnavailable, json, rateLimited, registerUser } from "@/lib/auth-server";

/**
 * Account creation with an email and password.
 *
 * Registration is this app's own concern, not Auth.js's, so it lives outside
 * the `/api/auth/*` namespace that the Auth.js catch-all handler owns. It no
 * longer issues a session itself: the client signs the new account in through
 * the `credentials` provider immediately afterwards, so there is exactly one
 * code path that mints a session.
 */
export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (rateLimited(ip)) return json({ error: "Too many attempts — try again later" }, 429);

  const body = (await req.json().catch(() => ({}))) as { email?: string; password?: string };
  try {
    const result = await registerUser(body.email ?? "", body.password ?? "");
    if (result.error || !result.user) return json({ error: result.error ?? "Signup failed" }, 400);
    return json({ user: { id: result.user.id, email: result.user.email } });
  } catch (err) {
    const denial = databaseUnavailable(err);
    if (denial) return denial;
    throw err;
  }
}
