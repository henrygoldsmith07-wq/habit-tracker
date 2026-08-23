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
  insertHabit,
  listCheckins,
  listHabits,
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
