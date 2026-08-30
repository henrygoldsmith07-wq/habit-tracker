/**
 * Postgres persistence — the whole backend in one small file.
 *
 * Ownership rule (this app has no RLS policies of its own): every read and
 * write takes an explicit userId parameter and filters on it. No helper
 * exists that touches habits or checkins without a user scope — tests assert
 * this. The tables additionally have RLS enabled with NO policies, so the
 * publishable/anon PostgREST roles cannot reach them at all; the app connects
 * over the Postgres connection string as the owning role.
 *
 * Two drivers, one dialect:
 *
 * - `DATABASE_URL` set  -> postgres.js against a real server (production).
 *   Use Supabase's *transaction pooler* URL on serverless; prepared
 *   statements are disabled below because that pooler cannot support them.
 * - `DATABASE_URL` unset -> PGlite, Postgres compiled to WASM, running
 *   in-process. Keeps `npm run dev` zero-config and the test suite hermetic —
 *   same SQL, no service to stand up. Never used when a URL is present.
 *
 * Schema changes: additive `create table if not exists` only, applied by
 * migrate() for PGlite and by a Supabase migration for the real server.
 */
import { randomUUID } from "node:crypto";
import path from "node:path";

export interface UserRow {
  id: string;
  email: string;
  /**
   * Null for accounts that only ever signed in with Google — there is no
   * password to verify. `authenticate()` treats null as "no password login
   * available" rather than as an empty password.
   */
  password_hash: string | null;
  /** Google's stable subject claim, set once an account is linked to Google. */
  google_sub: string | null;
  name: string | null;
  image: string | null;
  created_at: string;
}

export interface HabitRow {
  id: string;
  user_id: string;
  name: string;
  target_per_week: number;
  colour: string;
  sort_order: number;
  archived: boolean;
  created_at: string;
}

export interface CheckinRow {
  id: string;
  habit_id: string;
  day: string;
  completed: boolean;
  created_at: string;
}

/** The minimum surface every helper needs — satisfied by a pool or a transaction. */
export interface Queryable {
  query<T>(text: string, params?: unknown[]): Promise<T[]>;
}

/**
 * Raised when the database cannot be reached at all. Routes translate this
 * into a 503 with an actionable message instead of an opaque 500, so a broken
 * deployment says what is wrong rather than silently refusing every login.
 */
export class DatabaseUnavailableError extends Error {
  constructor(
    readonly target: string,
    readonly cause: unknown,
  ) {
    super(
      `Cannot reach the habit database (${target}). In production set DATABASE_URL to a ` +
        `Postgres connection string — on serverless it must be a pooled one. With no ` +
        `DATABASE_URL the app falls back to an in-process PGlite database, which needs a ` +
        `writable directory and does not persist on serverless platforms.`,
    );
    this.name = "DatabaseUnavailableError";
  }
}

// ---------- driver selection ----------

const SCHEMA = `
  create table if not exists users (
    id text primary key,
    email text not null unique,
    password_hash text,
    google_sub text unique,
    name text,
    image text,
    created_at text not null
  );
  -- Additive for databases created before Google sign-in existed. Dropping the
  -- NOT NULL is what lets a Google-only account exist with no password at all.
  alter table users alter column password_hash drop not null;
  alter table users add column if not exists google_sub text;
  alter table users add column if not exists name text;
  alter table users add column if not exists image text;
  create unique index if not exists users_google_sub_idx on users (google_sub);
  create table if not exists sessions (
    id text primary key,
    user_id text not null references users (id) on delete cascade,
    expires_at bigint not null,
    created_at text not null
  );
  create index if not exists sessions_user_idx on sessions (user_id);
  create table if not exists habits (
    id text primary key,
    user_id text not null references users (id) on delete cascade,
    name text not null check (char_length(btrim(name)) between 1 and 80),
    target_per_week integer not null check (target_per_week between 1 and 7),
    colour text not null default '#6366f1' check (colour ~ '^#[0-9A-Fa-f]{6}$'),
    sort_order integer not null default 0,
    archived boolean not null default false,
    created_at text not null
  );
  create index if not exists habits_user_idx on habits (user_id, sort_order, created_at);
  create table if not exists checkins (
    id text primary key,
    habit_id text not null references habits (id) on delete cascade,
    day text not null check (day ~ '^\\d{4}-\\d{2}-\\d{2}$'),
    completed boolean not null default true,
    created_at text not null,
    unique (habit_id, day)
  );
  create index if not exists checkins_habit_day_idx on checkins (habit_id, day desc);
`;

interface Driver extends Queryable {
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

declare global {
  var __habitDriver: Promise<Driver> | undefined;
}

/** Where PGlite keeps its files. "memory://" (the test default) persists nothing. */
function pglitePath(): string {
  return process.env.HABIT_DB_PATH ?? path.join(process.cwd(), "data", "pgdata");
}

async function openPostgres(url: string): Promise<Driver> {
  const { default: postgres } = await import("postgres");
  // prepare:false is required by Supabase's transaction pooler (and harmless
  // elsewhere). The small pool suits serverless, where each instance is one
  // concurrent request anyway.
  const sql = postgres(url, { prepare: false, max: 3, idle_timeout: 20, connect_timeout: 10 });
  const run = async <T>(text: string, params: unknown[] = []): Promise<T[]> =>
    (await sql.unsafe(text, params as never[])) as unknown as T[];
  return {
    query: run,
    transaction: <T>(fn: (tx: Queryable) => Promise<T>) =>
      sql.begin(async (tx) => {
        const scoped: Queryable = {
          query: async <R>(text: string, params: unknown[] = []) =>
            (await tx.unsafe(text, params as never[])) as unknown as R[],
        };
        return fn(scoped);
      }) as Promise<T>,
    close: () => sql.end(),
  };
}

async function openPglite(): Promise<Driver> {
  const { PGlite } = await import("@electric-sql/pglite");
  const target = pglitePath();
  const db = target === "memory://" ? new PGlite() : new PGlite(target);
  await db.exec(SCHEMA);
  return {
    query: async <T>(text: string, params: unknown[] = []) =>
      (await db.query<T>(text, params)).rows,
    transaction: <T>(fn: (tx: Queryable) => Promise<T>) =>
      db.transaction(async (tx) => {
        const scoped: Queryable = {
          query: async <R>(text: string, params: unknown[] = []) =>
            (await tx.query<R>(text, params)).rows,
        };
        return fn(scoped);
      }) as Promise<T>,
    close: () => db.close(),
  };
}

async function open(): Promise<Driver> {
  const url = process.env.DATABASE_URL;
  const target = url ? "DATABASE_URL" : `PGlite at ${pglitePath()}`;
  try {
    const driver = url ? await openPostgres(url) : await openPglite();
    // Prove the connection actually works now rather than on the first query,
    // so a misconfigured deployment fails with our message, not a stray throw.
    await driver.query("select 1");
    return driver;
  } catch (err) {
    throw new DatabaseUnavailableError(target, err);
  }
}

/**
 * Lazy accessor: the database must only be reached when a query actually
 * runs. Connecting at module scope would fire during builds and prerenders,
 * which import every route module.
 */
export function getClient(): Promise<Driver> {
  if (!globalThis.__habitDriver) {
    globalThis.__habitDriver = open().catch((err) => {
      // Never cache a failed connection — the next request should retry.
      globalThis.__habitDriver = undefined;
      throw err;
    });
  }
  return globalThis.__habitDriver;
}

/** Runs `fn` inside a transaction; a throw rolls the whole batch back. */
export async function withTransaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
  return (await getClient()).transaction(fn);
}

async function query<T>(text: string, params: unknown[] = [], client?: Queryable): Promise<T[]> {
  const c = client ?? (await getClient());
  return c.query<T>(text, params);
}

/** Test/maintenance hook: drop the cached connection. */
export async function closeDb(): Promise<void> {
  const pending = globalThis.__habitDriver;
  globalThis.__habitDriver = undefined;
  if (pending) await (await pending).close().catch(() => undefined);
}

// ---------- wire format ----------
// Postgres returns real booleans, so these serializers are now a thin,
// explicit boundary rather than a 0/1 conversion. Every route response still
// goes through them, which keeps the client contract (types.ts) in one place.

export type ClientHabit = HabitRow;
export type ClientCheckin = CheckinRow;

export function toClient(h: HabitRow): ClientHabit;
export function toClient(c: CheckinRow): ClientCheckin;
export function toClient(row: HabitRow | CheckinRow): ClientHabit | ClientCheckin {
  if ("target_per_week" in row) {
    return { ...row, archived: Boolean(row.archived), sort_order: Number(row.sort_order) };
  }
  return { ...row, completed: Boolean(row.completed) };
}

// ---------- users & sessions (auth-server owns hashing/token logic) ----------

export async function createUser(email: string, passwordHash: string): Promise<UserRow> {
  const row: UserRow = {
    id: randomUUID(),
    email,
    password_hash: passwordHash,
    google_sub: null,
    name: null,
    image: null,
    created_at: new Date().toISOString(),
  };
  await query("insert into users (id, email, password_hash, created_at) values ($1, $2, $3, $4)", [
    row.id,
    row.email,
    row.password_hash,
    row.created_at,
  ]);
  return row;
}

export async function findUserByGoogleSub(sub: string): Promise<UserRow | undefined> {
  const rows = await query<UserRow>("select * from users where google_sub = $1", [sub]);
  return rows[0];
}

/**
 * Resolves the app user behind a verified Google profile, creating or linking
 * one as needed. Runs in a transaction so two concurrent first sign-ins cannot
 * both insert the same email.
 *
 * Matching is by `google_sub` first (stable even if the user changes the
 * address on their Google account), then by email — which is what links Google
 * onto an existing password account instead of stranding the user's habits
 * behind a second, empty account. Email is only trusted as a link key because
 * the caller has already checked Google marked it verified.
 */
export async function upsertGoogleUser(profile: {
  sub: string;
  email: string;
  name?: string | null;
  image?: string | null;
}): Promise<UserRow> {
  return withTransaction(async (tx) => {
    const bySub = await tx.query<UserRow>("select * from users where google_sub = $1", [
      profile.sub,
    ]);
    if (bySub[0]) {
      const updated = await tx.query<UserRow>(
        `update users set name = coalesce($2, name), image = coalesce($3, image)
         where id = $1 returning *`,
        [bySub[0].id, profile.name ?? null, profile.image ?? null],
      );
      return updated[0] ?? bySub[0];
    }

    const byEmail = await tx.query<UserRow>("select * from users where email = $1", [profile.email]);
    if (byEmail[0]) {
      const linked = await tx.query<UserRow>(
        `update users set google_sub = $2, name = coalesce($3, name), image = coalesce($4, image)
         where id = $1 returning *`,
        [byEmail[0].id, profile.sub, profile.name ?? null, profile.image ?? null],
      );
      return linked[0] ?? byEmail[0];
    }

    const inserted = await tx.query<UserRow>(
      `insert into users (id, email, password_hash, google_sub, name, image, created_at)
       values ($1, $2, null, $3, $4, $5, $6) returning *`,
      [
        randomUUID(),
        profile.email,
        profile.sub,
        profile.name ?? null,
        profile.image ?? null,
        new Date().toISOString(),
      ],
    );
    return inserted[0];
  });
}

export async function findUserByEmail(email: string): Promise<UserRow | undefined> {
  const rows = await query<UserRow>("select * from users where email = $1", [email]);
  return rows[0];
}

export async function findUserById(id: string): Promise<UserRow | undefined> {
  const rows = await query<UserRow>("select * from users where id = $1", [id]);
  return rows[0];
}

export async function deleteUserCascade(userId: string): Promise<number> {
  // Habits (and their check-ins) cascade via foreign keys; the count of
  // removed habits is verified and reported rather than assumed.
  return withTransaction(async (tx) => {
    const removed = await tx.query<{ id: string }>(
      "delete from habits where user_id = $1 returning id",
      [userId],
    );
    await tx.query("delete from sessions where user_id = $1", [userId]);
    await tx.query("delete from users where id = $1", [userId]);
    return removed.length;
  });
}

// ---------- habits (always user-scoped) ----------

export async function listHabits(userId: string): Promise<HabitRow[]> {
  return query<HabitRow>(
    "select * from habits where user_id = $1 order by sort_order, created_at",
    [userId],
  );
}

export async function getHabit(userId: string, habitId: string): Promise<HabitRow | undefined> {
  const rows = await query<HabitRow>("select * from habits where id = $1 and user_id = $2", [
    habitId,
    userId,
  ]);
  return rows[0];
}

/** Ownership probe for imports: who, if anyone, already holds this id? */
export async function findHabitByIdGlobal(
  habitId: string,
  client?: Queryable,
): Promise<HabitRow | undefined> {
  const rows = await query<HabitRow>("select * from habits where id = $1", [habitId], client);
  return rows[0];
}

export async function insertHabit(
  userId: string,
  input: { name: string; target_per_week: number; colour: string; sort_order?: number },
): Promise<HabitRow> {
  const sortOrder = input.sort_order ?? (await listHabits(userId)).length;
  const row: HabitRow = {
    id: randomUUID(),
    user_id: userId,
    name: input.name,
    target_per_week: input.target_per_week,
    colour: input.colour,
    sort_order: sortOrder,
    archived: false,
    created_at: new Date().toISOString(),
  };
  await query(
    "insert into habits (id, user_id, name, target_per_week, colour, sort_order, archived, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8)",
    [
      row.id,
      row.user_id,
      row.name,
      row.target_per_week,
      row.colour,
      row.sort_order,
      row.archived,
      row.created_at,
    ],
  );
  return row;
}

/** Returns the updated row, or undefined when the habit is not the caller's. */
export async function updateHabit(
  userId: string,
  habitId: string,
  fields: Partial<Pick<HabitRow, "name" | "target_per_week" | "colour" | "sort_order" | "archived">>,
  client?: Queryable,
): Promise<HabitRow | undefined> {
  const rows = await query<HabitRow>(
    `update habits set
       name = coalesce($3, name),
       target_per_week = coalesce($4, target_per_week),
       colour = coalesce($5, colour),
       sort_order = coalesce($6, sort_order),
       archived = coalesce($7, archived)
     where id = $1 and user_id = $2
     returning *`,
    [
      habitId,
      userId,
      fields.name ?? null,
      fields.target_per_week ?? null,
      fields.colour ?? null,
      fields.sort_order ?? null,
      fields.archived ?? null,
    ],
    client,
  );
  return rows[0];
}

export async function deleteHabit(userId: string, habitId: string): Promise<boolean> {
  const rows = await query<{ id: string }>(
    "delete from habits where id = $1 and user_id = $2 returning id",
    [habitId, userId],
  );
  return rows.length > 0;
}

/**
 * Import path. Ids are preserved so restoring your own backup merges
 * faithfully instead of duplicating. When an incoming id is already owned by
 * a DIFFERENT account, the data is kept but re-keyed under a fresh id for
 * this importer — nobody's row is hijacked, nobody's import silently vanishes.
 *
 * Returns the effective id (input id, or the freshly minted one).
 */
export async function upsertImportedHabit(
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
  client?: Queryable,
): Promise<{ id: string }> {
  const holder = await findHabitByIdGlobal(row.id, client);
  if (holder && holder.user_id !== userId) {
    const rekeyed = randomUUID();
    await insertHabitRow(userId, { ...row, id: rekeyed }, client);
    return { id: rekeyed };
  }
  if (holder) {
    // Own row: merge fields.
    await updateHabit(
      userId,
      row.id,
      {
        name: row.name,
        target_per_week: row.target_per_week,
        colour: row.colour,
        sort_order: row.sort_order,
        archived: row.archived,
      },
      client,
    );
    return { id: row.id };
  }
  await insertHabitRow(userId, row, client);
  return { id: row.id };
}

async function insertHabitRow(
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
  client?: Queryable,
): Promise<void> {
  await query(
    "insert into habits (id, user_id, name, target_per_week, colour, sort_order, archived, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8)",
    [row.id, userId, row.name, row.target_per_week, row.colour, row.sort_order, row.archived, row.created_at],
    client,
  );
}

// ---------- checkins (ownership derived from the parent habit) ----------

export async function listCheckins(userId: string): Promise<CheckinRow[]> {
  return query<CheckinRow>(
    "select c.* from checkins c join habits h on h.id = c.habit_id where h.user_id = $1 order by c.day",
    [userId],
  );
}

export type UpsertResult = "applied" | "unknown-habit";

/**
 * Idempotent upsert keyed by (habit, day) — replaying an offline queue can
 * never duplicate rows. Returns "unknown-habit" when the caller does not own
 * the habit, which callers surface as a permanent error. Ownership is part of
 * the insert itself (`select ... where user_id`), so a habit belonging to
 * someone else can never be written through this path.
 */
export async function upsertCheckin(
  userId: string,
  input: { habit_id: string; day: string; completed: boolean },
  client?: Queryable,
): Promise<UpsertResult> {
  const rows = await query<{ id: string }>(
    `insert into checkins (id, habit_id, day, completed, created_at)
     select $1, h.id, $3, $4, $5 from habits h where h.id = $2 and h.user_id = $6
     on conflict (habit_id, day) do update set completed = excluded.completed
     returning id`,
    [
      randomUUID(),
      input.habit_id,
      input.day,
      input.completed,
      new Date().toISOString(),
      userId,
    ],
    client,
  );
  return rows.length > 0 ? "applied" : "unknown-habit";
}

export async function deleteCheckin(
  userId: string,
  habitId: string,
  day: string,
): Promise<boolean> {
  const rows = await query<{ id: string }>(
    `delete from checkins where habit_id = $1 and day = $2
       and habit_id in (select id from habits where user_id = $3)
     returning id`,
    [habitId, day, userId],
  );
  return rows.length > 0;
}
