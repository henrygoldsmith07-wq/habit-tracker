import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchMe, sessionAlive } from "../src/lib/auth";

/**
 * /api/me is the only way to learn whether a session exists, because the
 * cookie is httpOnly and deliberately unreadable from JS.
 *
 * That makes it worth pinning two properties: there is exactly one definition
 * of "am I signed in", and concurrent readers do not each pay a round-trip.
 * Both were true by accident before and are now enforced here.
 */
describe("session reading", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const ok = (user: unknown) =>
    Promise.resolve({ ok: true, json: () => Promise.resolve({ user }) } as unknown as Response);

  it("returns the user when the session is live", async () => {
    fetchMock.mockReturnValue(ok({ id: "u1", email: "a@example.com" }));
    expect(await fetchMe()).toEqual({ id: "u1", email: "a@example.com" });
  });

  it("reads null when signed out", async () => {
    fetchMock.mockReturnValue(ok(null));
    expect(await fetchMe()).toBeNull();
    expect(await sessionAlive()).toBe(false);
  });

  it("reads null when the server answers with an error status", async () => {
    fetchMock.mockReturnValue(Promise.resolve({ ok: false, status: 401 } as unknown as Response));
    expect(await fetchMe()).toBeNull();
  });

  it("reads null when the network fails, rather than throwing", async () => {
    // Offline must not break the queue flush: an unconfirmed session simply
    // means "do not replay yet".
    fetchMock.mockReturnValue(Promise.reject(new Error("offline")));
    expect(await fetchMe()).toBeNull();
    expect(await sessionAlive()).toBe(false);
  });

  it("shares one request between concurrent readers", async () => {
    let resolveIt: (value: Response) => void = () => {};
    fetchMock.mockReturnValue(
      new Promise<Response>((resolve) => {
        resolveIt = resolve;
      }),
    );
    // Two callers — the auth hook mounting and the sync engine flushing —
    // must not each open their own connection for the same fact.
    const first = fetchMe();
    const second = sessionAlive();
    resolveIt({ ok: true, json: () => Promise.resolve({ user: { id: "u1", email: "a@example.com" } }) } as unknown as Response);
    expect(await first).toEqual({ id: "u1", email: "a@example.com" });
    expect(await second).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not cache a failed read — a later call retries", async () => {
    fetchMock.mockReturnValueOnce(Promise.reject(new Error("offline")));
    expect(await fetchMe()).toBeNull();
    fetchMock.mockReturnValueOnce(ok({ id: "u1", email: "a@example.com" }));
    expect(await fetchMe()).toEqual({ id: "u1", email: "a@example.com" });
  });
});