-- CoreOps local schema (SQLite). Every tenant-owned table carries tenant_id.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS platform_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT,
  status TEXT NOT NULL DEFAULT 'invited',          -- invited | active | suspended
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL,
  last_login TEXT
);

CREATE TABLE IF NOT EXISTS platform_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email_domain TEXT NOT NULL UNIQUE,               -- users must sign in with this company domain
  plan TEXT NOT NULL DEFAULT 'standard',
  status TEXT NOT NULL DEFAULT 'active',           -- active | suspended
  currency TEXT NOT NULL DEFAULT 'USD',
  timezone TEXT NOT NULL DEFAULT 'Africa/Harare',
  perm_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tenant_modules (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  module TEXT NOT NULL,
  enabled_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, module)
);

CREATE TABLE IF NOT EXISTS departments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  employee_number TEXT,
  department_id TEXT REFERENCES departments(id),
  job_title TEXT,
  role TEXT NOT NULL DEFAULT 'employee',           -- employee | finance | company_admin | garage
  status TEXT NOT NULL DEFAULT 'invited',          -- invited | active | suspended
  password_hash TEXT,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  guest_expires_at TEXT,                           -- set for guests: access ends automatically
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL,
  last_login TEXT
);
CREATE INDEX IF NOT EXISTS idx_users_tenant ON users(tenant_id);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- One-time links for "set your password" (invite) and "reset password".
CREATE TABLE IF NOT EXISTS auth_tokens (
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL,                              -- set_password | reset_password
  subject_type TEXT NOT NULL,                      -- user | platform
  subject_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_guest INTEGER NOT NULL DEFAULT 0,
  guest_days INTEGER,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, name)
);

CREATE TABLE IF NOT EXISTS group_members (
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  PRIMARY KEY (group_id, user_id)
);

CREATE TABLE IF NOT EXISTS group_permissions (
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  feature TEXT NOT NULL,
  action TEXT NOT NULL,
  PRIMARY KEY (group_id, feature, action)
);

CREATE TABLE IF NOT EXISTS group_portals (
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  portal TEXT NOT NULL,
  PRIMARY KEY (group_id, portal)
);

CREATE TABLE IF NOT EXISTS group_policies (
  group_id TEXT PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  limit_per_claim INTEGER,                         -- cents
  monthly_limit INTEGER,
  auto_approve_up_to INTEGER,
  receipt_required_above INTEGER
);

CREATE TABLE IF NOT EXISTS user_overrides (
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  feature TEXT NOT NULL,
  action TEXT NOT NULL,
  effect TEXT NOT NULL,                            -- allow | deny (deny wins)
  PRIMARY KEY (user_id, feature, action)
);

CREATE TABLE IF NOT EXISTS outbox_emails (
  id TEXT PRIMARY KEY,
  to_addr TEXT NOT NULL,
  subject TEXT NOT NULL,
  body_text TEXT NOT NULL,
  link TEXT,
  delivered_via TEXT NOT NULL,                     -- local_inbox | smtp | smtp_failed
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT,
  actor_type TEXT NOT NULL,                        -- user | platform | system
  actor_id TEXT,
  actor_email TEXT,
  action TEXT NOT NULL,
  target TEXT,
  detail TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_tenant ON audit_log(tenant_id, id);

-- Append-only: block edits and deletes of audit entries.
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;

CREATE TABLE IF NOT EXISTS receipts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  file_key TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Uploaded',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  reference TEXT NOT NULL,
  merchant TEXT NOT NULL,
  expense_date TEXT NOT NULL,
  category TEXT NOT NULL,
  amount INTEGER NOT NULL,                         -- cents, original currency
  currency TEXT NOT NULL,
  tax INTEGER,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  processing TEXT NOT NULL DEFAULT 'Manual',       -- Auto | Manual
  exception_reason TEXT,
  receipt_id TEXT REFERENCES receipts(id),
  decided_by TEXT,
  decided_at TEXT,
  decision_note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_expenses_tenant ON expenses(tenant_id, status);

CREATE TABLE IF NOT EXISTS requests (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  reference TEXT NOT NULL,
  kind TEXT NOT NULL,                              -- general | petty_cash
  req_type TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  needed_by TEXT,
  amount INTEGER,
  currency TEXT,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Timeline events for expenses and requests (approval history).
CREATE TABLE IF NOT EXISTS entity_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  event TEXT NOT NULL,
  actor_name TEXT,
  comment TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL,                       -- expense | petty_cash | garage_invoice
  source_id TEXT NOT NULL,
  payee TEXT NOT NULL,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL,                            -- Scheduled | Paid | Failed
  reference TEXT,
  paid_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS meal_entries (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  meal_date TEXT NOT NULL,
  marked_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, user_id, meal_date)
);

CREATE TABLE IF NOT EXISTS locations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  loc_type TEXT NOT NULL,                          -- Branch | Booth | Lite Branch
  province TEXT NOT NULL,
  partner_status TEXT NOT NULL,                    -- Third-Party Partner | Stand-alone
  partner_name TEXT,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  position_method TEXT NOT NULL,                   -- Map pin | Typed coordinates | Device GPS
  gps_verified INTEGER NOT NULL DEFAULT 0,
  score INTEGER,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS location_managers (
  location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  tenant_id TEXT NOT NULL,
  is_primary INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (location_id, user_id)
);

CREATE TABLE IF NOT EXISTS tellers (
  id TEXT PRIMARY KEY,
  location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  is_head INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS inspections (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  submitted_by TEXT NOT NULL,
  score INTEGER,
  yes_count INTEGER NOT NULL,
  no_count INTEGER NOT NULL,
  na_count INTEGER NOT NULL,
  answers TEXT NOT NULL,                           -- JSON
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS vehicles (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  registration TEXT NOT NULL,
  make TEXT NOT NULL,
  model TEXT NOT NULL,
  year INTEGER,
  vtype TEXT NOT NULL DEFAULT 'Car',
  department TEXT,
  mileage INTEGER,
  next_service TEXT,
  status TEXT NOT NULL DEFAULT 'Active',
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, registration)
);

CREATE TABLE IF NOT EXISTS garage_jobs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  job_number TEXT NOT NULL,
  vehicle_id TEXT NOT NULL REFERENCES vehicles(id),
  job_type TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL,                            -- Open | In progress | Waiting for parts | Completed
  technician TEXT,
  parts_total INTEGER NOT NULL DEFAULT 0,
  labour_total INTEGER NOT NULL DEFAULT 0,
  invoice_status TEXT,                             -- Draft | Submitted | Approved | Paid | Disputed
  opened_at TEXT NOT NULL,
  due_at TEXT,
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS it_assets (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  asset_tag TEXT NOT NULL,
  device_type TEXT NOT NULL,
  make TEXT NOT NULL,
  model TEXT NOT NULL,
  serial TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'In stock',
  assigned_to TEXT REFERENCES users(id),
  purchase_date TEXT,
  cost INTEGER,
  currency TEXT,
  warranty_end TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, serial),
  UNIQUE (tenant_id, asset_tag)
);
