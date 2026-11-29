-- 6z.77: CDP values and reviews leave the shared Competency dataset for their own tables, so the server decides who
-- reads them: a person their own, approvers everyone. data is JSON: values, inHouseDone, targets, exemptions.
CREATE TABLE cdp_records (
  emp_id TEXT PRIMARY KEY COLLATE NOCASE,
  data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data)),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE cdp_reviews (
  id TEXT PRIMARY KEY,
  emp_id TEXT NOT NULL COLLATE NOCASE,
  review_date TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('Quarterly review', 'Self-evaluation', 'Year-end appraisal')),
  reviewer TEXT,
  rating TEXT CHECK (rating IS NULL OR rating IN ('A', 'B', 'C', 'D', 'E')),
  strengths TEXT,
  gaps TEXT,
  actions TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_cdp_reviews_emp ON cdp_reviews (emp_id, review_date);
