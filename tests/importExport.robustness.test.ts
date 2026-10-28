import { describe, expect, it } from "vitest";
import {
  EXPORT_SCHEMA_VERSION,
  buildCheckinsCsv,
  buildExport,
  exportableRows,
  findDuplicateCheckin,
  parseImportJSON,
  validateImport,
} from "../src/lib/exportImport";
import type { DbCheckin, DbHabit } from "../src/lib/types";

const habit: DbHabit = {
  id: "h1",
  user_id: "u1",
  name: "Read",
  target_per_week: 3,
  colour: "#6366f1",
  sort_order: 0,
  archived: false,
  created_at: "2025-07-01T00:00:00.000Z",
};
const checkin = (id: string, day: string): DbCheckin => ({
  id,
  habit_id: "h1",
  day,
  completed: true,
  created_at: `${day}T10:00:00.000Z`,
});

describe("import/export robustness", () => {
  it("writes the declared schema version and accepts exactly that", () => {
    const exp = buildExport({ habits: [habit], checkins: [], pulseOptIn: false });
    expect(exp.version).toBe(EXPORT_SCHEMA_VERSION);
    expect(validateImport(exp).ok).toBe(true);
    expect(validateImport({ ...exp, version: EXPORT_SCHEMA_VERSION + 1 }).ok).toBe(false);
  });

  // The person's own words are the point of the column: they must survive a
  // backup round-trip, and a bundle that predates the column must still import
  // as "no reason" rather than being rejected or growing a NULL.
  it("carries the reason through an export and accepts a bundle without one", () => {
    const withWhy = buildExport({ habits: [{ ...habit, why: "so I finish the books I keep buying" }], checkins: [], pulseOptIn: false });
    expect(withWhy.habits[0]!.why).toBe("so I finish the books I keep buying");
    expect(validateImport(withWhy).ok).toBe(true);

    const legacy = buildExport({ habits: [{ ...habit, why: undefined }], checkins: [], pulseOptIn: false });
    expect(legacy.habits[0]!.why).toBe("");
    expect(validateImport(legacy).ok).toBe(true);

    // An oversized reason is capped by the export sanitiser, so a bundle it
    // produces is always valid — the same rule `name` and `colour` follow. The
    // validator itself still rejects a hand-built oversized bundle, so no path
    // can import data the column would refuse.
    const tooLong = buildExport({ habits: [{ ...habit, why: "x".repeat(500) }], checkins: [], pulseOptIn: false });
    expect(tooLong.habits[0]!.why).toBe("x".repeat(200));
    expect(validateImport(tooLong).ok).toBe(true);
    expect(validateImport({ ...tooLong, habits: [{ ...tooLong.habits[0]!, why: "x".repeat(201) }] }).ok).toBe(false);
  });

  it("carries no account identifier, so the bundle stays portable", () => {
    // The export is documented as portable across accounts and devices, and the
    // caller omits the top-level userId to that end. The per-habit user_id has
    // to go too: nothing on the import path reads it (ownership is reassigned
    // to the importing account), so it was pure leakage of an internal id into
    // a file the user is invited to keep and share.
    const exp = buildExport({
      habits: [{ ...habit, user_id: "SECRET-ACCOUNT-ID" }],
      checkins: [checkin("c1", "2025-07-01")],
      pulseOptIn: false,
      userId: "SECRET-ACCOUNT-ID",
    });

    expect(exp.userId).toBeUndefined();
    expect(JSON.stringify(exp)).not.toContain("SECRET-ACCOUNT-ID");
    for (const h of exp.habits) expect(h.user_id).toBe("");
    // Still a valid bundle, and the habit id that makes restore merge rather
    // than duplicate is preserved.
    expect(validateImport(exp).ok).toBe(true);
    expect(exp.habits[0]?.id).toBe("h1");
  });

  it("accepts a name at the 80-char limit and rejects one beyond", () => {
    const edge = { ...habit, name: "x".repeat(80) };
    expect(validateImport({ version: 1, exportedAt: new Date().toISOString(), habits: [edge], checkins: [], settings: { pulseOptIn: false } }).ok).toBe(true);
    const over = { ...habit, name: "x".repeat(81) };
    expect(validateImport({ version: 1, exportedAt: new Date().toISOString(), habits: [over], checkins: [], settings: { pulseOptIn: false } }).ok).toBe(false);
  });

  it("rejects targets outside 1-7", () => {
    for (const bad of [0, 8, -1]) {
      const exp = { version: 1, exportedAt: new Date().toISOString(), habits: [{ ...habit, target_per_week: bad }], checkins: [], settings: { pulseOptIn: false } };
      expect(validateImport(exp).ok).toBe(false);
    }
  });

  it("rejects impossible calendar days (Feb 30) even though they look formatted", () => {
    const exp = buildExport({ habits: [habit], checkins: [checkin("c1", "2025-02-30")], pulseOptIn: false });
    const result = validateImport(exp);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("day");
  });

  it("round-trips unicode names and many check-ins without loss", () => {
    const unicode = { ...habit, name: "Lecture de romans 📚 — 20 min" };
    const days = Array.from({ length: 120 }, (_, i) => {
      const d = new Date(Date.UTC(2025, 0, 1 + i));
      return d.toISOString().slice(0, 10);
    });
    const rows = days.map((day, i) => checkin(`c${i}`, day));
    const json = JSON.stringify(buildExport({ habits: [unicode], checkins: rows, pulseOptIn: true }));
    const parsed = parseImportJSON(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.habits[0].name).toBe("Lecture de romans 📚 — 20 min");
      expect(parsed.data.checkins).toHaveLength(120);
    }
  });

  it("keeps rejecting duplicate habit-day pairs after sanitisation", () => {
    const raw = JSON.stringify(buildExport({ habits: [habit], checkins: [checkin("c1", "2025-07-04")], pulseOptIn: false }));
    const parsed = JSON.parse(raw) as { checkins: unknown[] };
    parsed.checkins.push(checkin("c2", "2025-07-04"));
    expect(validateImport(parsed).ok).toBe(false);
  });
});

describe("placeholder safety at the export/import boundary", () => {
  it("exportableRows drops offline placeholders and their orphaned checkins", () => {
    const temp = { ...habit, id: "temp-123" };
    const real = { ...habit, id: "h-real", name: "Real" };
    const rows: DbCheckin[] = [
      { ...checkin("c1", "2025-07-04"), habit_id: "temp-123" },
      { ...checkin("c2", "2025-07-05"), habit_id: "h-real" },
    ];
    const clean = exportableRows([temp, real], rows);
    expect(clean.habits.map((h) => h.id)).toEqual(["h-real"]);
    expect(clean.checkins.map((c) => c.id)).toEqual(["c2"]);
  });

  it("refuses to import a placeholder id as a real fact", () => {
    const exp = buildExport({ habits: [{ ...habit, id: "temp-9" }], checkins: [], pulseOptIn: false });
    const result = validateImport(exp);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("placeholder");
  });
});

describe("import check-in identity", () => {
  it("rejects a second row for the same habit and day", () => {
    const duplicate = findDuplicateCheckin([
      { habit_id: "h1", day: "2025-07-04" },
      { habit_id: "h1", day: "2025-07-04" },
    ]);
    expect(duplicate).toBe("h1:2025-07-04");
  });

  it("allows the same day for different habits", () => {
    expect(
      findDuplicateCheckin([
        { habit_id: "h1", day: "2025-07-04" },
        { habit_id: "h2", day: "2025-07-04" },
      ]),
    ).toBeNull();
  });
});

describe("schema backward compatibility (golden v1 fixture)", () => {
  // A bundle exactly as the first release produced it. If this ever stops
  // importing, old backups have silently become unreadable.
  const GOLDEN_V1 = `{
    "version": 1,
    "exportedAt": "2025-07-01T08:00:00.000Z",
    "userId": "u1",
    "habits": [
      { "id": "h1", "user_id": "u1", "name": "Morning pages", "target_per_week": 5, "colour": "#6366f1", "sort_order": 0, "archived": false, "created_at": "2025-06-15T07:30:00.000Z" }
    ],
    "checkins": [
      { "id": "c1", "habit_id": "h1", "day": "2025-06-16", "completed": true, "created_at": "2025-06-16T08:05:00.000Z" },
      { "id": "c2", "habit_id": "h1", "day": "2025-06-17", "completed": true, "created_at": "2025-06-17T08:01:00.000Z" }
    ],
    "settings": { "pulseOptIn": false }
  }`;

  // The optional columns ride on a check-in exactly as `why` rides on a habit:
  // the CSV export carries them, so the JSON restore format must not be the
  // lossier of the two. Absent stays absent — an export of a plain ✓ must not
  // grow keys that would clear a note another path stored.
  it("carries a check-in's amount and note through the JSON export", () => {
    const exp = buildExport({
      habits: [habit],
      checkins: [
        { ...checkin("c1", "2025-07-01"), value: 20, note: "twenty pages" },
        { ...checkin("c2", "2025-07-02"), value: null, note: null },
        checkin("c3", "2025-07-03"),
      ],
      pulseOptIn: false,
    });
    expect(exp.checkins[0]).toMatchObject({ value: 20, note: "twenty pages" });
    // Nothing real to restore: the keys are simply absent, not nulled.
    expect("value" in exp.checkins[1]!).toBe(false);
    expect("note" in exp.checkins[1]!).toBe(false);
    expect("value" in exp.checkins[2]!).toBe(false);
    // A well-formed bundle with them still validates, and hostile values are
    // dropped rather than exported.
    expect(validateImport(exp).ok).toBe(true);
    const hostile = buildExport({
      habits: [habit],
      checkins: [{ ...checkin("c4", "2025-07-04"), value: -5, note: "   x   " }],
      pulseOptIn: false,
    });
    expect(hostile.checkins[0]!.value).toBeUndefined();
    expect(hostile.checkins[0]!.note).toBe("x");
  });

  it("accepts an amount and note on an imported check-in and rejects malformed ones", () => {
    const good = {
      ...checkin("c1", "2025-07-01"),
      value: 20,
      note: "twenty pages",
    };
    expect(validateImport({ version: 1, exportedAt: "2025-07-05T00:00:00.000Z", habits: [habit], checkins: [good], settings: { pulseOptIn: false } }).ok).toBe(true);
    const base = { version: 1, exportedAt: "2025-07-05T00:00:00.000Z", habits: [habit], settings: { pulseOptIn: false } };
    expect(validateImport({ ...base, checkins: [{ ...checkin("c2", "2025-07-02"), value: -5 }] }).ok).toBe(false);
    expect(validateImport({ ...base, checkins: [{ ...checkin("c3", "2025-07-03"), note: "   " }] }).ok).toBe(false);
    expect(validateImport({ ...base, checkins: [{ ...checkin("c4", "2025-07-04"), note: "x".repeat(501) }] }).ok).toBe(false);
  });

  it("a first-release backup still imports, byte for byte unchanged", () => {
    const parsed = parseImportJSON(GOLDEN_V1);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.habits[0].name).toBe("Morning pages");
      expect(parsed.data.checkins).toHaveLength(2);
      expect(parsed.data.settings.pulseOptIn).toBe(false);
    }
  });
});

describe("CSV check-in export (analysis format)", () => {
  const habits = [
    { id: "h1", name: "Read" },
    { id: "h2", name: "Run, morning" },
  ];

  it("writes one row per check-in in habit order then day", () => {
    const csv = buildCheckinsCsv(habits, [
      checkin("c2", "2025-07-02"),
      { ...checkin("c1", "2025-07-01"), habit_id: "h1", value: 20, note: "pages" },
      { ...checkin("c3", "2025-07-01"), habit_id: "h2" },
    ]);
    expect(csv).toBe(
      "habit_name,day,completed,value,note\n" +
        "Read,2025-07-01,true,20,pages\n" +
        "Read,2025-07-02,true,,\n" +
        '"Run, morning",2025-07-01,true,,\n',
    );
  });

  it("quotes notes containing commas, quotes, or newlines", () => {
    const csv = buildCheckinsCsv(habits, [
      { ...checkin("c1", "2025-07-01"), note: 'ran 5k, felt "great"\nreally' },
    ]);
    expect(csv).toBe(
      'habit_name,day,completed,value,note\nRead,2025-07-01,true,,"ran 5k, felt ""great""\nreally"\n',
    );
  });

  it("emits an empty string for absent amounts and unknown habit names", () => {
    const csv = buildCheckinsCsv(habits, [{ ...checkin("c9", "2025-07-03"), habit_id: "gone" }]);
    expect(csv).toBe("habit_name,day,completed,value,note\n,2025-07-03,true,,\n");
  });
});
