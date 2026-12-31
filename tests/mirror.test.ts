import { describe, expect, it } from "vitest";
import {
  HABIT_STORAGE_KEY,
  LOCAL_KEYS,
  MIRROR_SCHEMA_VERSION,
  PULSE_OPT_IN_KEY,
  buildLocalMirror,
  clearLocalFootprint,
  clearLocalMirror,
  readPulseOptIn,
  writeLocalMirror,
  writePulseOptIn,
} from "../src/lib/mirror";
import { CACHE_KEY, QUEUE_KEY } from "../src/lib/storage";
import { CATEGORY_LABELS_KEY, CATEGORY_OPT_IN_KEY } from "../src/lib/categoryStore";
import { REVIEW_SEEN_KEY } from "../src/lib/weekReview";
import { EARLY_WEEKS_SEEN_KEY, ONBOARDING_SEEN_KEY } from "../src/lib/firstRun";
import { WEEKLY_FOCUS_KEY, WEEKLY_FOCUS_PLAN_KEY, WEEKLY_FOCUS_WEEK_KEY } from "../src/lib/weeklyFocus";
import { EVENING_NUDGE_KEY } from "../src/lib/nudge";
import { habitReminderKey } from "../src/lib/reminder";
import type { DbCheckin, DbHabit } from "../src/lib/types";

/** In-memory stand-in for localStorage so the mirror is testable in node. */
function fakeStorage(): {
  store: Map<string, string>;
  getItem: (k: string) => string | null;
  setItem: (k: string, v: string) => void;
  removeItem: (k: string) => void;
  readonly length: number;
  key: (i: number) => string | null;
} {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => void store.set(k, v),
    removeItem: (k) => void store.delete(k),
    get length() {
      return store.size;
    },
    key: (i) => [...store.keys()][i] ?? null,
  };
}

const habits: DbHabit[] = [
  {
    id: "h1",
    user_id: "u1",
    name: "Read 20 pages",
    target_per_week: 5,
    colour: "#6366f1",
    sort_order: 0,
    archived: false,
    created_at: "2025-06-01T09:00:00.000Z",
  },
];

const checkins: DbCheckin[] = [
  {
    id: "c1",
    habit_id: "h1",
    day: "2025-06-02",
    completed: true,
    created_at: "2025-06-02T20:00:00.000Z",
  },
];

describe("the local Pulse mirror", () => {
  it("serialises the rows Pulse's connector reads", () => {
    const mirror = buildLocalMirror(habits, checkins, "2025-06-10", "2025-06-10T21:00:00.000Z");
    expect(mirror.habits).toEqual(habits);
    expect(mirror.checkins).toEqual(checkins);
    expect(mirror.day).toBe("2025-06-10");
    expect(mirror.mirroredAt).toBe("2025-06-10T21:00:00.000Z");
  });

  it("is versioned so consumers can detect which quality rules produced it", () => {
    const mirror = buildLocalMirror(habits, checkins, "2025-06-10");
    expect(mirror.schemaVersion).toBe(MIRROR_SCHEMA_VERSION);
    expect(MIRROR_SCHEMA_VERSION).toBeGreaterThanOrEqual(2);
  });

  it("excludes offline placeholder rows — they are not facts yet", () => {
    const temp: DbHabit = { ...habits[0]!, id: "temp-123", user_id: "pending" };
    const mirror = buildLocalMirror([temp], checkins, "2025-06-10");
    expect(mirror.habits).toEqual([]);
  });

  it("drops non-completions and orders checkins deterministically", () => {
    const rows: DbCheckin[] = [
      { id: "c3", habit_id: "h1", day: "2025-06-03", completed: false, created_at: "2025-06-03T20:00:00.000Z" },
      { id: "c2", habit_id: "h2", day: "2025-06-02", completed: true, created_at: "2025-06-02T20:00:00.000Z" },
      { id: "c1", habit_id: "h1", day: "2025-06-02", completed: true, created_at: "2025-06-02T19:00:00.000Z" },
    ];
    const mirror = buildLocalMirror(habits, rows, "2025-06-10");
    // Sorted by (day, habit_id); the un-ticked row is not a completion.
    expect(mirror.checkins.map((c) => c.id)).toEqual(["c1", "c2"]);
  });

  it("orders habits by their sort_order for stable diffs", () => {
    const a = { ...habits[0]!, id: "a", sort_order: 2 };
    const b = { ...habits[0]!, id: "b", sort_order: 1 };
    const mirror = buildLocalMirror([a, b], [], "2025-06-10");
    expect(mirror.habits.map((h) => h.id)).toEqual(["b", "a"]);
  });

  it("stores under the shared key Pulse reads", () => {
    expect(HABIT_STORAGE_KEY).toBe("habit-tracker-state-v1");
  });

  it("round-trips through JSON, which is how it crosses the storage boundary", () => {
    const mirror = buildLocalMirror(habits, checkins, "2025-06-10");
    expect(JSON.parse(JSON.stringify(mirror))).toEqual(mirror);
  });

  it("returns an empty check-in list when none are logged", () => {
    // Non-completions are deliberately dropped by buildLocalMirror, so this
    // asserts the empty case; the filtering is covered above.
    const mirror = buildLocalMirror(habits, [], "2025-06-10");
    expect(mirror.checkins).toEqual([]);
  });
});

describe("the Pulse opt-in", () => {
  it("defaults to off when no flag has been stored", () => {
    expect(readPulseOptIn(fakeStorage())).toBe(false);
  });

  it("stores the flag under the key Pulse reads", () => {
    const storage = fakeStorage();
    writePulseOptIn(true, storage);
    expect(storage.store.get(PULSE_OPT_IN_KEY)).toBe("1");
    expect(readPulseOptIn(storage)).toBe(true);

    writePulseOptIn(false, storage);
    expect(storage.store.get(PULSE_OPT_IN_KEY)).toBe("0");
    expect(readPulseOptIn(storage)).toBe(false);
  });

  it("treats anything other than the explicit on-value as revoked", () => {
    const storage = fakeStorage();
    storage.store.set(PULSE_OPT_IN_KEY, "yes please");
    expect(readPulseOptIn(storage)).toBe(false);
  });

  it("clears the mirror when revoked, so the data flow stops at the source", () => {
    const storage = fakeStorage();
    writeLocalMirror(buildLocalMirror(habits, checkins, "2025-06-10", "2025-06-10T21:00:00.000Z"), storage);
    expect(storage.store.has(HABIT_STORAGE_KEY)).toBe(true);

    clearLocalMirror(storage);
    expect(storage.store.has(HABIT_STORAGE_KEY)).toBe(false);
  });
});

describe("the local footprint", () => {
  it("wipes mirror, consent flag, offline queue, and cache on sign-out", () => {
    const storage = fakeStorage();
    writeLocalMirror(buildLocalMirror(habits, checkins, "2025-06-10"), storage);
    writePulseOptIn(true, storage);
    for (const key of [QUEUE_KEY, CACHE_KEY]) storage.store.set(key, "{}");

    clearLocalFootprint(storage);
    for (const key of LOCAL_KEYS) {
      expect(storage.store.has(key)).toBe(false);
    }
  });

  it("declares every key it writes so the wipe cannot miss one", () => {
    expect(LOCAL_KEYS).toContain(HABIT_STORAGE_KEY);
    expect(LOCAL_KEYS).toContain(PULSE_OPT_IN_KEY);
    expect(LOCAL_KEYS).toContain(QUEUE_KEY);
    expect(LOCAL_KEYS).toContain(CACHE_KEY);
    // docs/CLASSIFIER.md cites this test as proof that opting out wipes both.
    expect(LOCAL_KEYS).toContain(CATEGORY_OPT_IN_KEY);
    expect(LOCAL_KEYS).toContain(CATEGORY_LABELS_KEY);
  });

  it("wipes planning and review state too, so a shared browser starts clean", () => {
    // These keys are local-only, but they belong to the account that set them.
    // A second account on the same device must not inherit a week plan or a
    // dismissal that suppresses its own week-in-review.
    const storage = fakeStorage();
    for (const key of [WEEKLY_FOCUS_KEY, WEEKLY_FOCUS_PLAN_KEY, WEEKLY_FOCUS_WEEK_KEY, REVIEW_SEEN_KEY, ONBOARDING_SEEN_KEY, EARLY_WEEKS_SEEN_KEY]) {
      storage.store.set(key, "1");
      expect(LOCAL_KEYS).toContain(key);
    }
    clearLocalFootprint(storage);
    for (const key of [WEEKLY_FOCUS_KEY, WEEKLY_FOCUS_PLAN_KEY, WEEKLY_FOCUS_WEEK_KEY, REVIEW_SEEN_KEY, ONBOARDING_SEEN_KEY, EARLY_WEEKS_SEEN_KEY]) {
      expect(storage.store.has(key)).toBe(false);
    }
  });

  it("wipes the evening nudge and per-habit reminder flags, so the next account starts silent", () => {
    // Both are opt-ins stored on this device: the nudge under one key, the
    // reminder under a dynamic key per habit. A second account on the same
    // browser must not inherit either — the reminder especially, because a
    // restored backup keeps habit ids, so the old account's flag would switch
    // reminders on for the new account's habit without them ever opting in.
    const storage = fakeStorage();
    storage.store.set(EVENING_NUDGE_KEY, "1");
    storage.store.set(habitReminderKey("h1"), "1");
    storage.store.set(habitReminderKey("h2"), "1");
    storage.store.set("unrelated-app-key", "keep");

    clearLocalFootprint(storage);

    expect(storage.store.has(EVENING_NUDGE_KEY)).toBe(false);
    expect(storage.store.has(habitReminderKey("h1"))).toBe(false);
    expect(storage.store.has(habitReminderKey("h2"))).toBe(false);
    // Only this app's keys are swept; another app on the same origin is untouched.
    expect(storage.store.get("unrelated-app-key")).toBe("keep");
  });

  it("declares the evening nudge key in LOCAL_KEYS", () => {
    expect(LOCAL_KEYS).toContain(EVENING_NUDGE_KEY);
  });
});
