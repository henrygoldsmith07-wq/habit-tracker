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
import { sessionAlive } from "./auth";
import { DEFAULT_WEEK_START, msUntilNextLocalMidnight, todayISO, toWeekStart, type WeekStart } from "./date";
import { MAX_ACTIVE_HABITS } from "./limits";
import type { PauseInterval } from "./pauses";
import type { TargetVersion } from "./targets";
import { newClientId } from "./validation";
import { normaliseSchedule, type HabitSchedule } from "./schedule";
import { scheduleFromRow } from "./scheduleRow";
import { scheduleToRow } from "./scheduleRow";
import {
  buildLocalMirror,
  clearLocalMirror,
  readPulseOptIn,
  writeLocalMirror,
  writePulseOptIn,
} from "./mirror";
import {
  CACHE,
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
import { api, isOnline, isPermanentHttpError } from "./apiClient";
import { deriveViews, type HabitView } from "./derive";

// The derivation itself, and the shape it produces, live in ./derive so the
// rules that decide what a week means are testable without React. Re-exported
// here because every component already imports them from this module.
export { HISTORY_WEEKS, type HabitView } from "./derive";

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
  /**
   * When the habit is expected. Optional so every existing caller - and the
   * offline queue's older payloads - keeps working; absent means the flexible
   * weekly habit that was the only shape before.
   */
  schedule?: HabitSchedule;
  /**
   * The person's own reason for this habit, in their words. Optional and
   * display-only - no scoring rule reads it. Empty means not written yet.
   */
  why?: string;
}

/**
 * Optional metadata attached to a check-in when it is logged. Both fields are
 * display-only: they never touch a streak, floor, target, resilience, or
 * insight (there are tests that fail if that ever changes). A plain "" toggle
 * passes none, and the optimistic row preserves any note already there.
 */
export interface CheckinMeta {
  /** Optional quantity, e.g. miles run or pages read. Non-negative. */
  value?: number | null;
  /** Optional short note for the day. */
  note?: string | null;
}

/** Persisted data changed on this tab: bump the heartbeat other tabs listen for. */
function markChanged(): void {
  notifyDataChanged();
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

  // True once any real snapshot (live or cached) has populated the store, so a
  // later offline refresh never replaces optimistic, queued edits with a stale
  // cache — the queue already owns those until it replays on reconnect.
  const hasLoadedRef = useRef(false);

  /** Rebuilds every derived store from one payload shape — cache or network. */
  const hydrate = useCallback((payload: HabitDataPayload) => {
    const byHabit = new Map<string, Set<string>>();
    for (const row of payload.checkins) {
      if (!byHabit.has(row.habit_id)) byHabit.set(row.habit_id, new Set());
      if (row.completed) byHabit.get(row.habit_id)!.add(row.day);
    }
    setHabits(payload.habits);
    setCheckinRows(payload.checkins);
    setCheckins(byHabit);
    setTargetRows(payload.targets ?? {});
    setPauseRows(payload.pauses ?? {});
    setWeekStart(toWeekStart(payload.weekStartDay));
  }, []);

  const refresh = useCallback(async () => {
    const seq = ++refreshSequence;
    const res = await api<HabitDataPayload>("/api/data");
    if (seq !== refreshSequence) return;
    if (!res.ok) {
      if (res.status === 401) {
        // Signed out (or session expired): show nothing rather than another
        // account's state — the auth gate takes over from here.
        hasLoadedRef.current = false;
        setHabits([]);
        setCheckinRows([]);
        setCheckins(new Map());
        setTargetRows({});
        setPauseRows({});
        setError(null);
      } else if (res.status === 0 && !hasLoadedRef.current) {
        // Network failure on the FIRST load: serve the last good snapshot
        // rather than a blank screen, so the app is readable offline. Later
        // refreshes keep current state — which already carries the user's
        // optimistic offline edits — instead of clobbering them with cache.
        const cached = CACHE.read<HabitDataPayload | null>(null);
        if (cached && Array.isArray(cached.habits)) {
          hydrate(cached);
          hasLoadedRef.current = true;
          setError(null);
        } else {
          setError(res.message);
        }
      } else {
        setError(res.message);
      }
      return;
    }
    hasLoadedRef.current = true;
    // Persist the fresh snapshot so the next offline launch has something to
    // show. Best-effort: a blocked or full storage must never break loading.
    CACHE.write(res.data);
    hydrate(res.data);
    setError(null);
  }, [hydrate]);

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
      const body: Record<string, unknown> = {
        habit_id: p.habit_id,
        day: p.day,
        completed: p.completed,
      };
      // Forward optional metadata when the queued write carried it (a note or
      // quantity logged while offline). Omitted for a plain completion so a
      // replayed ✓ never rewrites a note the person had.
      if (p.value !== undefined) body.value = p.value;
      if (p.note !== undefined) body.note = p.note;
      const r = await api("/api/checkins", { method: "PUT", body: JSON.stringify(body) });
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
          // Present on writes made by current builds, absent on older queued
          // ones - the route treats an absent schedule as "leave it alone".
          ...(p.schedule !== undefined ? { schedule: p.schedule } : {}),
          // The day the change was *made*, not replayed: the queue carries the
          // original effective_day, and only payloads from builds that predate
          // it fall back to today. Re-dating a retarget to the replay day
          // would silently move which week the new target lands in - the one
          // thing the historical-target ledger promises never to do.
          effective_day: p.effective_day ?? todayRef.current,
          // The person's reason travels on replay exactly as on a direct
          // write. Dropping it here once silently discarded an offline edit.
          ...(p.why !== undefined ? { why: p.why } : {}),
        }),
      });
      return r.ok ? null : ({ message: r.message } satisfies SyncError);
    },
    async archiveHabit(p) {
      const r = await api(`/api/habits/${p.id}`, {
        method: "PATCH",
        // Archiving opens a pause interval and restoring closes it, so weeks
        // spent set aside are excluded rather than counted as failures. Dated
        // from the queued day for the same reason as updateHabit above.
        body: JSON.stringify({ archived: p.archived, effective_day: p.effective_day ?? todayRef.current }),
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
    async (habitId: string, day: string, completed: boolean, meta?: CheckinMeta) => {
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
        const previous = current.find((row) => row.habit_id === habitId && row.day === day);
        const without = current.filter((row) => !(row.habit_id === habitId && row.day === day));
        if (!completed) return without;
        // A plain ✓ (no meta) preserves any note already shown; an explicit
        // meta set replaces it. Either way the row stays consistent with what
        // the server will hold, since the server merges value/note the same way.
        return [
          ...without,
          {
            id: `${habitId}:${day}`,
            habit_id: habitId,
            day,
            completed: true,
            value: meta ? (meta.value ?? null) : (previous?.value ?? null),
            note: meta ? (meta.note ?? null) : (previous?.note ?? null),
            created_at: previous?.created_at ?? new Date().toISOString(),
          },
        ];
      });

      // value/note ride along on a completion only; an un-check forgets them.
      const withMeta =
        completed && meta ? { value: meta.value ?? null, note: meta.note ?? null } : {};
      const payload = { habit_id: habitId, day, completed, ...withMeta };

      // If offline, queue and exit with clear signal.
      if (!isOnline()) {
        enqueue({ kind: completed ? "upsert_checkin" : "delete_checkin", payload });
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
          ? await api("/api/checkins", {
              method: "PUT",
              body: JSON.stringify({ habit_id: habitId, day, completed: true, ...withMeta }),
            })
          : await api(`/api/checkins?habit_id=${encodeURIComponent(habitId)}&day=${encodeURIComponent(day)}`, { method: "DELETE" });
        if (!res.ok) {
          const retryable = res.status === 0 || !isPermanentHttpError(res.status);
          if (retryable) {
            enqueue({ kind: completed ? "upsert_checkin" : "delete_checkin", payload });
            setQueueSize(readQueue().length);
            // The edit now lives in the queue, so other tabs must hear about
            // it and this tab must say so — otherwise a lost response looks
            // like a failed action the person would reasonably retry.
            markChanged();
            setNotice("Change queued — it will sync when the connection recovers.");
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
      // `created_day` rides inside the payload on every path - online, queued
      // offline, and re-queued after a failed attempt. It is not decoration:
      // the habit's first target version is anchored to this day, and only the
      // client knows which calendar day the person is living in. Left off, the
      // server stamps its own clock, so a habit created offline on Tuesday and
      // replayed on Thursday would appear to have existed all along, quietly
      // inventing two weeks of history it never had.
      const createdDay = todayRef.current;
      // One id per user action, reused on every retry. If the server commits
      // but the response is lost, the replayed insert resolves to the same
      // row instead of creating a duplicate with a split history.
      const clientId = newClientId();
      const payload = {
        name: trimmed,
        client_id: clientId,
        target_per_week: input.targetPerWeek,
        colour: input.colour,
        sort_order: habits?.length ?? 0,
        // Normalised before it leaves the tab, so the offline queue and the
        // online request cannot disagree about what was stored.
        schedule: normaliseSchedule(input.schedule),
        created_day: createdDay,
        // Travels with the payload on every path for the same reason as
        // created_day: dropping it on an offline queue would silently discard
        // the one sentence the person typed about why this matters.
        why: input.why?.trim().slice(0, 200) ?? "",
      };
      if (!isOnline()) {
        // The placeholder id is minted first and recorded *inside* the queued
        // insert. Replay needs it to rewrite the check-ins, renames and deletes
        // the user makes against this habit while still offline, which would
        // otherwise all refer to an id the server never assigned.
        const tempId = `temp-${clientId}`;
        enqueue({ kind: "insert_habit", payload: { ...payload, temp_id: tempId } });
        markChanged();
        setQueueSize(readQueue().length);
        setNotice("Offline — habit queued and will sync when reconnected.");
        // Optimistic placeholder. The rhythm rides along so an offline habit
        // renders on the intended days before it has ever reached a server.
        const temp: DbHabit = {
          id: tempId,
          user_id: "pending",
          name: trimmed,
          target_per_week: input.targetPerWeek,
          colour: input.colour,
          sort_order: habits?.length ?? 0,
          archived: false,
          // The reason rides inside the queued insert; the optimistic row must
          // carry it too or a habit created offline looks reasonless until sync.
          why: payload.why,
          created_at: new Date().toISOString(),
          ...scheduleToRow(payload.schedule),
        };
        setHabits((c) => [...(c ?? []), temp]);
        return;
      }
      const res = await api<DbHabit>("/api/habits", { method: "POST", body: JSON.stringify(payload) });      if (!res.ok) {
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
    // `habits` is read for the cap and the sort order. The creation day comes
    // from `todayRef`, a ref kept current by an effect, so it never needs to be
    // a dependency — and reading it from the ref rather than a captured `today`
    // is what keeps an offline-add's calendar day the day it was actually made.
    [habits],
  );

  const updateHabit = useCallback(async (id: string, input: HabitInput) => {
    const trimmed = input.name.trim();
    if (!trimmed) {
      setError("Name required");
      return;
    }
    // Normalised once, used on every path below — offline queue, optimistic
    // row, and online PATCH must agree on the rhythm or the update silently
    // drops it on exactly one of them.
    const schedule = normaliseSchedule(input.schedule);
    if (!isOnline()) {
      // `effective_day` travels with the update on both paths, for the same
      // reason a check-in carries its own day: the server must learn which
      // calendar day this change was made on. `targetOn` scores every week
      // against the version in force when that week started, so the effective
      // day decides whether a retarget lands this week or the next - and a
      // serverless server runs in UTC, which is the wrong day for anyone east
      // or west of it.
      const update = {
        name: trimmed,
        target_per_week: input.targetPerWeek,
        colour: input.colour,
        effective_day: todayRef.current,
        why: input.why?.trim().slice(0, 200) ?? "",
        // Normalised before it leaves the tab, so the offline queue and the
        // online request cannot disagree about what was stored.
        schedule,
      };
      enqueue({ kind: "update_habit", payload: { id, ...update } });
      markChanged();
      setQueueSize(readQueue().length);
      setHabits((c) =>
        (c ?? []).map((h) =>
          h.id === id
            ? {
                ...h,
                name: trimmed,
                target_per_week: input.targetPerWeek,
                colour: input.colour,
                why: update.why,
                ...scheduleToRow(schedule),
              }
            : h,
        ),
      );
      setNotice("Offline — update queued.");
      return;
    }
    const res = await api<DbHabit>(`/api/habits/${id}`, {
      method: "PATCH",
      body: JSON.stringify({
        name: trimmed,
        target_per_week: input.targetPerWeek,
        colour: input.colour,
        effective_day: todayRef.current,
        why: input.why?.trim().slice(0, 200) ?? "",
        // Normalised before it leaves the tab, so the offline queue and the
        // online request cannot disagree about what was stored.
        schedule,
      }),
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

  const reorderHabits = useCallback(
    async (orderedIds: string[]) => {
      // Optimistic: the list moves the instant a direction is tapped, then
      // reverts if the server refuses. `habits` not in the list (archived rows)
      // keep their existing relative order at the end, because Array.sort is
      // stable over the tie.
      const previous = habits;
      setHabits((current) => {
        if (!current) return current;
        const rank = new Map(orderedIds.map((id, i) => [id, i]));
        return [...current].sort((a, b) => (rank.get(a.id) ?? orderedIds.length) - (rank.get(b.id) ?? orderedIds.length));
      });
      if (!isOnline()) {
        // Reordering is a display refinement, not a record the offline queue
        // models; it needs a round-trip. Revert and say so rather than pretend.
        if (previous) setHabits(previous);
        setError("Reordering needs a connection — go online and try again.");
        return;
      }
      const res = await api("/api/habits", { method: "PATCH", body: JSON.stringify({ order: orderedIds }) });
      if (!res.ok) {
        if (previous) setHabits(previous);
        setError(res.message);
        return;
      }
      // Order lives on this device's rows once confirmed; a fresh /api/data
      // returns them already sorted by sort_order, so no local mirror is needed.
      markChanged();
      setQueueSize(readQueue().length);
      setError(null);
    },
    [habits],
  );

  const setArchived = useCallback(async (id: string, archived: boolean) => {
    if (!isOnline()) {
      // Archive is its own queue kind — replaying it as update_habit would
      // send an empty column set and fail forever, blocking the queue.
      // `effective_day` is recorded now so the pause interval opens/closes on
      // the day the person acted, not the day the queue happens to drain.
      enqueue({ kind: "archive_habit", payload: { id, archived, effective_day: todayRef.current } });
      markChanged();
      setQueueSize(readQueue().length);
      setHabits((c) => (c ?? []).map((h) => (h.id === id ? { ...h, archived } : h)));
      setNotice("Offline — archive queued.");
      return;
    }
    // The client knows which calendar day the person acted on. Without it the
    // server stamps its own UTC day, so a pause can open/close on the wrong
    // day near midnight and re-bucket a week — the same gap the offline path
    // already closes by recording `effective_day`.
    const res = await api<DbHabit>(`/api/habits/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ archived, effective_day: todayRef.current }),
    });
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
      // Rows arrive with flat schedule_* columns, not a `schedule` object.
      // Translate them here: without this the export wrote the flexible
      // default and a restore silently dropped every rhythm.
      schedule: scheduleFromRow(h),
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
        body: JSON.stringify({
          habits: parsed.data.habits,
          // Carry amount and note too. A backup that restored only ticks would
          // silently discard what someone logged, even though the export kept
          // it. Absent keys (older bundles) stay absent so the server preserves
          // any stored metadata instead of clearing it.
          checkins: parsed.data.checkins.map((c) => ({
            habit_id: c.habit_id,
            day: c.day,
            completed: c.completed,
            ...(c.value !== undefined ? { value: c.value } : {}),
            ...(c.note !== undefined ? { note: c.note } : {}),
          })),
        }),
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
    // Amounts live on the check-in rows (their `value`), not in the completed-day
    // set, so they are gathered from `checkinRows` here and handed to the
    // derivation. Built inside the memo so an optimistic amount written offline
    // shows up without a refresh.
    const amountsByHabit: Record<string, { day: string; value: number }[]> = {};
    for (const row of checkinRows) {
      if (row.completed && row.value != null && Number.isFinite(row.value)) {
        (amountsByHabit[row.habit_id] ??= []).push({ day: row.day, value: Number(row.value) });
      }
    }
    return deriveViews({ habits: habits ?? [], checkins, targetRows, pauseRows, amounts: amountsByHabit, today, weekStart });
  }, [habits, checkins, checkinRows, targetRows, pauseRows, today, weekStart]);

  const changeWeekStart = useCallback(async (next: WeekStart) => {
    if (!isOnline()) {
      // A week-start change re-buckets every derived number against a server
      // preference the offline queue does not model. Refusing with a message
      // beats the old behaviour — optimistically re-bucketing, then silently
      // reverting when the write fails — which read as the setting not working.
      setError("Week start needs a connection — go online and try again.");
      return false;
    }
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
    reorderHabits,
    exportData,
    importData,
  };
}
