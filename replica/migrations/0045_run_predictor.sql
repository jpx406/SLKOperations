-- 6z.78: Utilities, Run Predictor and Well Data. A well has one record per country and name: its survey, casing and
-- tubing, and fluids as JSON (ft, in, pcf). A prediction keeps its own copy of the well, wire and string in data, and
-- the figures the server worked out in result, so changing a well later does not change what was predicted.
-- The right is utilities, as for the other Utilities pages.
CREATE TABLE well_data (
  id         TEXT PRIMARY KEY,
  country    TEXT NOT NULL,
  name       TEXT NOT NULL COLLATE NOCASE,
  field      TEXT,
  data       TEXT NOT NULL CHECK (json_valid(data)),
  td_ft      REAL,
  max_inc    REAL,
  max_dls    REAL,
  stations   INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (country, name)
);

CREATE TABLE run_predictions (
  id             TEXT PRIMARY KEY,
  country        TEXT NOT NULL,
  name           TEXT NOT NULL,
  job_id         TEXT REFERENCES jobs(id) ON DELETE SET NULL,
  data           TEXT NOT NULL CHECK (json_valid(data)),
  result         TEXT CHECK (result IS NULL OR json_valid(result)),
  engine_version TEXT,
  created_by     TEXT NOT NULL,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_by     TEXT NOT NULL,
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX run_predictions_list ON run_predictions (country, updated_at);
CREATE INDEX run_predictions_job ON run_predictions (job_id);
