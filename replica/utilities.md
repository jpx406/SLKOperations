# Utilities: Toolstring Creator · Well Data · Run Predictor

Adds a **Utilities** group to SLK Operations (menu key `utilities`). It replicates NOV Elmar SmartOffice **RunPredictor**
(MAN‑1039180/L ch. 8) inside the hub and gives the job editor two shared libraries it was missing: a tool‑string library and
well survey data. Sources: the SmartOffice manual, 11 screenshots of RunPredictor, the sample report `LOC1_WELL1` and the
`.rpr` file it produced. Updated: 2026‑11‑29.

Decisions:
- **One data source per thing.** The tool string comes from the **Toolstring Creator**, the well from **Well Data**, the wire
  from **WIREGUARD** (`wg_wires`) plus a small local `wire_specs` table for what WIREGUARD does not carry. Run Predictor stores
  no copies of its own, only a snapshot of what it calculated with.
- **The job's `ToolstringBuilder` and the Toolstring Creator share one row shape** (`jobs.toolstring` ≡ `toolstrings.items`),
  so a saved string drops onto a job and a job's string can be saved back as a library string.
- **Units:** tables and screens in the hub's units (ft, lb, in, pcf), with a metric toggle on the Run Predictor screen as in
  SmartOffice. The engine is metric internally; `adapters.ts` converts.
- **Engine ships first, validated:** `run-predictor/src/` is the TypeScript port, with a golden test against SmartOffice's own
  `.rpr` (surface exact, ≤ 3 % to TD). The working prototype is `run-predictor/prototype.html`.

Files in this folder:

| file | content |
| --- | --- |
| [`run-predictor/src/engine.ts`](run-predictor/src/engine.ts) | soft‑string tension, stretch, cable‑head tension, tractor pull, limits, special calc, warnings |
| [`run-predictor/src/adapters.ts`](run-predictor/src/adapters.ts) | hub rows → engine input: `toolsFromHubToolstring`, `wireFromHub`, `wellFromHub`, `wellFromJob`, `operationInputsFromJob` |
| [`run-predictor/src/rpr.ts`](run-predictor/src/rpr.ts) | SmartMonitor `.rpr` writer/reader |
| [`run-predictor/src/units.ts`](run-predictor/src/units.ts) | conversions, solid‑wire defaults |
| [`run-predictor/src/engine.test.ts`](run-predictor/src/engine.test.ts) | vitest golden test (`npx vitest run`), fixture `fixtures/LOC1_WELL1.rpr` |
| [`run-predictor/prototype.html`](run-predictor/prototype.html) | single‑file prototype of the whole screen, same engine (JavaScript) |
| [`migrations/0003_utilities.sql`](migrations/0003_utilities.sql) | 5 tables, 1 trigger, permissions, seed; tests in `migrations/test_utilities.py` |

Target paths in the app: `src/shared/runPredictor/` for the engine (shared by Worker and browser, like `src/shared/metrics`),
`src/client/features/utilities/` for the screens.

## What was established about SmartOffice (so the replica matches it)

| item | finding | where used |
| --- | --- | --- |
| tension model | soft‑string from tool to surface, 1 m steps: `N = |w·sinθ·Δs ± T·DLS|`, `ΔT = w·cosθ·Δs ± μ·N` (− RIH, + POOH); tools as rigid elements with buoyancy; surface `T − WHP_force ± SBF` | `engine.ts traverse()` |
| validation | `LOC1_WELL1.rpr` = Deploymentbar 18 kg on Slammer 7/32", gas, μ 0.20, WHP 23.8 kgf, SBF 20 kgf: surface −25.8/+14.2 exact; 2.6 % worst point at TD | `engine.test.ts` |
| depth axis | the depth‑counter reading = wire in hole; stretch is non‑zero at 15 m with a 20 m string | `traverse()` head = D |
| TVD column | tangential method (cos of the lower station), not minimum curvature: 704.15 m at 740 m MD | `surveyFn()` |
| DLS column | labelled deg/30 m, computed per **100 ft** (30.48 m): 116.84 at 3349 m | `surveyFn()` |
| stretch | `Σ T[N]·Δs·k/(1000·5000)`, k in m/1000 m/5000 N: 0.029/0.032 m at 15 m | `traverse()` |
| limits | μ·(1 ∓ %) and ρ·(1 ∓ %) re‑runs → low/high bands, also written to the `.rpr` | `calculate({limits})` |
| `.rpr` | 128‑byte header (`'rpr'`, unix time @8, 100 @12, record size 28 @20, count @24) + int32 records: depth mm, RIH g, POOH g, RIH low/high, POOH low/high | `rpr.ts` |
| not modelled v1 | fluid/gas flow drag on the tool; friction per casing section (one μ per item for now); `.rpf` project files (proprietary, not needed: projects live in D1) | documented in the UI |

## Screens (continue the S‑numbering from recon.md)

| # | screen | route | what it does |
| --- | --- | --- | --- |
| S47 | Utilities home | `/utilities` | three cards; recent predictions per country |
| S48 | Toolstring Creator | `/utilities/toolstrings[/:id]` | left: component library (filter by category, add/edit component, link to hardware inventory item); middle: ordered string with ↑↓/remove, per‑row OD/ID/length/weight/rollers/knuckle; right: schematic (SVG, scaled OD and length, colours) + totals (length, weight, max OD). Save as named string per country; **Use on job…** copies the rows into `jobs.toolstring`; **Predict run** opens S50 with this string |
| S49 | Well Data | `/utilities/wells[/:id]` | tabs **Survey** (grid MD/Inc/Azi with computed TVD and DLS, max DLS and its depth, Top/Bottom depth reference, import CSV/TXT/LAS with a depth‑unit selector, paste), **Geometry (static)** (casing/tubing/components with top, length, ID), **Geometry (dynamic)** (fluid/gas sections with density pcf), **Path** (vertical section + plan view). One record per (country, well name) |
| S50 | Run Predictor | `/utilities/run-predictor[/:predictionId]` | the SmartOffice screen: chart tabs Tension · Cable Head Tension · Stretch · Tractor Pull · Well Path; right rail Operation Inputs · Well (picker from S49) · Wire (picker from `wg_wires`, shows the spec assumptions) · Tool String (picker from S48 or "from job …") · Friction; Calculate / Limits / Special Calc; Chart Data / Create RPR / Report; OverPull toggle; overlay a `.rpr`; metric/imperial |
| S05 ⟲ | Job › Preparation | existing | adds **Pick from library** on the ToolstringBuilder and a **Predict run** button that opens S50 pre‑filled with the job's string, planned wire (`jobs.wire_serial_number`), well (matched by name, else `wellFromJob`) and SIWHP → WHP force. The returned prediction is linked to the job and its max POOH shows on the wire panel next to the tension limit |

Flow **F16 Predict a run:** open job → Preparation → Predict run → S50 pre‑filled → Calculate → Limits → (Special Calc) →
Save prediction (snapshot, linked to the job) → Create RPR (R2, downloadable for the SmartMonitor USB stick) → Report (PDF,
hub pipeline) → back on the job the wire panel shows "predicted POOH 812 lb · 61 % of working limit".

## Tables (migration 0003)

| table | purpose | key rules |
| --- | --- | --- |
| `toolstring_components` | component library per country | unique (country, name); category list; OD > 0; optional `inventory_item_id` |
| `toolstrings` | saved strings; `items` JSON in the `ToolstringBuilder` row shape | unique (country, name); totals recomputed by the Worker |
| `wells` | survey / geometry / sections JSON per (country, well name) | name `COLLATE NOCASE`; `td_ft`, `max_inclination_deg`, `max_dls` recomputed by the Worker |
| `wire_specs` | weight, stretch, working‑limit % per (grade, size) | WIREGUARD's `rated_mbl_lb` wins over `mbl_lb`; default working limit 50 % MBL |
| `run_predictions` | inputs + results snapshot, links to job/well/string/wire, R2 keys | `inputs`, `results`, `warnings` immutable (trigger); FKs `ON DELETE SET NULL` so history survives |
| `role_permissions` | menu key `utilities` | view: every role that can view jobs; edit: ops/maintenance managers, SDM, deputy SDM, SQM, supervisors, operators; delete: operations manager |

## API (Hono, `/api/utilities/*`, all under WRITE_RULES → `utilities:edit` / `utilities:delete`)

| method path | does |
| --- | --- |
| GET/POST/PUT/DELETE `/api/utilities/components[/:id]` | component library (country‑scoped) |
| GET/POST/PUT/DELETE `/api/utilities/toolstrings[/:id]` | saved strings; the Worker recomputes totals from `items` |
| POST `/api/utilities/toolstrings/:id/apply/:jobId` | copies `items` to `jobs.toolstring` and updates `max_tool_od_in`, `toolstring_length_ft`, `stem_weight_lb` (same patch path as the job editor, so FIELD_POLICY and audit apply) |
| GET/POST/PUT/DELETE `/api/utilities/wells[/:id]` · POST `/api/utilities/wells/import` | wells; import parses CSV/TXT/LAS (MD/Inc/Azi columns, unit selector) |
| GET `/api/utilities/wells/match?country=&name=` | the well for a job, or 404 so the client falls back to `wellFromJob` |
| GET/PUT `/api/utilities/wire-specs[/:id]` | specs; GET `/api/utilities/wires/:serial/for-predictor` returns `wireFromHub(wg_wire, spec)` with its assumptions |
| POST `/api/utilities/predictions` | body = engine input (metric) + ids; the **Worker runs `calculate()` server‑side** (≈ 0.3 s for 160 points, fine on Workers Paid) so the stored result is authoritative; returns the row |
| GET `/api/utilities/predictions?job=&well=` · GET `/:id` | history |
| POST `/api/utilities/predictions/:id/rpr` · `/report` | generates the `.rpr` (Worker, `rpr.ts`) / stores the browser‑rendered PDF in R2, fills `rpr_key` / `report_key` |

The browser runs the same engine for live recalculation while the user edits (no round trip per slider); **Save** sends the
inputs and the Worker recalculates for the record. One shared module, two runtimes, as with `src/shared/metrics`.

## Components (add to design/components.md)

```
ToolstringCreator   S48 — library pane (CategoryFilter, ComponentRow, "Add component" dialog), StringPane (reuses ToolstringBuilder rows
                    + per-row rollers/knuckle), ToolstringSchematic (SVG; OD to scale, colours, hover = name/OD/length/weight), TotalsBar
SurveyGrid          S49 — editable MD/Inc/Azi grid with computed TVD/DLS columns, row select, Add/Delete, Import/Paste, max DLS badge
WellGeometryTables  S49 — static (casing/tubing/component) and dynamic (fluid/gas) tables with inline edit
WellPathView        S49/S50 — vertical section + plan view (SVG), casing bands, DLS hotspots > 3°/100 ft
RunPredictorChart   S50 — depth on Y (0 at top), tension/stretch on X, series RIH/POOH, vertical limit lines (max tension, breaking
                    load, weak point low/high), limits band, OverPull marker, reference overlay (.rpr) dashed; Recharts with reversed
                    YAxis or the prototype's canvas renderer (print-quality, no dependency)
InputRail           S50 — five groups with "…" buttons opening dialogs (Operation Inputs, Well picker, Wire picker, Tool String picker,
                    Friction table), then KPI tiles (max POOH, % of working limit, RIH/POOH at TD, min RIH cable head, compression depth,
                    stretch at TD) and the warnings list
PickerDialogs       S50 — WellPicker (S49 records for the country, "from job"), WirePicker (wg_wires on the job's unit first, shows
                    MBL, working limit and spec assumptions), ToolstringPicker (S48 strings, "from job", "Deploymentbar only" for calibration)
SpecialCalcDialog   S50 — weak point window (min/max/recommended, Apply to operation inputs), minimal tool weight with margin
ChartDataDialog     S50 — table per tab, Copy TSV, Export .txt
BuildReportDialog   S50 — print-item checklist (SmartOffice's 15 items), preview, PDF via the hub pipeline
```

States follow the hub: empty ("Pick a well, a wire and a tool string"), calculating, filled, warning (amber: > 85 % of working
limit), danger (red: > 100 %, compression, OD ≥ restriction), read‑only (a saved prediction).

## Build order (fits milestone 3 "should‑haves" in architecture.md)

| step | work | done when |
| --- | --- | --- |
| U1 | copy `run-predictor/src` to `src/shared/runPredictor`, add the golden test to the Vitest run | `npx vitest run` green in CI |
| U2 | migration 0003 applied locally and remote; Drizzle schema for the 5 tables; `utilities` in `WRITE_RULES` and the menu | `test_utilities.py` + `wrangler d1 migrations apply` |
| U3 | S48 Toolstring Creator + "Pick from library" on S05 | a saved string lands on a job and updates max OD / length / stem weight |
| U4 | S49 Well Data with import | LOC1_WELL1 CSV imports, TVD/DLS match the SmartOffice table |
| U5 | S50 Run Predictor (port of the prototype onto hub components) + save/history + `.rpr` + report | prototype parity checklist below |
| U6 | "Predict run" on S05, max POOH on the wire panel, prediction listed on the job | F16 end to end |
| U7 | field validation: 5–10 real jobs against SmartOffice; tune default μ per fluid; decide on the flow‑drag term | sign‑off |

Parity checklist for U5: 4 chart tabs + well path · 5 input dialogs · Calculate / Limits / Special Calc · Chart Data with
export · Create RPR · Report builder · OverPull · `.rpr` overlay · metric/imperial · KPIs and warnings.

## Open points

- Working limit default is **50 % of MBL** when `wire_specs` has no row. Confirm NESR's figure per wire grade (SmartOffice's
  examples use 50–60 %).
- The seeded `wire_specs` weights/stretch are computed from the steel area; replace with supplier sheets before release.
- Should `toolstring_components` link to `inventory_items` (hardware) by id so stock and library stay one list? The column is
  there, the sync rule is not decided.
- Friction per casing section (SmartOffice) vs one μ per item (v1): add a `mu_by_section` JSON to `run_predictions.inputs`
  later without a schema change.
