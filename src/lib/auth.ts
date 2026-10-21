"use client";

/**
 * Session state against this app's own cookie backend. The httpOnly cookie
 * is unreadable from JS by design — /api/me is the source of truth.
 */
import { useCallback, useEffect, useState } from "react";
import { signIn as authSignIn, signOut as authSignOut } from "next-auth/react";
import { clearLocalFootprint } from "./mirror";

export interface AuthUser {
  id: string;
  email: string;
}

export interface AuthState {
  user: AuthUser | null;
  loading: boolean;
}

/**
 * The one place the session is read, and the only caller of `/api/me`.
 *
 * Two components used to fetch it independently: the auth hook on mount, and
 * the sync engine before replaying a queue. That is two round-trips for one
 * fact, two places that could disagree about what "logged in" means, and two
 * places to forget that the cookie is httpOnly and therefore the only way to
 * know. Concurrent callers share a single in-flight request instead.
 */
let inFlight: Promise<AuthUser | null> | null = null;

export function fetchMe(): Promise<AuthUser | null> {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const res = await fetch("/api/me");
      if (!res.ok) return null;
      const body = (await res.json()) as { user: AuthUser | null };
      return body.user ?? null;
    } catch {
      // Offline or the server is unreachable. Null means "cannot confirm a
      // session", which is the safe reading for both callers.
      return null;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

/** True when a live session exists. Never throws. */
export async function sessionAlive(): Promise<boolean> {
  return (await fetchMe()) !== null;
}

export function useAuth(): AuthState & {
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
} {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const me = await fetchMe();
    setUser(me);
    setLoading(false);
  }, []);

  useEffect(() => {
    // `cancelled` guards the state update only; the shared request itself is
    // not abortable, and aborting it would cancel another component's read too.
    let cancelled = false;
    void fetchMe().then((me) => {
      if (cancelled) return;
      setUser(me);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Signing out wipes every local trace on this browser: the Pulse mirror,
  // the consent flag, the offline queue and any cached state.
  const signOut = useCallback(async () => {
    // `redirect: false` keeps the user on the page; the local wipe below is
    // the point of signing out and must not be skipped by a navigation.
    await authSignOut({ redirect: false }).catch(() => undefined);
    clearLocalFootprint();
    setUser(null);
  }, []);

  return { user, loading, refresh: load, signOut };
}

export async function signIn(email: string, password: string): Promise<{ error?: string }> {
  // Auth.js reports a rejected credential as `{ error }` rather than throwing.
  const res = await authSignIn("credentials", { email, password, redirect: false }).catch(
    () => ({ error: "network" }) as { error?: string },
  );
  if (res?.error) return { error: "Invalid email or password" };
  return {};
}

/**
 * Hands off to Google. This one DOES redirect — the OAuth consent screen is a
 * full navigation by nature — and Google returns the browser to `callbackUrl`
 * with the session cookie already set.
 */
export async function signInWithGoogle(callbackUrl = "/"): Promise<void> {
  await authSignIn("google", { callbackUrl });
}

export async function signUp(email: string, password: string): Promise<{ error?: string }> {
  const res = await fetch("/api/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    return { error: body.error ?? `Sign up failed (${res.status})` };
  }
  // Registration no longer mints a session; sign the new account straight in.
  return signIn(email, password);
}

export async function deleteAccount(): Promise<{
  error: Error | null;
  habitsDeleted?: number;
  warning?: string;
}> {
  try {
    const res = await fetch("/api/account", { method: "DELETE" });
    const body = (await res.json().catch(() => ({}))) as {
      error?: string;
      habitsDeleted?: number;
      warning?: string;
    };
    if (!res.ok) return { error: new Error(body.error ?? `Delete failed: ${res.status}`) };
    clearLocalFootprint();
    return { error: null, habitsDeleted: body.habitsDeleted, warning: body.warning };
  } catch (err) {
    return { error: err as Error };
  }
}
