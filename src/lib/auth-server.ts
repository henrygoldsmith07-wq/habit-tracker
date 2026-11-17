/**
 * First-party auth: scrypt password hashing and opaque session tokens.
 *
 * - Passwords: `scrypt:<saltHex>:<hashHex>` with a random 16-byte salt per
 *   user; verification is constant-time (timingSafeEqual).
 * - Sessions: 32 random bytes as the cookie token; only its SHA-256 lives in
 *   the database, so a database leak cannot be replayed as a login. The
 *   cookie is httpOnly + SameSite=Lax (+ Secure outside development), which
 *   also keeps cross-site POSTs from carrying it — the CSRF baseline for
 *   this app's same-origin-only mutations, reinforced by an Origin check.
 */
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import {
  createUser,
  DatabaseUnavailableError,
  findUserByEmail,
  getClient,
  type UserRow,
} from "./db";

export const SESSION_COOKIE = "habit_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const MIN_PASSWORD_LENGTH = 8;

// ---------- passwords ----------

/** Bytes produced by hashPassword's scrypt call. */
const HASH_BYTES = 64;
/** Bytes produced by randomBytes(16) in hashPassword. */
const SALT_BYTES = 16;

export function hashPassword(password: string): string {
  const salt = randomBytes(SALT_BYTES);
  const hash = scryptSync(password, salt, HASH_BYTES);
  return `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`;
}

/**
 * Decodes a hex field, or null when it is not a whole, exact-length byte string.
 *
 * `Buffer.from(s, "hex")` does not fail on bad input — it decodes every valid
 * pair it reaches and silently stops at the first invalid one. "zz" and
 * "ab:zz" therefore both decode to an empty or short buffer rather than
 * throwing, which is exactly the case that must not be treated as a valid
 * stored hash.
 */
function decodeHexField(value: string, expectedBytes: number): Buffer | null {
  if (!/^[0-9a-f]*$/i.test(value)) return null;
  if (value.length !== expectedBytes * 2) return null;
  const decoded = Buffer.from(value, "hex");
  return decoded.length === expectedBytes ? decoded : null;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 3) return false;
  const [scheme, saltHex, hashHex] = parts;
  if (scheme !== "scrypt") return false;
  const salt = decodeHexField(saltHex, SALT_BYTES);
  const expected = decodeHexField(hashHex, HASH_BYTES);
  // A hash that cannot be decoded at the exact shape hashPassword writes is
  // not a credential we can check. Returning false here is the whole reason
  // this guard exists: with a zero-length `expected`, scrypt also returns zero
  // bytes and timingSafeEqual would report two empty buffers as equal,
  // authenticating ANY password against a malformed stored hash.
  if (!salt || !expected) return false;
  const actual = scryptSync(password, salt, HASH_BYTES);
  return timingSafeEqual(expected, actual);
}

// ---------- accounts ----------

export async function registerUser(
  email: string,
  password: string,
): Promise<{ user?: UserRow; error?: string }> {
  const normalized = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) return { error: "Enter a valid email address" };
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters` };
  }
  if (await findUserByEmail(normalized)) return { error: "An account with this email already exists" };
  return { user: await createUser(normalized, hashPassword(password)) };
}

export async function authenticate(email: string, password: string): Promise<UserRow | null> {
  const user = await findUserByEmail(email.trim().toLowerCase());
  // Comparable work whether or not the account exists (timing hygiene).
  const stored = user?.password_hash ?? hashPassword("timing-equalizer");
  if (user && verifyPassword(password, stored)) return user;
  return null;
}

// ---------- sessions ----------

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function issueSession(userId: string): Promise<{ token: string; maxAge: number }> {
  const token = randomBytes(32).toString("base64url");
  const db = await getClient();
  await db.query(
    "insert into sessions (id, user_id, expires_at, created_at) values ($1, $2, $3, $4)",
    [tokenHash(token), userId, Date.now() + SESSION_TTL_MS, new Date().toISOString()],
  );
  return { token, maxAge: Math.floor(SESSION_TTL_MS / 1000) };
}

export async function destroySession(token: string | undefined): Promise<void> {
  if (!token) return;
  const db = await getClient();
  await db.query("delete from sessions where id = $1", [tokenHash(token)]);
}

/** Resolves the signed-in user for a session cookie value, or null. */
export async function getUserFromToken(token: string | undefined): Promise<UserRow | null> {
  if (!token) return null;
  const db = await getClient();
  const rows = await db.query<UserRow>(
    `select u.* from sessions s join users u on u.id = s.user_id
     where s.id = $1 and s.expires_at > $2`,
    [tokenHash(token), Date.now()],
  );
  return rows[0] ?? null;
}

export function setSessionCookie(response: NextResponse, token: string, maxAge: number): void {
  response.cookies.set({
    name: SESSION_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  });
}

// ---------- request guards ----------

const TOKEN_FROM_COOKIES = async (): Promise<string | undefined> => {
  const store = await cookies();
  return store.get(SESSION_COOKIE)?.value;
};

/** Server-component/route-handler helper reading the raw cookie store. */
export async function currentUser(): Promise<UserRow | null> {
  return getUserFromToken(await TOKEN_FROM_COOKIES());
}

export function json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status });
}

/**
 * Translates a dead database into a 503 the sign-in form can actually show.
 * Without this the credential routes throw, Next.js returns an HTML 500, and
 * the user is told only "Sign in failed (500)" — true but useless. The
 * operator-facing detail goes to the server log; the client gets the gist.
 */
export function databaseUnavailable(err: unknown): NextResponse | null {
  if (!(err instanceof DatabaseUnavailableError)) return null;
  console.error(err.message, err.cause);
  return json(
    { error: "Accounts are unavailable — the server cannot reach its database. See the server logs." },
    503,
  );
}

/**
 * Same-origin check for mutating routes. Returns a denial to send, or null.
 *
 * Credential routes need this too: SameSite=Lax stops cookies being *sent*
 * cross-site, but does not stop a cross-site form from setting a session
 * cookie in the response (login CSRF). An absent Origin is allowed so
 * non-browser clients keep working; a present but malformed or foreign one is
 * refused rather than throwing a 500.
 */
export function crossOriginDenial(req: NextRequest): NextResponse | null {
  const origin = req.headers.get("origin");
  if (!origin) return null;
  try {
    if (new URL(origin).host === req.headers.get("host")) return null;
  } catch {
    // "null" (sandboxed frames, file:// pages) and other malformed values are
    // not proof of same origin — fall through to the refusal below.
  }
  return json({ error: "Cross-origin request refused" }, 403);
}

/**
 * Route-handler guard. Returns `{ user }` or `{ denial }`. Mutating requests
 * must present a same-origin Origin header when they carry one at all
 * (browsers always do for cross-site fetches) — belt to SameSite=Lax's
 * suspenders against CSRF.
 */
export async function requireUser(
  req: NextRequest,
): Promise<{ user: UserRow; denial?: undefined } | { user?: undefined; denial: NextResponse }> {
  const csrfDenial = crossOriginDenial(req);
  if (csrfDenial) return { denial: csrfDenial };
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  let user: UserRow | null;
  try {
    user = await getUserFromToken(token);
  } catch (err) {
    // A dead database must not masquerade as "signed out" — that would log
    // everyone out and silently discard their queued offline writes.
    const denial = databaseUnavailable(err);
    if (denial) return { denial };
    throw err;
  }
  if (!user) return { denial: json({ error: "Not authenticated" }, 401) };
  return { user };
}

// ---------- naive per-IP throttle for credential endpoints ----------

/**
 * Per-IP attempt counter, in process memory.
 *
 * Honest limits of this design, which a real deployment must account for:
 *
 *  - It is per-process, so on serverless (or behind a load balancer with N
 *    instances) each instance keeps its own counters and the effective limit
 *    is N times the configured one. Enforce this at the edge/proxy if the
 *    instance count is unbounded.
 *  - The key comes from `x-forwarded-for`. `clientIp` takes the last hop,
 *    which a trusted reverse proxy appends and the client cannot rewrite;
 *    behind a proxy this keeps one counter per real visitor. On a direct
 *    deployment with no proxy the header is still forgeable, so this raises
 *    the cost of a credential-stuffing run rather than hard-blocking it.
 *
 * It is on by default with no configuration, and the alternative — no limiter
 * at all — is strictly worse. A durable store (Postgres/Redis) is the fix if
 * this ever faces the public internet.
 */
const attempts = new Map<string, { count: number; resetAt: number }>();
const WINDOW_MS = 10 * 60 * 1000;

/**
 * Drops windows that have already expired, returning how many were removed.
 *
 * Without this the map only ever grows: a client presenting a fresh
 * `x-forwarded-for` on every request mints a new entry, and without a sweep
 * each one is retained for the life of the process — unbounded growth driven
 * entirely by an unauthenticated caller. `unref()` means a pending sweep never
 * holds the process open.
 */
export function sweepExpired(now: number): number {
  let removed = 0;
  for (const [ip, entry] of attempts) {
    if (entry.resetAt < now && attempts.delete(ip)) removed += 1;
  }
  return removed;
}

const sweep = setInterval(() => void sweepExpired(Date.now()), WINDOW_MS);
sweep.unref?.();

/**
 * How many IPs the limiter is currently tracking. Exposed for the eviction
 * test and for operational diagnostics ("is this map growing?"), not for
 * routing decisions.
 */
export function rateLimiterTrackedIps(): number {
  return attempts.size;
}

/**
 * Attempts allowed per IP per window. The shipped default is what production
 * gets; nothing has to be configured for the limiter to be active.
 *
 * The E2E suite raises it explicitly, because the whole browser matrix shares
 * one client IP and legitimately makes far more credential calls in a run than
 * any real user would. Tuning the shipped constant to suit the test suite
 * would be weakening a live control to make CI green — this keeps the two
 * concerns separate. A garbage or non-positive value falls back to the
 * default rather than silently disabling the limiter.
 */
const DEFAULT_MAX_ATTEMPTS = 50;
const MAX_ATTEMPTS = (() => {
  const raw = process.env.HABIT_RATE_LIMIT_MAX;
  if (raw === undefined) return DEFAULT_MAX_ATTEMPTS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : DEFAULT_MAX_ATTEMPTS;
})();

export function rateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = attempts.get(ip);
  if (!entry || entry.resetAt < now) {
    attempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > MAX_ATTEMPTS;
}
