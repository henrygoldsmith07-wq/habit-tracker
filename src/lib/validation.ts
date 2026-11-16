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
