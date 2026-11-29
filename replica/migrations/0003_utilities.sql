-- SLK Operations D1 migration 0003 - Utilities: Toolstring Creator, Well Data, Run Predictor
-- Apply: npx wrangler d1 execute slkops-db --remote --file=migrations/0003_utilities.sql
-- Same D1 rules as 0001: no semicolons inside comments, no window functions, ids are TEXT uuid hex,
-- times are ISO-8601 UTC TEXT, booleans are INTEGER 0 or 1, JSON columns carry json_valid checks.
-- Authorisation is enforced in the Worker through WRITE_RULES with the menu key 'utilities'.
-- Units in these tables follow the rest of the hub: ft, lb, inch, pcf. The Run Predictor engine converts to metric.

PRAGMA foreign_keys = ON;

-- ===========================================================================
-- Toolstring Creator: component library and saved strings
-- The job's ToolstringBuilder (jobs.toolstring) uses the same row shape, so a saved string can be copied onto a job
-- and a job's string can be saved back to the library.
-- ===========================================================================

CREATE TABLE toolstring_components (
  id          TEXT PRIMARY KEY,
  country     TEXT NOT NULL,
  name        TEXT NOT NULL,                              -- 'Stem 1.5in x 5ft', 'Spang jar 1.5in'
  category    TEXT NOT NULL DEFAULT 'other' CHECK (category IN (
                'rope_socket','stem','knuckle_joint','spang_jar','hydraulic_jar','tubular_jar','accelerator',
                'running_tool','pulling_tool','gauge_cutter','bailer','lib','gauge_carrier','x_over','centralizer',
                'roller_stem','swivel','other')),
  od_in       REAL NOT NULL CHECK (od_in > 0),
  id_in       REAL NOT NULL DEFAULT 0 CHECK (id_in >= 0),
  length_ft   REAL NOT NULL CHECK (length_ft > 0),
  weight_lb   REAL NOT NULL CHECK (weight_lb >= 0),
  rollers     INTEGER NOT NULL DEFAULT 0 CHECK (rollers IN (0,1)),
  rollers_pct REAL NOT NULL DEFAULT 0 CHECK (rollers_pct BETWEEN 0 AND 100),   -- friction reduction when rollers are fitted
  knuckle     INTEGER NOT NULL DEFAULT 0 CHECK (knuckle IN (0,1)),
  color       TEXT,                                       -- hex, used by the schematic
  inventory_item_id TEXT,                                 -- optional link to inventory_items (hardware), by id, no FK so inventory can be re-seeded
  notes       TEXT,
  active      INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_by  TEXT,
  updated_by  TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (country, name)
);
CREATE INDEX toolstring_components_country ON toolstring_components (country, category, active);

CREATE TABLE toolstrings (
  id              TEXT PRIMARY KEY,
  country         TEXT NOT NULL,
  name            TEXT NOT NULL,                          -- 'Drift run 1.5in', 'Stroker 4.72in'
  purpose         TEXT,                                   -- WIREGUARD job type name this string is typically used for
  items           TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(items)),
                  -- ordered top to bottom, rows as in jobs.toolstring:
                  -- {component, component_id, od_in, id_in, length_ft, weight_lb, rollers, rollers_pct, knuckle, color}
  total_length_ft REAL NOT NULL DEFAULT 0,                -- recomputed by the Worker on every save
  total_weight_lb REAL NOT NULL DEFAULT 0,
  max_od_in       REAL NOT NULL DEFAULT 0,
  active          INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_by      TEXT,
  updated_by      TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (country, name)
);

-- ===========================================================================
-- Well Data: survey, static geometry and fluid sections per well
-- Matched to jobs by (country, well name). jobs.well stays free text, a mismatch is a reconciliation finding.
-- ===========================================================================

CREATE TABLE wells (
  id            TEXT PRIMARY KEY,
  country       TEXT NOT NULL,
  name          TEXT NOT NULL COLLATE NOCASE,              -- as written on jobs.well, e.g. HRDH-1234
  field         TEXT,                                     -- WIREGUARD field code when known
  depth_ref     TEXT NOT NULL DEFAULT 'bottom' CHECK (depth_ref IN ('top','bottom')),
  survey        TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(survey)),
                -- [{md_ft, inc_deg, azi_deg}] sorted by md_ft, first row md_ft 0
  geometry      TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(geometry)),
                -- [{top_ft, desc, kind: Casing or Tubing or Component, length_ft, id_in}]
  sections      TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(sections)),
                -- [{name, top_ft, bottom_ft, type, density_pcf, flow_rih, flow_pooh}]
  td_ft         REAL,                                     -- recomputed by the Worker from the survey
  max_inclination_deg REAL,
  max_dls       REAL,                                     -- deg per 100 ft, as SmartOffice reports it
  source        TEXT,                                     -- 'import csv', 'import las', 'manual', 'job'
  created_by    TEXT,
  updated_by    TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (country, name)
);

-- ===========================================================================
-- Wire specifications WIREGUARD does not carry (weight, stretch, working limit) keyed by grade and size.
-- The wire itself (serial, drum, MBL, length, tests) stays in the wg_wires mirror.
-- ===========================================================================

CREATE TABLE wire_specs (
  id                  TEXT PRIMARY KEY,
  grade               TEXT NOT NULL COLLATE NOCASE,       -- 'GD31Mo', 'D58 Super Duplex', 'API 9A'
  size_in             REAL NOT NULL CHECK (size_in > 0),
  weight_air_lb_kft   REAL CHECK (weight_air_lb_kft IS NULL OR weight_air_lb_kft > 0),
  weight_water_lb_kft REAL CHECK (weight_water_lb_kft IS NULL OR weight_water_lb_kft > 0),
  stretch_ft_kft_klb  REAL CHECK (stretch_ft_kft_klb IS NULL OR stretch_ft_kft_klb > 0),
  max_tension_pct     REAL NOT NULL DEFAULT 50 CHECK (max_tension_pct BETWEEN 10 AND 90),   -- working limit as percent of MBL
  mbl_lb              REAL CHECK (mbl_lb IS NULL OR mbl_lb > 0),   -- fallback only, WIREGUARD rated_mbl_lb wins
  note                TEXT,
  updated_by          TEXT,
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (grade, size_in)
);

-- ===========================================================================
-- Run Predictor results. A prediction is a record: inputs are snapshotted so a later edit of the
-- well, string or wire does not change what was predicted for the job.
-- ===========================================================================

CREATE TABLE run_predictions (
  id                 TEXT PRIMARY KEY,
  country            TEXT NOT NULL,
  job_id             TEXT REFERENCES jobs(id) ON DELETE SET NULL,
  well_id            TEXT REFERENCES wells(id) ON DELETE SET NULL,
  toolstring_id      TEXT REFERENCES toolstrings(id) ON DELETE SET NULL,
  wire_serial_number TEXT,                                -- wg_wires natural key
  title              TEXT,
  inputs             TEXT NOT NULL CHECK (json_valid(inputs)),     -- full engine input (metric), see run-predictor/src/types.ts
  results            TEXT NOT NULL CHECK (json_valid(results)),    -- rows, limits, kpis
  warnings           TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(warnings)),
  max_depth_ft       REAL,
  max_pooh_lb        REAL,
  max_pooh_pct       REAL,                                -- of the wire working limit
  compression_ft     REAL,                                -- NULL when the string runs in under its own weight
  rpr_key            TEXT,                                -- R2 key of the generated .rpr for SmartMonitor
  report_key         TEXT,                                -- R2 key of the PDF report
  engine_version     TEXT NOT NULL,
  created_by         TEXT,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX run_predictions_job ON run_predictions (job_id, created_at);
CREATE INDEX run_predictions_well ON run_predictions (well_id, created_at);

-- A prediction is history. Correct by predicting again.
CREATE TRIGGER run_predictions_no_update BEFORE UPDATE OF inputs, results, warnings ON run_predictions
BEGIN SELECT RAISE(ABORT, 'immutable'); END;

-- ===========================================================================
-- Permissions: one menu key for the Utilities group
-- ===========================================================================

INSERT OR IGNORE INTO role_permissions (id, role, menu_key, can_view, can_edit, can_delete) VALUES ('fe25f732230d5468b84b1e12bf9b596a', 'operations_manager', 'utilities', 1, 1, 1);
INSERT OR IGNORE INTO role_permissions (id, role, menu_key, can_view, can_edit, can_delete) VALUES ('80915ba5ee4f56a69e9bbefee2d9b405', 'maintenance_manager', 'utilities', 1, 1, 0);
INSERT OR IGNORE INTO role_permissions (id, role, menu_key, can_view, can_edit, can_delete) VALUES ('a99e23cf8f265350b2df6f8a4139068d', 'sdm', 'utilities', 1, 1, 0);
INSERT OR IGNORE INTO role_permissions (id, role, menu_key, can_view, can_edit, can_delete) VALUES ('e05f73f2ccbe593c98a2e8f4459a0cff', 'deputy_sdm', 'utilities', 1, 1, 0);
INSERT OR IGNORE INTO role_permissions (id, role, menu_key, can_view, can_edit, can_delete) VALUES ('8f30b79416dd5790a192c03b06d9ec2d', 'sqm', 'utilities', 1, 1, 0);
INSERT OR IGNORE INTO role_permissions (id, role, menu_key, can_view, can_edit, can_delete) VALUES ('db044e4bdd2d551498821d77a243e793', 'slickline_supervisor', 'utilities', 1, 1, 0);
INSERT OR IGNORE INTO role_permissions (id, role, menu_key, can_view, can_edit, can_delete) VALUES ('6e72710455c15a0480be0447e761b3b9', 'slickline_operator', 'utilities', 1, 1, 0);
INSERT OR IGNORE INTO role_permissions (id, role, menu_key, can_view, can_edit, can_delete) VALUES ('a2842a24fb5852afb0fa2a90ec9d44a7', 'director', 'utilities', 1, 0, 0);
INSERT OR IGNORE INTO role_permissions (id, role, menu_key, can_view, can_edit, can_delete) VALUES ('fa304b08bcc7592580df3e8cda3498b7', 'sales', 'utilities', 1, 0, 0);
INSERT OR IGNORE INTO role_permissions (id, role, menu_key, can_view, can_edit, can_delete) VALUES ('09e1e194187d549f997da37f4fd40f5f', 'assistant_operator', 'utilities', 1, 0, 0);
INSERT OR IGNORE INTO role_permissions (id, role, menu_key, can_view, can_edit, can_delete) VALUES ('47ca355b0c025e5ab5b145a984c0179e', 'crew', 'utilities', 1, 0, 0);
INSERT OR IGNORE INTO role_permissions (id, role, menu_key, can_view, can_edit, can_delete) VALUES ('010d357e913d5725aad3de9f05a9b66a', 'viewer', 'utilities', 1, 0, 0);
INSERT OR IGNORE INTO role_permissions (id, role, menu_key, can_view, can_edit, can_delete) VALUES ('2e46b60bb73854f6be06ab36aa6a49f5', 'slk_contact', 'utilities', 1, 0, 0);
INSERT OR IGNORE INTO role_permissions (id, role, menu_key, can_view, can_edit, can_delete) VALUES ('2e1a76215e3254fbac916faebedea2d3', 'explosive_manager', 'utilities', 1, 0, 0);
INSERT OR IGNORE INTO role_permissions (id, role, menu_key, can_view, can_edit, can_delete) VALUES ('e363ad0815c25b47b160d8d279103695', 'explosive_admin', 'utilities', 1, 0, 0);
INSERT OR IGNORE INTO role_permissions (id, role, menu_key, can_view, can_edit, can_delete) VALUES ('7893062c841e5b02aa8ddbc3c0ae26d0', 'storekeeper', 'utilities', 1, 0, 0);

-- ===========================================================================
-- Seed: wire specs for the sizes in the WIREGUARD register (verify against supplier sheets before release),
-- and a starter component library for Saudi Arabia
-- ===========================================================================

INSERT OR IGNORE INTO wire_specs (id, grade, size_in, weight_air_lb_kft, stretch_ft_kft_klb, max_tension_pct, note) VALUES
  ('33c9f9766e68525c970195684819b40d', 'GD31Mo', 0.108, 31.2, 3.76, 50, 'computed from solid-steel area and E 200 GPa, replace with supplier data'),
  ('d7f7ec5dc65f5608ac49958ce90ce52f', 'GD31Mo', 0.125, 41.8, 2.81, 50, 'computed, replace with supplier data'),
  ('bd438f8f774e5307b979de54c0bed201', 'D58 Super Duplex', 0.108, 31.2, 3.76, 50, 'computed, replace with supplier data'),
  ('0136698f55425f2091600ed828281b97', 'D58 Super Duplex', 0.125, 41.8, 2.81, 50, 'computed, replace with supplier data'),
  ('088199c94c8d5a7f80604d8af0e777ce', 'D58 Super Duplex', 0.140, 52.4, 2.24, 50, 'computed, replace with supplier data');

INSERT OR IGNORE INTO toolstring_components (id, country, name, category, od_in, id_in, length_ft, weight_lb, color) VALUES
  ('c01264a9bb5357a985f7e934add5f9c4', 'Saudi Arabia', 'Rope socket 1.5in', 'rope_socket', 1.5, 0, 0.8, 5.5, '#c0392b'),
  ('944a28b1981a581d9e80c5292043edae', 'Saudi Arabia', 'Stem 1.5in x 5ft', 'stem', 1.5, 0, 5.0, 46.0, '#7f8c8d'),
  ('117c6afa0f47539dbc03c3c8dcc9fc9a', 'Saudi Arabia', 'Stem 1.5in x 3ft', 'stem', 1.5, 0, 3.0, 27.5, '#7f8c8d'),
  ('6a780b4cee1c5afb9918ce711e351c0b', 'Saudi Arabia', 'Knuckle joint 1.5in', 'knuckle_joint', 1.5, 0, 1.0, 5.5, '#2980b9'),
  ('fe4f844a46a45b48b8f4300fd0fe02ca', 'Saudi Arabia', 'Spang jar 1.5in 20in stroke', 'spang_jar', 1.5, 0, 4.9, 31.0, '#8e44ad'),
  ('af147288eddf593180d1bd709c148efd', 'Saudi Arabia', 'Hydraulic jar 1.5in', 'hydraulic_jar', 1.5, 0, 4.5, 35.0, '#8e44ad'),
  ('e4cca757883b5890b98efefcd3da28e9', 'Saudi Arabia', 'Accelerator 1.5in', 'accelerator', 1.5, 0, 4.0, 30.0, '#16a085'),
  ('91bfbe4f882c505ca995905928a74d9e', 'Saudi Arabia', 'Gauge cutter 2.25in', 'gauge_cutter', 2.25, 0, 1.2, 5.5, '#d35400'),
  ('ac5e1eae6f0753b2b7d47b95787c7951', 'Saudi Arabia', 'Gauge cutter 2.80in', 'gauge_cutter', 2.8, 0, 1.2, 7.0, '#d35400'),
  ('2210afefda5b5570af8d0364a6675c4d', 'Saudi Arabia', 'Lead impression block 2.25in', 'lib', 2.25, 0, 1.0, 9.0, '#2c3e50'),
  ('978dc424ca6c5a25b3a5930ecb53b08f', 'Saudi Arabia', 'Sand bailer 1.75in x 10ft', 'bailer', 1.75, 0, 10.0, 25.0, '#f39c12'),
  ('348d67b00fa251928c6daa829d8a9a64', 'Saudi Arabia', 'Memory gauge carrier 1.5in', 'gauge_carrier', 1.5, 0, 4.0, 18.0, '#27ae60');
