-- Two-step sign-in (an authenticator app) for Company Admins, Finance and platform operators.
-- The secret is sealed with VANTORA_DATA_KEY. totp_pending: shown as a QR code, not confirmed yet.
-- totp_last_step: a code works once only.
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_pending TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_last_step BIGINT NOT NULL DEFAULT 0;
ALTER TABLE platform_users ADD COLUMN IF NOT EXISTS totp_secret TEXT;
ALTER TABLE platform_users ADD COLUMN IF NOT EXISTS totp_pending TEXT;
ALTER TABLE platform_users ADD COLUMN IF NOT EXISTS totp_last_step BIGINT NOT NULL DEFAULT 0;

-- One-time codes for when the authenticator phone is lost.
CREATE TABLE IF NOT EXISTS recovery_codes (
  realm TEXT NOT NULL,          -- user | platform
  user_id TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  used_at TEXT,
  PRIMARY KEY (realm, user_id, code_hash)
);

-- Browsers and phones a person has signed in on before. They have their own wrong-password count,
-- so a stranger who locks an account by guessing doesn't lock its owner out on their own devices.
CREATE TABLE IF NOT EXISTS known_devices (
  token_hash TEXT PRIMARY KEY,
  realm TEXT NOT NULL,
  user_id TEXT NOT NULL,
  failed BIGINT NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL,
  last_used TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS known_devices_user ON known_devices (realm, user_id);
