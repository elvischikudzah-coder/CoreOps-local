-- 007: Vantora' own MDM (IT Asset Management). Additive only.

-- One row per managed phone. Linked to the IT asset once matched (serial/IMEI) or verified by IT.
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  asset_id TEXT REFERENCES it_assets(id) ON DELETE SET NULL,
  serial TEXT,
  imei TEXT,
  manufacturer TEXT,
  model TEXT,
  android_version TEXT,
  sdk_int INTEGER,
  app_version TEXT,
  device_owner INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL,                 -- Enrolled | Needs verification | Unenrolled | Wiped | Retired
  lost INTEGER NOT NULL DEFAULT 0,     -- an open lost report exists
  tracking INTEGER NOT NULL DEFAULT 0, -- IT started tracking: the phone sends location
  token_hash TEXT,                     -- SHA-256 of the device's secret; NULL once unenrolled
  battery INTEGER,
  charging INTEGER,
  network TEXT,
  last_seen_at TEXT,
  last_lat REAL,
  last_lng REAL,
  last_accuracy REAL,
  last_location_at TEXT,
  enrolled_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_devices_tenant ON devices (tenant_id, state);
CREATE UNIQUE INDEX IF NOT EXISTS idx_devices_token ON devices (token_hash) WHERE token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_devices_serial ON devices (tenant_id, serial);

-- Codes shown as a QR code to enroll phones. Only the hash is kept.
CREATE TABLE IF NOT EXISTS device_enrollment_codes (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE,
  label TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  uses INTEGER NOT NULL DEFAULT 0
);

-- Every enrollment of a phone (a new one after a factory reset = reset detected).
CREATE TABLE IF NOT EXISTS device_enrollments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  method TEXT NOT NULL,                -- QR | Manual
  serial TEXT,
  imei TEXT,
  matched_by TEXT,                     -- serial | imei | none
  reset_detected INTEGER NOT NULL DEFAULT 0,
  enrolled_at TEXT NOT NULL,
  ended_at TEXT
);

CREATE TABLE IF NOT EXISTS device_commands (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                  -- lock | ring | message | wipe | sync
  payload TEXT,                        -- JSON
  status TEXT NOT NULL,                -- Pending | Delivered | Done | Failed | Cancelled
  result TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  delivered_at TEXT,
  done_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_device_commands ON device_commands (device_id, status);

-- Only written while tracking is on (lost mode).
CREATE TABLE IF NOT EXISTS device_locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  report_id TEXT,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  accuracy REAL,
  battery INTEGER,
  recorded_at TEXT NOT NULL,
  received_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_device_locations ON device_locations (device_id, recorded_at);

CREATE TABLE IF NOT EXISTS device_lost_reports (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  reference TEXT NOT NULL,
  device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
  asset_id TEXT NOT NULL REFERENCES it_assets(id) ON DELETE CASCADE,
  reported_by TEXT NOT NULL,
  reported_at TEXT NOT NULL,
  lost_on TEXT,
  last_place TEXT,
  circumstances TEXT,
  status TEXT NOT NULL,                -- Reported | Tracking | Found | Not recovered
  tracking_reason TEXT,
  tracking_started_by TEXT,
  tracking_started_at TEXT,
  closed_by TEXT,
  closed_at TEXT,
  outcome TEXT,
  UNIQUE (tenant_id, reference)
);
CREATE INDEX IF NOT EXISTS idx_lost_reports ON device_lost_reports (tenant_id, status);

CREATE TABLE IF NOT EXISTS device_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  event TEXT NOT NULL,
  actor TEXT,
  detail TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_device_events ON device_events (device_id, id DESC);

CREATE TABLE IF NOT EXISTS device_settings (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  checkin_minutes INTEGER NOT NULL DEFAULT 15,
  lost_interval_seconds INTEGER NOT NULL DEFAULT 60,
  retention_days INTEGER NOT NULL DEFAULT 30,
  lost_message TEXT NOT NULL DEFAULT 'This phone belongs to {company} and has been reported lost. Please call IT support.',
  support_phone TEXT,
  block_factory_reset INTEGER NOT NULL DEFAULT 1,
  server_url TEXT,                     -- address phones use to reach Vantora (QR code)
  updated_by TEXT,
  updated_at TEXT
);
