import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_SCHEDULE } from "../src/lib/schedule";
import { SCHEDULE_COLUMNS, scheduleToRow } from "../src/lib/scheduleRow";

/**
 * Scheduling is the feature most likely to rot quietly, because almost none
 * of it breaks loudly: a rhythm that drifts into changing the weekly bar, a
 * countdown that turns a habit into a to-do list, or a phrase that creeps back
 * toward guilt. These are asserted against source because that is where such
 * regressions actually happen.
 */

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const form = read("src/components/HabitForm.tsx");
const today = read("src/components/TodayList.tsx");
const detail = read("src/components/HabitDetail.tsx");
const data = read("src/lib/data.ts");
const sync = read("src/lib/sync.ts");
const db = read("src/lib/db.ts");

/**
 * The source with its comments and line breaks removed.
 *
 * A write path is asserted by what it sends, not by how it is laid out: a
 * reformat must not be able to fail these, and a multi-line object literal
 * must not hide a field the test is meant to pin. The comments go too, because
 * a comment that mentions a field is not a field.
 */
const code = (source: string): string =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/.*$/gm, " ")
    .replace(/\s+/g, " ");

/**
 * A rhythm that is only written on *some* of the paths that save a habit is
 * worse than one that is never written: the form shows the person their choice,
 * the save silently discards it, and the next load contradicts what they just
 * did. Every write path is asserted here because that is exactly the failure
 * mode — one path being forgotten.
 */
describe("every write path carries the rhythm", () => {
  it("sends it when creating a habit", () => {
    expect(data).toContain("schedule: normaliseSchedule(input.schedule)");
  });

  it("sends it when updating online", () => {
    // Both online paths: the direct PATCH, and the one a queued update is
    // replayed through. A rhythm written on one and forgotten on the other is
    // exactly the failure this guards, so every habit-update body is checked.
    const bodies = code(data).match(/body: JSON\.stringify\((\{(?:[^{}]|\{[^{}]*\})*\})\)/g) ?? [];
    const updates = bodies.filter((body) => body.includes("target_per_week"));
    expect(updates.length, "the online habit-update bodies must be found").toBeGreaterThan(0);
    for (const body of updates) {
      expect(body, "an online habit update must carry the rhythm").toContain("schedule");
    }
  });

  it("queues it when updating offline", () => {
    // The queued payload is built one object above the enqueue, so the rhythm
    // is pinned where it is actually sent - and the enqueue is pinned to that
    // object, so a payload assembled somewhere else would fail here.
    const update = code(data).match(/const update = \{([^{}]*)\};/)?.[1] ?? "";
    expect(update, "the queued update must be found").not.toBe("");
    expect(update, "the queued update must carry the rhythm").toContain("schedule");
    expect(code(data)).toContain('enqueue({ kind: "update_habit", payload: { id, ...update } })');
  });

  it("applies it to the optimistic row, so the UI agrees with the queue", () => {
    expect(data).toContain("...scheduleToRow(schedule)");
  });

  it("replays it through the sync adapter", () => {
    expect(sync).toContain("schedule?: unknown");
    expect(data).toMatch(/\.\.\.\(p\.schedule !== undefined \? \{ schedule: p\.schedule \} : \{\}\)/);
  });

  it("tolerates a queued write from a build that had no rhythm", () => {
    // Older queue entries have no `schedule` key; the adapter must omit the
    // field rather than send `undefined`, which the route would read as
    // "replace the rhythm with the flexible default".
    expect(data).toContain("p.schedule !== undefined");
  });

  it("carries the rhythm through a backup and restore", () => {
    // Rows arrive from /api/data with flat schedule_* columns, so the export
    // must translate them into the `schedule` key the sanitiser reads. The
    // import route must then pass that key to the upsert, including the path
    // that merges into a habit the importer already owns.
    expect(data).toContain("schedule: scheduleFromRow(h)");
    const importRoute = read("src/app/api/habits/import/route.ts");
    expect(importRoute).toContain("schedule: normaliseSchedule(h.schedule)");
    const db = read("src/lib/db.ts");
    expect(db).toContain("schedule: row.schedule");
  });
});

/**
 * The rhythm columns are paired with their values by agreeing on an order that
 * is not checked by any type system — the values arrive as `unknown` and are
 * spread positionally. So the order is pinned here, from three directions:
 * the exported column list, the order `scheduleToRow` returns its keys in, and
 * the literal SQL in db.ts.
 *
 * Adding a column in the wrong place would otherwise write every value one
 * column to the right, silently, forever.
 */
describe("the rhythm columns cannot drift from their values", () => {
  it("already aligns the exported list with scheduleToRow's key order", () => {
    expect([...SCHEDULE_COLUMNS]).toEqual(Object.keys(scheduleToRow(DEFAULT_SCHEDULE)));
  });

  it("uses the exported list for every INSERT, in the same order as the values", () => {
    // Compare the whole column list as one string rather than scanning for
    // individual names: only two of the seven begin with "schedule_", so a
    // name-by-name regex silently under-matches the other five.
    const expected = SCHEDULE_COLUMNS.join(", ");
    let checked = 0;

    for (const statement of db.match(/insert into habits[\s\S]*?values/gi) ?? []) {
      if (!statement.includes("schedule_kind")) continue;
      const open = statement.indexOf("(");
      const close = statement.indexOf(")", open);
      const names = statement
        .slice(open, close)
        .split(",")
        .map((n) => n.trim())
        .filter((n) => n !== "");
      // The tail of the list is exactly the rhythm columns, in order.
      expect(names.slice(-SCHEDULE_COLUMNS.length), `column order in\n${statement}`).toEqual([
        ...SCHEDULE_COLUMNS,
      ]);
      expect(names.join(", ")).toContain(expected);
      checked += 1;
    }

    // Both INSERT paths were exercised — creating, and importing.
    expect(checked).toBe(2);

    // Every write that spreads rhythm values does so through the same
    // function, so the order the columns are written in is the order that
    // function produces.
    expect(db.match(/\.\.\.Object\.values\(scheduleToRow\(/g) ?? []).toHaveLength(3);
  });

  it("leaves the SQL literal, so the audit's no-interpolation rule keeps meaning", () => {
    // The security audit forbids building SQL from interpolated fragments. The
    // rhythm columns are spelled out so every query in db.ts stays greppable.
    expect(db).not.toMatch(/\$\{columns/);
  });
});

describe("the habit form", () => {
  it("offers all three rhythms, with the flexible one first and default", () => {
    expect(form).toContain('["weekly", "Any days"]');
    expect(form).toContain('["specific_days", "Certain days"]');
    expect(form).toContain('["interval", "Every few days"]');
    // Normalising an absent schedule to "weekly" keeps the old behaviour.
    expect(form).toContain("normaliseSchedule(initial?.schedule ?? DEFAULT_SCHEDULE)");
  });

  it("names each weekday in full for assistive technology, not just its letter", () => {
    // Seven buttons labelled "S" would be unusable with a screen reader.
    expect(form).toContain("Sunday");
    expect(form).toContain("Wednesday");
    expect(form).toContain("Saturday");
    expect(form).toContain("aria-label={DAY_NAMES[day]}");
  });

  it("exposes its toggles as pressed state, so they are real controls", () => {
    expect(form).toContain('aria-pressed={schedule.kind === kind}');
    expect(form).toContain("aria-pressed={schedule.days.includes(day)}");
  });

  it("does not let the days and the weekly count disagree", () => {
    // Picking three days sets the bar to three; ticking a fourth moves it to
    // four. Otherwise the form could offer a 3-day goal over 4 named days.
    expect(form).toContain("setTargetPerWeek(next.days.length)");
    expect(form).toContain("setTargetPerWeek(seeded)");
    // And while a rhythm implies a bar, the person is not offered a second,
    // contradictory one.
    expect(form).toContain("disabled={implied !== null}");
  });

  it("reads back the chosen rhythm before it is saved", () => {
    expect(form).toContain("describeRhythm(schedule)");
  });

  it("names the person's actual week boundary, not a hard-coded Sunday", () => {
    // A Monday-start account was told "your week runs from Sunday".
    expect(form).toContain("WEEK_START_LABELS[weekStart]");
    expect(form).not.toContain("WEEK_START_LABELS[0]");
    // The boundary arrives as a required prop, from the account's own setting.
    // It used to default to 0 - Sunday - which is precisely the hard-coded
    // Sunday this test exists to prevent: a wrong answer, silently, for anyone
    // whose week did not start on Sunday. A missing prop is now a failure to
    // pass one, not a guess.
    expect(form).not.toContain("weekStart = 0");
    expect(form).toContain("weekStart: WeekStart;");
  });

  it("accepts an optional effort and unit without demanding one", () => {
    expect(form).toContain('id="habit-duration"');
    expect(form).toContain('id="habit-quantity"');
    expect(form).toContain('id="habit-unit"');
    // Both are optional fields, so neither carries `required`.
    expect(form).not.toContain('id="habit-duration" type="number" required');
  });
});

describe("the check-in list", () => {
  it("mentions planned days only when there are some left", () => {
    // Guarded, so a flexible habit never renders a "0 of 0 days left" task list.
    expect(today).toContain("view.plannedLeftThisWeek > 0");
  });

  it("reassures that any other day counts", () => {
    expect(today).toContain("Any other");
    expect(today).toContain("day counts too");
  });

  it("does not frame remaining days as debt", () => {
    const line = today.slice(today.indexOf("plannedLeftThisWeek > 0"), today.indexOf("plannedLeftThisWeek > 0") + 400);
    expect(line.toLowerCase()).not.toMatch(/due|outstanding|left to do|must|should|owe|behind/);
  });
});

describe("the habit detail", () => {
  it("shows the rhythm next to the goal, keeping the two visibly distinct", () => {
    expect(detail).toContain("Goal {view.targetPerWeek} a week.");
    expect(detail).toContain("describeRhythm(view.rhythm)");
  });

  it("labels the effort as the person's own description, not a grade", () => {
    expect(detail).toContain("You described it as");
    expect(detail).toContain("whatever it is you are counting");
  });
});

describe("the opt-in reminder", () => {
  it("is offered only for a habit that named days, never a flexible one", () => {
    // The toggle is guarded by the rhythm itself, not merely ignored.
    expect(detail).toContain("reminderOfferable(view.rhythm)");
  });

  it("is off by default and asks for nothing on load", () => {
    // Reading is lazy and per-toggle; there is no permission prompt anywhere.
    expect(detail).toContain("readHabitReminder(view.id)");
    expect(detail).not.toMatch(/Notification|permission|requestPermission/);
  });

  it("shows only on a planned day, while undone, after noon, once opted in", () => {
    // Every silence condition is one visible parameter here.
    expect(today).toContain("shouldShowReminder(enabled, view.plannedToday, view.doneToday, hour)");
  });

  it("cancels itself the moment the check-in happens", () => {
    // doneToday is a live input to the check, so the line disappears on the
    // same render the toggle flips — no separate dismissal path to forget.
    expect(today).toContain("view.doneToday, hour");
  });

  it("never speaks in debt language", () => {
    const reminderSource = read("src/lib/reminder.ts");
    expect(reminderSource.toLowerCase()).not.toMatch(/missed|due|late|forgot|don't let|streak at risk/);
    // And it always offers the way out the plan is not a fence.
    expect(reminderSource).toContain("still counts");
  });
});

describe("scheduling copy stays calm", () => {
  it("no component introduced failure or guilt language for this feature", () => {
    for (const source of [form, today, detail]) {
      expect(source.toLowerCase()).not.toMatch(/you (?:failed|missed|must|should|owe)|streak at risk|don't let/);
    }
  });
});
