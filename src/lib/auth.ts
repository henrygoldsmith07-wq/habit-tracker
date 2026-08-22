"use client";

/**
 * Session state against this app's own cookie backend. The httpOnly cookie
 * is unreadable from JS by design — /api/me is the source of truth.
 */
import { useCallback, useEffect, useState } from "react";
import { clearLocalFootprint } from "./mirror";

export interface AuthUser {
  id: string;
  email: string;
}

export interface AuthState {
  user: AuthUser | null;
  loading: boolean;
}

export function useAuth(): AuthState & {
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
} {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/me");
      setUser(res.ok ? ((await res.json()) as { user: AuthUser }).user : null);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    fetch("/api/me")
      .then(async (res) => {
        if (!mounted) return;
        setUser(res.ok ? ((await res.json()) as { user: AuthUser }).user : null);
      })
      .catch(() => {
        if (mounted) setUser(null);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  // Signing out wipes every local trace on this browser: the Pulse mirror,
  // the consent flag, the offline queue and any cached state.
  const signOut = useCallback(async () => {
    await fetch("/api/auth/signout", { method: "POST" }).catch(() => undefined);
    clearLocalFootprint();
    setUser(null);
  }, []);

  return { user, loading, refresh, signOut };
}

export async function signIn(email: string, password: string): Promise<{ error?: string }> {
  const res = await fetch("/api/auth/signin", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (res.ok) return {};
  const body = await res.json().catch(() => ({}));
  return { error: body.error ?? `Sign in failed (${res.status})` };
}

export async function signUp(email: string, password: string): Promise<{ error?: string }> {
  const res = await fetch("/api/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (res.ok) return {};
  const body = await res.json().catch(() => ({}));
  return { error: body.error ?? `Sign up failed (${res.status})` };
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
