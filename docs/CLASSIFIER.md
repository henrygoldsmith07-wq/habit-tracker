# classifier.dev boundary: optional habit-name categories

Status: implemented (`src/lib/categories.ts`, `src/lib/categoryStore.ts`,
`src/lib/classifyClient.ts`, `src/app/api/classify-habits/route.ts`,
`src/components/CategorySettings.tsx`, enrichment hook in
`src/components/ExportImport.tsx`). Tests: `tests/categories.test.ts`,
`tests/core-no-classifier.test.ts`.

## What classifier.dev is used for

**One thing only:** optional labelling of **habit names** into a fixed
taxonomy for organisation/analytics display:

```
study | exercise | sleep | health | organisation |
social | creative | household | finance | other
```

Labels are display-only chips (`CategoryBadge` in Manage). They are stored
in `localStorage` under `habit-tracker-category-labels-v1` and **never**
read by streaks, weekly targets, adaptive floors, resilience, scoring, or
the export bundle.

## What it is NEVER used for (hard boundary)

- daily check-ins (`toggle` in `src/lib/data.ts`) — no network call added
- streak calculations (`src/lib/streaks.ts`) — no import of categories
- adaptive floors (`src/lib/adaptive.ts`) — derives only from week counts
- habit completion / core tracking (`src/lib/data.ts`, `src/lib/db.ts`)
- resilience (`src/lib/resilience.ts`), scoring, targets
- raw-text telemetry: the outbound body is `{ labels, inputs: names[] }`
  only — no ids, no check-ins, no targets, no export bundles

## Guarantees (each enforced in code and proven by a test)

| Guarantee | Enforcement | Test |
|---|---|---|
| Explicit cloud opt-in, off by default | `readCategoryOptIn()` gates `classifyHabitNames()`; proxy requires `X-Category-Opt-In: 1`; anything but `"1"` is off | `explicit opt-in gate` suite |
| Batch classification for imports | `chunkNames()` caps at 30 names/call; import path classifies all names in batches after a successful import | `chunks batches at MAX_BATCH`, import suffix counts |
| Confidence handling | `mergeCloudResults()` discards `< 0.6` and null confidence; keyword answers survive low-confidence cloud rows | `confidence handling` suite |
| other/unknown fallback | `FALLBACK_CATEGORY = "other"`; out-of-taxonomy and empty names degrade to `other`, never an error | `falls back to other`, `accepts confident…` |
| Safe fallback on any failure | `classifyHabitNames` and the route never throw to callers; `502 classifier unavailable` → local labels | `falls back safely when cloud fails` |
| No raw-text telemetry | `buildClassifyBody()` sends trimmed names only; route schema rejects non-string/empty/oversize inputs and caps batch size | `builds a names-only body` |
| Core works identically without classifier.dev | `streaks/adaptive/resilience/exportImport` import nothing from the classifier stack; categories stored outside the DB/export | `core-no-classifier.test.ts` (4 tests) |
| Revoke deletes labels | `writeCategoryOptIn(false)` removes the labels key; both keys are in `LOCAL_KEYS` so sign-out wipes them | `revoking opt-in deletes stored labels`, mirror footprint |

## Data flow

```
habit name typed / imported
  ├─ localCategories() → keyword / other          (always, on-device)
  └─ IF opted in AND name has no keyword answer:
       POST /api/classify-habits { inputs: names[] }
         └─ proxy validates (auth + opt-in header + 1–30 names)
            └─ classifier.dev { labels, inputs } → { results }
               └─ mergeCloudResults (floor 0.6, taxonomy check)
                  └─ CategoryBadge chip (display only)
```

Keyword-confident names are never sent anywhere. The cloud only sees
names the local guess could not place.

## Configuration

| Env var | Effect |
|---|---|
| `CLASSIFIER_API_URL` | Override upstream (default `https://classifier.dev/v1/classify`). No key needed for free tier. |
| `CLASSIFIER_API_KEY` | Optional Pro bearer token. Never a user credential. |
| `CLASSIFIER_TIER` | `fast` (default) or `smart`. |
| `CLASSIFIER_TIMEOUT_MS` | Per-request deadline, default `3000`. |

No env var is required: with nothing set the cloud path is armed but
dormant until the user flips the toggle — and even then only `other`-bound
names are sent.

## Accepted limitations

- Keyword fallback is English-substring based and conservative; anything it
  cannot place is `other` rather than a guess.
- Cloud labels are advisory and cached by exact lower-cased name; a rename
  re-classifies from scratch.
- `smart` tier re-asks unsure items; neither tier guarantees identical
  answers across calls — which is exactly why labels never feed scoring.
