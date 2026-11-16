import { NextResponse, type NextRequest } from "next/server";
import { crossOriginDenial, destroySession, SESSION_COOKIE } from "@/lib/auth-server";

export async function POST(req: NextRequest) {
  const csrf = crossOriginDenial(req);
  if (csrf) return csrf;
  const response = NextResponse.json({ ok: true });
  // Clear client-side first, then the server record (cookie value needed).
  // A database outage must still clear the cookie: signing out can never be
  // the thing that fails.
  await destroySession(req.cookies.get(SESSION_COOKIE)?.value).catch((err) => {
    console.error("Sign-out could not delete the server session record", err);
  });
  response.cookies.set({
    name: SESSION_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return response;
}
