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
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { localDayOf } from "./date";
import { DEFAULT_SCHEDULE, type HabitSchedule } from "./schedule";
import { scheduleToRow } from "./scheduleRow";
import type { DbHabit } from "./types";
import type { PauseInterval } from "./pauses";
import type { TargetVersion } from "./targets";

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

/**
 * A habit as the database returns it.
 *
 * Named for the code that reads rows, and a single definition rather than a
 * parallel copy of DbHabit - the two drifted the moment scheduling added
 * columns, which is exactly the kind of duplication that makes a schema change
 * look like it touches more files than it should.
 *
 * The rhythm columns are optional because there are genuinely rows without
 * them: habits written before the rhythm migration, and local mirrors cached
 * by an older build. Every read path goes through `scheduleFromRow`, which
 * treats an absent value as the flexible weekly habit that every pre-migration
 * habit actually was - so "missing" is a state the app handles rather than a
 * bug.
 */
export type HabitRow = DbHabit;

export interface CheckinRow {
  id: string;
  habit_id: string;
  day: string;
  completed: boolean;
  /**
   * Optional quantity attached to a check-in (e.g. miles run, pages read).
   * NULL for a plain boolean check-in so existing reads — which count DISTINCT
   * completed days — are unchanged. Display-only: no streak, floor, target,
   * resilience, or insight rule reads it.
   */
  value: number | null;
  /**
   * Optional short free-text note on a check-in. Display-only: no streak,
   * floor, target, resilience, or insight rule reads it. This is the key
   * invariant — the honest ledger measures *days completed*, never *how you
   * felt*.
   */
  note: string | null;
  created_at: string;
}

/** One version of a habit's weekly target, effective from a local day onward. */
export interface HabitTargetRow {
  habit_id: string;
  effective_from: string;
  target_per_week: number;
  created_at: string;
}

/** One intentional-inactivity interval. `end_day` null while still paused. */
export interface HabitPauseRow {
  habit_id: string;
  start_day: string;
  end_day: string | null;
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
    google_sub text,
    name text,
    image text,
    created_at text not null,
    week_start_day integer not null default 0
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
    why text not null default '' check (char_length(why) <= 200),
    created_at text not null
  );
  create index if not exists habits_user_idx on habits (user_id, sort_order, created_at);
  create table if not exists checkins (
    id text primary key,
    habit_id text not null references habits (id) on delete cascade,
    day text not null check (day ~ '^\\d{4}-\\d{2}-\\d{2}$'),
    completed boolean not null default true,
    value numeric null check (value >= 0),
    note text null check (char_length(btrim(note)) between 1 and 500),
    created_at text not null,
    unique (habit_id, day)
  );
  create index if not exists checkins_habit_day_idx on checkins (habit_id, day desc);
  create table if not exists habit_targets (
    habit_id text not null references habits (id) on delete cascade,
    effective_from text not null check (effective_from ~ '^\\d{4}-\\d{2}-\\d{2}$'),
    target_per_week integer not null check (target_per_week between 1 and 7),
    created_at text not null,
    primary key (habit_id, effective_from)
  );
  create index if not exists habit_targets_habit_idx on habit_targets (habit_id, effective_from);
  create table if not exists habit_pauses (
    habit_id text not null references habits (id) on delete cascade,
    start_day text not null check (start_day ~ '^\\d{4}-\\d{2}-\\d{2}$'),
    end_day text check (end_day ~ '^\\d{4}-\\d{2}-\\d{2}$'),
    created_at text not null,
    primary key (habit_id, start_day)
  );
  create index if not exists habit_pauses_habit_idx on habit_pauses (habit_id, start_day);
  -- Scheduling rhythm (migration 0003). Additive and defaulted to the flexible
  -- weekly behaviour, so a habit that predates this is unchanged. See
  -- src/lib/schedule.ts: a rhythm says when a habit is expected and never what
  -- counts as success, so target_per_week stays the only bar.
  alter table habits add column if not exists schedule_kind text not null default 'weekly';
  alter table habits add column if not exists schedule_days integer[] not null default '{}';
  alter table habits add column if not exists interval_days integer;
  alter table habits add column if not exists duration_minutes integer;
  alter table habits add column if not exists target_quantity integer;
  alter table habits add column if not exists unit_label text;
  alter table habits add column if not exists preferred_time text;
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
  if (target !== "memory://") {
    // PGlite's NodeFS adapter creates exactly one directory level, so a nested
    // data path whose parent does not exist yet (`.next-e2e/pgdata` on a fresh
    // checkout, for instance) fails with ENOENT — which surfaces as every
    // authenticated request returning "cannot reach the database". Creating the
    // tree here makes the file-backed fallback work wherever it is pointed.
    await mkdir(path.dirname(path.resolve(target)), { recursive: true });
  }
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
    return {
      ...row,
      // `why` is empty for a habit whose row predates the column migration, and
      // NULL would mean a third state — normalising here keeps every consumer a
      // plain string.
      why: (row as HabitRow).why ?? "",
      archived: Boolean(row.archived),
      sort_order: Number(row.sort_order),
    };
  }
  // `value` is a Postgres `numeric`, which the driver returns as a string (or
  // null). Normalising here keeps every consumer a number-or-null, so no route
  // or component has to remember the column's wire type.
  const checkin = row as CheckinRow;
  return {
    ...checkin,
    completed: Boolean(checkin.completed),
    value: checkin.value == null ? null : Number(checkin.value),
    note: checkin.note ?? null,
  };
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

/** Active habits are the capped set — archiving is how a habit leaves it. */
export async function countActiveHabits(userId: string, client?: Queryable): Promise<number> {
  const rows = await query<{ count: string }>(
    "select count(*) as count from habits where user_id = $1 and archived = false",
    [userId],
    client,
  );
  return Number(rows[0]?.count ?? 0);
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
  input: {
    name: string;
    target_per_week: number;
    colour: string;
    sort_order?: number;
    /** The person's own reason for this habit, capped short. Defaults to none. */
    why?: string;
    /**
     * The habit's creation day in the *person's* local calendar. The caller
     * supplies it because the app's unit of record is the user's local day, and
     * a server in UTC would otherwise stamp the wrong one.
     */
    createdDay?: string;
    /** Rhythm: when this habit is expected. Never affects target_per_week. */
    schedule?: HabitSchedule;
  },
  client?: Queryable,
): Promise<HabitRow> {
  // Row and first target version move together in one transaction when the
  // caller did not supply one: a failure between them would leave a habit
  // with no bar for its own first week. Everything inside runs on the SAME
  // connection - no base-driver queries mid-transaction. PGlite wedges when a
  // base query interleaves with an open transaction, so the sort-order count
  // is inlined on `tx` rather than read through `listHabits`.
  const run = async (tx: Queryable): Promise<HabitRow> => {
    let sortOrder = input.sort_order;
    if (sortOrder === undefined) {
      const counted = await query<{ count: string }>(
        "select count(*) as count from habits where user_id = $1",
        [userId],
        tx,
      );
      sortOrder = Number(counted[0]?.count ?? 0);
    }
    const created_at = new Date().toISOString();
    const rhythm = input.schedule ?? DEFAULT_SCHEDULE;
    const row: HabitRow = {
      id: randomUUID(),
      user_id: userId,
      name: input.name,
      target_per_week: input.target_per_week,
      colour: input.colour,
      sort_order: sortOrder,
      archived: false,
      why: input.why?.trim().slice(0, 200) ?? "",
      created_at,
      ...scheduleToRow(rhythm),
    };
    const createdDay = input.createdDay ?? localDayOf(created_at);
    await query(
      `insert into habits (id, user_id, name, target_per_week, colour, sort_order, archived, why, created_at,
         schedule_kind, schedule_days, interval_days, duration_minutes, target_quantity, unit_label, preferred_time)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
      [
        row.id,
        row.user_id,
        row.name,
        row.target_per_week,
        row.colour,
        row.sort_order,
        row.archived,
        row.why ?? "",
        row.created_at,
        // Same order as SCHEDULE_COLUMNS above, which is the order
        // scheduleToRow returns. tests/scheduling-ui.test.ts pins all three
        // together, so a column added in the wrong place fails loudly.
        ...Object.values(scheduleToRow(rhythm)),
      ],
      tx,
    );
    // Every habit has a target from the day it existed, so no historical week is
    // ever left without a bar to be judged against.
    await seedHabitTarget(userId, row.id, createdDay, row.target_per_week, tx);
    return row;
  };
  if (client) return run(client);
  return withTransaction(run);
}

/** Returns the updated row, or undefined when the habit is not the caller's. */
export async function updateHabit(
  userId: string,
  habitId: string,
  fields: Partial<
    Pick<HabitRow, "name" | "target_per_week" | "colour" | "sort_order" | "archived" | "why">
  > & { schedule?: HabitSchedule },
  options: { effectiveDay?: string; client?: Queryable } = {},
): Promise<HabitRow | undefined> {
  const client = options.client;

  /**
   * The scalar columns use `coalesce`, so a caller that omits one leaves it
   * unchanged - for these, null means "not supplied", and no caller ever sets
   * one to null deliberately.
   *
   * The rhythm is the exception and is assigned directly, never coalesced:
   * `coalesce($n, interval_days)` cannot express "clear this", because null is
   * how the caller says *clear* and also how the database says *unchanged*. So
   * whenever a schedule is supplied, all seven columns are written as one unit,
   * and switching a habit from an interval back to a flexible week cannot leave
   * a stale interval in the row for the next read to pick up.
   *
   * Both statements are literal. An earlier version built the SET list from
   * `${column} = $n` fragments; that is parameterised, so it was not
   * injectable, but it broke the rule this repo's own security audit asserts -
   * that SQL in db.ts is never assembled from interpolated fragments. Two
   * explicit statements are the fix that keeps that rule absolute.
   */
  const scalars = [
    fields.name ?? null,
    fields.target_per_week ?? null,
    fields.colour ?? null,
    fields.sort_order ?? null,
    fields.archived ?? null,
    fields.why ?? null,
  ];

  const rows = fields.schedule
    ? await query<HabitRow>(
        `update habits set
           name = coalesce($3, name),
           target_per_week = coalesce($4, target_per_week),
           colour = coalesce($5, colour),
           sort_order = coalesce($6, sort_order),
           archived = coalesce($7, archived),
           why = coalesce($8, why),
           schedule_kind = $9,
           schedule_days = $10,
           interval_days = $11,
           duration_minutes = $12,
           target_quantity = $13,
           unit_label = $14,
           preferred_time = $15
         where id = $1 and user_id = $2
         returning *`,
        [habitId, userId, ...scalars, ...Object.values(scheduleToRow(fields.schedule))],
        client,
      )
    : scalars.some((value) => value !== null)
      ? await query<HabitRow>(
          `update habits set
             name = coalesce($3, name),
             target_per_week = coalesce($4, target_per_week),
             colour = coalesce($5, colour),
             sort_order = coalesce($6, sort_order),
             archived = coalesce($7, archived),
             why = coalesce($8, why)
           where id = $1 and user_id = $2
           returning *`,
          [habitId, userId, ...scalars],
          client,
        )
      : // Nothing to change: still return the row so the caller gets current state.
        await query<HabitRow>(
          "select * from habits where id = $1 and user_id = $2",
          [habitId, userId],
          client,
        );
  const updated = rows[0];
  if (!updated) return undefined;

  // A changed target becomes a new version rather than overwriting the old one.
  // This is the whole point of the table: last month's weeks keep the bar they
  // were actually kept against.
  if (fields.target_per_week !== undefined && fields.target_per_week !== null) {
    const effectiveDay = options.effectiveDay ?? localDayOf(new Date().toISOString());
    await upsertHabitTarget(userId, habitId, effectiveDay, fields.target_per_week, client);
  }

  // Archiving is a pause, and restoring closes it. This lives here rather than
  // in the route so the invariant holds for every caller: there is no code path
  // that can archive a habit without the paused weeks being recorded as
  // intentional rather than left to read as failures.
  if (fields.archived === true) {
    await beginPause(userId, habitId, options.effectiveDay ?? localDayOf(new Date().toISOString()), client);
  } else if (fields.archived === false) {
    await endPause(userId, habitId, options.effectiveDay ?? localDayOf(new Date().toISOString()), client);
  }
  return updated;
}

/**
 * Sets the display order of the caller's habits to `orderedIds`, index by
 * index. Only ids the caller owns are touched: a foreign or unknown id simply
 * updates no row, so a stale client posting an old order can never reorder
 * someone else's list. Wrapped in a transaction so a failure midway cannot
 * leave two habits sharing a sort_order.
 */
export async function setHabitOrder(userId: string, orderedIds: readonly string[]): Promise<void> {
  await withTransaction(async (tx) => {
    for (const [index, id] of orderedIds.entries()) {
      await query("update habits set sort_order = $3 where id = $1 and user_id = $2", [id, userId, index], tx);
    }
  });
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
    /** The person's own reason, carried so a restore keeps it. */
    why?: string;
    created_at: string;
    /** Full target schedule carried by an export, oldest last. */
    targets?: TargetVersion[];
    /** Intentional inactivity carried by an export. */
    pauses?: PauseInterval[];
  },
  client?: Queryable,
): Promise<{ id: string }> {
  const holder = await findHabitByIdGlobal(row.id, client);
  if (holder && holder.user_id !== userId) {
    const rekeyed = randomUUID();
    await insertHabitRow(userId, { ...row, id: rekeyed }, client);
    await restoreTargetHistory(userId, rekeyed, row, client);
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
        why: row.why,
      },
      // The incoming target is the habit's *current* value, so it is recorded
      // from its creation day — a restore must never make the person's own
      // history look like it had a different target all along.
      { effectiveDay: localDayOf(row.created_at), client },
    );
    await restoreTargetHistory(userId, row.id, row, client);
    return { id: row.id };
  }
  await insertHabitRow(userId, row, client);
  await restoreTargetHistory(userId, row.id, row, client);
  return { id: row.id };
}

/**
 * Restores a habit's full target schedule and pause intervals after an import,
 * so a backup keeps the meaning of every past week rather than flattening
 * history onto whatever the current target happens to be.
 */
async function restoreTargetHistory(
  userId: string,
  habitId: string,
  row: {
    created_at: string;
    target_per_week: number;
    targets?: TargetVersion[];
    pauses?: PauseInterval[];
  },
  client?: Queryable,
): Promise<void> {
  const createdDay = localDayOf(row.created_at);
  for (const version of row.targets ?? []) {
    if (typeof version?.effectiveFrom !== "string") continue;
    await seedHabitTarget(userId, habitId, version.effectiveFrom, version.targetPerWeek, client);
  }
  // Always guarantee at least one version, even for a v1 export that predates
  // target history.
  await seedHabitTarget(userId, habitId, createdDay, row.target_per_week, client);

  const pauses = row.pauses ?? [];
  if (pauses.length > 0) {
    await query("delete from habit_pauses where habit_id = $1", [habitId], client);
    for (const pause of pauses) {
      if (typeof pause?.startDay !== "string") continue;
      await query(
        `insert into habit_pauses (habit_id, start_day, end_day, created_at)
         select h.id, $2, $3, $4 from habits h where h.id = $1 and h.user_id = $5
         on conflict (habit_id, start_day) do update set end_day = excluded.end_day`,
        [habitId, pause.startDay, pause.endDay ?? null, new Date().toISOString(), userId],
        client,
      );
    }
  }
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
    why?: string;
    created_at: string;
    targets?: TargetVersion[];
    pauses?: PauseInterval[];
    /** Rhythm restored from the export. Absent in older files means flexible. */
    schedule?: HabitSchedule;
  },
  client?: Queryable,
): Promise<void> {
  await query(
    `insert into habits (id, user_id, name, target_per_week, colour, sort_order, archived, why, created_at,
       schedule_kind, schedule_days, interval_days, duration_minutes, target_quantity, unit_label, preferred_time)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
    [
      row.id,
      userId,
      row.name,
      row.target_per_week,
      row.colour,
      row.sort_order,
      row.archived,
      row.why?.trim().slice(0, 200) ?? "",
      row.created_at,
      ...Object.values(scheduleToRow(row.schedule ?? DEFAULT_SCHEDULE)),
    ],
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
  input: {
    habit_id: string;
    day: string;
    completed: boolean;
    /**
     * Optional quantity. *Absent* the key = leave any stored value untouched
     * (a plain ✓). *Present* = set authoritatively, so an explicit null clears.
     */
    value?: number | null;
    /** Same presence semantics as `value`. */
    note?: string | null;
  },
  client?: Queryable,
): Promise<UpsertResult> {
  // Presence is meaning, not value. `"value" in input` decides whether this call
  // manages the column at all: absent → preserve whatever is stored (so a plain
  // ✓ never wipes a note); present → set it, and an explicit null clears it.
  // The `case when $::boolean` arms encode exactly that; the insert arm uses the
  // param, which is null when the field is not being managed.
  const manageValue = "value" in input;
  const manageNote = "note" in input;
  const rows = await query<{ id: string }>(
    `insert into checkins (id, habit_id, day, completed, value, note, created_at)
     select $1, h.id, $3, $4, $5, $6, $7 from habits h where h.id = $2 and h.user_id = $8
     on conflict (habit_id, day) do update set
       completed = excluded.completed,
       value = case when $9::boolean then $5 else checkins.value end,
       note = case when $10::boolean then $6 else checkins.note end
     returning id`,
    [
      randomUUID(),
      input.habit_id,
      input.day,
      input.completed,
      input.value ?? null,
      input.note ?? null,
      new Date().toISOString(),
      userId,
      manageValue,
      manageNote,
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

// ---------- historical targets ----------

/**
 * Every target version for one habit, oldest first.
 *
 * Ownership is derived through the habit join rather than trusting the caller's
 * habit id, so a caller cannot read another account's target history.
 */
export async function listHabitTargets(userId: string, habitId: string): Promise<HabitTargetRow[]> {
  return query<HabitTargetRow>(
    `select t.* from habit_targets t
       join habits h on h.id = t.habit_id
      where h.user_id = $1 and t.habit_id = $2
      order by t.effective_from`,
    [userId, habitId],
  );
}

/** All target versions for all of a user's habits, keyed by habit id. */
export async function listTargetsForUser(
  userId: string,
): Promise<Record<string, HabitTargetRow[]>> {
  const rows = await query<HabitTargetRow>(
    `select t.* from habit_targets t
       join habits h on h.id = t.habit_id
      where h.user_id = $1
      order by t.effective_from`,
    [userId],
  );
  const out: Record<string, HabitTargetRow[]> = {};
  for (const row of rows) {
    (out[row.habit_id] ??= []).push(row);
  }
  return out;
}

/**
 * Records a target version. Re-setting the same day replaces it rather than
 * creating a second row for that day — a person correcting themselves twice in
 * one day should not grow a phantom week.
 */
export async function upsertHabitTarget(
  userId: string,
  habitId: string,
  effectiveFrom: string,
  targetPerWeek: number,
  client?: Queryable,
): Promise<void> {
  const rows = await query<{ habit_id: string }>(
    `insert into habit_targets (habit_id, effective_from, target_per_week, created_at)
     select h.id, $2, $3, $4 from habits h where h.id = $1 and h.user_id = $5
     on conflict (habit_id, effective_from)
       do update set target_per_week = excluded.target_per_week
     returning habit_id`,
    [habitId, effectiveFrom, targetPerWeek, new Date().toISOString(), userId],
    client,
  );
  if (rows.length === 0) throw new Error("Unknown habit");
}

/**
 * Seeds the first target version for a new or imported habit, from its creation
 * day, so no week of its history is ever left without a target to be judged by.
 */
export async function seedHabitTarget(
  userId: string,
  habitId: string,
  effectiveFrom: string,
  targetPerWeek: number,
  client?: Queryable,
): Promise<void> {
  await query(
    `insert into habit_targets (habit_id, effective_from, target_per_week, created_at)
     select h.id, $2, $3, $4 from habits h where h.id = $1 and h.user_id = $5
     on conflict (habit_id, effective_from) do nothing`,
    [habitId, effectiveFrom, targetPerWeek, new Date().toISOString(), userId],
    client,
  );
}

// ---------- intentional pauses ----------

export async function listHabitPauses(userId: string, habitId: string): Promise<HabitPauseRow[]> {
  return query<HabitPauseRow>(
    `select p.* from habit_pauses p
       join habits h on h.id = p.habit_id
      where h.user_id = $1 and p.habit_id = $2
      order by p.start_day`,
    [userId, habitId],
  );
}

export async function listPausesForUser(userId: string): Promise<Record<string, HabitPauseRow[]>> {
  const rows = await query<HabitPauseRow>(
    `select p.* from habit_pauses p
       join habits h on h.id = p.habit_id
      where h.user_id = $1
      order by p.start_day`,
    [userId],
  );
  const out: Record<string, HabitPauseRow[]> = {};
  for (const row of rows) {
    (out[row.habit_id] ??= []).push(row);
  }
  return out;
}

/**
 * Opens a pause interval starting `startDay`.
 *
 * Idempotent in two senses: re-sending the same start day refreshes it rather
 * than duplicating, and archiving a habit that is already paused adds nothing.
 * The second guard matters because a queued offline replay can deliver the same
 * archive twice, and a habit with two open pauses would leave a spurious gap
 * between them once the first is closed.
 */
export async function beginPause(
  userId: string,
  habitId: string,
  startDay: string,
  client?: Queryable,
): Promise<void> {
  await query(
    `insert into habit_pauses (habit_id, start_day, end_day, created_at)
     select h.id, $2, null, $3 from habits h
      where h.id = $1 and h.user_id = $4
        and not exists (
          select 1 from habit_pauses p where p.habit_id = h.id and p.end_day is null
        )
     on conflict (habit_id, start_day) do update set end_day = null`,
    [habitId, startDay, new Date().toISOString(), userId],
    client,
  );
}

/** Closes the open pause at or before `endDay`. A no-op when none is open. */
export async function endPause(
  userId: string,
  habitId: string,
  endDay: string,
  client?: Queryable,
): Promise<void> {
  await query(
    `update habit_pauses p set end_day = $3
       from habits h
      where h.id = p.habit_id and h.user_id = $1 and p.habit_id = $2
        and p.start_day <= $3 and p.end_day is null`,
    [userId, habitId, endDay],
    client,
  );
}

// ---------- account settings ----------

export async function getWeekStart(userId: string): Promise<number> {
  const rows = await query<{ week_start_day: number }>(
    "select week_start_day from users where id = $1",
    [userId],
  );
  return Number(rows[0]?.week_start_day ?? 0);
}

export async function setWeekStart(userId: string, weekStartDay: number): Promise<void> {
  await query("update users set week_start_day = $2 where id = $1", [userId, weekStartDay]);
}
