"use client";

/**
 * The habit data hook — authenticated against this app's own backend,
 * offline-resilient.
 *
 * Security: every request carries an httpOnly session cookie and the server
 * scopes every query to that session's user (see src/lib/db.ts). Offline
 * writes are queued locally, deduped, and replayed on reconnect without
 * duplicating check-ins; direct writes supersede stale queued ones.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { adaptivePlan, type AdaptivePlan } from "./adaptive";
import { sessionAlive } from "./auth";
import { DEFAULT_WEEK_START, localDayOf, msUntilNextLocalMidnight, todayISO, toWeekStart, type WeekStart } from "./date";
import { MAX_ACTIVE_HABITS } from "./limits";
import type { PauseInterval } from "./pauses";
import { resilienceProfile, type ResilienceProfile } from "./resilience";
import { habitInsights, readHabit, type HabitReading, type Insight } from "./insights";
import { weekCounts, weeklyStreak } from "./streaks";
import { scheduleOf, targetForWeek, targetOn, type TargetSchedule, type TargetVersion } from "./targets";
import {
  buildLocalMirror,
  clearLocalMirror,
  readPulseOptIn,
  writeLocalMirror,
  writePulseOptIn,
} from "./mirror";
import {
  DATA_CHANGED_KEY,
  dropQueuedForCheckin,
  dropQueuedForHabit,
  enqueue,
  notifyDataChanged,
  readQueue,
} from "./storage";
import { runSyncQueue, type SyncAdapter, type SyncError } from "./sync";
import { buildExport, exportableRows, parseImportJSON } from "./exportImport";
import type { DbCheckin, DbHabit, DbHabitExport } from "./types";

export const HISTORY_WEEKS = 8;

export interface HabitView {
  id: string;
  name: string;
  colour: string;
  /** The target in force today. The goal, and never silently lowered. */
  targetPerWeek: number;
  /** The habit's full target schedule, so past weeks keep their own bar. */
  schedule: TargetSchedule;
  /** Intentional inactivity: weeks here are excluded, not counted as zeros. */
  pauses: PauseInterval[];
  sortOrder: number;
  archived: boolean;
  createdAt: string;
  completedDays: Set<string>;
  doneToday: boolean;
  /** Consecutive weeks that reached the target. The headline metric. */
  weekStreak: number;
  bestWeekStreak: number;
  weekCount: number;
  weeks: { weekStart: string; count: number }[];
  /** The bar each of those weeks was measured against, parallel to `weeks`. */
  weekTargets: number[];
  /** Derived temporary minimum; targetPerWeek remains the long-term target. */
  adaptive: AdaptivePlan;
  /** Derived continuity record; never changes the long-term target. */
  resilience: ResilienceProfile;
  /** Evidence-backed observations, each carrying the numbers behind it. */
  insights: Insight[];
  /** The three-tier plain-English reading of this habit. */
  reading: HabitReading;
}

/** What `/api/data` returns in one roundtrip. */
interface HabitDataPayload {
  habits: DbHabit[];
  checkins: DbCheckin[];
  targets?: Record<string, TargetVersion[]>;
  pauses?: Record<string, PauseInterval[]>;
  weekStartDay?: number;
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

/** Persisted data changed on this tab: bump the heartbeat other tabs listen for. */
function markChanged(): void {
  notifyDataChanged();
}

/**
 * HTTP statuses that will fail identically on every retry — validation,
 * permission, not-found. Anything else (network, timeouts, 5xx) is worth
 * queueing. 401 is included on purpose: replaying while signed out would
 * burn retries for nothing.
 */
function isPermanentHttpError(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; message: string };

async function api<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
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

// Monotonic sequence so a slow earlier fetch can never overwrite the results
// of a newer one (rapid refresh/toggle races). Module-level because exactly
// one data hook instance drives the page.
let refreshSequence = 0;

export function useHabitData() {
  const [habits, setHabits] = useState<DbHabit[] | null>(null);
  const [checkinRows, setCheckinRows] = useState<DbCheckin[]>([]);
  const [checkins, setCheckins] = useState<Map<string, Set<string>>>(new Map());
  /**
   * Historical weekly targets and intentional pauses, keyed by habit id. Both
   * are the difference between an honest ledger and one that rewrites itself
   * every time someone edits a goal or takes a deliberate break.
   */
  const [targetRows, setTargetRows] = useState<Record<string, TargetVersion[]>>({});
  const [pauseRows, setPauseRows] = useState<Record<string, PauseInterval[]>>({});
  /** Which weekday weeks start on for this account. Sunday unless changed. */
  const [weekStart, setWeekStart] = useState<WeekStart>(DEFAULT_WEEK_START);
  const [error, setError] = useState<string | null>(null);
  /** Expected situations (offline queueing) — information, not failure. */
  const [notice, setNotice] = useState<string | null>(null);
  // The local calendar day as *state*: a tab left open across midnight must
  // roll over instead of showing yesterday's streaks forever.
  const [today, setToday] = useState<string>(() => todayISO());
  // The rolling local day, readable from callbacks that must not re-create
  // themselves every time midnight passes.
  const todayRef = useRef<string>(today);
  useEffect(() => {
    todayRef.current = today;
  }, [today]);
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
    const seq = ++refreshSequence;
    const res = await api<HabitDataPayload>("/api/data");
    if (seq !== refreshSequence) return;
    if (!res.ok) {
      if (res.status === 401) {
        // Signed out (or session expired): show nothing rather than another
        // account's state — the auth gate takes over from here.
        setHabits([]);
        setCheckinRows([]);
        setCheckins(new Map());
        setTargetRows({});
        setPauseRows({});
        setError(null);
      } else {
        setError(res.message);
      }
      return;
    }
    const rows = res.data.checkins;
    const byHabit = new Map<string, Set<string>>();
    for (const row of rows) {
      if (!byHabit.has(row.habit_id)) byHabit.set(row.habit_id, new Set());
      if (row.completed) byHabit.get(row.habit_id)!.add(row.day);
    }
    setHabits(res.data.habits);
    setCheckinRows(rows);
    setCheckins(byHabit);
    setTargetRows(res.data.targets ?? {});
    setPauseRows(res.data.pauses ?? {});
    setWeekStart(toWeekStart(res.data.weekStartDay));
    setError(null);
  }, []);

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

  // Multi-tab consistency: another tab bumping the heartbeat re-syncs this
  // one. Storage events only fire in *other* tabs, so a tab never loops on
  // its own writes.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === DATA_CHANGED_KEY && event.newValue !== null) {
        setToday(todayISO());
        void refresh();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [refresh]);

  const buildAdapter = (): SyncAdapter => ({
    async upsertCheckin(p) {
      const r = await api("/api/checkins", { method: "PUT", body: JSON.stringify(p) });
      return r.ok ? null : ({ message: r.message } satisfies SyncError);
    },
    async deleteCheckin(p) {
      const r = await api(`/api/checkins?habit_id=${encodeURIComponent(p.habit_id)}&day=${encodeURIComponent(p.day)}`, { method: "DELETE" });
      return r.ok ? null : ({ message: r.message } satisfies SyncError);
    },
    async insertHabit(p) {
      // `temp_id` is replay bookkeeping, not habit data — the route ignores it.
      const { temp_id: _placeholder, ...fields } = p as typeof p & { temp_id?: string };
      void _placeholder;
      const r = await api<DbHabit>("/api/habits", { method: "POST", body: JSON.stringify(fields) });
      // The server's id is the whole point: the queue rewrites this habit's
      // later writes to it once the insert lands.
      return r.ok ? { id: r.data.id } : { message: r.message };
    },
    async updateHabit(p) {
      const r = await api(`/api/habits/${p.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: p.name,
          target_per_week: p.target_per_week,
          colour: p.colour,
          // The target change is dated from the client's own calendar, so the
          // server records a version that starts on the day the person made it.
          effective_day: todayRef.current,
        }),
      });
      return r.ok ? null : ({ message: r.message } satisfies SyncError);
    },
    async archiveHabit(p) {
      const r = await api(`/api/habits/${p.id}`, {
        method: "PATCH",
        // Archiving opens a pause interval and restoring closes it, so weeks
        // spent set aside are excluded rather than counted as failures.
        body: JSON.stringify({ archived: p.archived, effective_day: todayRef.current }),
      });
      return r.ok ? null : ({ message: r.message } satisfies SyncError);
    },
    async deleteHabit(p) {
      const r = await api(`/api/habits/${p.id}`, { method: "DELETE" });
      return r.ok ? null : ({ message: r.message } satisfies SyncError);
    },
  });

  const flushQueue = useCallback(async () => {
    if (!isOnline()) return;
    // Never replay without a live session: every write would fail with 401,
    // burning retries until the poison cap discards the user's queued edits.
    // sessionAlive() shares the request the auth hook already made, so a
    // reconnect does not cost a second round-trip for the same fact.
    if (!(await sessionAlive())) return;
    const run = await runSyncQueue(buildAdapter());
    if (run.dropped.length > 0) {
      setError(`${run.dropped.length} queued change${run.dropped.length === 1 ? "" : "s"} failed repeatedly and was discarded.`);
    }
    // Replace the optimistic `temp-` rows with the ids the server actually
    // assigned, and re-key every structure keyed by habit id. Without this the
    // UI keeps showing a habit that exists nowhere real, and the check-ins
    // logged against it read as empty history.
    const remapped = Object.keys(run.idMap);
    if (remapped.length > 0) {
      setHabits((current) => {
        if (!current) return current;
        return current.map((h) => {
          const realId = run.idMap[h.id];
          return realId ? { ...h, id: realId } : h;
        });
      });
      setCheckinRows((current) =>
        current.map((c) => {
          const realId = run.idMap[c.habit_id];
          return realId ? { ...c, habit_id: realId } : c;
        }),
      );
      setCheckins((current) => {
        const next = new Map<string, Set<string>>();
        for (const [habitId, days] of current) {
          const realId = run.idMap[habitId] ?? habitId;
          const existing = next.get(realId);
          if (existing) {
            for (const day of days) existing.add(day);
          } else {
            next.set(realId, new Set(days));
          }
        }
        return next;
      });
    }
    // The queued situation has been resolved either way — its message must
    // not outlive it.
    if (readQueue().length === 0) setNotice(null);
    markChanged();
    setQueueSize(readQueue().length);
    await refresh();
  }, [refresh]);

  // Track online/offline and auto-replay queue on reconnect. Also flush once
  // on mount: a queue written offline in a previous session must not sit idle
  // until the next offline→online transition.
  useEffect(() => {
    const onOnline = () => {
      setIsOffline(false);
      setNotice(null);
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
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (habits === null) return;
    if (readPulseOptIn()) writeLocalMirror(buildLocalMirror(habits, checkinRows, today));
    else clearLocalMirror();
  }, [habits, checkinRows, pulseOptIn, today]);

  const setPulseOptIn = useCallback((enabled: boolean) => {
    writePulseOptIn(enabled);
    setPulseOptInState(enabled);
  }, []);

  // One network op at a time per habit-day: rapid ✓→✗ taps must resolve in
  // tap order, or a slow earlier upsert could resurrect a just-deleted row.
  const pendingToggles = useRef(new Map<string, Promise<void>>());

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

      // If offline, queue and exit with clear signal.
      if (!isOnline()) {
        enqueue({ kind: completed ? "upsert_checkin" : "delete_checkin", payload: { habit_id: habitId, day, completed } });
        markChanged();
        setQueueSize(readQueue().length);
        setNotice("Offline — change queued and will sync when reconnected.");
        return;
      }

      // Serialize per habit-day so rapid taps resolve in tap order.
      const key = `${habitId}:${day}`;
      const previous = pendingToggles.current.get(key) ?? Promise.resolve();
      const task = previous.catch(() => {}).then(async () => {
        const res = completed
          ? await api("/api/checkins", { method: "PUT", body: JSON.stringify({ habit_id: habitId, day, completed: true }) })
          : await api(`/api/checkins?habit_id=${encodeURIComponent(habitId)}&day=${encodeURIComponent(day)}`, { method: "DELETE" });
        if (!res.ok) {
          const retryable = res.status === 0 || !isPermanentHttpError(res.status);
          if (retryable) {
            enqueue({ kind: completed ? "upsert_checkin" : "delete_checkin", payload: { habit_id: habitId, day, completed } });
            setQueueSize(readQueue().length);
          }
          setError(res.message);
          await refresh();
        } else {
          // This direct write supersedes any stale offline edit of the same
          // day; purging keeps replay from overwriting the newer decision.
          dropQueuedForCheckin(habitId, day);
          markChanged();
          setQueueSize(readQueue().length);
          setNotice(null);
          setError(null);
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
      const trimmed = input.name.trim();
      if (!trimmed || trimmed.length > 80) {
        setError("Habit name must be 1-80 characters");
        return;
      }
      // Fast client guard — the server enforces the same cap authoritatively.
      const activeCount = (habits ?? []).filter((h) => !h.archived && !h.id.startsWith("temp-")).length;
      if (activeCount >= MAX_ACTIVE_HABITS) {
        setError(`Active habit limit (${MAX_ACTIVE_HABITS}) reached — archive one to make room.`);
        return;
      }
      const payload = { name: trimmed, target_per_week: input.targetPerWeek, colour: input.colour, sort_order: habits?.length ?? 0 };
      if (!isOnline()) {
        // The placeholder id is minted first and recorded *inside* the queued
        // insert. Replay needs it to rewrite the check-ins, renames and deletes
        // the user makes against this habit while still offline, which would
        // otherwise all refer to an id the server never assigned.
        const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        enqueue({ kind: "insert_habit", payload: { ...payload, temp_id: tempId } });
        markChanged();
        setQueueSize(readQueue().length);
        setNotice("Offline — habit queued and will sync when reconnected.");
        // Optimistic placeholder
        const temp: DbHabit = {
          id: tempId,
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
      const res = await api<DbHabit>("/api/habits", { method: "POST", body: JSON.stringify({ ...payload, created_day: today }) });
      if (!res.ok) {
        // Queue for retry unless the API rejected the row itself
        // (validation failures will fail identically forever).
        if (res.status === 0 || !isPermanentHttpError(res.status)) {
          enqueue({ kind: "insert_habit", payload });
          markChanged();
          setQueueSize(readQueue().length);
        }
        setError(res.message);
        return;
      }
      markChanged();
      setHabits((current) => [...(current ?? []), res.data]);
      setError(null);
    },
    [habits, today],
  );

  const updateHabit = useCallback(async (id: string, input: HabitInput) => {
    const trimmed = input.name.trim();
    if (!trimmed) {
      setError("Name required");
      return;
    }
    if (!isOnline()) {
      enqueue({ kind: "update_habit", payload: { id, name: trimmed, target_per_week: input.targetPerWeek, colour: input.colour } });
      markChanged();
      setQueueSize(readQueue().length);
      setHabits((c) => (c ?? []).map((h) => (h.id === id ? { ...h, name: trimmed, target_per_week: input.targetPerWeek, colour: input.colour } : h)));
      setNotice("Offline — update queued.");
      return;
    }
    const res = await api<DbHabit>(`/api/habits/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ name: trimmed, target_per_week: input.targetPerWeek, colour: input.colour }),
    });
    if (!res.ok) {
      setError(res.message);
      return;
    }
    // This rename supersedes any queued offline renames of the same habit.
    dropQueuedForHabit(id, ["update_habit"]);
    markChanged();
    setQueueSize(readQueue().length);
    setHabits((current) => (current ?? []).map((habit) => (habit.id === id ? (res.data as DbHabit) : habit)));
    setError(null);
  }, []);

  const setArchived = useCallback(async (id: string, archived: boolean) => {
    if (!isOnline()) {
      // Archive is its own queue kind — replaying it as update_habit would
      // send an empty column set and fail forever, blocking the queue.
      enqueue({ kind: "archive_habit", payload: { id, archived } });
      markChanged();
      setQueueSize(readQueue().length);
      setHabits((c) => (c ?? []).map((h) => (h.id === id ? { ...h, archived } : h)));
      setNotice("Offline — archive queued.");
      return;
    }
    const res = await api<DbHabit>(`/api/habits/${id}`, { method: "PATCH", body: JSON.stringify({ archived }) });
    if (!res.ok) {
      setError(res.message);
      return;
    }
    // This archive state supersedes queued offline archives of the habit.
    dropQueuedForHabit(id, ["archive_habit"]);
    markChanged();
    setQueueSize(readQueue().length);
    setHabits((current) => (current ?? []).map((habit) => (habit.id === id ? { ...habit, archived } : habit)));
    setError(null);
  }, []);

  const removeHabit = useCallback(
    async (id: string) => {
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
        markChanged();
        setQueueSize(readQueue().length);
        setNotice("Offline — delete queued.");
        return;
      }
      const res = await api(`/api/habits/${id}`, { method: "DELETE" });
      if (!res.ok) {
        // Revert on failure
        if (prevHabits) setHabits(prevHabits);
        setCheckinRows(prevRows);
        setCheckins(prevMap);
        setError(res.message);
        return;
      }
      // The habit is gone: purge every queued write about it. Replaying a
      // queued insert would resurrect a ghost habit; replaying its check-ins
      // would fail on the vanished foreign key forever.
      dropQueuedForHabit(id);
      markChanged();
      setQueueSize(readQueue().length);
      setError(null);
    },
    [habits, checkinRows, checkins],
  );

  const exportData = useCallback(async () => {
    // Placeholders are not facts; they must never reach a durable backup.
    const clean = exportableRows(habits ?? [], checkinRows);
    // Target history and pause intervals travel with each habit: a backup that
    // kept only today's target would silently re-score every past week, which
    // is the one thing this app promises never to do.
    const enriched: DbHabitExport[] = clean.habits.map((h) => ({
      ...h,
      targets: targetRows[h.id] ?? [],
      pauses: pauseRows[h.id] ?? [],
    }));
    // userId is omitted: the bundle stays portable across accounts/devices.
    return buildExport({
      habits: enriched,
      checkins: clean.checkins,
      pulseOptIn,
      weekStartDay: weekStart,
    });
  }, [habits, checkinRows, pulseOptIn, targetRows, pauseRows, weekStart]);

  const importData = useCallback(
    async (json: string) => {
      const parsed = parseImportJSON(json);
      if (!parsed.ok) {
        setError(parsed.error);
        return { ok: false as const, error: parsed.error };
      }
      if (!isOnline()) {
        // Import is a batch upsert; half-applying it offline would leave
        // the account in a state the user cannot see or verify.
        return { ok: false as const, error: "Import needs a connection — go online and try again." };
      }
      const res = await api<{ habits: number; checkins: number }>("/api/habits/import", {
        method: "POST",
        body: JSON.stringify({ habits: parsed.data.habits, checkins: parsed.data.checkins.map((c) => ({ habit_id: c.habit_id, day: c.day, completed: c.completed })) }),
      });
      if (!res.ok) {
        setError(res.message);
        return { ok: false as const, error: res.message };
      }
      writePulseOptIn(parsed.data.settings.pulseOptIn);
      setPulseOptInState(parsed.data.settings.pulseOptIn);
      // The import is now the authoritative state for these ids: stale
      // offline edits of them must not replay over it (same conflict rule
      // as direct online writes).
      for (const h of parsed.data.habits) dropQueuedForHabit(h.id);
      markChanged();
      setQueueSize(readQueue().length);
      await refresh();
      return {
        ok: true as const,
        habits: res.data.habits,
        checkins: res.data.checkins,
      };
    },
    [refresh],
  );

  const views: HabitView[] = useMemo(() => {
    return (habits ?? []).map((habit) => {
      const completedDays = checkins.get(habit.id) ?? new Set<string>();
      const done = [...completedDays];
      const createdDay = localDayOf(habit.created_at);
      // The habit's real target schedule. A habit with no stored history (or a
      // placeholder that has not synced yet) falls back to its current column
      // value, which is what the person last chose.
      const schedule = scheduleOf(targetRows[habit.id] ?? habit.target_per_week, createdDay);
      const pauses = pauseRows[habit.id] ?? [];
      const weekCount = weekCounts(done, today, 1, weekStart)[0]?.count ?? 0;
      const wk = weeklyStreak(done, schedule, today, createdDay, weekStart);
      const weeks = weekCounts(done, today, HISTORY_WEEKS, weekStart);
      const resilienceWeeks = weekCounts(done, today, HISTORY_WEEKS + 1, weekStart);
      return {
        id: habit.id,
        name: habit.name,
        colour: habit.colour,
        // The target in force today — the goal, never silently lowered.
        targetPerWeek: targetOn(schedule, today),
        schedule,
        pauses,
        sortOrder: habit.sort_order,
        archived: Boolean(habit.archived),
        createdAt: habit.created_at,
        completedDays,
        doneToday: completedDays.has(today),
        weekStreak: wk.current,
        bestWeekStreak: wk.best,
        weekCount,
        weeks,
        // Per-week bars, so history reads each week against the goal that
        // actually applied then.
        weekTargets: weeks.map((week) => targetForWeek(schedule, week.weekStart)),
        adaptive: adaptivePlan(schedule, done, today, habit.created_at, { pauses, weekStart }),
        resilience: resilienceProfile(schedule, resilienceWeeks, today, habit.created_at, pauses, weekStart),
        // Deterministic, evidence-backed observations. No AI, no inference of
        // why — only what the stored check-ins actually show.
        insights: habitInsights({ completedDays: done, todayISO: today, schedule, pauses, weekStart }),
        reading: readHabit(
          { completedDays: done, todayISO: today, schedule, pauses, weekStart },
          weekCount,
          targetOn(schedule, today),
        ),
      };
    });
  }, [habits, checkins, targetRows, pauseRows, today, weekStart]);

  const changeWeekStart = useCallback(async (next: WeekStart) => {
    const previous = weekStart;
    // Optimistic: every derived number re-buckets immediately, which is the
    // point of the setting. Reverted if the server refuses.
    setWeekStart(next);
    setError(null);
    const res = await api("/api/account", { method: "PATCH", body: JSON.stringify({ weekStartDay: next }) });
    if (!res.ok) {
      setWeekStart(previous);
      setError(res.message);
      return false;
    }
    return true;
  }, [weekStart]);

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
    weekStart,
    changeWeekStart,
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
