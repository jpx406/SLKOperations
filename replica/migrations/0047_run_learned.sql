-- 6z.85: Run Predictor, what real runs gave: friction, stuffing box, indicator scale and drag of each run, kept by line,
-- unit and field. runs is a JSON list. One row for each prediction it was found on. Deleting the prediction keeps it.
CREATE TABLE run_learned (
  id         TEXT PRIMARY KEY,
  country    TEXT NOT NULL,
  run_id     TEXT REFERENCES run_predictions(id) ON DELETE SET NULL,
  name       TEXT NOT NULL,
  well       TEXT NOT NULL DEFAULT '',
  line       TEXT NOT NULL DEFAULT '',
  unit       TEXT NOT NULL DEFAULT '',
  field      TEXT NOT NULL DEFAULT '',
  runs       TEXT NOT NULL CHECK (json_valid(runs)),
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX run_learned_run ON run_learned (run_id) WHERE run_id IS NOT NULL;
CREATE INDEX run_learned_country ON run_learned (country, updated_at);
