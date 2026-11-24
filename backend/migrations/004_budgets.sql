-- 004: Monthly budget allocations set by Finance. Idempotent: runs on every start.
-- kind = 'department' (subject = department id, or 'none' for people without one) or 'user'.
-- A user without a row falls back to their expense policy's monthly limit; a department
-- without a row falls back to the sum of its members' allocations.
CREATE TABLE IF NOT EXISTS budget_allocations (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  amount INTEGER NOT NULL,                         -- cents per month, company currency
  updated_by TEXT REFERENCES users(id),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, kind, subject_id)
);
