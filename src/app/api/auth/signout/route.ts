import { NextResponse, type NextRequest } from "next/server";
import { destroySession, SESSION_COOKIE } from "@/lib/auth-server";

export async function POST(req: NextRequest) {
  const response = NextResponse.json({ ok: true });
  // Clear client-side first, then the server record (cookie value needed).
  destroySession(req.cookies.get(SESSION_COOKIE)?.value);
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
