-- 005: profile pictures, heads of department, devices. Columns are added from db.rs (SQLite has no
-- ADD COLUMN IF NOT EXISTS); this file holds the one-time data changes, guarded by app_upgrades.

-- Existing profiles get a cartoon avatar (24 designs), picked from the user id so it's stable.
UPDATE users SET avatar = 'cartoon:' || ((unicode(substr(id, 1, 1)) * 7 + unicode(substr(id, 3, 1)) * 3 + unicode(substr(id, 6, 1))) % 24)
WHERE avatar IS NULL AND NOT EXISTS (SELECT 1 FROM app_upgrades WHERE name = 'avatars.cartoon');
INSERT OR IGNORE INTO app_upgrades (name, applied_at) VALUES ('avatars.cartoon', datetime('now'));

-- Demo companies: heads of department for the seeded departments (only where unset).
UPDATE departments SET head_user_id = (
  SELECT u.id FROM users u WHERE u.tenant_id = departments.tenant_id AND u.email = CASE departments.code
    WHEN 'FIN' THEN 'finance@demo.co.zw' WHEN 'OPS' THEN 'fleet@demo.co.zw' WHEN 'SAL' THEN 'tariro@demo.co.zw'
    WHEN 'IT' THEN 'it@demo.co.zw' WHEN 'HR' THEN 'admin@demo.co.zw' END)
WHERE head_user_id IS NULL AND NOT EXISTS (SELECT 1 FROM app_upgrades WHERE name = 'heads.demo');
INSERT OR IGNORE INTO app_upgrades (name, applied_at) VALUES ('heads.demo', datetime('now'));
