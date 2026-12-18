-- IT adds a phone on the portal for an employee; that employee's Vantora app links itself in the
-- background the next time it opens (no screen, no code on the phone).
CREATE TABLE IF NOT EXISTS device_invites (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  asset_id TEXT REFERENCES it_assets(id) ON DELETE SET NULL,  -- a registered phone, or made when the phone links
  device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,   -- set once linked
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  used_at TEXT,
  cancelled_at TEXT
);
CREATE INDEX IF NOT EXISTS device_invites_open ON device_invites (tenant_id, user_id) WHERE used_at IS NULL AND cancelled_at IS NULL;

-- What Android allowed on the phone (reported at each check-in): screen lock by IT, location for lost mode.
ALTER TABLE devices ADD COLUMN IF NOT EXISTS can_lock BIGINT;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS can_locate BIGINT;
