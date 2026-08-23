import { describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// The database opens lazily, on first query; pinning the temp location before
// the import keeps every query in this run inside the throwaway directory.
process.env.HABIT_DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "habit-db-")), "test.db");

const {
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
  const user = createUser(email, "scrypt:aa:bb");
  return user;
}

describe("backend data layer — ownership isolation (the RLS replacement)", () => {
  const alice = seedUser("alice@example.com");
  const bob = seedUser("bob@example.com");

  const aliceHabit = insertHabit(alice.id, { name: "Read", target_per_week: 3, colour: "#6366f1" });

  it("a user sees only their own habits", () => {
    expect(listHabits(alice.id)).toHaveLength(1);
    expect(listHabits(bob.id)).toHaveLength(0);
  });

  it("another user's habit id is indistinguishable from a nonexistent one", () => {
    expect(getHabit(bob.id, aliceHabit.id)).toBeUndefined();
    expect(updateHabit(bob.id, aliceHabit.id, { name: "hijacked" })).toBeUndefined();
    expect(deleteHabit(bob.id, aliceHabit.id)).toBe(false);
    // Alice's row survived every cross-user attempt.
    expect(getHabit(alice.id, aliceHabit.id)?.name).toBe("Read");
  });
});

describe("backend data layer — checkins", () => {
  const carol = seedUser("carol@example.com");
  const dave = seedUser("dave@example.com");
  const habit = insertHabit(carol.id, { name: "Run", target_per_week: 2, colour: "#10b981" });

  it("upserts are idempotent per (habit, day) — offline replay cannot duplicate", () => {
    expect(upsertCheckin(carol.id, { habit_id: habit.id, day: DAY, completed: true })).toBe("applied");
    expect(upsertCheckin(carol.id, { habit_id: habit.id, day: DAY, completed: true })).toBe("applied");
    expect(listCheckins(carol.id)).toHaveLength(1);
  });

  it("re-checking the same day updates instead of inserting", () => {
    expect(upsertCheckin(carol.id, { habit_id: habit.id, day: DAY, completed: false })).toBe("applied");
    expect(listCheckins(carol.id)[0].completed).toBe(0);
  });

  it("writing or deleting through someone else's habit id fails safely", () => {
    expect(upsertCheckin(dave.id, { habit_id: habit.id, day: DAY, completed: true })).toBe("unknown-habit");
    expect(listCheckins(dave.id)).toHaveLength(0);
  });

  it("deleting a habit cascades its check-ins", () => {
    expect(deleteHabit(carol.id, habit.id)).toBe(true);
    expect(listCheckins(carol.id)).toHaveLength(0);
  });
});

describe("backend data layer — import preserves ids without hijacking", () => {
  const erin = seedUser("erin@example.com");
  const frank = seedUser("frank@example.com");

  it("an imported bundle restores under the importer's account", () => {
    const row = {
      id: "0b9e6c6f-1111-4222-8333-444455556666",
      name: "Meditate",
      target_per_week: 4,
      colour: "#f59e0b",
      sort_order: 0,
      archived: false,
      created_at: new Date().toISOString(),
    };
    upsertImportedHabit(erin.id, row);
    const mine = getHabit(erin.id, row.id);
    expect(mine?.name).toBe("Meditate");
    expect(mine?.user_id).toBe(erin.id);

    // Frank importing a foreign-owned id keeps his data under a fresh id —
    // and Erin's row is untouched.
    upsertImportedHabit(frank.id, { ...row, name: "Frank's Meditate" });
    const franks = listHabits(frank.id);
    expect(franks).toHaveLength(1);
    expect(franks[0].name).toBe("Frank's Meditate");
    expect(franks[0].id).not.toBe(row.id);
    expect(getHabit(frank.id, row.id)).toBeUndefined();
    expect(getHabit(erin.id, row.id)?.name).toBe("Meditate");
  });
});

describe("backend data layer — account deletion verification", () => {
  it("deleteUserCascade removes habits and reports how many went", () => {
    const gina = seedUser("gina@example.com");
    insertHabit(gina.id, { name: "One", target_per_week: 1, colour: "#6366f1" });
    insertHabit(gina.id, { name: "Two", target_per_week: 2, colour: "#6366f1" });
    const removed = deleteUserCascade(gina.id);
    expect(removed).toBe(2);
    expect(findUserById(gina.id)).toBeUndefined();
  });
});
