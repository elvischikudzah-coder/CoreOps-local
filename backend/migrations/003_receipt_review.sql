-- 003: Finance receipt review. Idempotent: runs on every start.

-- One review task per person whose receipts are reviewed. reviewer_id = who owns the task
-- (assigned by a colleague, or taken by opening the review); last_active_at = heartbeat while
-- the review screen is open, so two finance people never review the same person at once.
CREATE TABLE IF NOT EXISTS ocr_review_tasks (
  tenant_id TEXT NOT NULL,
  subject_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reviewer_id TEXT REFERENCES users(id),
  assigned_by TEXT REFERENCES users(id),
  assigned_at TEXT,
  last_active_at TEXT,
  PRIMARY KEY (tenant_id, subject_user_id)
);

-- One-time data upgrades already applied.
CREATE TABLE IF NOT EXISTS app_upgrades (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
