"use client";

import { useEffect, useState } from "react";
import { getProviders } from "next-auth/react";
import { signIn, signInWithGoogle, signUp } from "@/lib/auth";

/** Google's four-colour "G", inlined so the button needs no network image. */
function GoogleMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true">
      <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62Z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.81.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18Z" />
      <path fill="#FBBC05" d="M3.97 10.72a5.41 5.41 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3.01-2.33Z" />
      <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58Z" />
    </svg>
  );
}

export function AuthForm({ onSuccess }: { onSuccess?: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // Auth.js publishes what is actually configured, so the button appears only
  // where Google credentials are set rather than being gated on a second,
  // separately-maintained NEXT_PUBLIC_ flag that could drift out of sync.
  const [hasGoogle, setHasGoogle] = useState(false);

  useEffect(() => {
    let mounted = true;
    getProviders()
      .then((providers) => {
        if (mounted) setHasGoogle(Boolean(providers?.google));
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const fn = mode === "signin" ? signIn : signUp;
    const { error } = await fn(email.trim(), password);
    setLoading(false);
    if (error) {
      setError(error);
      return;
    }
    // The backend issued the session cookie; the parent re-reads auth + data.
    onSuccess?.();
  };

  return (
    <div className="w-full max-w-sm rounded-xl border border-line bg-surface p-6">
      <h2 className="mb-1 text-lg font-semibold">{mode === "signin" ? "Sign in" : "Create account"}</h2>
      <p className="mb-4 text-sm text-ink3">Your habits are private to your account.</p>
      {hasGoogle ? (
        <>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setLoading(true);
              void signInWithGoogle();
            }}
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-line bg-bg px-4 py-2 text-sm font-medium hover:bg-surface disabled:opacity-50"
          >
            <GoogleMark />
            Continue with Google
          </button>
          <div className="my-4 flex items-center gap-3">
            <span className="h-px flex-1 bg-line" />
            <span className="text-xs text-ink3">or</span>
            <span className="h-px flex-1 bg-line" />
          </div>
        </>
      ) : null}
      <form onSubmit={submit} className="space-y-3">
        <div>
          <label htmlFor="auth-email" className="mb-1 block text-sm font-medium">Email</label>
          <input
            id="auth-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="email"
            className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-accent"
            placeholder="you@example.com"
          />
        </div>
        <div>
          <label htmlFor="auth-password" className="mb-1 block text-sm font-medium">Password</label>
          <input
            id="auth-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoComplete={mode === "signin" ? "current-password" : "new-password"}
            minLength={8}
            className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-accent"
            placeholder="••••••••"
          />
        </div>
        {error ? <p role="alert" className="rounded-lg bg-dangersoft p-2 text-sm text-danger">{error}</p> : null}
        <button
          type="submit"
          disabled={loading}
          className="w-full rounded-lg bg-accent px-4 py-2 text-sm font-medium text-onaccent hover:opacity-90 disabled:opacity-50"
        >
          {loading ? "Please wait…" : mode === "signin" ? "Sign in" : "Create account"}
        </button>
      </form>
      <button
        type="button"
        onClick={() => {
          setMode(mode === "signin" ? "signup" : "signin");
          setError(null);
        }}
        className="mt-3 w-full text-sm text-ink3 hover:text-ink"
      >
        {mode === "signin" ? "Need an account? Sign up" : "Already have an account? Sign in"}
      </button>
    </div>
  );
}
