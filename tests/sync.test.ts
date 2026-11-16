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
    insertHabit: (p) => {
      calls.push(`insert:${p.name}`);
      return Promise.resolve({ id: `real-${calls.length}` });
    },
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

  it("carries value/note through an offline replay", async () => {
    const storage = fakeStorage();
    enqueue(
      { kind: "upsert_checkin", payload: { habit_id: "h1", day: "2025-07-03", completed: true, value: 5, note: "morning run" } },
      storage,
    );
    const seen: Array<{ value?: number | null; note?: string | null }> = [];
    const adapter: SyncAdapter = {
      ...okAdapter(),
      upsertCheckin: (p) => {
        seen.push({ value: p.value, note: p.note });
        return Promise.resolve(null);
      },
    };
    const run = await runSyncQueue(adapter, storage);
    expect(run.applied).toHaveLength(1);
    expect(seen).toEqual([{ value: 5, note: "morning run" }]);
    expect(readQueue(storage)).toEqual([]);
  });

  // A replay must not decide which calendar day a habit came into being on, and
  // a serverless server runs in UTC — so the client's day has to survive the
  // queue. Without it, a habit added offline on Tuesday and replayed on
  // Thursday would be back-dated and quietly gain two weeks of history.
  it("carries the client's created day through an offline habit replay", async () => {
    const storage = fakeStorage();
    enqueue(
      {
        kind: "insert_habit",
        payload: { name: "Read", target_per_week: 3, colour: "#6366f1", sort_order: 0, created_day: "2025-07-03" },
      },
      storage,
    );
    const seen: Array<{ name: string; created_day?: string }> = [];
    const adapter: SyncAdapter = {
      ...okAdapter(),
      insertHabit: (p) => {
        seen.push({ name: p.name, created_day: p.created_day });
        return Promise.resolve({ id: "real-1" });
      },
    };
    const run = await runSyncQueue(adapter, storage);
    expect(run.applied).toHaveLength(1);
    expect(seen).toEqual([{ name: "Read", created_day: "2025-07-03" }]);
  });

  // Same rule for a retarget: the effective day decides whether the new target
  // lands this week or next, and only the client knows the real day.
  it("carries the client's effective day through an offline retarget", async () => {
    const storage = fakeStorage();
    enqueue(
      {
        kind: "update_habit",
        payload: { id: "h1", name: "Read", target_per_week: 5, colour: "#6366f1", effective_day: "2025-07-03" },
      },
      storage,
    );
    const seen: Array<{ id: string; target_per_week: number; effective_day?: string }> = [];
    const adapter: SyncAdapter = {
      ...okAdapter(),
      updateHabit: (p) => {
        seen.push({ id: p.id, target_per_week: p.target_per_week, effective_day: p.effective_day });
        return Promise.resolve(null);
      },
    };
    const run = await runSyncQueue(adapter, storage);
    expect(run.applied).toHaveLength(1);
    expect(seen).toEqual([{ id: "h1", target_per_week: 5, effective_day: "2025-07-03" }]);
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

/**
 * A habit created offline is shown under a synthetic `temp-` id, but the server
 * mints its own when the insert lands. Every later queued write for that habit
 * therefore refers to an id the server has never heard of.
 *
 * Before remapping, all of these silently destroyed the user's own work: the
 * check-in 404'd and was discarded as poison, the delete 404'd and the habit
 * was resurrected, and the rename 404'd and was dropped.
 */
describe("offline-created habits: placeholder ids are remapped on replay", () => {
  /** A server that mints ids, and 404s anything it never issued. */
  function fakeServer() {
    const habits = new Map<string, { name: string }>();
    const checkins: string[] = [];
    const adapter: SyncAdapter = {
      insertHabit: async (p) => {
        const id = `real-${habits.size + 1}`;
        habits.set(id, { name: p.name });
        return { id };
      },
      upsertCheckin: async (p) => {
        if (!habits.has(p.habit_id)) return { message: "Habit not found" };
        checkins.push(`${p.habit_id}:${p.day}`);
        return null;
      },
      deleteCheckin: async (p) => {
        if (!habits.has(p.habit_id)) return { message: "Habit not found" };
        checkins.splice(checkins.indexOf(`${p.habit_id}:${p.day}`), 1);
        return null;
      },
      updateHabit: async (p) => {
        if (!habits.has(p.id)) return { message: "Habit not found" };
        habits.set(p.id, { name: p.name });
        return null;
      },
      archiveHabit: async (p) => (habits.has(p.id) ? null : { message: "Habit not found" }),
      deleteHabit: async (p) => {
        if (!habits.has(p.id)) return { message: "Habit not found" };
        habits.delete(p.id);
        return null;
      },
    };
    return { habits, checkins, adapter };
  }

  const insertFor = (tempId: string) =>
    ({
      kind: "insert_habit",
      payload: { name: "Meditate", target_per_week: 3, colour: "#6366f1", sort_order: 0, temp_id: tempId },
    }) as const;

  async function drain(adapter: SyncAdapter, storage: Storage) {
    for (let i = 0; i < MAX_WRITE_ATTEMPTS + 2; i += 1) {
      if (readQueue(storage).length === 0) break;
      await runSyncQueue(adapter, storage);
    }
  }

  it("keeps a check-in made offline against an offline-created habit", async () => {
    const storage = fakeStorage();
    const { checkins, adapter } = fakeServer();
    enqueue(insertFor("temp-a"), storage);
    enqueue({ kind: "upsert_checkin", payload: { habit_id: "temp-a", day: "2025-07-01", completed: true } }, storage);

    await drain(adapter, storage);

    // Pre-fix this was an empty array: the check-in addressed a placeholder id,
    // the insert succeeded, and the 404'd check-in was dropped as poison.
    expect(checkins).toEqual(["real-1:2025-07-01"]);
    expect(readQueue(storage)).toEqual([]);
  });

  it("does not resurrect a habit the user deleted while offline", async () => {
    const storage = fakeStorage();
    const { habits, adapter } = fakeServer();
    enqueue(insertFor("temp-b"), storage);
    enqueue({ kind: "delete_habit", payload: { id: "temp-b" } }, storage);

    await drain(adapter, storage);

    expect(habits.size).toBe(0);
    expect(readQueue(storage)).toEqual([]);
  });

  it("applies a rename made offline against an offline-created habit", async () => {
    const storage = fakeStorage();
    const { habits, adapter } = fakeServer();
    enqueue(insertFor("temp-c"), storage);
    enqueue({ kind: "update_habit", payload: { id: "temp-c", name: "Meditate 10 min", target_per_week: 5, colour: "#6366f1" } }, storage);

    await drain(adapter, storage);

    expect(habits.get("real-1")?.name).toBe("Meditate 10 min");
  });

  it("reports the mapping so the UI can reconcile its optimistic rows", async () => {
    const storage = fakeStorage();
    const { adapter } = fakeServer();
    enqueue(insertFor("temp-d"), storage);

    const run = await runSyncQueue(adapter, storage);

    expect(run.idMap).toEqual({ "temp-d": "real-1" });
  });

  it("persists the mapping, so a run that stops early still remaps on the next one", async () => {
    const storage = fakeStorage();
    const { habits, adapter } = fakeServer();
    enqueue(insertFor("temp-e"), storage);
    enqueue({ kind: "update_habit", payload: { id: "temp-e", name: "Meditate 10 min", target_per_week: 5, colour: "#6366f1" } }, storage);

    let failOnce = true;
    const flaky: SyncAdapter = {
      ...adapter,
      updateHabit: async (p) => {
        if (failOnce) {
          failOnce = false;
          return { message: "temporary" };
        }
        return adapter.updateHabit(p);
      },
    };

    // The insert lands; the rename fails and stops the run before the mapping
    // would otherwise survive in memory.
    await runSyncQueue(flaky, storage);
    expect(readQueue(storage)).toHaveLength(1);
    // The rewrite is in storage, not just in the finished run's return value.
    expect((readQueue(storage)[0].payload as { id: string }).id).toBe("real-1");

    await drain(flaky, storage);
    expect(habits.get("real-1")?.name).toBe("Meditate 10 min");
  });

  it("leaves queued writes alone when the insert failed, so nothing targets a phantom", async () => {
    const storage = fakeStorage();
    const { habits, adapter } = fakeServer();
    enqueue(insertFor("temp-f"), storage);
    enqueue({ kind: "upsert_checkin", payload: { habit_id: "temp-f", day: "2025-07-01", completed: true } }, storage);

    const failing: SyncAdapter = { ...adapter, insertHabit: async () => ({ message: "nope" }) };
    await drain(failing, storage);

    expect(habits.size).toBe(0);
    // Both writes are discarded together — the check-in can never be applied
    // to a habit that was never created.
    expect(readQueue(storage)).toEqual([]);
  });

  it("does not apply writes dropped alongside a poisoned insert", async () => {
    // The replay loop walks the queue it read at the start. When a poisoned
    // insert takes its orphans with it, those ids are gone from storage but
    // still in that snapshot — applying them would make doomed calls and
    // report a phantom early stop.
    const storage = fakeStorage();
    const { adapter } = fakeServer();
    enqueue(insertFor("temp-g"), storage);
    enqueue({ kind: "upsert_checkin", payload: { habit_id: "temp-g", day: "2025-07-01", completed: true } }, storage);

    let checkinCalls = 0;
    let lastRun = await runSyncQueue(adapter, storage);
    const failing: SyncAdapter = {
      ...adapter,
      insertHabit: async () => ({ message: "nope" }),
      upsertCheckin: async (p) => {
        checkinCalls += 1;
        return adapter.upsertCheckin(p);
      },
    };
    for (let i = 0; i < MAX_WRITE_ATTEMPTS + 2; i += 1) {
      if (readQueue(storage).length === 0) break;
      lastRun = await runSyncQueue(failing, storage);
    }

    expect(checkinCalls).toBe(0);
    expect(lastRun.stoppedEarly).toBe(false);
    expect(readQueue(storage)).toEqual([]);
  });

  it("tolerates inserts queued before remapping existed (no temp_id)", async () => {
    const storage = fakeStorage();
    const { adapter } = fakeServer();
    // Written by an older build: no temp_id, so it cannot be remapped.
    enqueue({ kind: "insert_habit", payload: { name: "Legacy", target_per_week: 3, colour: "#6366f1", sort_order: 0 } }, storage);

    const run = await runSyncQueue(adapter, storage);

    expect(run.applied).toHaveLength(1);
    expect(run.idMap).toEqual({});
  });
});
