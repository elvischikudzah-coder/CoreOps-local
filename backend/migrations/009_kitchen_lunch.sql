-- Lunch ordering, daily dishes, attendance sheets and the Microsoft 365 workbook.

-- Dishes the kitchen offers on a day (any number per day).
CREATE TABLE IF NOT EXISTS kitchen_dishes (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  dish_date TEXT NOT NULL,                 -- YYYY-MM-DD
  name TEXT NOT NULL,
  description TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS kitchen_dishes_day ON kitchen_dishes(tenant_id, dish_date);

-- Attendance sheets (one per period, like the tabs of the old Excel workbook). The kitchen
-- manager chooses the dates and which weekdays are captured.
CREATE TABLE IF NOT EXISTS kitchen_sheets (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  weekdays TEXT NOT NULL DEFAULT '[1,2,3,4,5]',   -- 0 = Sunday … 6 = Saturday
  created_by TEXT,
  created_at TEXT NOT NULL
);

-- Microsoft 365 (OneDrive / SharePoint) copy of the workbook, updated automatically.
CREATE TABLE IF NOT EXISTS kitchen_m365 (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  directory_id TEXT,
  client_id TEXT,
  client_secret TEXT,
  target_kind TEXT NOT NULL DEFAULT 'onedrive',   -- onedrive | sharepoint
  target TEXT,                                    -- owner's email (OneDrive) or site URL (SharePoint)
  folder TEXT NOT NULL DEFAULT 'Vantora',
  file_name TEXT NOT NULL DEFAULT 'Lunch register.xlsx',
  enabled INTEGER NOT NULL DEFAULT 0,
  dirty INTEGER NOT NULL DEFAULT 1,
  last_attempt TEXT,
  last_sync TEXT,
  last_error TEXT,
  web_url TEXT,
  updated_by TEXT,
  updated_at TEXT
);
