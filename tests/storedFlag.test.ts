import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The opt-in flags (evening nudge, weekly focus) share one reactive mechanism,
 * `storedFlag`. It had no tests, and it is exactly the plumbing that breaks
 * quietly: a writer that forgets to notify leaves every reader on the tab
 * showing a stale value with nothing in the console to say why.
 *
 * `useStoredFlag` is a thin call into React's `useSyncExternalStore`, so React
 * is mocked here with just the slice that matters: a mounted subscriber
 * registers the listener `subscribe` hands back work for, and re-reads the
 * snapshot when it fires — precisely what React does when a subscribed store
 * changes. That makes the module's own contract testable without a DOM:
 *
 *  - a same-tab write is heard through `notifyStoredFlag` (React state alone
 *    cannot hear it, because no re-render is scheduled),
 *  - a notify for one key never wakes readers of another,
 *  - the server snapshot is always `false`, so an opt-in panel is never
 *    server-rendered and cannot cause a hydration mismatch,
 *  - `storage` events wake the reader only for the same key (the cross-tab path),
 *  - unsubscribing removes both the in-memory listener and the storage listener.
 */

interface Mounted {
  /** Re-reads the snapshot, as React does when a subscribed store changes. */
  fire: () => void;
  /** The subscription cleanup React runs on unmount. */
  unsub: () => void;
}

const mounted: Mounted[] = [];
const storageListeners: Array<(event: { key: string | null }) => void> = [];

vi.mock("react", () => ({
  useSyncExternalStore: (
    subscribe: (listener: () => void) => () => void,
    getSnapshot: () => unknown,
    getServerSnapshot: () => unknown,
  ) => {
    const fire = (): void => {
      void getSnapshot();
    };
    const unsub = subscribe(fire);
    mounted.push({ fire, unsub });
    return getServerSnapshot();
  },
}));

/**
 * The mocked module under test. Imported once, in `beforeAll`, so
 * `notifyStoredFlag` and every mounted hook share one listener registry —
 * importing the module twice would hand the two halves separate registries
 * and test nothing.
 */
const under = vi.hoisted(() => ({
  mod: null as null | (typeof import("../src/lib/storedFlag")),
}));

beforeAll(async () => {
  under.mod = await import("../src/lib/storedFlag");
});

function mountHook(key: string, read: () => boolean): Mounted {
  const { useStoredFlag } = under.mod!;
  useStoredFlag(key, read);
  const entry = mounted.at(-1);
  if (!entry) throw new Error("hook did not subscribe");
  return entry;
}

/** Wakes same-tab readers, through the module under test's own registry. */
function notify(key: string): void {
  under.mod!.notifyStoredFlag(key);
}

describe("stored flag as reactive state", () => {
  beforeEach(() => {
    mounted.length = 0;
    storageListeners.length = 0;
    (globalThis as { window?: unknown }).window = {
      addEventListener: (type: string, listener: (event: { key: string | null }) => void): void => {
        if (type === "storage") storageListeners.push(listener);
      },
      removeEventListener: (type: string, listener: (event: { key: string | null }) => void): void => {
        const at = storageListeners.indexOf(listener);
        if (at >= 0) storageListeners.splice(at, 1);
      },
    };
  });

  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  it("a same-tab write is heard through notifyStoredFlag", () => {
    let reads = 0;
    const hook = mountHook("flag-a", () => {
      reads += 1;
      return false;
    });
    expect(reads).toBe(0); // subscribed, nothing notified yet

    notify("flag-a");
    expect(reads).toBe(1);

    hook.fire();
    expect(reads).toBe(2);
  });

  it("a notify for one key never wakes readers of another", () => {
    let aReads = 0;
    let bReads = 0;
    mountHook("flag-a", () => {
      aReads += 1;
      return false;
    });
    mountHook("flag-b", () => {
      bReads += 1;
      return false;
    });

    notify("flag-a");
    expect(aReads).toBe(1);
    expect(bReads).toBe(0);
  });

  it("the server snapshot is always false", () => {
    // The read returns true, but the mock returns the server snapshot, which
    // the hook pins to `false` so server-rendered markup never carries an
    // opt-in panel.
    const { useStoredFlag } = under.mod!;
    expect(useStoredFlag("flag-a", () => true)).toBe(false);
  });

  it("notifying with no subscriber registered is a no-op", () => {
    expect(() => notify("never-subscribed")).not.toThrow();
  });

  it("a storage event wakes the reader only for the same key", () => {
    let reads = 0;
    mountHook("flag-a", () => {
      reads += 1;
      return false;
    });
    expect(storageListeners).toHaveLength(1); // the cross-tab listener

    storageListeners[0]({ key: "flag-b" });
    expect(reads).toBe(0);
    storageListeners[0]({ key: "flag-a" });
    expect(reads).toBe(1);
  });

  it("unsubscribing removes both the in-memory and the storage listener", () => {
    let reads = 0;
    const hook = mountHook("flag-a", () => {
      reads += 1;
      return false;
    });

    hook.unsub();
    notify("flag-a");
    expect(reads).toBe(0);
    expect(storageListeners).toHaveLength(0); // the storage event is detached too
  });
});

