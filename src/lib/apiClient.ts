"use client";

/**
 * The HTTP boundary for the client.
 *
 * Extracted from `useHabitData` so that exactly one place decides what a failed
 * request means. The distinction matters and is easy to get wrong per call
 * site: a 400 will fail identically forever and must be discarded, while a
 * network drop or a 500 is worth queueing. Getting that backwards either loses
 * a user's edit or retries one forever.
 *
 * Nothing here reads or writes habit state — it is transport only, which is
 * what makes it testable without React or a network.
 */

export type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; message: string };

/**
 * HTTP statuses that will fail identically on every retry — validation,
 * permission, not-found. Anything else (network, timeouts, 5xx) is worth
 * queueing. 401 is included on purpose: replaying while signed out would
 * burn retries for nothing.
 */
export function isPermanentHttpError(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

export function isOnline(): boolean {
  try {
    // Node 21+ exposes a global navigator without .onLine; treat unknown as online.
    return typeof navigator !== "undefined" && typeof navigator.onLine === "boolean"
      ? navigator.onLine
      : true;
  } catch {
    return true;
  }
}

/**
 * One request, one interpretation of its outcome.
 *
 * A thrown error is never propagated: callers branch on `ok` and get a status,
 * so no call site has to remember that a rejected fetch means "queue this".
 */
export async function api<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const res = await fetch(path, {
      headers: { "content-type": "application/json" },
      ...init,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, status: res.status, message: body.error ?? `Request failed (${res.status})` };
    }
    return { ok: true, data: body as T };
  } catch (e) {
    // Network failure — always treated as transient by callers.
    return { ok: false, status: 0, message: e instanceof Error ? e.message : "Network error" };
  }
}