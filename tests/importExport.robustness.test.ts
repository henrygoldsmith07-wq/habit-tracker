import { describe, expect, it } from "vitest";
import { EXPORT_SCHEMA_VERSION, buildCheckinsCsv, buildExport, exportableRows, parseImportJSON, validateImport } from "../src/lib/exportImport";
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

  it("carries a check-in's amount and note through a JSON backup round-trip", () => {
    // These are display-only, but they are still part of what the person
    // logged. CSV has always carried them; the restore format must too, or a
    // backup silently flattens every annotated check-in to a bare tick.
    const exp = buildExport({
      habits: [habit],
      checkins: [{ ...checkin("c1", "2025-07-01"), value: 3.5, note: "felt easy" }],
      pulseOptIn: false,
    });
    expect(exp.checkins[0]).toMatchObject({ value: 3.5, note: "felt easy" });
    expect(validateImport(exp).ok).toBe(true);

    // Bundles written before these keys existed still import: absence means
    // "leave stored metadata alone", not "clear it".
    const legacy = {
      ...exp,
      checkins: [
        { id: "c1", habit_id: "h1", day: "2025-07-01", completed: true, created_at: "2025-07-01T10:00:00.000Z" },
      ],
    };
    expect(validateImport(legacy).ok).toBe(true);

    const amended = (patch: Record<string, unknown>) =>
      validateImport({ ...exp, checkins: [{ ...exp.checkins[0]!, ...patch }] });
    expect(amended({ value: -1 }).ok).toBe(false);
    expect(amended({ value: "3.5" }).ok).toBe(false);
    expect(amended({ note: "" }).ok).toBe(false);
    expect(amended({ note: "x".repeat(501) }).ok).toBe(false);
    expect(amended({ value: null, note: null }).ok).toBe(true);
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

  it("neutralises spreadsheet formulas in names and notes", () => {
    // The CSV is opened in spreadsheets, which evaluate cells starting with
    // these characters. A habit name or note is text, never a formula.
    const csv = buildCheckinsCsv(
      [{ id: "h1", name: "=1+1" }],
      [{ ...checkin("c1", "2025-07-01"), note: "@SUM(1,2)" }],
    );
    expect(csv).toContain("'=1+1");
    expect(csv).toContain("'@SUM(1,2)");

    const plus = buildCheckinsCsv(
      [{ id: "h1", name: "+cmd|calc" }],
      [checkin("c2", "2025-07-02")],
    );
    expect(plus).toContain("'+cmd|calc");
    const minus = buildCheckinsCsv(
      [{ id: "h1", name: "-2+3" }],
      [checkin("c3", "2025-07-03")],
    );
    expect(minus).toContain("'-2+3");
  });

  it("does not alter ordinary text or the numeric value column", () => {
    const csv = buildCheckinsCsv(
      [{ id: "h1", name: "Read" }],
      [{ ...checkin("c1", "2025-07-01"), value: 20, note: "pages 20" }],
    );
    expect(csv).toBe("habit_name,day,completed,value,note\nRead,2025-07-01,true,20,pages 20\n");
  });
});
