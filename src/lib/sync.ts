/**
 * The offline replay engine, extracted from the React hook so its behaviour
 * is testable without a browser or a running database.
 *
 * Semantics (deliberately small and documented):
 *  - Writes replay in queue order; the queue stops at the first retryable
 *    failure so ordering between dependent writes is preserved.
 *  - A write that has failed MAX_WRITE_ATTEMPTS times is poison: it is
 *    dropped (counted in the result) instead of blocking the queue forever.
 *  - Conflict rule: last write wins at the *user action* layer. A direct
 *    online mutation purges any queued writes for the same target
 *    (see storage.dropQueuedForCheckin / dropQueuedForHabit), so a stale
 *    offline edit can never overwrite a newer decision made online.
 */
import { MAX_WRITE_ATTEMPTS, dequeue, readQueue, safeStorage, writeQueue, type QueuedWrite } from "./storage";

export interface SyncError {
  message: string;
}

/** The exact surface of the database this module needs — nothing more. */
export interface SyncAdapter {
  upsertCheckin(p: { habit_id: string; day: string; completed: boolean }): Promise<SyncError | null>;
  deleteCheckin(p: { habit_id: string; day: string }): Promise<SyncError | null>;
  insertHabit(p: { name: string; target_per_week: number; colour: string; sort_order: number }): Promise<SyncError | null>;
  updateHabit(p: { id: string; name: string; target_per_week: number; colour: string }): Promise<SyncError | null>;
  archiveHabit(p: { id: string; archived: boolean }): Promise<SyncError | null>;
  deleteHabit(p: { id: string }): Promise<SyncError | null>;
}

export interface SyncRunResult {
  /** Queue item ids applied successfully. */
  applied: string[];
  /** Poisoned ids dropped after exhausting their attempts. */
  dropped: string[];
  /** True when the run stopped early on a retryable failure. */
  stoppedEarly: boolean;
}

async function apply(adapter: SyncAdapter, item: QueuedWrite): Promise<SyncError | null> {
  switch (item.kind) {
    case "upsert_checkin": {
      const p = item.payload as { habit_id: string; day: string; completed: boolean };
      return adapter.upsertCheckin(p);
    }
    case "delete_checkin": {
      const p = item.payload as { habit_id: string; day: string };
      return adapter.deleteCheckin(p);
    }
    case "insert_habit": {
      const p = item.payload as { name: string; target_per_week: number; colour: string; sort_order: number };
      return adapter.insertHabit(p);
    }
    case "update_habit": {
      const p = item.payload as { id: string; name: string; target_per_week: number; colour: string };
      return adapter.updateHabit(p);
    }
    case "archive_habit": {
      const p = item.payload as { id: string; archived: boolean };
      return adapter.archiveHabit(p);
    }
    case "delete_habit": {
      const p = item.payload as { id: string };
      return adapter.deleteHabit(p);
    }
  }
}

/**
 * Replay the persisted queue through `adapter`. Reads and writes the same
 * storage keys the app uses, so it can run against real or fake storage.
 */
export async function runSyncQueue(
  adapter: SyncAdapter,
  storage?: Storage | null,
): Promise<SyncRunResult> {
  // `undefined` means "use real localStorage"; explicit null stays a no-op
  // store for tests. Passing storage ?? null here would silently disable
  // replay on every production call path.
  const store = storage === undefined ? safeStorage() : storage;
  const result: SyncRunResult = { applied: [], dropped: [], stoppedEarly: false };

  for (const item of readQueue(store)) {
    let error: SyncError | null = null;
    try {
      error = await apply(adapter, item);
    } catch (e) {
      error = { message: e instanceof Error ? e.message : String(e) };
    }

    if (!error) {
      dequeue(item.id, store);
      result.applied.push(item.id);
      continue;
    }

    const queue = readQueue(store);
    const idx = queue.findIndex((x) => x.id === item.id);
    if (idx !== -1) {
      if (queue[idx].attempts + 1 >= MAX_WRITE_ATTEMPTS) {
        writeQueue(
          queue.filter((x) => x.id !== item.id),
          store,
        );
        result.dropped.push(item.id);
        continue;
      }
      queue[idx].attempts += 1;
      writeQueue(queue, store);
    }
    // Stop on first retryable failure to preserve order.
    result.stoppedEarly = true;
    break;
  }

  return result;
}
