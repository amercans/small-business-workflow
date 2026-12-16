ALTER TABLE jobs ADD COLUMN repeat_monthly INTEGER NOT NULL DEFAULT 0 CHECK (repeat_monthly IN (0,1));
ALTER TABLE jobs ADD COLUMN repeat_from TEXT CHECK (repeat_from IS NULL OR (length(repeat_from) = 7 AND date(repeat_from || '-01') IS NOT NULL)) CHECK (repeat_monthly = 0 OR repeat_from IS NOT NULL);
ALTER TABLE jobs ADD COLUMN recurrence_source_id TEXT REFERENCES jobs(id);
ALTER TABLE jobs ADD COLUMN occurrence_month TEXT CHECK (occurrence_month IS NULL OR (length(occurrence_month) = 7 AND date(occurrence_month || '-01') IS NOT NULL)) CHECK ((recurrence_source_id IS NULL) = (occurrence_month IS NULL)) CHECK (recurrence_source_id IS NULL OR repeat_monthly = 0);
CREATE UNIQUE INDEX ux_jobs_occurrence ON jobs(recurrence_source_id, occurrence_month) WHERE recurrence_source_id IS NOT NULL;
CREATE INDEX ix_jobs_repeat ON jobs(repeat_from) WHERE repeat_monthly = 1 AND archived_at IS NULL AND recurrence_source_id IS NULL;
CREATE TABLE job_items (
  id TEXT PRIMARY KEY CHECK (length(id) = 26),
  job_id TEXT NOT NULL REFERENCES jobs(id),
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
  unit TEXT CHECK (length(unit) <= 120),
  amount_minor INTEGER CHECK (amount_minor BETWEEN 0 AND 1000000000000),
  sort INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT CHECK (archived_at = strftime('%Y-%m-%dT%H:%M:%fZ', archived_at)),
  created_by TEXT NOT NULL REFERENCES users(id),
  updated_by TEXT NOT NULL REFERENCES users(id)
) STRICT;
CREATE INDEX ix_job_items_job ON job_items(job_id, archived_at, sort);
CREATE TRIGGER trg_job_items_no_delete BEFORE DELETE ON job_items BEGIN SELECT RAISE(ABORT, 'no delete: archive'); END;
CREATE TABLE job_client_preferences (
  client TEXT PRIMARY KEY CHECK (length(client) BETWEEN 1 AND 120),
  not_billable INTEGER NOT NULL DEFAULT 0 CHECK (not_billable IN (0,1)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL CHECK (updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', updated_at))
) STRICT;
CREATE TRIGGER trg_job_preferences_no_delete BEFORE DELETE ON job_client_preferences BEGIN SELECT RAISE(ABORT, 'no delete'); END;
