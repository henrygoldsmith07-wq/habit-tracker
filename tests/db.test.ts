import { afterAll, beforeAll, describe, expect, it } from "vitest";

// In-process PGlite, nothing on disk and no service to stand up: the same
// Postgres the app runs in production, minus the network. Pinned before the
// first import so no query can escape to a real DATABASE_URL.
delete process.env.DATABASE_URL;
process.env.HABIT_DB_PATH = "memory://";

const {
  closeDb,
  getClient,
  createUser,
  deleteHabit,
  deleteUserCascade,
  findUserById,
  getHabit,
  getWeekStart,
  insertHabit,
  listCheckins,
  listHabitPauses,
  listHabitTargets,
  listHabits,
  setHabitOrder,
  setWeekStart,
  upsertCheckin,
  upsertImportedHabit,
  updateHabit,
} = await import("../src/lib/db");

const DAY = "2025-07-04";

function seedUser(email: string) {
  return createUser(email, "scrypt:aa:bb");
}

// Booting Postgres-in-WASM takes a few seconds; pay it once here rather than
// charging it to whichever test happens to query first.
beforeAll(async () => {
  await getClient();
}, 30_000);

afterAll(async () => {
  await closeDb();
});

describe("backend data layer — idempotent insert", () => {
  it("resolves a retried client id to the same habit", async () => {
    const user = await seedUser("idempotent@example.com");
    const clientId = "11111111-2222-4333-8444-555555555555";
    const first = await insertHabit(user.id, {
      name: "Read", target_per_week: 3, colour: "#6366f1", clientId,
    });
    const retry = await insertHabit(user.id, {
      name: "Read", target_per_week: 3, colour: "#6366f1", clientId,
    });
    expect(retry.id).toBe(first.id);
    expect(await listHabits(user.id)).toHaveLength(1);
    // Its first target version was seeded once, not duplicated by the retry.
    expect(await listHabitTargets(user.id, first.id)).toHaveLength(1);
  });

  it("does not take over an id owned by another account", async () => {
    const owner = await seedUser("idempotent-owner@example.com");
    const other = await seedUser("idempotent-other@example.com");
    const clientId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const existing = await insertHabit(owner.id, {
      name: "Owner habit", target_per_week: 3, colour: "#6366f1", clientId,
    });
    const fresh = await insertHabit(other.id, {
      name: "Other habit", target_per_week: 3, colour: "#6366f1", clientId,
    });
    expect(fresh.id).not.toBe(existing.id);
    expect((await listHabits(other.id)).map((h) => h.id)).toEqual([fresh.id]);
    expect((await listHabits(owner.id)).map((h) => h.id)).toEqual([existing.id]);
  });
});

describe("backend data layer — habit ordering", () => {
  async function threeHabits(tag: string) {
    const user = await seedUser(`order-${tag}@example.com`);
    const a = await insertHabit(user.id, { name: "Read", target_per_week: 3, colour: "#6366f1", sort_order: 0 });
    const b = await insertHabit(user.id, { name: "Run", target_per_week: 2, colour: "#0ea5e9", sort_order: 1 });
    const c = await insertHabit(user.id, { name: "Piano", target_per_week: 3, colour: "#10b981", sort_order: 2 });
    return { user, a, b, c };
  }

  it("reorders the caller's habits to the given sequence", async () => {
    const { user, a, b, c } = await threeHabits("basic");
    // One network round-trip persists the whole order, and reads reflect it.
    await setHabitOrder(user.id, [c.id, a.id, b.id]);
    const names = (await listHabits(user.id)).map((h) => h.name);
    expect(names).toEqual(["Piano", "Read", "Run"]);
    // The rows themselves carry the new index.
    const order = Object.fromEntries((await listHabits(user.id)).map((h) => [h.id, h.sort_order]));
    expect(order[c.id]).toBe(0);
    expect(order[a.id]).toBe(1);
    expect(order[b.id]).toBe(2);
  });

  it("ignores ids the caller does not own, so no cross-account leak is possible", async () => {
    const mine = await threeHabits("own");
    const other = await seedUser("order-other@example.com");
    const theirHabit = await insertHabit(other.id, { name: "Theirs", target_per_week: 1, colour: "#ef4444", sort_order: 0 });
    // Posting someone else's id and a non-existent one writes no owned row.
    // Note the list omits `mine.c` deliberately: setHabitOrder only assigns
    // indexes to the ids it is given, so an omitted habit keeps its stored
    // position rather than being shoved to an end.
    await setHabitOrder(mine.user.id, [mine.b.id, theirHabit.id, "does-not-exist", mine.a.id]);

    const mineRows = await listHabits(mine.user.id);
    // Run→0, Read→3; Piano(c) untouched at its stored 2.
    expect(mineRows.map((h) => h.name)).toEqual(["Run", "Piano", "Read"]);
    // The other account's habit is completely unaffected.
    const otherRows = await listHabits(other.id);
    expect(otherRows).toHaveLength(1);
    expect(otherRows[0]!.name).toBe("Theirs");
    expect(otherRows[0]!.sort_order).toBe(0);
  });
});

describe("backend data layer — a habit's reason", () => {
  it("stores an explicit reason and defaults to none", async () => {
    const user = await seedUser("why-present@example.com");
    const withWhy = await insertHabit(user.id, {
      name: "Read",
      target_per_week: 3,
      colour: "#6366f1",
      why: "so I finish the books I keep buying",
    });
    expect(withWhy.why).toBe("so I finish the books I keep buying");

    // Omitted means not written yet, not a third state to reason about.
    const without = await insertHabit(user.id, { name: "Walk", target_per_week: 2, colour: "#0ea5e9" });
    expect(without.why).toBe("");
  });

  it("trims and caps the reason, so no value can trip a check constraint", async () => {
    const user = await seedUser("why-capped@example.com");
    const long = await insertHabit(user.id, {
      name: "Read",
      target_per_week: 3,
      colour: "#6366f1",
      why: `  ${"x".repeat(500)}  `,
    });
    expect(long.why).toBe("x".repeat(200));
  });

  it("replaces the reason on update and leaves it alone when not sent", async () => {
    const user = await seedUser("why-update@example.com");
    const habit = await insertHabit(user.id, {
      name: "Read",
      target_per_week: 3,
      colour: "#6366f1",
      why: "original reason",
    });

    // Absent field must preserve what is stored — the same presence semantics
    // the check-in note/value merge already relies on.
    const unchanged = await updateHabit(user.id, habit.id, { name: "Read more" });
    expect(unchanged?.why).toBe("original reason");

    const rewritten = await updateHabit(user.id, habit.id, { why: "a better reason" });
    expect(rewritten?.why).toBe("a better reason");

    // An empty string is an explicit clear, distinct from omitting the field.
    const cleared = await updateHabit(user.id, habit.id, { why: "" });
    expect(cleared?.why).toBe("");
  });
});

describe("backend data layer — ownership isolation (the RLS replacement)", () => {
  let alice: Awaited<ReturnType<typeof createUser>>;
  let bob: Awaited<ReturnType<typeof createUser>>;
  let aliceHabit: Awaited<ReturnType<typeof insertHabit>>;

  beforeAll(async () => {
    alice = await seedUser("alice@example.com");
    bob = await seedUser("bob@example.com");
    aliceHabit = await insertHabit(alice.id, {
      name: "Read",
      target_per_week: 3,
      colour: "#6366f1",
    });
  });

  it("a user sees only their own habits", async () => {
    expect(await listHabits(alice.id)).toHaveLength(1);
    expect(await listHabits(bob.id)).toHaveLength(0);
  });

  it("another user's habit id is indistinguishable from a nonexistent one", async () => {
    expect(await getHabit(bob.id, aliceHabit.id)).toBeUndefined();
    expect(await updateHabit(bob.id, aliceHabit.id, { name: "hijacked" })).toBeUndefined();
    expect(await deleteHabit(bob.id, aliceHabit.id)).toBe(false);
    // Alice's row survived every cross-user attempt.
    expect((await getHabit(alice.id, aliceHabit.id))?.name).toBe("Read");
  });
});

describe("backend data layer — checkins", () => {
  let carol: Awaited<ReturnType<typeof createUser>>;
  let dave: Awaited<ReturnType<typeof createUser>>;
  let habit: Awaited<ReturnType<typeof insertHabit>>;

  beforeAll(async () => {
    carol = await seedUser("carol@example.com");
    dave = await seedUser("dave@example.com");
    habit = await insertHabit(carol.id, { name: "Run", target_per_week: 2, colour: "#10b981" });
  });

  it("upserts are idempotent per (habit, day) — offline replay cannot duplicate", async () => {
    expect(await upsertCheckin(carol.id, { habit_id: habit.id, day: DAY, completed: true })).toBe("applied");
    expect(await upsertCheckin(carol.id, { habit_id: habit.id, day: DAY, completed: true })).toBe("applied");
    expect(await listCheckins(carol.id)).toHaveLength(1);
  });

  it("re-checking the same day updates instead of inserting", async () => {
    expect(await upsertCheckin(carol.id, { habit_id: habit.id, day: DAY, completed: false })).toBe("applied");
    expect((await listCheckins(carol.id))[0].completed).toBe(false);
  });

  it("manages note/value by presence: absent preserves, explicit null clears", async () => {
    // Reuse the shared DAY so this test never changes the check-in count the
    // other tests in this block assert on.
    const day = DAY;
    // PGlite returns `numeric` as a string; the app normalises via toClient, so
    // coerce here the way a consumer would see it.
    const storedValue = async (): Promise<number | null> => {
      const row = (await listCheckins(carol.id)).find((r) => r.day === day);
      return row?.value == null ? null : Number(row.value);
    };
    const storedNote = async (): Promise<string | null> =>
      (await listCheckins(carol.id)).find((r) => r.day === day)?.note ?? null;

    // Present keys set the metadata.
    await upsertCheckin(carol.id, { habit_id: habit.id, day, completed: true, value: 5, note: "miles" });
    expect(await storedValue()).toBe(5);
    expect(await storedNote()).toBe("miles");

    // A plain completion (no value/note keys) must NOT wipe what is stored.
    await upsertCheckin(carol.id, { habit_id: habit.id, day, completed: true });
    expect(await storedValue()).toBe(5);
    expect(await storedNote()).toBe("miles");

    // Explicit null clears — the difference that makes "remove my note" possible.
    await upsertCheckin(carol.id, { habit_id: habit.id, day, completed: true, value: null, note: null });
    expect(await storedValue()).toBeNull();
    expect(await storedNote()).toBeNull();
  });

  it("writing or deleting through someone else's habit id fails safely", async () => {
    expect(await upsertCheckin(dave.id, { habit_id: habit.id, day: DAY, completed: true })).toBe("unknown-habit");
    expect(await listCheckins(dave.id)).toHaveLength(0);
    // The row Carol owns is untouched by Dave's attempt.
    expect(await listCheckins(carol.id)).toHaveLength(1);
  });

  it("deleting a habit cascades its check-ins", async () => {
    expect(await deleteHabit(carol.id, habit.id)).toBe(true);
    expect(await listCheckins(carol.id)).toHaveLength(0);
  });
});

describe("backend data layer — import preserves ids without hijacking", () => {
  it("an imported bundle restores under the importer's account", async () => {
    const erin = await seedUser("erin@example.com");
    const frank = await seedUser("frank@example.com");
    const row = {
      id: "0b9e6c6f-1111-4222-8333-444455556666",
      name: "Meditate",
      target_per_week: 4,
      colour: "#f59e0b",
      sort_order: 0,
      archived: false,
      created_at: new Date().toISOString(),
    };
    await upsertImportedHabit(erin.id, row);
    const mine = await getHabit(erin.id, row.id);
    expect(mine?.name).toBe("Meditate");
    expect(mine?.user_id).toBe(erin.id);

    // Frank importing a foreign-owned id keeps his data under a fresh id —
    // and Erin's row is untouched.
    await upsertImportedHabit(frank.id, { ...row, name: "Frank's Meditate" });
    const franks = await listHabits(frank.id);
    expect(franks).toHaveLength(1);
    expect(franks[0].name).toBe("Frank's Meditate");
    expect(franks[0].id).not.toBe(row.id);
    expect(await getHabit(frank.id, row.id)).toBeUndefined();
    expect((await getHabit(erin.id, row.id))?.name).toBe("Meditate");
  });
});

describe("backend data layer — the target history a habit keeps", () => {
  it("seeds one version at creation and appends a change without rewriting it", async () => {
    const user = await seedUser("hana@example.com");
    const created = await insertHabit(user.id, {
      name: "Read",
      target_per_week: 3,
      colour: "#6366f1",
      createdDay: "2025-06-01",
    });

    expect(await listHabitTargets(user.id, created.id)).toMatchObject([
      { effective_from: "2025-06-01", target_per_week: 3 },
    ]);

    // Raising the goal records a new version; the original week keeps its own bar.
    await updateHabit(user.id, created.id, { target_per_week: 5 }, { effectiveDay: "2025-09-01" });
    expect(await listHabitTargets(user.id, created.id)).toMatchObject([
      { effective_from: "2025-06-01", target_per_week: 3 },
      { effective_from: "2025-09-01", target_per_week: 5 },
    ]);

    // Correcting the same day replaces that day rather than stacking a duplicate.
    await updateHabit(user.id, created.id, { target_per_week: 4 }, { effectiveDay: "2025-09-01" });
    expect(await listHabitTargets(user.id, created.id)).toMatchObject([
      { effective_from: "2025-06-01", target_per_week: 3 },
      { effective_from: "2025-09-01", target_per_week: 4 },
    ]);
  });

  it("records no new version when only the name or colour changed", async () => {
    const user = await seedUser("iris@example.com");
    const habit = await insertHabit(user.id, { name: "Gym", target_per_week: 3, colour: "#6366f1" });
    await updateHabit(user.id, habit.id, { name: "Strength work" });
    expect(await listHabitTargets(user.id, habit.id)).toHaveLength(1);
  });

  it("keeps one user's habit invisible to another", async () => {
    const owner = await seedUser("jane@example.com");
    const stranger = await seedUser("kyle@example.com");
    const habit = await insertHabit(owner.id, { name: "Read", target_per_week: 3, colour: "#6366f1" });
    expect(await listHabitTargets(stranger.id, habit.id)).toEqual([]);
  });

  it("re-importing a backup restores its target history instead of overwriting the creation-day bar", async () => {
    // A goal change today never rewrites yesterday. Restoring a backup must
    // keep that promise: the bundle carries the habit's full version history,
    // so merging it into an account that already has the habit must leave
    // every version exactly as the bundle recorded it.
    const user = await seedUser("jules@example.com");
    const created = await insertHabit(user.id, {
      name: "Read",
      target_per_week: 3,
      colour: "#6366f1",
      createdDay: "2025-06-01",
    });
    await updateHabit(user.id, created.id, { target_per_week: 5 }, { effectiveDay: "2025-09-01" });
    expect(await listHabitTargets(user.id, created.id)).toMatchObject([
      { effective_from: "2025-06-01", target_per_week: 3 },
      { effective_from: "2025-09-01", target_per_week: 5 },
    ]);

    // The same habit as an export bundle: current target 5, with the history
    // that explains how it got there.
    await upsertImportedHabit(user.id, {
      id: created.id,
      name: "Read",
      target_per_week: 5,
      colour: "#6366f1",
      sort_order: 0,
      archived: false,
      why: "",
      created_at: "2025-06-01T09:00:00.000Z",
      targets: [
        { effectiveFrom: "2025-06-01", targetPerWeek: 3 },
        { effectiveFrom: "2025-09-01", targetPerWeek: 5 },
      ],
      pauses: [],
    });

    // June's weeks were scored against 3 and must stay that way.
    expect(await listHabitTargets(user.id, created.id)).toMatchObject([
      { effective_from: "2025-06-01", target_per_week: 3 },
      { effective_from: "2025-09-01", target_per_week: 5 },
    ]);
  });
});

describe("backend data layer — week start preference", () => {
  it("defaults to Sunday and persists a change per user", async () => {
    const user = await seedUser("liam@example.com");
    const other = await seedUser("mia@example.com");
    expect(await getWeekStart(user.id)).toBe(0);
    await setWeekStart(user.id, 1);
    expect(await getWeekStart(user.id)).toBe(1);
    // One account's preference is not another's.
    expect(await getWeekStart(other.id)).toBe(0);
  });
});

describe("backend data layer — pause intervals", () => {
  it("are recorded per habit and belong to one owner only", async () => {
    const owner = await seedUser("noah@example.com");
    const stranger = await seedUser("olivia@example.com");
    const habit = await insertHabit(owner.id, { name: "Read", target_per_week: 3, colour: "#6366f1" });
    await updateHabit(owner.id, habit.id, { archived: true }, { effectiveDay: "2025-07-01" });
    expect(await listHabitPauses(owner.id, habit.id)).toMatchObject([{ start_day: "2025-07-01", end_day: null }]);
    expect(await listHabitPauses(stranger.id, habit.id)).toEqual([]);
  });

  it("closing a pause updates the interval rather than adding a second row", async () => {
    const owner = await seedUser("peggy@example.com");
    const habit = await insertHabit(owner.id, { name: "Run", target_per_week: 2, colour: "#6366f1" });
    await updateHabit(owner.id, habit.id, { archived: true }, { effectiveDay: "2025-07-01" });
    await updateHabit(owner.id, habit.id, { archived: false }, { effectiveDay: "2025-08-01" });
    expect(await listHabitPauses(owner.id, habit.id)).toMatchObject([{ start_day: "2025-07-01", end_day: "2025-08-01" }]);
  });

  it("re-archiving does not open a second interval", async () => {
    const owner = await seedUser("quinn@example.com");
    const habit = await insertHabit(owner.id, { name: "Swim", target_per_week: 2, colour: "#6366f1" });
    await updateHabit(owner.id, habit.id, { archived: true }, { effectiveDay: "2025-07-01" });
    await updateHabit(owner.id, habit.id, { archived: true }, { effectiveDay: "2025-07-15" });
    expect(await listHabitPauses(owner.id, habit.id)).toHaveLength(1);
  });
});

describe("backend data layer — account deletion verification", () => {
  it("deleteUserCascade removes habits and reports how many went", async () => {
    const gina = await seedUser("gina@example.com");
    await insertHabit(gina.id, { name: "One", target_per_week: 1, colour: "#6366f1" });
    await insertHabit(gina.id, { name: "Two", target_per_week: 2, colour: "#6366f1" });
    const removed = await deleteUserCascade(gina.id);
    expect(removed).toBe(2);
    expect(await findUserById(gina.id)).toBeUndefined();
  });
});

