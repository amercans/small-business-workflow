CREATE TABLE job_subtypes (
  id           TEXT PRIMARY KEY CHECK (length(id) = 26),
  type_id      TEXT NOT NULL REFERENCES job_types(id),
  label        TEXT NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 60),
  base_minor   INTEGER CHECK (base_minor BETWEEN 1 AND 1000000000000),
  sort         INTEGER NOT NULL DEFAULT 0,
  version      INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  archived_at  TEXT CHECK (archived_at IS NULL OR archived_at = strftime('%Y-%m-%dT%H:%M:%fZ', archived_at)),
  created_at   TEXT NOT NULL CHECK (created_at = strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  created_by   TEXT NOT NULL REFERENCES users(id),
  updated_at   TEXT NOT NULL CHECK (updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', updated_at)),
  updated_by   TEXT NOT NULL REFERENCES users(id)
) STRICT;
CREATE UNIQUE INDEX ux_job_subtypes_label ON job_subtypes(type_id, lower(label)) WHERE archived_at IS NULL;
CREATE TRIGGER trg_job_subtypes_no_delete BEFORE DELETE ON job_subtypes BEGIN SELECT RAISE(ABORT, 'no delete: archive'); END;
ALTER TABLE jobs ADD COLUMN subtype_id TEXT REFERENCES job_subtypes(id);
ALTER TABLE jobs ADD COLUMN effort_pct INTEGER CHECK (effort_pct IS NULL OR effort_pct IN (100,150,200,250,300));
ALTER TABLE jobs ADD COLUMN contract INTEGER NOT NULL DEFAULT 0 CHECK (contract IN (0,1)) CHECK (contract = 0 OR (
  repeat_monthly = 1 AND recurrence_source_id IS NULL AND start_date IS NOT NULL AND end_date IS NOT NULL
  AND (CAST(substr(end_date, 1, 4) AS INTEGER) - CAST(substr(start_date, 1, 4) AS INTEGER)) * 12
    + CAST(substr(end_date, 6, 2) AS INTEGER) - CAST(substr(start_date, 6, 2) AS INTEGER) BETWEEN 0 AND 119));
CREATE INDEX ix_jobs_contract ON jobs(start_date, end_date) WHERE contract = 1 AND archived_at IS NULL;
ALTER TABLE job_client_preferences ADD COLUMN parent TEXT CHECK (parent IS NULL OR (length(trim(parent)) BETWEEN 1 AND 120 AND parent <> client));
CREATE INDEX ix_job_preferences_parent ON job_client_preferences(parent) WHERE parent IS NOT NULL;
