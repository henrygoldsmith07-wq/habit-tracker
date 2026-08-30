/**
 * Password primitives and request guards.
 *
 * Passwords are `scrypt:<saltHex>:<hashHex>` with a random 16-byte salt per
 * user; verification is constant-time (timingSafeEqual). Accounts that only
 * ever signed in with Google have no stored hash at all — `verifyPassword`
 * treats that as an immediate "no" rather than as an empty password.
 *
 * Sessions are Auth.js JWT cookies (see `auth-config.ts`), which replaced this
 * module's opaque database tokens when Google sign-in landed. The cookie is
 * still httpOnly + SameSite=Lax (+ Secure in production), so the CSRF baseline
 * for the app's same-origin-only mutations is unchanged and `requireUser`
 * still reinforces it with an Origin check.
 */
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import {
  createUser,
  DatabaseUnavailableError,
  findUserByEmail,
  type UserRow,
} from "./db";

export const MIN_PASSWORD_LENGTH = 8;

// ---------- passwords ----------

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`;
}

export function verifyPassword(password: string, stored: string | null): boolean {
  if (!stored) return false;
  const [scheme, saltHex, hashHex] = stored.split(":");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(password, Buffer.from(saltHex, "hex"), expected.length);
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

// ---------- request guards ----------

/**
 * Resolves the signed-in user from the Auth.js session cookie.
 *
 * `auth-config` is imported lazily because it imports `authenticate` from this
 * module; a static import both ways would be a module cycle, and this side of
 * it is only ever needed at call time.
 */
async function userFromSession(): Promise<UserRow | null> {
  const { sessionUser } = await import("./auth-config");
  return sessionUser();
}

/** Server-component/route-handler helper. */
export async function currentUser(): Promise<UserRow | null> {
  return userFromSession();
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
 * Route-handler guard. Returns `{ user }` or `{ denial }`. Mutating requests
 * must present a same-origin Origin header when they carry one at all
 * (browsers always do for cross-site fetches) — belt to SameSite=Lax's
 * suspenders against CSRF.
 */
export async function requireUser(
  req: NextRequest,
): Promise<{ user: UserRow; denial?: undefined } | { user?: undefined; denial: NextResponse }> {
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== req.headers.get("host")) {
    return { denial: json({ error: "Cross-origin request refused" }, 403) };
  }
  let user: UserRow | null;
  try {
    user = await userFromSession();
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

const attempts = new Map<string, { count: number; resetAt: number }>();
const WINDOW_MS = 10 * 60 * 1000;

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
