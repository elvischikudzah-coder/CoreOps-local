-- 008: Vantora mobile app sign-in, food orders. Additive only.

-- One-time codes to sign in to the mobile app (QR on the web portal, or typed). Hash only.
CREATE TABLE IF NOT EXISTS app_signin_codes (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_app_codes_user ON app_signin_codes (user_id, created_at);

-- Food orders: for yourself, a colleague in your department, or a guest.
CREATE TABLE IF NOT EXISTS meal_orders (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_date TEXT NOT NULL,                 -- YYYY-MM-DD
  meal_type_id TEXT REFERENCES kitchen_meal_types(id) ON DELETE SET NULL,
  for_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,   -- NULL for a guest
  guest_name TEXT,
  guest_company TEXT,
  ordered_by TEXT NOT NULL REFERENCES users(id),
  department_id TEXT,                       -- department the meal is charged to
  note TEXT,
  status TEXT NOT NULL,                     -- Ordered | Served | Cancelled
  served_at TEXT,
  served_by TEXT,
  created_at TEXT NOT NULL,
  cancelled_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_meal_orders_day ON meal_orders (tenant_id, order_date, status);
CREATE INDEX IF NOT EXISTS idx_meal_orders_user ON meal_orders (for_user_id, order_date);
