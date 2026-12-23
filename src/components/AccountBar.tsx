"use client";

import { deleteAccount, useAuth } from "@/lib/auth";
import { useState } from "react";

export function AccountBar() {
  const { user, loading, signOut } = useAuth();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; ok: boolean } | null>(null);

  if (loading) return <p className="text-xs text-ink3">Checking session…</p>;
  if (!user) return null;

  const handleDelete = async () => {
    if (!confirm("Delete your account and all habits/check-ins? This cannot be undone. Export first if you need a backup.")) return;
    setBusy(true);
    setStatus(null);
    const { error, habitsDeleted, warning } = await deleteAccount();
    setBusy(false);
    if (error) {
      setStatus({ text: error.message, ok: false });
      return;
    }
    // Let the verified result register before handing back a fresh app.
    setStatus({
      ok: true,
      text: `Deleted ${habitsDeleted ?? 0} habit${habitsDeleted === 1 ? "" : "s"} and all check-ins.${warning ? ` ${warning}` : ""}`,
    });
    setTimeout(() => window.location.reload(), 1500);
  };

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="text-ink3">Signed in as <strong className="text-ink">{user.email}</strong></span>
      <button
        type="button"
        onClick={() => {
          void signOut().then(() => window.location.reload());
        }}
        className="rounded-lg border border-line bg-surface px-2 py-1 hover:bg-line"
      >
        Sign out
      </button>
      <button type="button" onClick={() => void handleDelete()} disabled={busy} className="rounded-lg border border-danger bg-dangersoft px-2 py-1 text-danger transition-colors hover:bg-danger hover:text-onaccent disabled:opacity-50">
        {busy ? "Deleting…" : "Delete account"}
      </button>
      {status ? (
        <span role={status.ok ? "status" : "alert"} className={status.ok ? "text-ink2" : "text-danger"}>
          {status.text}
        </span>
      ) : null}
    </div>
  );
}
