# Task brief — integrate the Utilities group (Toolstring Creator · Well Data · Run Predictor) into SLK Operations

You are working in the SLK Operations hub codebase (Cloudflare Worker `slkops`, Hono API, React 19 + Vite SPA, D1 `slkops-db`,
Drizzle, Tailwind v4 + `replica/design/tokens.css`, Radix/shadcn, Recharts, TanStack Query, Vitest + Playwright). Everything
you need is in this package / on branch `feature/utilities-run-predictor` of `jpx406/SLKOperations`:

| file | what it is | what to do with it |
| --- | --- | --- |
| `replica/utilities.md` | the design: screens S47–S50, flow F16, routes, components, build order U1–U7 | follow it; it is the spec |
| `replica/migrations/0003_utilities.sql` | D1 migration: 5 tables, 1 trigger, `utilities` permissions, seed | apply as‑is, do not edit (write 0004 for changes) |
| `replica/migrations/test_utilities.py` | schema behaviour tests (19) | must pass with `test_schema.py` |
| `replica/run-predictor/src/*.ts` | the calculation engine, adapters, `.rpr` codec, units | copy to `src/shared/runPredictor/`, do not change the physics |
| `replica/run-predictor/src/engine.test.ts` + `fixtures/LOC1_WELL1.rpr` | golden test against SmartOffice's own output | keep in the CI run, must stay green |
| `replica/run-predictor/prototype.html` | the finished screen as one HTML file (same engine in JS) | the UI reference: dialogs, KPIs, chart layout, report items |

Work through the steps below **in order**, commit after each, and stop and report if a step's "done when" cannot be met.
Do not redesign the physics or the file formats; if a number looks wrong, compare with the prototype first (open it in a
browser, press Calculate, then Limits).

## Step 1 — engine into the app (U1)

1. `mkdir -p src/shared/runPredictor` and copy `replica/run-predictor/src/*.ts` there; move `fixtures/LOC1_WELL1.rpr` to
   `src/shared/runPredictor/fixtures/`. Keep the file names.
2. The test reads the fixture relative to its own file; adjust only the path if your Vitest root differs.
3. Export the module from wherever `src/shared/metrics` is exported.

Done when: `npx tsc --noEmit` clean and `npx vitest run src/shared/runPredictor` passes 9/9.

## Step 2 — database and permissions (U2)

1. Copy `replica/migrations/0003_utilities.sql` to the app's `migrations/` folder (same numbering scheme as 0001/0002).
2. `npx wrangler d1 migrations apply slkops-db --local`, then `python replica/migrations/test_utilities.py`.
3. Add Drizzle schema for `toolstring_components`, `toolstrings`, `wells`, `wire_specs`, `run_predictions` mirroring the SQL
   (the SQL stays the source of truth).
4. Add menu key `utilities` to the menu config and to `WRITE_RULES` for every write route in Step 3 (`utilities:edit`,
   `utilities:delete`; `apply/:jobId` uses `jobs:edit`). The unit test that asserts every write route is covered must still pass.

Done when: local D1 has the tables, `test_utilities.py` 19/19, `test_schema.py` 30/30, WRITE_RULES test green.

## Step 3 — API routes (U2)

Implement `/api/utilities/*` exactly as the table in `replica/utilities.md` § API. Rules:

- Country scoping on every query, as everywhere else in the app.
- `toolstrings` save: recompute `total_length_ft`, `total_weight_lb`, `max_od_in` from `items` on the server.
- `wells` save/import: recompute `td_ft`, `max_inclination_deg`, `max_dls` using `surveyFn()` from the shared engine
  (DLS is per 100 ft — that is what SmartOffice shows as deg/30 m; keep it).
- `GET /api/utilities/wires/:serial/for-predictor`: `wg_wires` row + matching `wire_specs` (grade `COLLATE NOCASE`,
  `size_in` = `parseWireSize(wire_size)`) → `wireFromHub()`; return the wire **and** its `assumptions[]`.
- `POST /api/utilities/predictions`: validate the body against `RunPredictorInput`, run `calculate(input, {limits:true})`,
  `warnings()`, store `inputs`/`results`/`warnings` JSON, `max_pooh_lb` (= maxPooh / 0.45359237), `max_pooh_pct`,
  `compression_ft`, `engine_version` (`'0.9.1'`), links. Return the row. ~0.3 s CPU for 160 points is fine on Workers Paid.
- `POST /api/utilities/predictions/:id/rpr`: `writeRpr(results)` → R2 key `predictions/<id>/<loc>_<well>.rpr`, set `rpr_key`.
- `POST /api/utilities/predictions/:id/report`: receives the browser‑rendered PDF (same pattern as other exports), stores to R2,
  sets `report_key`.
- Every write lands in `audit_log`.

Done when: Vitest workers‑pool tests cover create/read for each table, one prediction round trip, and a 403 for a viewer role.

## Step 4 — screens (U3, U4, U5)

Build under `src/client/features/utilities/` with the hub's components and tokens. The prototype is the reference for layout and
behaviour; `replica/utilities.md` § Components lists the pieces.

- **S47 Utilities home** `/utilities`: three cards + recent predictions.
- **S48 Toolstring Creator** `/utilities/toolstrings[/:id]`: library pane · string pane (reuse `ToolstringBuilder` rows, add
  rollers %, knuckle) · SVG schematic · totals · Save · **Use on job…** (calls `apply/:jobId`) · **Predict run**.
- **S49 Well Data** `/utilities/wells[/:id]`: Survey grid (MD/Inc/Azi editable, TVD/DLS computed client‑side with `surveyFn`,
  max DLS badge, Top/Bottom reference, Import CSV/TXT/LAS with depth‑unit selector, paste) · Geometry (static) · Geometry
  (dynamic) · Path view.
- **S50 Run Predictor** `/utilities/run-predictor[/:predictionId]`: port `prototype.html` — chart tabs (Tension, Cable Head
  Tension, Stretch, Tractor Pull, Well Path), right rail with the five "…" dialogs, Calculate / Limits / Special Calc, Chart
  Data (copy TSV, export .txt), Create RPR, Report (the 15 print items), OverPull toggle, `.rpr` overlay (file input →
  `readRpr`), metric/imperial switch, KPI tiles and warnings. Live recalculation runs the shared engine in the browser; **Save
  prediction** posts the inputs and shows the server result.
  Chart: depth on Y with 0 at the top, RIH red, POOH blue, Max. Tens. purple, Br. Load green, weak point amber dashed, limits
  band light amber, reference overlay dashed. Recharts with a reversed YAxis is fine; the canvas renderer in the prototype is
  acceptable if Recharts fights the layout.

Done when: the parity checklist at the end of `utilities.md` § Build order is met, and with the seed well `LOC1_WELL1`
(import the survey from the prototype's `SEED.well.survey`, Slammer wire values, "Deploymentbar only" string, WHP 23.8 kgf,
SBF 20 kgf) the screen shows RIH −25.8 / POOH 14.2 kgf at surface and POOH ≈ 646 kgf at 3540 m.

## Step 5 — job integration (U6)

- S05 Preparation › ToolstringBuilder: **Pick from library** (opens the S48 picker, copies rows), **Save to library**.
- S05: **Predict run** button → S50 pre‑filled with the job's string, `jobs.wire_serial_number`, the well matched by
  `GET /api/utilities/wells/match?country=&name=` (fallback `wellFromJob(job)`), and `operationInputsFromJob(job, wire)`.
- Wire panel on the job: show the latest prediction's `max_pooh_lb` and `max_pooh_pct` next to the tension limit; amber > 85 %,
  red > 100 %.
- Job page lists its predictions (date, max POOH, compression, links to `.rpr` / report).

Done when: Playwright flow F16 passes: open job → Predict run → Calculate → Save → back on job the wire panel shows the figure.

## Step 6 — release

1. Bump the build stamp and the service‑worker cache version.
2. `npx wrangler d1 migrations apply slkops-db --remote` **before** deploying the Worker.
3. `npm run build && npx wrangler deploy`.
4. Smoke test on `https://slkops.nesrapp.com` with an ops‑manager account: Utilities visible, S48 save, S49 import, S50
   Calculate → Limits → Create RPR downloads a file that `readRpr` parses; a viewer account sees Utilities read‑only.
5. Commit, push, and report: routes added, tables applied, test counts, anything from the "Open points" in `utilities.md`
   you had to decide (working‑limit % default, wire_specs values).

## Guard rails

- Do not change `engine.ts` physics, `rpr.ts` byte layout or the golden test tolerances. If a real job disagrees with
  SmartOffice by more than 3 %, record it as a finding; do not tune to one job.
- Units: tables and screens in ft / lb / in / pcf, engine metric; all conversion through `units.ts` and `adapters.ts`.
- Working‑limit default is 50 % of MBL when `wire_specs` has no row — surface the assumption in the wire picker, never hide it.
- Migration 0003 is applied as shipped; schema changes go in 0004.
