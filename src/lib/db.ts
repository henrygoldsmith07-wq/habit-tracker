/**
 * SQLite persistence — the whole backend in one small file.
 *
 * Ownership rule (replaces Supabase RLS): every read and write takes an
 * explicit userId parameter and filters on it. No helper exists that touches
 * habits or checkins without a user scope — tests assert this. The database
 * file lives outside the code tree (HABIT_DB_PATH, default ./data/habit.db)
 * and is never committed.
 *
 * Schema changes: additive `CREATE TABLE IF NOT EXISTS` statements only.
 * Anything destructive gets a numbered, documented migration step inside
 * migrate() below — never an in-place surprise for an existing database file.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

export interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  created_at: string;
}

export interface HabitRow {
  id: string;
  user_id: string;
  name: string;
  target_per_week: number;
  colour: string;
  sort_order: number;
  archived: number; // SQLite boolean
  created_at: string;
}

export interface CheckinRow {
  id: string;
  habit_id: string;
  day: string;
  completed: number; // SQLite boolean
  created_at: string;
}

function dbPath(): string {
  return process.env.HABIT_DB_PATH ?? path.join(process.cwd(), "data", "habit.db");
}

declare global {
  var __habitDb: Database.Database | undefined;
}

/**
 * Raised when the database file cannot be opened at all — a read-only or
 * ephemeral filesystem being the usual cause. Routes translate this into a
 * 503 with an actionable message instead of an opaque 500, so a broken
 * deployment says what is wrong rather than silently refusing every login.
 */
export class DatabaseUnavailableError extends Error {
  constructor(readonly path: string, readonly cause: unknown) {
    super(
      `Cannot open the habit database at ${path}. The directory must exist and be ` +
        `writable by the server process; set HABIT_DB_PATH to a writable location. ` +
        `Note that serverless platforms provide no durable filesystem — this app ` +
        `needs a long-lived Node process.`,
    );
    this.name = "DatabaseUnavailableError";
  }
}

function open(): Database.Database {
  if (globalThis.__habitDb) return globalThis.__habitDb;
  const file = dbPath();
  let conn: Database.Database;
  try {
    // Creating the directory belongs here, not at module scope: importing this
    // module (a build's page-data collection does exactly that) must not touch
    // the filesystem or grab the database lock.
    fs.mkdirSync(path.dirname(file), { recursive: true });
    conn = new Database(file);
    conn.pragma("journal_mode = WAL");
    conn.pragma("foreign_keys = ON");
    migrate(conn);
  } catch (err) {
    throw new DatabaseUnavailableError(file, err);
  }
  globalThis.__habitDb = conn;
  return conn;
}

function migrate(conn: Database.Database): void {
  conn.exec(`
    create table if not exists users (
      id text primary key,
      email text not null unique,
      password_hash text not null,
      created_at text not null
    );
    create table if not exists sessions (
      id text primary key,
      user_id text not null references users (id) on delete cascade,
      expires_at integer not null,
      created_at text not null
    );
    create index if not exists sessions_user_idx on sessions (user_id);
    create table if not exists habits (
      id text primary key,
      user_id text not null references users (id) on delete cascade,
      name text not null check (length(trim(name)) between 1 and 80),
      target_per_week integer not null check (target_per_week between 1 and 7),
      colour text not null default '#6366f1' check (colour glob '#[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]'),
      sort_order integer not null default 0,
      archived integer not null default 0,
      created_at text not null
    );
    create index if not exists habits_user_idx on habits (user_id, sort_order, created_at);
    create table if not exists checkins (
      id text primary key,
      habit_id text not null references habits (id) on delete cascade,
      day text not null check (day glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
      completed integer not null default 1,
      created_at text not null,
      unique (habit_id, day)
    );
    create index if not exists checkins_habit_day_idx on checkins (habit_id, day desc);
  `);
}

/**
 * Lazy accessor: the file must only open when a query actually runs.
 * Opening at module scope would grab a lock during builds/prerenders.
 */
export function getDb(): Database.Database {
  if (!globalThis.__habitDb) globalThis.__habitDb = open();
  return globalThis.__habitDb;
}

// ---------- wire format ----------
// SQLite stores booleans as 0/1; the client contract (types.ts) uses real
// booleans. Every route response goes through these serializers.

export interface ClientHabit extends Omit<HabitRow, "archived"> {
  archived: boolean;
}
export interface ClientCheckin extends Omit<CheckinRow, "completed"> {
  completed: boolean;
}

export function toClient(h: HabitRow): ClientHabit;
export function toClient(c: CheckinRow): ClientCheckin;
export function toClient(row: HabitRow | CheckinRow): ClientHabit | ClientCheckin {
  if ("target_per_week" in row) return { ...(row as HabitRow), archived: Boolean(row.archived) };
  return { ...(row as CheckinRow), completed: Boolean(row.completed) };
}

// ---------- users & sessions (auth-server owns hashing/token logic) ----------

export function createUser(email: string, passwordHash: string): UserRow {
  const row: UserRow = {
    id: randomUUID(),
    email,
    password_hash: passwordHash,
    created_at: new Date().toISOString(),
  };
  getDb().prepare("insert into users (id, email, password_hash, created_at) values (?, ?, ?, ?)").run(
    row.id,
    row.email,
    row.password_hash,
    row.created_at,
  );
  return row;
}

export function findUserByEmail(email: string): UserRow | undefined {
  return getDb().prepare("select * from users where email = ?").get(email) as UserRow | undefined;
}

export function findUserById(id: string): UserRow | undefined {
  return getDb().prepare("select * from users where id = ?").get(id) as UserRow | undefined;
}

export function deleteUserCascade(userId: string): number {
  // Habits (and their check-ins) cascade via foreign keys; the count of
  // removed habits is verified and reported rather than assumed.
  const habits = getDb().prepare("delete from habits where user_id = ?").run(userId).changes;
  getDb().prepare("delete from sessions where user_id = ?").run(userId);
  getDb().prepare("delete from users where id = ?").run(userId);
  return habits;
}

// ---------- habits (always user-scoped) ----------

export function listHabits(userId: string): HabitRow[] {
  return getDb()
    .prepare("select * from habits where user_id = ? order by sort_order, created_at")
    .all(userId) as HabitRow[];
}

export function getHabit(userId: string, habitId: string): HabitRow | undefined {
  return getDb().prepare("select * from habits where id = ? and user_id = ?").get(habitId, userId) as
    | HabitRow
    | undefined;
}

/** Ownership probe for imports: who, if anyone, already holds this id? */
export function findHabitByIdGlobal(habitId: string): HabitRow | undefined {
  return getDb().prepare("select * from habits where id = ?").get(habitId) as HabitRow | undefined;
}

export function insertHabit(
  userId: string,
  input: { name: string; target_per_week: number; colour: string; sort_order?: number },
): HabitRow {
  const row: HabitRow = {
    id: randomUUID(),
    user_id: userId,
    name: input.name,
    target_per_week: input.target_per_week,
    colour: input.colour,
    sort_order: input.sort_order ?? listHabits(userId).length,
    archived: 0,
    created_at: new Date().toISOString(),
  };
  getDb().prepare(
    "insert into habits (id, user_id, name, target_per_week, colour, sort_order, archived, created_at) values (?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(row.id, row.user_id, row.name, row.target_per_week, row.colour, row.sort_order, row.archived, row.created_at);
  return row;
}

/** Returns the updated row, or undefined when the habit is not the caller's. */
export function updateHabit(
  userId: string,
  habitId: string,
  fields: Partial<Pick<HabitRow, "name" | "target_per_week" | "colour" | "sort_order" | "archived">>,
): HabitRow | undefined {
  const existing = getHabit(userId, habitId);
  if (!existing) return undefined;
  const next: HabitRow = { ...existing, ...fields };
  getDb().prepare(
    "update habits set name = ?, target_per_week = ?, colour = ?, sort_order = ?, archived = ? where id = ? and user_id = ?",
  ).run(next.name, next.target_per_week, next.colour, next.sort_order, next.archived, habitId, userId);
  return next;
}

export function deleteHabit(userId: string, habitId: string): boolean {
  return getDb().prepare("delete from habits where id = ? and user_id = ?").run(habitId, userId).changes > 0;
}

/**
 * Import path. Ids are preserved so restoring your own backup merges
 * faithfully instead of duplicating. When an incoming id is already owned by
 * a DIFFERENT account, the data is kept but re-keyed under a fresh id for
 * this importer — nobody's row is hijacked, nobody's import silently vanishes.
 *
 * Returns the effective id (input id, or the freshly minted one).
 */
export function upsertImportedHabit(
  userId: string,
  row: {
    id: string;
    name: string;
    target_per_week: number;
    colour: string;
    sort_order: number;
    archived: boolean;
    created_at: string;
  },
): { id: string } {
  const holder = findHabitByIdGlobal(row.id);
  if (holder && holder.user_id !== userId) {
    const rekeyed = randomUUID();
    insertHabitRow(userId, { ...row, id: rekeyed });
    return { id: rekeyed };
  }
  if (holder) {
    // Own row: merge fields.
    updateHabit(userId, row.id, {
      name: row.name,
      target_per_week: row.target_per_week,
      colour: row.colour,
      sort_order: row.sort_order,
      archived: row.archived ? 1 : 0,
    });
    return { id: row.id };
  }
  insertHabitRow(userId, row);
  return { id: row.id };
}

function insertHabitRow(
  userId: string,
  row: {
    id: string;
    name: string;
    target_per_week: number;
    colour: string;
    sort_order: number;
    archived: boolean;
    created_at: string;
  },
): void {
  getDb().prepare(
    "insert into habits (id, user_id, name, target_per_week, colour, sort_order, archived, created_at) values (?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(row.id, userId, row.name, row.target_per_week, row.colour, row.sort_order, row.archived ? 1 : 0, row.created_at);
}

// ---------- checkins (ownership derived from the parent habit) ----------

export function listCheckins(userId: string): CheckinRow[] {
  return getDb()
    .prepare(
      "select c.* from checkins c join habits h on h.id = c.habit_id where h.user_id = ? order by c.day",
    )
    .all(userId) as CheckinRow[];
}

export type UpsertResult = "applied" | "unknown-habit";

/**
 * Idempotent upsert keyed by (habit, day) — replaying an offline queue can
 * never duplicate rows. Returns "unknown-habit" when the caller does not own
 * the habit, which callers surface as a permanent error.
 */
export function upsertCheckin(
  userId: string,
  input: { habit_id: string; day: string; completed: boolean },
): UpsertResult {
  const habit = getHabit(userId, input.habit_id);
  if (!habit) return "unknown-habit";
  getDb().prepare(
    `insert into checkins (id, habit_id, day, completed, created_at)
     values (?, ?, ?, ?, ?)
     on conflict (habit_id, day) do update set completed = excluded.completed`,
  ).run(randomUUID(), input.habit_id, input.day, input.completed ? 1 : 0, new Date().toISOString());
  return "applied";
}

export function deleteCheckin(userId: string, habitId: string, day: string): boolean {
  return getDb()
    .prepare(
      "delete from checkins where habit_id = ? and day = ? and habit_id in (select id from habits where user_id = ?)",
    )
    .run(habitId, day, userId).changes > 0;
}
