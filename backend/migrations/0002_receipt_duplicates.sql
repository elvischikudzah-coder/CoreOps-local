-- Possible duplicate receipts: which receipt each one matches (Finance compares them side by
-- side), why, and who cleared a flag set by mistake (a cleared receipt isn't flagged again).
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS duplicate_of TEXT;
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS duplicate_reason TEXT;
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS duplicate_cleared_by TEXT;
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS duplicate_cleared_at TEXT;

-- Receipts already flagged (same file uploaded before): point them at the first upload.
UPDATE receipts r SET duplicate_of = (
    SELECT o.id FROM receipts o WHERE o.tenant_id = r.tenant_id AND o.sha256 = r.sha256 AND o.id <> r.id ORDER BY o.created_at, o.id LIMIT 1),
  duplicate_reason = 'Same file uploaded before'
WHERE r.status = 'Flagged' AND r.duplicate_of IS NULL;

CREATE INDEX IF NOT EXISTS idx_receipts_sha ON receipts (tenant_id, sha256);
