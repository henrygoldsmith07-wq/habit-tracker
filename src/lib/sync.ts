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
 *  - Habit ids are remapped on replay. A habit created offline carries a
 *    synthetic `temp-` id in the UI, but the server mints a real id when the
 *    insert lands. Every later queued write for that habit (a check-in, a
 *    rename, a delete) still refers to the placeholder, which the server has
 *    never heard of — so without this the user's own work is silently dropped.
 */
import { MAX_WRITE_ATTEMPTS, dequeue, readQueue, safeStorage, writeQueue, type QueuedWrite } from "./storage";

export interface SyncError {
  message: string;
}

/** The exact surface of the database this module needs — nothing more. */
export interface SyncAdapter {
  upsertCheckin(p: {
    habit_id: string;
    day: string;
    completed: boolean;
    value?: number | null;
    note?: string | null;
  }): Promise<SyncError | null>;
  deleteCheckin(p: { habit_id: string; day: string }): Promise<SyncError | null>;
  /**
   * Resolves to the server-assigned habit id once the row exists.
   *
   * `created_day` is the client's calendar day of creation. It is part of the
   * payload, not an afterthought, because the habit's first target version is
   * anchored to it and only the client knows which day the person is in - an
   * offline habit replayed days later would otherwise be back-dated to whenever
   * the queue happened to drain.
   */
  insertHabit(p: {
    name: string;
    target_per_week: number;
    colour: string;
    sort_order: number;
    created_day: string;
    /** Rhythm: when the habit is expected. Never affects target_per_week. */
    schedule?: unknown;
  }): Promise<{ id: string } | SyncError>;
  /**
   * `effective_day` is the client's calendar day the change was made on, which
   * is what decides whether a retarget lands this week or the next. Optional
   * only for payloads queued by builds that predate it, which the server still
   * accepts and stamps with its own clock.
   */
  updateHabit(p: {
    id: string;
    name: string;
    target_per_week: number;
    colour: string;
    effective_day?: string;
    /** The person's own reason, preserved across a restore. */
    why?: string;
    /** Rhythm: when the habit is expected. Never affects target_per_week. */
    schedule?: unknown;
  }): Promise<SyncError | null>;
  archiveHabit(p: { id: string; archived: boolean; effective_day?: string }): Promise<SyncError | null>;
  deleteHabit(p: { id: string }): Promise<SyncError | null>;
}

export interface SyncRunResult {
  /** Queue item ids applied successfully. */
  applied: string[];
  /** Poisoned ids dropped after exhausting their attempts. */
  dropped: string[];
  /** True when the run stopped early on a retryable failure. */
  stoppedEarly: boolean;
  /**
   * Placeholder → server habit id, learned as inserts were applied. Callers
   * that keep optimistic rows need this to reconcile the UI afterwards.
   */
  idMap: Record<string, string>;
}

async function apply(
  adapter: SyncAdapter,
  item: QueuedWrite,
): Promise<{ error: SyncError | null; createdId?: string }> {
  switch (item.kind) {
    case "upsert_checkin": {
      const p = item.payload as {
        habit_id: string;
        day: string;
        completed: boolean;
        value?: number | null;
        note?: string | null;
      };
      return { error: await adapter.upsertCheckin(p) };
    }
    case "delete_checkin": {
      const p = item.payload as { habit_id: string; day: string };
      return { error: await adapter.deleteCheckin(p) };
    }
    case "insert_habit": {
      const p = item.payload as {
        name: string;
        target_per_week: number;
        colour: string;
        sort_order: number;
        created_day: string;
      };
      const out = await adapter.insertHabit(p);
      if (out && "id" in out) return { error: null, createdId: out.id };
      return { error: out ?? null };
    }
    case "update_habit": {
      const p = item.payload as {
        id: string;
        name: string;
        target_per_week: number;
        colour: string;
        effective_day: string;
        why: string;
        schedule?: unknown;
      };
      return { error: await adapter.updateHabit(p) };
    }
    case "archive_habit": {
      const p = item.payload as { id: string; archived: boolean };
      return { error: await adapter.archiveHabit(p) };
    }
    case "delete_habit": {
      const p = item.payload as { id: string };
      return { error: await adapter.deleteHabit(p) };
    }
  }
}

/**
 * The `temp-` id an optimistic insert was created under, if it recorded one.
 * Absent for inserts queued by older builds, which simply cannot be remapped.
 */
function placeholderIdOf(item: QueuedWrite): string | null {
  if (item.kind !== "insert_habit") return null;
  const p = item.payload as { temp_id?: unknown };
  return typeof p.temp_id === "string" && p.temp_id ? p.temp_id : null;
}

/** Does this queued write target the given habit id? */
function referencesHabit(item: QueuedWrite, habitId: string): boolean {
  const p = item.payload as { id?: string; habit_id?: string };
  if (item.kind === "insert_habit") return false;
  return p.id === habitId || p.habit_id === habitId;
}

/**
 * Rewrite references to remapped placeholder ids, so a queued write that
 * followed an insert addresses the habit the server actually created.
 */
function remapItem(item: QueuedWrite, idMap: ReadonlyMap<string, string>): QueuedWrite {
  if (idMap.size === 0) return item;
  const p = item.payload as { id?: string; habit_id?: string };
  const nextId = typeof p.id === "string" ? idMap.get(p.id) : undefined;
  const nextHabitId = typeof p.habit_id === "string" ? idMap.get(p.habit_id) : undefined;
  if (nextId === undefined && nextHabitId === undefined) return item;
  return {
    ...item,
    payload: {
      ...p,
      ...(nextId !== undefined ? { id: nextId } : {}),
      ...(nextHabitId !== undefined ? { habit_id: nextHabitId } : {}),
    },
  };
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
  const result: SyncRunResult = { applied: [], dropped: [], stoppedEarly: false, idMap: {} };
  // Survives across runs within one replay, and is persisted into the queue
  // as it is learned so an early stop does not lose the mapping.
  const idMap = new Map<string, string>();

  for (const original of readQueue(store)) {
    // An earlier iteration may have dropped this item along with a poisoned
    // insert. The loop is walking the initial snapshot, so skip anything no
    // longer in storage instead of applying a removed write (and reporting a
    // phantom early stop).
    if (!readQueue(store).some((q) => q.id === original.id)) continue;
    const item = remapItem(original, idMap);
    // A remapped item must be reflected in storage, or the next run would
    // replay the un-remapped payload against a placeholder id.
    if (item !== original) {
      writeQueue(readQueue(store).map((q) => (q.id === item.id ? item : q)), store);
    }

    let outcome: { error: SyncError | null; createdId?: string };
    try {
      outcome = await apply(adapter, item);
    } catch (e) {
      outcome = { error: { message: e instanceof Error ? e.message : String(e) } };
    }

    if (!outcome.error) {
      const placeholderId = placeholderIdOf(item);
      if (placeholderId && outcome.createdId) {
        idMap.set(placeholderId, outcome.createdId);
        result.idMap[placeholderId] = outcome.createdId;
        // Persist across everything still queued so a later replay — or a
        // replay after this run stopped — resolves the same way.
        writeQueue(
          readQueue(store).map((q) => remapItem(q, idMap)),
          store,
        );
      }
      dequeue(item.id, store);
      result.applied.push(item.id);
      continue;
    }

    const queue = readQueue(store);
    const idx = queue.findIndex((x) => x.id === item.id);
    if (idx !== -1) {
      if (queue[idx].attempts + 1 >= MAX_WRITE_ATTEMPTS) {
        // If this insert is being discarded, every later write aimed at its
        // placeholder is now an orphan: the habit will never exist, so those
        // writes can only ever 404. Drop them with it rather than spending
        // five more doomed attempts each, and rather than leaving the queue
        // reporting phantom work for a habit the user never got.
        const orphanId = placeholderIdOf(item);
        const surviving = queue.filter((x) => {
          if (x.id === item.id) return false;
          return !(orphanId && referencesHabit(x, orphanId));
        });
        writeQueue(surviving, store);
        for (const x of queue) {
          if (x.id === item.id || (orphanId && referencesHabit(x, orphanId))) {
            result.dropped.push(x.id);
          }
        }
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
