-- 002: Receipt OCR (documents + the receipts extracted from them).
-- Idempotent: runs on every start after 001_init.sql.

CREATE TABLE IF NOT EXISTS ocr_documents (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  file_key TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Queued',           -- Queued | Processing | Done | Failed
  pages INTEGER,
  receipt_count INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  model TEXT,
  created_at TEXT NOT NULL,
  processed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_ocr_docs_tenant ON ocr_documents(tenant_id, created_at);

CREATE TABLE IF NOT EXISTS ocr_receipts (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES ocr_documents(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  seq INTEGER NOT NULL,                            -- 1-based order within the document
  page INTEGER,
  shop_name TEXT,
  receipt_date TEXT,                               -- YYYY-MM-DD
  receipt_time TEXT,                               -- HH:MM (24h)
  currency TEXT,
  total INTEGER,                                   -- cents
  amount_tendered INTEGER,                         -- cents
  change_given INTEGER,                            -- cents
  change_calculated INTEGER NOT NULL DEFAULT 0,    -- 1 = not printed, computed as tendered - total
  payment_method TEXT,
  receipt_number TEXT,
  confidence TEXT,                                 -- high | medium | low
  notes TEXT,
  items TEXT,                                      -- JSON array of {description, amount}
  status TEXT NOT NULL DEFAULT 'Extracted',        -- Extracted | Confirmed
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ocr_receipts_tenant ON ocr_receipts(tenant_id, user_id);

-- Daily value of each stat card a person sees (graphs for cards with no history of their own).
CREATE TABLE IF NOT EXISTS stat_snapshots (
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,                               -- page path + card label
  day TEXT NOT NULL,                               -- YYYY-MM-DD
  value REAL NOT NULL,
  PRIMARY KEY (user_id, key, day)
);
