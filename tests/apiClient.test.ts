import { afterEach, describe, expect, it, vi } from "vitest";
import { api, isPermanentHttpError } from "../src/lib/apiClient";

/**
 * The HTTP boundary, exercised with stubbed fetch — no network, no React.
 *
 * Every route in this app answers failures with `{error: "…"}`, so the client
 * only has to trust its own server. The one body it cannot trust is the one an
 * upstream proxy wrote: a 502 from a gateway carries a structured error or a
 * non-JSON page, and `api()` must degrade all of it to a string message with
 * the status attached, never an object a render would choke on.
 */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const okFetchWith = (body: unknown, status = 200): void => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
    ),
  );
};

describe("api()", () => {
  it("returns the parsed body on a success", async () => {
    okFetchWith({ ok: true, id: "h1" });
    const res = await api<{ ok: boolean; id: string }>("/api/habits");
    expect(res).toEqual({ ok: true, data: { ok: true, id: "h1" } });
  });

  it("uses the server's error string as the message", async () => {
    okFetchWith({ error: "habit_id required" }, 400);
    const res = await api("/api/habits", { method: "POST", body: "{}" });
    expect(res).toEqual({ ok: false, status: 400, message: "habit_id required" });
  });

  it("falls back to a generic message when error is missing, empty, or not a string", async () => {
    // An upstream proxy can answer with a structured body, a blank string, or
    // a page; none of those is a sentence, so none of them reaches the UI.
    for (const error of [{ code: "bad_gateway" }, "", "   ", 42, null]) {
      okFetchWith({ error }, 502);
      const res = await api("/api/data");
      expect(res).toEqual({ ok: false, status: 502, message: "Request failed (502)" });
    }
    okFetchWith("not json at all", 503);
    const unparseable = await api("/api/data");
    expect(unparseable).toEqual({ ok: false, status: 503, message: "Request failed (503)" });
  });

  it("maps a rejected fetch to a transient status of 0", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    const res = await api("/api/data");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(0);
      expect(res.message).toBe("Failed to fetch");
      expect(isPermanentHttpError(0)).toBe(false);
    }
  });
});
