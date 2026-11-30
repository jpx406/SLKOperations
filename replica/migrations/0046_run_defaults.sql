-- 6z.82: Run Predictor, what new predictions start with. id is user:<username> for a person's own, or country:<country>
-- for everyone there. data is JSON: friction, stuffing box, speeds, limits and how the run is worked out.
CREATE TABLE run_defaults (
  id         TEXT PRIMARY KEY,
  data       TEXT NOT NULL CHECK (json_valid(data)),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
