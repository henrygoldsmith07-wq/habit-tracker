"use client";

/**
 * Supabase client and the habit data hook — authenticated, offline-resilient.
 *
 * Security: every row is owned by auth.uid(). RLS is the enforcement boundary;
 * the anon key is public by design. Offline writes are queued, deduped, and
 * replayed on reconnect without duplicating check-ins.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient, isSupabaseConfigured } from "./supabaseClient";
import { msUntilNextLocalMidnight, todayISO } from "./date";
import { bestStreak, completionRate, currentStreak, weekCounts } from "./streaks";
import {
  buildLocalMirror,
  clearLocalFootprint,
  clearLocalMirror,
  readPulseOptIn,
  writeLocalMirror,
  writePulseOptIn,
} from "./mirror";
import { dropQueuedForCheckin, dropQueuedForHabit, enqueue, readQueue } from "./storage";
import { runSyncQueue, type SyncAdapter } from "./sync";
import { buildExport, exportableRows, parseImportJSON } from "./exportImport";
import type { DbCheckin, DbHabit } from "./types";

export { isSupabaseConfigured };
export const HISTORY_WEEKS = 8;

// Keep a singleton browser client for the hook (created lazily to avoid SSR issues).
let _supabase: ReturnType<typeof createClient> | null = null;
function getSupabase() {
  if (!isSupabaseConfigured) return null;
  if (!_supabase) _supabase = createClient();
  return _supabase;
}

export interface HabitView {
  id: string;
  name: string;
  colour: string;
  targetPerWeek: number;
  sortOrder: number;
  archived: boolean;
  createdAt: string;
  completedDays: Set<string>;
  doneToday: boolean;
  streak: number;
  best: number;
  weekCount: number;
  rate7: number;
  weeks: { weekStart: string; count: number }[];
}

export interface HabitInput {
  name: string;
  targetPerWeek: number;
  colour: string;
}

function isOnline(): boolean {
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
 * PostgREST errors that will fail identically on every retry — constraint
 * violations (23xxx), permission denied (42501), request not acceptable (40x).
 * Anything else (network, timeout, 5xx) is worth queueing.
 */
function isPermanentDbError(error: { code?: string | null; message?: string }): boolean {
  const code = error.code ?? "";
  if (/^(23|42)/.test(code) || code === "42501" || code === "PGRST301") return true;
  const status = Number(/(?:^|\s)(\d{3})(?:\s|$)/.exec(error.message ?? "")?.[1] ?? 0);
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

// Monotonic sequence so a slow earlier fetch can never overwrite the results
// of a newer one (rapid refresh/toggle races). Module-level because exactly
// one data hook instance drives the page, and a plain counter keeps the
// memoized callback free of ref mutations the React Compiler cannot carry.
let refreshSequence = 0;

export function useHabitData() {
  const [habits, setHabits] = useState<DbHabit[] | null>(null);
  const [checkinRows, setCheckinRows] = useState<DbCheckin[]>([]);
  const [checkins, setCheckins] = useState<Map<string, Set<string>>>(new Map());
  const [error, setError] = useState<string | null>(null);
  /** Expected situations (offline queueing) — information, not failure. */
  const [notice, setNotice] = useState<string | null>(null);
  // The local calendar day as *state*: a tab left open across midnight must
  // roll over instead of showing yesterday's streaks forever.
  const [today, setToday] = useState<string>(() => todayISO());
  const [pulseOptIn, setPulseOptInState] = useState<boolean>(() => readPulseOptIn());
  const [isOffline, setIsOffline] = useState<boolean>(() => !isOnline());
  const [queueSize, setQueueSize] = useState<number>(() => readQueue().length);

  // Roll "today" over at local midnight (and re-arm for the next midnight).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      timer = setTimeout(() => {
        setToday(todayISO());
        arm();
      }, Math.max(1_000, msUntilNextLocalMidnight(new Date())));
    };
    arm();
    return () => clearTimeout(timer);
  }, []);

  const refresh = useCallback(async () => {
    const client = getSupabase();
    if (!client) return;
    const seq = ++refreshSequence;
    // Ensure we have a session; if not, clear data so no cross-user leak via cache.
    const { data: sessionData } = await client.auth.getSession();
    if (!sessionData.session) {
      if (seq !== refreshSequence) return;
      setHabits([]);
      setCheckinRows([]);
      setCheckins(new Map());
      return;
    }
    const [habitResult, checkinResult] = await Promise.all([
      client.from("habits").select("*").order("sort_order", { ascending: true }),
      client.from("checkins").select("*").order("day", { ascending: true }),
    ]);
    if (seq !== refreshSequence) return;
    if (habitResult.error) {
      setError(habitResult.error.message);
      return;
    }
    if (checkinResult.error) {
      setError(checkinResult.error.message);
      return;
    }
    const rows = checkinResult.data as DbCheckin[];
    const byHabit = new Map<string, Set<string>>();
    for (const row of rows) {
      if (!byHabit.has(row.habit_id)) byHabit.set(row.habit_id, new Set());
      if (row.completed) byHabit.get(row.habit_id)!.add(row.day);
    }
    setHabits(habitResult.data as DbHabit[]);
    setCheckinRows(rows);
    setCheckins(byHabit);
    setError(null);
  }, []);

  const flushQueue = useCallback(async () => {
    const client = getSupabase();
    if (!client) return;
    if (!isOnline()) return;
    // Never replay without a live session: every write would fail with 401,
    // burning retries until the poison cap discards the user's queued edits.
    const { data: sessionData } = await client.auth.getSession();
    if (!sessionData.session) return;
    const adapter: SyncAdapter = {
      async upsertCheckin(p) {
        const { error } = await client
          .from("checkins")
          .upsert({ habit_id: p.habit_id, day: p.day, completed: p.completed }, { onConflict: "habit_id,day" });
        return error ? { message: error.message } : null;
      },
      async deleteCheckin(p) {
        const { error } = await client.from("checkins").delete().eq("habit_id", p.habit_id).eq("day", p.day);
        return error ? { message: error.message } : null;
      },
      async insertHabit(p) {
        const { error } = await client.from("habits").insert(p);
        return error ? { message: error.message } : null;
      },
      async updateHabit(p) {
        const { error } = await client.from("habits").update({ name: p.name, target_per_week: p.target_per_week, colour: p.colour }).eq("id", p.id);
        return error ? { message: error.message } : null;
      },
      async archiveHabit(p) {
        const { error } = await client.from("habits").update({ archived: p.archived }).eq("id", p.id);
        return error ? { message: error.message } : null;
      },
      async deleteHabit(p) {
        const { error } = await client.from("habits").delete().eq("id", p.id);
        return error ? { message: error.message } : null;
      },
    };
    const run = await runSyncQueue(adapter);
    if (run.dropped.length > 0) {
      setError(`${run.dropped.length} queued change${run.dropped.length === 1 ? "" : "s"} failed repeatedly and was discarded.`);
    }
    setQueueSize(readQueue().length);
    await refresh();
  }, [refresh]);

  // Track online/offline and auto-replay queue on reconnect. Also flush once
  // on mount: a queue written offline in a previous session must not sit idle
  // until the next offlineâ†’online transition.
  useEffect(() => {
    const onOnline = () => {
      setIsOffline(false);
      void flushQueue();
    };
    const onOffline = () => setIsOffline(true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    // Deferred so the mount pass never sets state synchronously.
    const kickoff = setTimeout(() => {
      if (readQueue().length > 0 && isOnline()) void flushQueue();
    }, 0);
    return () => {
      clearTimeout(kickoff);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [flushQueue]);

  useEffect(() => {
    // Initial load: the one legitimate sync fetch in an effect.
    void refresh();
  }, [refresh]);

  // A tab reopened the next morning must show the new day and fresh data
  // immediately — background timers fire late, so re-derive on focus too.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      setToday(todayISO());
      void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  // React to sign-in/out instead of relying on full page reloads: the auth
  // gate and this hook both re-derive from the session event. Signing out
  // also wipes every local trace (mirror, consent flag, queue, cache) so a
  // shared browser holds nothing attributable to the previous account.
  useEffect(() => {
    const client = getSupabase();
    if (!client) return;
    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((event) => {
      // Note: sign-up with an immediate session surfaces as SIGNED_IN —
      // there is no SIGNED_UP event in supabase-js.
      if (event === "SIGNED_OUT") {
        clearLocalFootprint();
        setPulseOptInState(false);
        void refresh();
      } else if (event === "SIGNED_IN") {
        void refresh();
      }
    });
    return () => subscription.unsubscribe();
  }, [refresh]);

  useEffect(() => {
    if (habits === null) return;
    if (readPulseOptIn()) writeLocalMirror(buildLocalMirror(habits, checkinRows, today));
    else clearLocalMirror();
  }, [habits, checkinRows, pulseOptIn, today]);

  // One network op at a time per habit-day: rapid ✓→✗ taps must resolve in
  // tap order, or a slow earlier upsert could resurrect a just-deleted row.
  const pendingToggles = useRef(new Map<string, Promise<void>>());

  const setPulseOptIn = useCallback((enabled: boolean) => {
    writePulseOptIn(enabled);
    setPulseOptInState(enabled);
  }, []);

  const toggle = useCallback(
    async (habitId: string, day: string, completed: boolean) => {
      // Optimistic UI
      setCheckins((current) => {
        const next = new Map(current);
        const days = new Set(next.get(habitId) ?? []);
        if (completed) days.add(day);
        else days.delete(day);
        next.set(habitId, days);
        return next;
      });
      setCheckinRows((current) => {
        const without = current.filter((row) => !(row.habit_id === habitId && row.day === day));
        if (!completed) return without;
        return [...without, { id: `${habitId}:${day}`, habit_id: habitId, day, completed: true, created_at: new Date().toISOString() }];
      });

      const client = getSupabase();
      if (!client) return;

      // If offline, queue and exit with clear signal.
      if (!isOnline()) {
        enqueue({ kind: completed ? "upsert_checkin" : "delete_checkin", payload: { habit_id: habitId, day, completed } });
        setQueueSize(readQueue().length);
        setNotice("Offline — change queued and will sync when reconnected.");
        return;
      }

      // Serialize per habit-day so rapid taps resolve in tap order.
      const key = `${habitId}:${day}`;
      const previous = pendingToggles.current.get(key) ?? Promise.resolve();
      const task = previous.catch(() => {}).then(async () => {
        if (completed) {
          const { error } = await client.from("checkins").upsert({ habit_id: habitId, day, completed: true }, { onConflict: "habit_id,day" });
          if (error) {
            // Queue on failure for retry (e.g., transient network).
            enqueue({ kind: "upsert_checkin", payload: { habit_id: habitId, day, completed: true } });
            setQueueSize(readQueue().length);
            setError(error.message);
            await refresh();
          } else {
            // Direct write supersedes stale offline edits of the same day.
            dropQueuedForCheckin(habitId, day);
            setQueueSize(readQueue().length);
            setNotice(null);
            setError(null);
          }
        } else {
          const { error } = await client.from("checkins").delete().eq("habit_id", habitId).eq("day", day);
          if (error) {
            enqueue({ kind: "delete_checkin", payload: { habit_id: habitId, day } });
            setQueueSize(readQueue().length);
            setError(error.message);
            await refresh();
          } else {
            // This direct write supersedes any stale offline edit of the same
            // day; purging keeps replay from overwriting the newer decision.
            dropQueuedForCheckin(habitId, day);
            setQueueSize(readQueue().length);
            setError(null);
          }
        }
      });
      pendingToggles.current.set(key, task);
      try {
        await task;
      } finally {
        if (pendingToggles.current.get(key) === task) pendingToggles.current.delete(key);
      }
    },
    [refresh],
  );

  const addHabit = useCallback(
    async (input: HabitInput) => {
      const client = getSupabase();
      if (!client) return;
      const trimmed = input.name.trim();
      if (!trimmed || trimmed.length > 80) {
        setError("Habit name must be 1-80 characters");
        return;
      }
      if (!isOnline()) {
        enqueue({ kind: "insert_habit", payload: { name: trimmed, target_per_week: input.targetPerWeek, colour: input.colour, sort_order: habits?.length ?? 0 } });
        setQueueSize(readQueue().length);
        setNotice("Offline — habit queued and will sync when reconnected.");
        // Optimistic placeholder
        const temp: DbHabit = {
          id: `temp-${Date.now()}`,
          user_id: "pending",
          name: trimmed,
          target_per_week: input.targetPerWeek,
          colour: input.colour,
          sort_order: habits?.length ?? 0,
          archived: false,
          created_at: new Date().toISOString(),
        };
        setHabits((c) => [...(c ?? []), temp]);
        return;
      }
      const { data, error } = await client
        .from("habits")
        .insert({ name: trimmed, target_per_week: input.targetPerWeek, colour: input.colour, sort_order: habits?.length ?? 0 })
        .select()
        .single();
      if (error) {
        // Queue for retry unless the database rejected the row itself
        // (constraint/RLS violations will fail identically forever).
        if (!isPermanentDbError(error)) {
          enqueue({ kind: "insert_habit", payload: { name: trimmed, target_per_week: input.targetPerWeek, colour: input.colour, sort_order: habits?.length ?? 0 } });
          setQueueSize(readQueue().length);
        }
        setError(error.message);
        return;
      }
      setHabits((current) => [...(current ?? []), data as DbHabit]);
      setError(null);
    },
    [habits?.length],
  );

  const updateHabit = useCallback(async (id: string, input: HabitInput) => {
    const client = getSupabase();
    if (!client) return;
    const trimmed = input.name.trim();
    if (!trimmed) {
      setError("Name required");
      return;
    }
    if (!isOnline()) {
      enqueue({ kind: "update_habit", payload: { id, name: trimmed, target_per_week: input.targetPerWeek, colour: input.colour } });
      setQueueSize(readQueue().length);
      setHabits((c) => (c ?? []).map((h) => (h.id === id ? { ...h, name: trimmed, target_per_week: input.targetPerWeek, colour: input.colour } : h)));
      setNotice("Offline — update queued.");
      return;
    }
    const { data, error } = await client.from("habits").update({ name: trimmed, target_per_week: input.targetPerWeek, colour: input.colour }).eq("id", id).select().single();
    if (error) {
      setError(error.message);
      return;
    }
    // This rename supersedes any queued offline renames of the same habit.
    dropQueuedForHabit(id, ["update_habit"]);
    setQueueSize(readQueue().length);
    setHabits((current) => (current ?? []).map((habit) => (habit.id === id ? (data as DbHabit) : habit)));
    setError(null);
  }, []);

  const setArchived = useCallback(async (id: string, archived: boolean) => {
    const client = getSupabase();
    if (!client) return;
    if (!isOnline()) {
      // Archive is its own queue kind — replaying it as update_habit would
      // send an empty column set and fail forever, blocking the queue.
      enqueue({ kind: "archive_habit", payload: { id, archived } });
      setQueueSize(readQueue().length);
      setHabits((c) => (c ?? []).map((h) => (h.id === id ? { ...h, archived } : h)));
      setNotice("Offline — archive queued.");
      return;
    }
    const { error } = await client.from("habits").update({ archived }).eq("id", id);
    if (error) {
      setError(error.message);
      return;
    }
    // This archive state supersedes queued offline archives of the habit.
    dropQueuedForHabit(id, ["archive_habit"]);
    setQueueSize(readQueue().length);
    setHabits((current) => (current ?? []).map((habit) => (habit.id === id ? { ...habit, archived } : habit)));
    setError(null);
  }, []);

  const removeHabit = useCallback(async (id: string) => {
    const client = getSupabase();
    if (!client) return;
    // Optimistic
    const prevHabits = habits;
    const prevRows = checkinRows;
    const prevMap = checkins;
    setHabits((current) => (current ?? []).filter((habit) => habit.id !== id));
    setCheckins((current) => {
      const next = new Map(current);
      next.delete(id);
      return next;
    });
    setCheckinRows((current) => current.filter((row) => row.habit_id !== id));

    if (!isOnline()) {
      enqueue({ kind: "delete_habit", payload: { id } });
      setQueueSize(readQueue().length);
      setNotice("Offline — delete queued.");
      return;
    }
    const { error } = await client.from("habits").delete().eq("id", id);
    if (error) {
      // Revert on failure
      if (prevHabits) setHabits(prevHabits);
      setCheckinRows(prevRows);
      setCheckins(prevMap);
      setError(error.message);
      return;
    }
    // The habit is gone: purge every queued write about it. Replaying a
    // queued insert would resurrect a ghost habit; replaying its check-ins
    // would fail on the vanished foreign key forever.
    dropQueuedForHabit(id);
    setQueueSize(readQueue().length);
    setError(null);
  }, [habits, checkinRows, checkins]);

  const exportData = useCallback(async () => {
    const client = getSupabase();
    // getSession reads the local session without a network roundtrip.
    const userId = client ? (await client.auth.getSession()).data.session?.user.id ?? null : null;
    // Placeholders are not facts; they must never reach a durable backup.
    const clean = exportableRows(habits ?? [], checkinRows);
    return buildExport({ habits: clean.habits, checkins: clean.checkins, pulseOptIn, userId });
  }, [habits, checkinRows, pulseOptIn]);

  const importData = useCallback(
    async (json: string) => {
      const parsed = parseImportJSON(json);
      if (!parsed.ok) {
        setError(parsed.error);
        return { ok: false as const, error: parsed.error };
      }
      const client = getSupabase();
      if (!client) return { ok: false as const, error: "Supabase not configured" };
      if (!isOnline()) {
        // Import is a batch of upserts; half-applying it offline would leave
        // the account in a state the user cannot see or verify.
        return { ok: false as const, error: "Import needs a connection — go online and try again." };
      }
      const { data: userData } = await client.auth.getUser();
      if (!userData.user) return { ok: false as const, error: "Not authenticated" };

      // Import is transactional in the UI: delete existing? No — we upsert.
      // For each habit, insert with new user_id (imported habits are reassigned to importer).
      for (const h of parsed.data.habits) {
        const { error } = await client.from("habits").upsert(
          {
            id: h.id,
            user_id: userData.user.id,
            name: h.name,
            target_per_week: h.target_per_week,
            colour: h.colour,
            sort_order: h.sort_order,
            archived: h.archived,
          },
          { onConflict: "id" },
        );
        if (error) {
          setError(error.message);
          return { ok: false as const, error: error.message };
        }
      }
      for (const c of parsed.data.checkins) {
        // Only import if habit now belongs to user (RLS will enforce anyway)
        const { error } = await client.from("checkins").upsert({ habit_id: c.habit_id, day: c.day, completed: c.completed }, { onConflict: "habit_id,day" });
        if (error) {
          setError(error.message);
          return { ok: false as const, error: error.message };
        }
      }
      writePulseOptIn(parsed.data.settings.pulseOptIn);
      setPulseOptInState(parsed.data.settings.pulseOptIn);
      // The import is now the authoritative state for these ids: stale
      // offline edits of them must not replay over it (same conflict rule
      // as direct online writes).
      for (const h of parsed.data.habits) dropQueuedForHabit(h.id);
      setQueueSize(readQueue().length);
      await refresh();
      return {
        ok: true as const,
        habits: parsed.data.habits.length,
        checkins: parsed.data.checkins.length,
      };
    },
    [refresh],
  );

  const views: HabitView[] = useMemo(() => {
    return (habits ?? []).map((habit) => {
      const completedDays = checkins.get(habit.id) ?? new Set<string>();
      const done = [...completedDays];
      const weekCount = weekCounts(done, today, 1)[0]?.count ?? 0;
      return {
        id: habit.id,
        name: habit.name,
        colour: habit.colour,
        targetPerWeek: habit.target_per_week,
        sortOrder: habit.sort_order,
        archived: habit.archived,
        createdAt: habit.created_at,
        completedDays,
        doneToday: completedDays.has(today),
        streak: currentStreak(done, today),
        best: bestStreak(done),
        weekCount,
        rate7: completionRate(done, 7, today),
        weeks: weekCounts(done, today, HISTORY_WEEKS),
      };
    });
  }, [habits, checkins, today]);

  return {
    views,
    habits: habits ?? [],
    checkinRows,
    loading: habits === null,
    error,
    notice,
    today,
    isOffline,
    queueSize,
    flushQueue,
    refresh,
    pulseOptIn,
    setPulseOptIn,
    toggle,
    addHabit,
    updateHabit,
    setArchived,
    removeHabit,
    exportData,
    importData,
  };
}
