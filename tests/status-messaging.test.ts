import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Queue status is the app's recovery feedback. A queued edit must be visible
 * and announced; an offline banner must not claim queued work that does not
 * exist. These are asserted against source because the states are timing-
 * dependent and hard to produce in a unit test without a browser.
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const home = read("src/components/Home.tsx");
const data = read("src/lib/data.ts");

describe("queue status messaging", () => {
  it("does not claim queued changes when the offline queue is empty", () => {
    expect(home).toContain("data.queueSize > 0");
    expect(home).toContain("changes you make now will be queued and synced on reconnect.");
  });

  it("announces a queued retry and wakes other tabs", () => {
    // The retryable-failure branch must both queue and report the queue;
    // otherwise a lost response looks like a failed action and gets retried.
    const branch = data.slice(
      data.indexOf("const retryable = res.status === 0"),
      data.indexOf("setError(res.message)", data.indexOf("const retryable = res.status === 0")),
    );
    expect(branch).toContain("enqueue(");
    expect(branch).toContain("markChanged()");
    expect(branch).toContain('setNotice("Change queued');
  });
});
