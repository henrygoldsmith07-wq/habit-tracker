import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { supabaseEnv } from "./env";

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  // Without credentials the app must still serve its pages — the UI renders
  // a setup notice instead of data. Session refresh simply does not happen.
  let url: string;
  let anonKey: string;
  try {
    ({ url, anonKey } = supabaseEnv());
  } catch {
    return supabaseResponse;
  }

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options),
        );
      },
    },
  });

  // Refreshes the session cookie when needed. Authorization itself is
  // enforced by RLS on every query; the client also gates the UI.
  await supabase.auth.getUser();

  return supabaseResponse;
}
