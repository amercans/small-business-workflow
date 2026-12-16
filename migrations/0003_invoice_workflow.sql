CREATE TABLE invoice_firms (
  id TEXT PRIMARY KEY CHECK (length(id) = 26),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  expected_from TEXT CHECK (expected_from IS NULL OR (length(expected_from) = 7 AND date(expected_from || '-01') IS NOT NULL)),
  expected_to TEXT CHECK (expected_to IS NULL OR (length(expected_to) = 7 AND date(expected_to || '-01') IS NOT NULL)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  CHECK (expected_to IS NULL OR (expected_from IS NOT NULL AND expected_to >= expected_from))
) STRICT;
CREATE TRIGGER trg_invoice_firms_no_delete BEFORE DELETE ON invoice_firms BEGIN SELECT RAISE(ABORT, 'no delete'); END;
CREATE TABLE invoice_firm_aliases (
  id TEXT PRIMARY KEY CHECK (length(id) = 26),
  normalized TEXT NOT NULL,
  name TEXT NOT NULL,
  firm_id TEXT NOT NULL REFERENCES invoice_firms(id),
  archived_at TEXT
) STRICT;
CREATE UNIQUE INDEX ux_invoice_firm_alias ON invoice_firm_aliases(normalized) WHERE archived_at IS NULL;
CREATE TRIGGER trg_invoice_aliases_no_delete BEFORE DELETE ON invoice_firm_aliases BEGIN SELECT RAISE(ABORT, 'no delete: archive'); END;
ALTER TABLE invoices ADD COLUMN firm_id TEXT REFERENCES invoice_firms(id);
CREATE INDEX invoices_firm_period ON invoices(firm_id, invoice_date) WHERE archived_at IS NULL;
CREATE TRIGGER invoices_firm_duplicate_insert BEFORE INSERT ON invoices
WHEN NEW.firm_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM invoices WHERE firm_id = NEW.firm_id AND direction = NEW.direction
  AND lower(trim(invoice_no)) = lower(trim(NEW.invoice_no)) AND archived_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'invoice_duplicate'); END;
CREATE TRIGGER invoices_firm_duplicate_update BEFORE UPDATE OF firm_id, invoice_no, direction ON invoices
WHEN NEW.firm_id IS NOT NULL AND NEW.archived_at IS NULL AND EXISTS (
  SELECT 1 FROM invoices WHERE id <> NEW.id AND firm_id = NEW.firm_id AND direction = NEW.direction
  AND lower(trim(invoice_no)) = lower(trim(NEW.invoice_no)) AND archived_at IS NULL
)
BEGIN SELECT RAISE(ABORT, 'invoice_duplicate'); END;
