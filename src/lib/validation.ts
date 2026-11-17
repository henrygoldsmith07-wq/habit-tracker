import type { NextRequest } from "next/server";

/**
 * Shapes every API route validates. Kept in one place so the three habit
 * routes cannot drift apart again — they previously each carried their own
 * copy of these patterns, and one of them silently defaulted bad input while
 * the others rejected it.
 */

/** 6-digit hex colour, e.g. #6366f1. */
export const HEX_COLOUR = /^#[0-9A-Fa-f]{6}$/;

/** Habit ids: the server mints UUIDs; imports and reorder lists must match. */
export const HABIT_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Client-generated id used to make an insert idempotent across retries. */
export const CLIENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Generates a client id. `crypto.randomUUID` needs a secure context, so it is
 * absent when the app is opened over plain HTTP (a LAN dev address, for
 * example). `getRandomValues` works everywhere; use it for the fallback and
 * set the UUID version/variant bits so the result matches CLIENT_ID.
 */
export function newClientId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Display order is a small non-negative integer, bounded by the DB's `integer` column. */
export function isSortOrder(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000;
}

/**
 * Reads a JSON object body, or `{}` when there is none.
 *
 * `req.json()` resolves (not rejects) for a body of `null` — valid JSON — so
 * the old `(await req.json().catch(() => ({}))) as Record<…>` pattern handed
 * `null` through the cast and the first property access threw a TypeError,
 * which Next.js turned into an HTML 500. An explicit `null` is not valid
 * input to any route here, so it degrades to "no body" and each route's own
 * required-field checks answer with a proper 400.
 */
export async function readJsonBody(req: NextRequest): Promise<Record<string, unknown>> {
  const parsed = await req.json().catch(() => ({}));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
  return parsed as Record<string, unknown>;
}

/**
 * The rate-limiter key. A trusted proxy appends the real client as the final
 * hop, so use that rather than the first (client-supplied) value. A single hop
 * is the common case on platforms that set the header themselves.
 */
export function clientIp(headers: Pick<Headers, "get">): string {
  const forwarded = headers.get("x-forwarded-for");
  if (!forwarded) return "local";
  const hops = forwarded.split(",").map((hop) => hop.trim()).filter(Boolean);
  return hops[hops.length - 1] ?? "local";
}
