-- 006: shared notification centre, My Vehicle (fleet extensions), Kitchen module Phase 1.
-- Additive only. Column additions to existing tables (vehicles, garage_jobs) are done in db.rs.

-- ------------------------------------------------------------ notifications (shared, in-app)
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                 -- vehicle.assigned, vehicle.issue, vehicle.service_due, …
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  link TEXT,                          -- in-app path, e.g. /e/my-vehicle/…
  dedupe_key TEXT,                    -- reminders are sent once per key and person
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_dedupe ON notifications (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

-- ------------------------------------------------------------ My Vehicle
-- Who drives which vehicle (history kept; ended_at NULL = current).
CREATE TABLE IF NOT EXISTS vehicle_assignments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assigned_by TEXT NOT NULL,
  assigned_at TEXT NOT NULL,
  ended_at TEXT,
  ended_by TEXT,
  note TEXT
);
CREATE INDEX IF NOT EXISTS idx_vassign_user ON vehicle_assignments (tenant_id, user_id, ended_at);
CREATE INDEX IF NOT EXISTS idx_vassign_vehicle ON vehicle_assignments (vehicle_id, ended_at);

-- Odometer readings submitted by drivers. Flagged readings don't change the vehicle's mileage
-- until the Fleet Manager accepts them.
CREATE TABLE IF NOT EXISTS vehicle_mileage_logs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  reading INTEGER NOT NULL,
  previous INTEGER,
  recorded_on TEXT NOT NULL,          -- YYYY-MM-DD the reading was taken
  note TEXT,
  status TEXT NOT NULL,               -- Accepted | Flagged | Rejected
  flag_reason TEXT,
  reviewed_by TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_vmileage_vehicle ON vehicle_mileage_logs (vehicle_id, recorded_on);

CREATE TABLE IF NOT EXISTS vehicle_issues (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  reference TEXT NOT NULL,
  vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  category TEXT NOT NULL,
  severity TEXT NOT NULL,             -- Low | Medium | High | Critical
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  safety_risk INTEGER NOT NULL DEFAULT 0,
  drivable INTEGER NOT NULL DEFAULT 1,
  mileage INTEGER,
  location TEXT,
  status TEXT NOT NULL,               -- Submitted | Under review | Scheduled | In repair | Resolved | Closed | Rejected
  garage_job_id TEXT REFERENCES garage_jobs(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, reference)
);
CREATE INDEX IF NOT EXISTS idx_vissues_vehicle ON vehicle_issues (vehicle_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vissues_user ON vehicle_issues (tenant_id, user_id);

CREATE TABLE IF NOT EXISTS vehicle_issue_updates (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  issue_id TEXT NOT NULL REFERENCES vehicle_issues(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  status TEXT,                        -- set when the update changed the status
  message TEXT,
  internal INTEGER NOT NULL DEFAULT 0, -- Fleet-only notes, never shown to the driver
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_vissue_updates ON vehicle_issue_updates (issue_id, created_at);

-- Vehicle documents (insurance, licence, inspection, …) and issue photos.
CREATE TABLE IF NOT EXISTS vehicle_documents (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  issue_id TEXT REFERENCES vehicle_issues(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL,             -- Insurance | Licence | Inspection | Registration | Manual | Other | Issue photo
  title TEXT NOT NULL,
  file_key TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  expires_on TEXT,
  employee_visible INTEGER NOT NULL DEFAULT 1,
  uploaded_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_vdocs_vehicle ON vehicle_documents (vehicle_id, issue_id);

-- ------------------------------------------------------------ Modules: company on/off
-- tenant_modules = what the platform made available; this = what the company switched off.
CREATE TABLE IF NOT EXISTS tenant_module_settings (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  module TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, module)
);

-- ------------------------------------------------------------ Kitchen Phase 1
CREATE TABLE IF NOT EXISTS kitchen_settings (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  kitchen_name TEXT NOT NULL DEFAULT 'Staff canteen',
  registration_cutoff TEXT NOT NULL DEFAULT '10:00',   -- HH:MM, same day
  allow_walk_ins INTEGER NOT NULL DEFAULT 1,
  max_meals_per_day INTEGER NOT NULL DEFAULT 1,
  eligible_departments TEXT NOT NULL DEFAULT '[]',     -- JSON array of department ids; [] = everyone
  updated_by TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS kitchen_locations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, name)
);

CREATE TABLE IF NOT EXISTS kitchen_meal_types (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  starts_at TEXT NOT NULL,            -- HH:MM
  ends_at TEXT NOT NULL,              -- HH:MM
  expected_qty INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, name)
);

-- Kitchen roles are ordinary permission groups; this marks which groups are kitchen roles.
CREATE TABLE IF NOT EXISTS kitchen_roles (
  group_id TEXT PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  role_key TEXT NOT NULL,             -- manager | supervisor | staff | inventory | procurement
  UNIQUE (tenant_id, role_key)
);
