import { describe, expect, it } from "vitest";
import { runSyncQueue, type SyncAdapter } from "../src/lib/sync";
import { MAX_WRITE_ATTEMPTS, enqueue, readQueue } from "../src/lib/storage";

function fakeStorage(): Storage {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  } as unknown as Storage;
}

/** Adapter whose every operation succeeds and records the calls it saw. */
function okAdapter(calls: string[] = []): SyncAdapter {
  const record = (name: string) => () => {
    calls.push(name);
    return Promise.resolve(null);
  };
  return {
    upsertCheckin: (p) => {
      calls.push(`upsert:${p.habit_id}:${p.day}:${p.completed}`);
      return Promise.resolve(null);
    },
    deleteCheckin: (p) => {
      calls.push(`delete:${p.habit_id}:${p.day}`);
      return Promise.resolve(null);
    },
    insertHabit: record("insert"),
    updateHabit: record("update"),
    archiveHabit: record("archive"),
    deleteHabit: record("deleteHabit"),
  };
}

describe("offline sync queue behaviour", () => {
  it("replays writes in order", async () => {
    const storage = fakeStorage();
    enqueue({ kind: "upsert_checkin", payload: { habit_id: "h1", day: "2025-07-01", completed: true } }, storage);
    enqueue({ kind: "upsert_checkin", payload: { habit_id: "h1", day: "2025-07-02", completed: true } }, storage);
    const calls: string[] = [];
    const run = await runSyncQueue(okAdapter(calls), storage);
    expect(run.applied).toHaveLength(2);
    expect(run.dropped).toEqual([]);
    expect(run.stoppedEarly).toBe(false);
    expect(calls[0]).toBe("upsert:h1:2025-07-01:true");
    expect(calls[1]).toBe("upsert:h1:2025-07-02:true");
    expect(readQueue(storage)).toEqual([]);
  });

  it("stops at the first retryable failure and preserves what came after", async () => {
    const storage = fakeStorage();
    enqueue({ kind: "upsert_checkin", payload: { habit_id: "h1", day: "2025-07-01", completed: true } }, storage);
    enqueue({ kind: "upsert_checkin", payload: { habit_id: "h1", day: "2025-07-02", completed: true } }, storage);
    let attempts = 0;
    const adapter: SyncAdapter = {
      ...okAdapter(),
      upsertCheckin: () => {
        attempts += 1;
        // First item fails once; on the next run everything succeeds.
        return attempts === 1 ? Promise.resolve({ message: "network" }) : Promise.resolve(null);
      },
    };
    const first = await runSyncQueue(adapter, storage);
    expect(first.applied).toEqual([]);
    expect(first.stoppedEarly).toBe(true);
    expect(readQueue(storage)).toHaveLength(2);
    // Second run replays both, in order.
    const second = await runSyncQueue(adapter, storage);
    expect(second.applied).toHaveLength(2);
    expect(readQueue(storage)).toEqual([]);
  });

  it("drops a poisoned write at the attempt cap instead of blocking forever", async () => {
    const storage = fakeStorage();
    enqueue({ kind: "archive_habit", payload: { id: "h-poison", archived: true } }, storage);
    enqueue({ kind: "upsert_checkin", payload: { habit_id: "h1", day: "2025-07-01", completed: true } }, storage);

    let archives = 0;
    const adapter: SyncAdapter = {
      ...okAdapter(),
      archiveHabit: () => {
        archives += 1;
        return Promise.reject(new Error("constraint violated"));
      },
    };

    // One run per retry until the cap is hit; runs 1–4 bump the counter,
    // run 5 drops the poison write and continues to the healthy write.
    for (let i = 0; i < 4; i += 1) {
      const run = await runSyncQueue(adapter, storage);
      expect(run.stoppedEarly).toBe(true);
      expect(run.dropped).toEqual([]);
      expect(readQueue(storage)).toHaveLength(2);
    }
    expect(archives).toBe(4);
    const final = await runSyncQueue(adapter, storage);
    expect(final.dropped).toHaveLength(1);
    expect(final.applied).toHaveLength(1);
    expect(final.stoppedEarly).toBe(false);
    expect(archives).toBe(MAX_WRITE_ATTEMPTS);
    expect(readQueue(storage)).toEqual([]);
  });

  it("applies archive_habit writes (the offline archive fix)", async () => {
    const storage = fakeStorage();
    enqueue({ kind: "archive_habit", payload: { id: "h1", archived: true } }, storage);
    const calls: string[] = [];
    const adapter = okAdapter(calls);
    adapter.archiveHabit = (p) => {
      calls.push(`archive:${p.id}:${p.archived}`);
      return Promise.resolve(null);
    };
    const run = await runSyncQueue(adapter, storage);
    expect(run.applied).toHaveLength(1);
    expect(calls).toContain("archive:h1:true");
  });

  it("replays a write queued 45 days ago — long offline periods never expire", async () => {
    const { writeQueue } = await import("../src/lib/storage");
    const storage = fakeStorage();
    const fortyFiveDaysAgo = new Date(Date.now() - 45 * 86_400_000).toISOString();
    writeQueue(
      [{ id: "ancient", kind: "upsert_checkin", attempts: 0, createdAt: fortyFiveDaysAgo, payload: { habit_id: "h1", day: "2025-06-01", completed: true } }],
      storage,
    );
    const run = await runSyncQueue(okAdapter(), storage);
    expect(run.applied).toEqual(["ancient"]);
    expect(run.dropped).toEqual([]);
  });

  it("survives an adapter that throws synchronously mid-run", async () => {
    const storage = fakeStorage();
    enqueue({ kind: "insert_habit", payload: { name: "x", target_per_week: 3, colour: "#6366f1", sort_order: 0 } }, storage);
    const adapter: SyncAdapter = {
      ...okAdapter(),
      insertHabit: () => {
        throw new Error("sync throw");
      },
    };
    const run = await runSyncQueue(adapter, storage);
    expect(run.applied).toEqual([]);
    expect(run.stoppedEarly).toBe(true);
    // The failed write stays queued for a future retry.
    expect(readQueue(storage)).toHaveLength(1);
  });
});

describe("conflict handling: newer direct writes supersede stale queued ones", () => {
  it("dropQueuedForCheckin removes only that habit's pending day-writes", async () => {
    const { dropQueuedForCheckin } = await import("../src/lib/storage");
    const storage = fakeStorage();
    enqueue({ kind: "upsert_checkin", payload: { habit_id: "h1", day: "2025-07-01", completed: false } }, storage);
    enqueue({ kind: "delete_checkin", payload: { habit_id: "h1", day: "2025-07-02" } }, storage);
    enqueue({ kind: "upsert_checkin", payload: { habit_id: "h2", day: "2025-07-01", completed: true } }, storage);
    expect(dropQueuedForCheckin("h1", undefined, storage)).toBe(2);
    const left = readQueue(storage);
    expect(left).toHaveLength(1);
    expect((left[0].payload as { habit_id: string }).habit_id).toBe("h2");
  });

  it("dropQueuedForHabit purges inserts too, so deletes cannot resurrect ghost habits", async () => {
    const { dropQueuedForHabit } = await import("../src/lib/storage");
    const storage = fakeStorage();
    // Habit created offline under its eventual id, then deleted online before
    // the flush ever runs.
    enqueue({ kind: "insert_habit", payload: { id: "h9", name: "Ghost", target_per_week: 3, colour: "#6366f1", sort_order: 0 } }, storage);
    enqueue({ kind: "upsert_checkin", payload: { habit_id: "h9", day: "2025-07-01", completed: true } }, storage);
    enqueue({ kind: "archive_habit", payload: { id: "h9", archived: true } }, storage);
    expect(dropQueuedForHabit("h9", undefined, storage)).toBe(3);
    expect(readQueue(storage)).toEqual([]);
  });

  it("kind-filtered purge keeps cross-field writes (rename survives an online archive)", async () => {
    const { dropQueuedForHabit } = await import("../src/lib/storage");
    const storage = fakeStorage();
    enqueue({ kind: "update_habit", payload: { id: "h1", name: "New name", target_per_week: 4, colour: "#6366f1" } }, storage);
    enqueue({ kind: "archive_habit", payload: { id: "h1", archived: false } }, storage);
    expect(dropQueuedForHabit("h1", ["archive_habit"], storage)).toBe(1);
    const left = readQueue(storage);
    expect(left).toHaveLength(1);
    expect(left[0].kind).toBe("update_habit");
  });
});
