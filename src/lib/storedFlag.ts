import { useSyncExternalStore } from "react";

/**
 * A localStorage boolean flag as reactive state.
 *
 * Two readers had the same bug: they copied the flag into a `useState`
 * initializer once, so flipping the toggle on the Manage tab left the
 * Check-in tab showing the old value until a full reload — the feature looked
 * broken the first time anyone tried it. This hook reads through
 * `useSyncExternalStore` instead: in-memory listeners cover same-tab writes
 * (React state alone cannot, because no re-render is scheduled), and the
 * `storage` event covers other tabs. Writers notify via `notifyStoredFlag`.
 *
 * The server snapshot is always `false`, so an opt-in panel is never emitted
 * into server-rendered markup and cannot cause a hydration mismatch.
 */

const listeners = new Map<string, Set<() => void>>();

function subscribe(key: string, listener: () => void): () => void {
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
  }
  set.add(listener);
  const onStorage = (event: StorageEvent): void => {
    if (event.key === key) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    set.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Called by flag writers after persisting, so same-tab readers re-render. */
export function notifyStoredFlag(key: string): void {
  for (const listener of listeners.get(key) ?? []) listener();
}

/**
 * Reactive read of any primitive stored under `key`, not just a boolean.
 * Writers must call `notifyStoredFlag(key)` for same-tab updates; the storage
 * event covers other tabs. The server snapshot is `serverValue` so no stored
 * value is ever emitted into server-rendered markup.
 */
export function useStoredValue<T>(key: string, read: () => T, serverValue: T): T {
  return useSyncExternalStore(
    (listener) => subscribe(key, listener),
    () => {
      try {
        return read();
      } catch {
        return serverValue;
      }
    },
    () => serverValue,
  );
}

export function useStoredFlag(key: string, read: () => boolean): boolean {
  return useStoredValue(key, read, false);
}
