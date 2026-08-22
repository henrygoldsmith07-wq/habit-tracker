/**
 * Durable local persistence helpers with corruption handling and offline queue.
 * Corrupted storage must never crash the app; writes made offline are queued,
 * deduped per (habit, day), and replayed on reconnect without duplicates.
 */

export interface QueuedWrite {
  id: string;
  kind:
    | "upsert_checkin"
    | "delete_checkin"
    | "insert_habit"
    | "update_habit"
    | "archive_habit"
    | "delete_habit";
  payload: unknown;
  attempts: number;
  createdAt: string;
}

const QUEUE_KEY = "habit-tracker-offline-queue-v1";

/**
 * A write that has failed this many times is treated as poison and dropped on
 * the next flush instead of blocking every later queued change forever.
 */
export const MAX_WRITE_ATTEMPTS = 5;
const CACHE_KEY = "habit-tracker-cache-v1";

/**
 * Heartbeat key bumped after every local data change. Other open tabs hear
 * the `storage` event on it and re-sync — cross-tab staleness without any
 * network dependency.
 */
export const DATA_CHANGED_KEY = "habit-tracker-data-changed-at";

/** Signal other tabs (never this one — storage events don't fire locally). */
export function notifyDataChanged(storage: Storage | null = safeStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(DATA_CHANGED_KEY, String(Date.now()));
  } catch {
    // Blocked storage loses tab-to-tab nudging only; the app itself continues.
  }
}

export { QUEUE_KEY, CACHE_KEY };

export function readQueue(storage: Storage | null = safeStorage()): QueuedWrite[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error("queue_not_array");
    return parsed.filter(isQueuedWrite);
  } catch {
    // Corrupted queue — clear it so the app can continue.
    try {
      storage.removeItem(QUEUE_KEY);
    } catch {
      // ignore
    }
    return [];
  }
}

export function writeQueue(queue: QueuedWrite[], storage: Storage | null = safeStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // Quota or blocked — app continues without queue.
  }
}

export function enqueue(
  write: Omit<QueuedWrite, "id" | "attempts" | "createdAt">,
  storage: Storage | null = safeStorage(),
): void {
  const queue = readQueue(storage);
  const next: QueuedWrite = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    attempts: 0,
    createdAt: new Date().toISOString(),
    ...write,
  };
  // For idempotent checkin ops, collapse older duplicates for the same habit:day.
  // Habit mutations of the same kind collapse per habit id (latest wins), so
  // repeated offline renames/archives cannot grow the queue unboundedly.
  if (write.kind === "upsert_checkin" || write.kind === "delete_checkin") {
    const payload = write.payload as { habit_id?: string; day?: string };
    const key = `${payload.habit_id}:${payload.day}`;
    const filtered = queue.filter((q) => {
      if (q.kind !== "upsert_checkin" && q.kind !== "delete_checkin") return true;
      const p = q.payload as { habit_id?: string; day?: string };
      return `${p.habit_id}:${p.day}` !== key;
    });
    filtered.push(next);
    writeQueue(filtered, storage);
  } else if (
    (write.kind === "update_habit" || write.kind === "archive_habit") &&
    typeof (write.payload as { id?: string }).id === "string"
  ) {
    const habitId = (write.payload as { id: string }).id;
    const filtered = queue.filter((q) => !(q.kind === write.kind && (q.payload as { id?: string }).id === habitId));
    filtered.push(next);
    writeQueue(filtered, storage);
  } else {
    queue.push(next);
    writeQueue(queue, storage);
  }
}

export function dequeue(id: string, storage: Storage | null = safeStorage()): void {
  const queue = readQueue(storage);
  writeQueue(
    queue.filter((q) => q.id !== id),
    storage,
  );
}

/**
 * Drop queued check-in writes that a newer direct write has superseded.
 * Without this, a stale offline toggle replayed later would overwrite the
 * newer value the user set once back online (LWW at the wrong layer).
 * Pass `day` to target one day, omit it to drop every pending write for the
 * habit's check-ins.
 */
export function dropQueuedForCheckin(
  habitId: string,
  day?: string,
  storage: Storage | null = safeStorage(),
): number {
  const queue = readQueue(storage);
  const kept = queue.filter((q) => {
    if (q.kind !== "upsert_checkin" && q.kind !== "delete_checkin") return true;
    const p = q.payload as { habit_id?: string; day?: string };
    if (p.habit_id !== habitId) return true;
    return day !== undefined && p.day !== day;
  });
  if (kept.length !== queue.length) writeQueue(kept, storage);
  return queue.length - kept.length;
}

/**
 * Drop queued writes touching a habit.
 *
 * - After a successful *delete*: omit `kinds` to purge everything for that
 *   habit — replaying a queued insert would resurrect a ghost habit, and
 *   replaying its check-ins would fail on the vanished foreign key forever.
 * - After a successful *update/archive*: pass `kinds` to purge only the
 *   superseded kind. An offline rename and an online archive touch different
 *   fields and must both survive; two archives must not.
 */
export function dropQueuedForHabit(
  habitId: string,
  kinds?: readonly QueuedWrite["kind"][],
  storage: Storage | null = safeStorage(),
): number {
  const queue = readQueue(storage);
  const kept = queue.filter((q) => {
    if (kinds && !kinds.includes(q.kind)) return true;
    const p = q.payload as { id?: string; habit_id?: string };
    return p.id !== habitId && p.habit_id !== habitId;
  });
  if (kept.length !== queue.length) writeQueue(kept, storage);
  return queue.length - kept.length;
}

export function safeStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Safe JSON parse with fallback; clears corrupted key. */
export function safeGetJSON<T>(key: string, fallback: T, storage: Storage | null = safeStorage()): T {
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(key);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    try {
      storage.removeItem(key);
    } catch {
      // ignore
    }
    return fallback;
  }
}

export function safeSetJSON(key: string, value: unknown, storage: Storage | null = safeStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function isQueuedWrite(v: unknown): v is QueuedWrite {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.id === "string" &&
    typeof o.kind === "string" &&
    typeof o.createdAt === "string" &&
    typeof o.attempts === "number" &&
    "payload" in o
  );
}

export const CACHE = {
  key: CACHE_KEY,
  read<T>(fallback: T, storage: Storage | null = safeStorage()): T {
    return safeGetJSON(CACHE_KEY, fallback, storage);
  },
  write(value: unknown, storage: Storage | null = safeStorage()): boolean {
    return safeSetJSON(CACHE_KEY, value, storage);
  },
  clear(storage: Storage | null = safeStorage()): void {
    try {
      storage?.removeItem(CACHE_KEY);
    } catch {
      // ignore
    }
  },
};
