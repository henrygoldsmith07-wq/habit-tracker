"use client";

import { useCallback, useEffect, useState } from "react";
import type { AuthError, Session, User } from "@supabase/supabase-js";
import { createClient, isSupabaseConfigured } from "./supabaseClient";

export interface AuthState {
  user: User | null;
  session: Session | null;
  loading: boolean;
}

const notConfigured = {
  data: { user: null as User | null, session: null as Session | null },
  error: { message: "Supabase is not configured" } as AuthError,
};

export function useAuth(): AuthState & {
  signOut: () => Promise<{ error: AuthError | null }>;
  refresh: () => Promise<void>;
} {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  // Nothing to load when unconfigured, so start settled instead of
  // flipping state inside an effect.
  const [loading, setLoading] = useState(isSupabaseConfigured);

  const refresh = useCallback(async () => {
    // Without credentials there is no session to restore — the UI shows its
    // setup notice instead. Creating a client here would throw.
    if (!isSupabaseConfigured) return;
    const supabase = createClient();
    const { data } = await supabase.auth.getSession();
    setSession(data.session);
    setUser(data.session?.user ?? null);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    const supabase = createClient();
    let mounted = true;

    supabase.auth
      .getSession()
      .then(({ data }: { data: { session: Session | null } }) => {
        if (!mounted) return;
        setSession(data.session);
        setUser(data.session?.user ?? null);
        setLoading(false);
      })
      .catch(() => {
        if (mounted) setLoading(false);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      setUser(nextSession?.user ?? null);
      setLoading(false);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const signOut = useCallback(async () => {
    if (!isSupabaseConfigured) return notConfigured;
    const supabase = createClient();
    return supabase.auth.signOut();
  }, []);

  return { user, session, loading, signOut, refresh };
}

export async function signInWithPassword(email: string, password: string) {
  if (!isSupabaseConfigured) return notConfigured;
  const supabase = createClient();
  return supabase.auth.signInWithPassword({ email, password });
}

export async function signUpWithPassword(email: string, password: string) {
  if (!isSupabaseConfigured) return notConfigured;
  const supabase = createClient();
  return supabase.auth.signUp({ email, password });
}

export async function deleteAccount(): Promise<{ error: Error | null; habitsDeleted?: number; warning?: string }> {
  // The client cannot delete auth.users directly; a server endpoint deletes
  // all habit rows (checkins cascade) and then the user via service role.
  try {
    const res = await fetch("/api/account", { method: "DELETE" });
    const body = (await res.json().catch(() => ({}))) as { error?: string; habitsDeleted?: number; warning?: string };
    if (!res.ok) {
      return { error: new Error(body.error ?? `Delete failed: ${res.status}`) };
    }
    if (isSupabaseConfigured) {
      const supabase = createClient();
      await supabase.auth.signOut();
    }
    return { error: null, habitsDeleted: body.habitsDeleted, warning: body.warning };
  } catch (err) {
    return { error: err as Error };
  }
}
