import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Manage renders up to five habits in a list, so the same visible words repeat
 * five times. Without a per-habit accessible name, a screen reader announces
 * "Edit, button" five times with no way to tell which habit it belongs to.
 */

const source = readFileSync(
  join(process.cwd(), "src", "components", "ManageList.tsx"),
  "utf8",
);

describe("manage list accessible names", () => {
  it("names each row action with its habit", () => {
    for (const label of ["Edit", "Archive", "Restore", "Delete"]) {
      expect(source, `${label} must identify the habit it acts on`).toContain(
        `aria-label={\`${label} \${view.name}\`}`,
      );
    }
  });

  it("keeps the reorder controls named too", () => {
    expect(source).toContain('aria-label={`Move ${view.name} up`}');
    expect(source).toContain('aria-label={`Move ${view.name} down`}');
  });
});
