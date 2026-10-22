import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PGlite } from "@electric-sql/pglite";

/**
 * The migrations are executed against a real Postgres engine here — PGlite is
 * Postgres compiled to WASM — rather than trusted because they type-check.
 *
 * This exists because the e2e job was the only place migrations previously ran,
 * and it is the slowest, least informative place to discover one is broken: a
 * bad migration passes lint, typecheck and every unit test, then fails the
 * first habit creation across all five browsers.
 *
 * The fixture habit is inserted after the first migration and before the
 * second, so the backfill assertions exercise the migration's own SQL rather
 * than a copy of it kept here in step.
 */
describe("database migrations", () => {
  const dir = join(process.cwd(), "supabase", "migrations");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  let db: PGlite;

  beforeAll(async () => {
    const { PGlite: Engine } = await import("@electric-sql/pglite");
    db = await Engine.create();

    // Migrate up to the baseline, insert a habit as a pre-existing user would
    // have one, then apply the rest so the backfill has real rows to work on.
    await db.exec(readFileSync(join(dir, files[0]!), "utf8"));
    await db.exec(`
      insert into users (id, email, password_hash, created_at)
      values ('u1', 'a@example.com', 'x', '2025-06-01T09:00:00Z');
      insert into habits (id, user_id, name, target_per_week, colour, sort_order, archived, created_at)
      values ('h1', 'u1', 'Run', 4, '#ffffff', 0, false, '2025-06-01T09:00:00Z');
    `);
    for (const file of files.slice(1)) {
      await db.exec(readFileSync(join(dir, file), "utf8"));
    }
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  it("applies every migration in filename order", () => {
    expect(files.length).toBeGreaterThan(0);
    // Ordered numerically, not alphabetically: 0002 must never precede 0001.
    expect([...files]).toEqual([...files].sort());
    expect(files[0]).toMatch(/^0001_/);
  });

  it("gives every table the app writes to", async () => {
    const result = await db.query("select tablename from pg_tables where schemaname = 'public'");
    const present = new Set((result.rows as { tablename: string }[]).map((r) => r.tablename));
    for (const table of ["users", "habits", "checkins", "sessions", "habit_targets", "habit_pauses"]) {
      expect(present.has(table), `${table} must exist after migrating`).toBe(true);
    }
  });

  it("adds the reasoning column with an empty default for existing rows", async () => {
    // 0004_habit_why.sql — confirmed by exercising the migration's own SQL
    // against the habit inserted above, not by hardcoding the column here.
    const result = await db.query("select why from habits where id = 'h1'") as {
      rows: { why: string }[];
    };
    expect(result.rows[0]!.why).toBe("");
  });

  it("gives a pre-existing habit its own target version", async () => {
    const { rows } = (await db.query(
      "select habit_id, effective_from, target_per_week from habit_targets",
    )) as { rows: Record<string, unknown>[] };
    expect(rows).toMatchObject([{ habit_id: "h1", effective_from: "2025-06-01", target_per_week: 4 }]);
  });

  it("appends a later change instead of overwriting the original version", async () => {
    await db.exec(`
      insert into habit_targets (habit_id, effective_from, target_per_week, created_at)
      values ('h1', '2025-09-01', 6, '2025-09-01T00:00:00Z');
    `);
    const { rows } = (await db.query(
      "select effective_from, target_per_week from habit_targets where habit_id = 'h1' order by effective_from",
    )) as { rows: Record<string, unknown>[] };
    // The week of 2025-06-01 keeps its own bar of 4 forever.
    expect(rows).toMatchObject([
      { effective_from: "2025-06-01", target_per_week: 4 },
      { effective_from: "2025-09-01", target_per_week: 6 },
    ]);
  });

  it("records an open pause and closes it in place", async () => {
    await db.exec(`
      insert into habit_pauses (habit_id, start_day, end_day, created_at)
      values ('h1', '2025-07-01', null, '2025-07-01T00:00:00Z');
    `);
    let pause = await db.query("select start_day, end_day from habit_pauses where habit_id = 'h1'");
    expect(pause.rows).toMatchObject([{ start_day: "2025-07-01", end_day: null }]);

    // Restoring the habit closes the interval rather than adding a second row.
    await db.exec(`
      insert into habit_pauses (habit_id, start_day, end_day, created_at)
      values ('h1', '2025-07-01', '2025-08-01', '2025-08-01T00:00:00Z')
      on conflict (habit_id, start_day) do update set end_day = excluded.end_day;
    `);
    pause = await db.query("select start_day, end_day from habit_pauses where habit_id = 'h1'");
    expect(pause.rows).toHaveLength(1);
    expect(pause.rows[0]).toMatchObject({ start_day: "2025-07-01", end_day: "2025-08-01" });
  });

  it("leaves every pre-existing habit on the flexible weekly rhythm", async () => {
    // The critical property of the rhythm migration: a habit that existed
    // before it had no named days, and must not acquire one. The columns
    // default to the flexible behaviour, so no backfill is needed and none is
    // written.
    const { rows } = (await db.query(
      "select schedule_kind, schedule_days, interval_days, target_per_week from habits where id = 'h1'",
    )) as { rows: Record<string, unknown>[] };
    expect(rows[0]).toMatchObject({
      schedule_kind: "weekly",
      schedule_days: [],
      interval_days: null,
    });
    // And the rhythm migration must not have touched the bar.
    expect(rows[0]!.target_per_week).toBe(4);
  });

  it("stores a named-day rhythm without disturbing the weekly bar", async () => {
    await db.exec(
      `update habits set schedule_kind = 'specific_days', schedule_days = '{1,3,5}' where id = 'h1';`,
    );
    const { rows } = (await db.query(
      "select schedule_days, target_per_week from habits where id = 'h1'",
    )) as { rows: Record<string, unknown>[] };
    expect(rows[0]!.schedule_days).toEqual([1, 3, 5]);
    expect(rows[0]!.target_per_week).toBe(4);
  });

  it("refuses the one rhythm state the app cannot draw", async () => {
    // specific_days with an empty list would be a schedule the UI has no way to
    // render, so the database rejects it as well as the client degrading it.
    await expect(
      db.exec(`update habits set schedule_kind = 'specific_days', schedule_days = '{}' where id = 'h1';`),
    ).rejects.toThrow();

    await db.exec(`update habits set schedule_kind = 'weekly', schedule_days = '{}' where id = 'h1';`);
  });

  it("does not expose habit data to an anonymous database role", async () => {
    // Supabase provides this role; plain Postgres does not.
    await db.exec("do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;");
    await db.exec("set role anon");
    for (const table of ["habit_targets", "habit_pauses"]) {
      // Two acceptable outcomes, both meaning "no access": the revoke makes
      // the statement fail, and RLS-with-no-policies returns nothing. A
      // non-zero row count would be a leak.
      try {
        const { rows } = (await db.query(`select count(*)::int as n from ${table}`)) as { rows: { n: number }[] };
        expect(rows[0]!.n, `${table} must not be readable by anon`).toBe(0);
      } catch (error) {
        expect(String((error as Error).message)).toMatch(/permission denied/i);
      }
    }
  });
});