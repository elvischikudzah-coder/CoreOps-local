use std::str::FromStr;

use serde_json::{Map, Value};
use sqlx::{
    Column, Row, Sqlite, SqlitePool, TypeInfo, ValueRef,
    query::Query,
    sqlite::{SqliteArguments, SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteRow},
};

pub async fn connect(path: &std::path::Path) -> anyhow::Result<SqlitePool> {
    let opts = SqliteConnectOptions::from_str(&format!("sqlite://{}", path.display()))?
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .foreign_keys(true)
        .busy_timeout(std::time::Duration::from_secs(5))
        // Speed: NORMAL sync is safe with WAL (no corruption; at worst the last moment is lost on a
        // power cut), a 64 MB page cache, temporary tables in memory and memory-mapped reads.
        .synchronous(sqlx::sqlite::SqliteSynchronous::Normal)
        .pragma("cache_size", "-65536")
        .pragma("temp_store", "MEMORY")
        .pragma("mmap_size", "268435456")
        // Security: deleted data is overwritten, not left readable in the file.
        .pragma("secure_delete", "ON");
    let pool = SqlitePoolOptions::new().max_connections(16).min_connections(2).connect_with(opts).await?;
    sqlx::raw_sql(include_str!("../../migrations/001_init.sql")).execute(&pool).await?;
    sqlx::raw_sql(include_str!("../../migrations/002_modules_ocr.sql")).execute(&pool).await?;
    // 003: raw OCR text per receipt (Tesseract).
    add_columns(&pool, "ocr_receipts", &[("raw_text", "TEXT"), ("crop_key", "TEXT"), ("region", "TEXT"), ("reviewed_by", "TEXT"), ("reviewed_at", "TEXT"), ("review_note", "TEXT")]).await?;
    sqlx::raw_sql(include_str!("../../migrations/003_receipt_review.sql")).execute(&pool).await?;
    sqlx::raw_sql(include_str!("../../migrations/004_budgets.sql")).execute(&pool).await?;
    // 005: profile pictures, heads of department, devices (columns), then the one-time data changes.
    add_columns(&pool, "users", &[("avatar", "TEXT"), ("password_changed_at", "TEXT"), ("prefs", "TEXT")]).await?;
    add_columns(&pool, "departments", &[("head_user_id", "TEXT")]).await?;
    add_columns(&pool, "sessions", &[("user_agent", "TEXT"), ("last_seen_at", "TEXT")]).await?;
    sqlx::raw_sql(include_str!("../../migrations/005_profiles.sql")).execute(&pool).await?;
    // One-time: groups that approve expenses may also see and set department budgets.
    if pending(&pool, "fin.budgets").await? {
        for action in ["view", "manage"] { grant_to_groups_with(&pool, ("fin.expenses", "approve"), ("fin.budgets", action)).await?; }
        finish(&pool, "fin.budgets", true).await?;
    }
    // Claim receipts (Expenses → receipt upload) are read by the scanner too; this links the scan to the receipt.
    add_columns(&pool, "ocr_documents", &[("source_receipt_id", "TEXT")]).await?;
    // One-time: groups that could see OCR results may now also review them (fin.ocr approve).
    if pending(&pool, "fin.ocr.approve").await? {
        grant_to_groups_with(&pool, ("fin.ocr", "view"), ("fin.ocr", "approve")).await?;
        finish(&pool, "fin.ocr.approve", false).await?;
    }
    // One-time: groups that approve expenses (the Finance Team) may also see and review receipts.
    if pending(&pool, "fin.ocr.expense_approvers").await? {
        for action in ["view", "approve"] { grant_to_groups_with(&pool, ("fin.expenses", "approve"), ("fin.ocr", action)).await?; }
        finish(&pool, "fin.ocr.expense_approvers", true).await?;
    }
    // 006: My Vehicle — fleet details the driver sees, service intervals, document expiry dates,
    // what drivers may see; service records gain mileage, work summary and visibility.
    add_columns(&pool, "vehicles", &[
        ("colour", "TEXT"), ("vin", "TEXT"), ("fuel_type", "TEXT"), ("engine", "TEXT"),
        ("service_interval_km", "INTEGER"), ("service_interval_months", "INTEGER"),
        ("last_service_date", "TEXT"), ("last_service_km", "INTEGER"),
        ("insurance_expiry", "TEXT"), ("licence_expiry", "TEXT"), ("inspection_expiry", "TEXT"),
        ("fleet_contact", "TEXT"),
        ("show_history", "INTEGER NOT NULL DEFAULT 1"), ("show_documents", "INTEGER NOT NULL DEFAULT 1"),
        ("show_costs", "INTEGER NOT NULL DEFAULT 0"),
    ]).await?;
    add_columns(&pool, "garage_jobs", &[
        ("mileage_at_service", "INTEGER"), ("work_summary", "TEXT"), ("parts_replaced", "TEXT"),
        ("recommendations", "TEXT"), ("employee_visible", "INTEGER NOT NULL DEFAULT 1"),
    ]).await?;
    sqlx::raw_sql(include_str!("../../migrations/006_vehicles_kitchen_notifications.sql")).execute(&pool).await?;
    // One-time: existing service records give each vehicle its last service; default intervals.
    if pending(&pool, "fleet.my_vehicle").await? {
        sqlx::query("UPDATE vehicles SET service_interval_km = COALESCE(service_interval_km, 10000), service_interval_months = COALESCE(service_interval_months, 6),
                       last_service_date = COALESCE(last_service_date, (SELECT substr(MAX(completed_at),1,10) FROM garage_jobs j WHERE j.vehicle_id = vehicles.id AND j.status = 'Completed' AND j.job_type = 'Service'))")
            .execute(&pool).await?;
        // The demo company gets drivers and readings so My Vehicle can be tried straight away.
        for t in tenants_of(&pool, "tariro@demo.co.zw").await? { crate::seed::demo_vehicles(&pool, &t).await?; }
        finish(&pool, "fleet.my_vehicle", false).await?;
    }
    // One-time: kitchen roles (groups) for companies that existed before the Kitchen portal.
    if pending(&pool, "kitchen.roles").await? {
        let tenants: Vec<String> = sqlx::query_scalar("SELECT id FROM tenants").fetch_all(&pool).await?;
        for t in tenants { crate::seed::kitchen_roles(&pool, &t).await?; }
        finish(&pool, "kitchen.roles", true).await?;
    }
    // Departments: groups their people get, and whether people may choose it at first sign-in.
    add_columns(&pool, "departments", &[("self_select", "INTEGER NOT NULL DEFAULT 1")]).await?;
    sqlx::query("CREATE TABLE IF NOT EXISTS department_groups (department_id TEXT NOT NULL, group_id TEXT NOT NULL, tenant_id TEXT NOT NULL,
        PRIMARY KEY (department_id, group_id))").execute(&pool).await?;
    // Company Wi-Fi: networks that trigger things on the phone/desktop (e.g. request lunch).
    sqlx::query("CREATE TABLE IF NOT EXISTS company_wifi (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, ssid TEXT NOT NULL, label TEXT,
        auto_lunch INTEGER NOT NULL DEFAULT 1, auto_sync INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, UNIQUE (tenant_id, ssid))").execute(&pool).await?;
    sqlx::query("CREATE TABLE IF NOT EXISTS wifi_runs (user_id TEXT NOT NULL, day TEXT NOT NULL, action TEXT NOT NULL, at TEXT NOT NULL,
        PRIMARY KEY (user_id, day, action))").execute(&pool).await?;
    // Each receipt document is read at most twice (first read + one retry).
    add_columns(&pool, "ocr_documents", &[("attempts", "INTEGER NOT NULL DEFAULT 0")]).await?;
    crate::infra::outbox::ensure_table(&pool).await?;
    crate::infra::privacy::pseudonymize_existing(&pool).await?;
    crate::routes::admin::delete_users::ensure_table(&pool).await?;
    sqlx::raw_sql(include_str!("../../migrations/007_devices.sql")).execute(&pool).await?;
    sqlx::raw_sql(include_str!("../../migrations/008_mobile_orders.sql")).execute(&pool).await?;
    sqlx::raw_sql(include_str!("../../migrations/009_kitchen_lunch.sql")).execute(&pool).await?;
    // Dietary needs (asked the first time someone opens the food portal) and the dish ordered.
    add_columns(&pool, "users", &[("dietary", "TEXT"), ("dietary_note", "TEXT"), ("dietary_set_at", "TEXT")]).await?;
    add_columns(&pool, "meal_orders", &[("dish_id", "TEXT")]).await?;
    // Petty cash: the approver the requester chose (before Finance), and floats issued to a department.
    add_columns(&pool, "requests", &[("approver_id", "TEXT"), ("approver_decided_at", "TEXT"), ("department_id", "TEXT"), ("batch_ref", "TEXT")]).await?;
    // Locations: soft removal (history and inspections are kept) and the street address
    // (imported locations are placed from it).
    add_columns(&pool, "locations", &[("removed_at", "TEXT"), ("removed_by", "TEXT"), ("removed_reason", "TEXT"), ("address", "TEXT")]).await?;
    // Receipt categories (guessed by the reader, editable); hybrid OCR per-field evidence (engine,
    // confidence, box, image copy, status) as JSON, and the audit trail of who verified or
    // corrected each field, and when.
    add_columns(&pool, "ocr_receipts", &[("category", "TEXT"), ("fields", "TEXT")]).await?;
    sqlx::query("CREATE TABLE IF NOT EXISTS ocr_field_history (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
                 receipt_id TEXT NOT NULL REFERENCES ocr_receipts(id) ON DELETE CASCADE, field TEXT NOT NULL, old_value TEXT, new_value TEXT,
                 action TEXT NOT NULL, engine TEXT, confidence REAL, user_id TEXT NOT NULL, created_at TEXT NOT NULL)")
        .execute(&pool).await?;
    sqlx::query("CREATE INDEX IF NOT EXISTS ocr_field_history_receipt ON ocr_field_history (receipt_id, created_at)").execute(&pool).await?;
    sqlx::query("CREATE TABLE IF NOT EXISTS expense_categories (tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, name TEXT NOT NULL, created_by TEXT, created_at TEXT NOT NULL, PRIMARY KEY (tenant_id, name))")
        .execute(&pool).await?;
    // Receipts: the app's own reading (JSON), its OpenCV-enhanced copy (the original is kept
    // unchanged), and when / by whom a receipt was checked ('auto' = filled in by Vantora).
    add_columns(&pool, "receipts", &[("device_reading", "TEXT"), ("enhanced_key", "TEXT"), ("reviewed_at", "TEXT"), ("reviewed_by", "TEXT"), ("source", "TEXT")]).await?;
    // Where each receipt came from (web or the mobile app). Older ones: the app always sent the
    // phone's own reading with a photo, so those are from the app.
    sqlx::query("UPDATE receipts SET source = CASE WHEN device_reading IS NOT NULL THEN 'mobile' ELSE 'web' END WHERE source IS NULL").execute(&pool).await?;
    // Street view (Mapillary) client key, set by the Company Admin.
    add_columns(&pool, "tenants", &[("street_view_token", "TEXT")]).await?;
    // Fuel fill-ups: odometer reading + photo and the fuel receipt (also in the driver's Receipts).
    sqlx::query("CREATE TABLE IF NOT EXISTS vehicle_fuel_logs (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
                 vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id),
                 mileage_log_id TEXT, odometer_doc_id TEXT, receipt_id TEXT, reading INTEGER NOT NULL, litres REAL, amount INTEGER, currency TEXT,
                 station TEXT, filled_on TEXT NOT NULL, created_at TEXT NOT NULL)").execute(&pool).await?;
    // Everything else on the fuel receipt (see operations::fuel_read::FUEL_DETAILS).
    add_columns(&pool, "vehicle_fuel_logs", &[("receipt_number", "TEXT"), ("filled_time", "TEXT"), ("pump", "TEXT"), ("attendant", "TEXT"), ("product", "TEXT"), ("unit_price", "REAL"), ("payment_method", "TEXT"), ("card_last4", "TEXT"), ("card_transaction", "TEXT"), ("card_balance_before", "TEXT"), ("fuel_redeemed", "TEXT"), ("card_balance_after", "TEXT"), ("payment_status", "TEXT")]).await?;
    sqlx::query("CREATE INDEX IF NOT EXISTS idx_fuel_vehicle ON vehicle_fuel_logs (tenant_id, vehicle_id, reading)").execute(&pool).await?;
    // Shield: addresses blocked for floods or password guessing (see infra/shield.rs).
    sqlx::query("CREATE TABLE IF NOT EXISTS ip_blocks (ip TEXT PRIMARY KEY, reason TEXT NOT NULL, blocked_until TEXT NOT NULL, hits INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL)").execute(&pool).await?;
    // Offline apps: stored responses for Idempotency-Key retries (kept 30 days).
    sqlx::query("CREATE TABLE IF NOT EXISTS idempotency_keys (user_id TEXT NOT NULL, key TEXT NOT NULL, scope TEXT NOT NULL,
                 status INTEGER NOT NULL, body BLOB, content_type TEXT, created_at TEXT NOT NULL, PRIMARY KEY (user_id, key))").execute(&pool).await?;
    sqlx::query("DELETE FROM idempotency_keys WHERE created_at < datetime('now', '-30 days')").execute(&pool).await?;
    // The demographic heat map was removed: drop access rows that pointed at it.
    sqlx::query("DELETE FROM group_permissions WHERE feature = 'ops.heatmap'").execute(&pool).await?;
    sqlx::query("DELETE FROM user_overrides WHERE feature = 'ops.heatmap'").execute(&pool).await?;
    // One-time: everyone who sees My Meals may also order food.
    if pending(&pool, "meals.order").await? {
        grant_to_groups_with(&pool, ("emp.meals", "view"), ("emp.meals", "create")).await?;
        finish(&pool, "meals.order", true).await?;
    }
    // One-time: groups that manage IT assets also manage phones and lost-phone tracking.
    if pending(&pool, "it.devices").await? {
        for (f, a) in [("ops.devices", "view"), ("ops.devices", "manage"), ("ops.devices_track", "view"), ("ops.devices_track", "manage"), ("ops.devices_wipe", "manage")] {
            grant_to_groups_with(&pool, ("ops.it_assets", "manage"), (f, a)).await?;
        }
        finish(&pool, "it.devices", true).await?;
    }
    if pending(&pool, "demo.kitchen").await? {
        for t in tenants_of(&pool, "kitchen@demo.co.zw").await? { crate::seed::demo_kitchen(&pool, &t).await?; }
        finish(&pool, "demo.kitchen", false).await?;
    }
    // Everyone who can upload receipts can also bulk-upload and check them (the receipt scanner).
    // Once only, so an admin can still take it away from a group later.
    if pending(&pool, "emp.ocr.for.receipts").await? {
        for action in ["view", "create"] { grant_to_groups_with(&pool, ("emp.receipts", "create"), ("emp.ocr", action)).await?; }
        finish(&pool, "emp.ocr.for.receipts", true).await?;
    }
    // Garage partners: outside workshops whose accounts the Fleet Manager creates. Each job records
    // the garage that did it, the parts fitted, and whether the vehicle is ready for collection.
    sqlx::query("CREATE TABLE IF NOT EXISTS garage_partners (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
                 name TEXT NOT NULL, phone TEXT, email TEXT, address TEXT, active INTEGER NOT NULL DEFAULT 1, created_by TEXT, created_at TEXT NOT NULL,
                 UNIQUE (tenant_id, name))").execute(&pool).await?;
    add_columns(&pool, "users", &[("garage_id", "TEXT")]).await?;
    add_columns(&pool, "garage_jobs", &[("garage_id", "TEXT"), ("ready_for_collection", "INTEGER NOT NULL DEFAULT 0"), ("ready_at", "TEXT"),
        ("next_service_km", "INTEGER"), ("created_by", "TEXT"), ("collected_at", "TEXT")]).await?;
    sqlx::query("CREATE TABLE IF NOT EXISTS garage_job_parts (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
                 job_id TEXT NOT NULL REFERENCES garage_jobs(id) ON DELETE CASCADE, vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
                 part TEXT NOT NULL, category TEXT NOT NULL, action TEXT NOT NULL, part_number TEXT, quantity REAL NOT NULL DEFAULT 1,
                 unit_cost INTEGER, mileage INTEGER, fitted_on TEXT NOT NULL, created_at TEXT NOT NULL)").execute(&pool).await?;
    sqlx::query("CREATE INDEX IF NOT EXISTS idx_job_parts_vehicle ON garage_job_parts (tenant_id, vehicle_id, category)").execute(&pool).await?;
    // Value estimate (Vehicle insights): what the company paid, and when.
    add_columns(&pool, "vehicles", &[("purchase_price", "INTEGER"), ("purchase_date", "TEXT")]).await?;
    // One-time: garage accounts that already exist, and their jobs, belong to a "Main workshop".
    if pending(&pool, "garage.partners").await? {
        let tenants: Vec<String> = sqlx::query_scalar("SELECT DISTINCT tenant_id FROM users WHERE role = 'garage'").fetch_all(&pool).await?;
        for t in tenants {
            let id = crate::util::new_id();
            sqlx::query("INSERT OR IGNORE INTO garage_partners (id, tenant_id, name, created_at) VALUES (?,?, 'Main workshop', datetime('now'))")
                .bind(&id).bind(&t).execute(&pool).await?;
            let gid: String = sqlx::query_scalar("SELECT id FROM garage_partners WHERE tenant_id = ? AND name = 'Main workshop'").bind(&t).fetch_one(&pool).await?;
            sqlx::query("UPDATE users SET garage_id = ? WHERE tenant_id = ? AND role = 'garage' AND garage_id IS NULL").bind(&gid).bind(&t).execute(&pool).await?;
            sqlx::query("UPDATE garage_jobs SET garage_id = ? WHERE tenant_id = ? AND garage_id IS NULL").bind(&gid).bind(&t).execute(&pool).await?;
        }
        // Parts already written on completed jobs ("Parts replaced") become part lines, so the
        // predictions have history to learn from.
        let rows: Vec<(String, String, String, String, Option<i64>, String)> = sqlx::query_as(
            "SELECT id, tenant_id, vehicle_id, parts_replaced, mileage_at_service, COALESCE(completed_at, opened_at) FROM garage_jobs
             WHERE status = 'Completed' AND parts_replaced IS NOT NULL AND TRIM(parts_replaced) != ''").fetch_all(&pool).await?;
        for (job, t, v, text, km, at) in rows {
            for part in text.split([',', ';', '\n']).map(str::trim).filter(|s| !s.is_empty()) {
                sqlx::query("INSERT INTO garage_job_parts (id, tenant_id, job_id, vehicle_id, part, category, action, quantity, mileage, fitted_on, created_at)
                             VALUES (?,?,?,?,?,?, 'Replaced', 1, ?, ?, datetime('now'))")
                    .bind(crate::util::new_id()).bind(&t).bind(&job).bind(&v).bind(part).bind(crate::routes::operations::insights::classify(part))
                    .bind(km).bind(&at[..10.min(at.len())]).execute(&pool).await?;
            }
        }
        finish(&pool, "garage.partners", true).await?;
    }
    // One-time: the demo company gets a fleet with years of service, parts and fuel history.
    if pending(&pool, "demo.fleet_history").await? {
        for t in tenants_of(&pool, "tariro@demo.co.zw").await? { crate::seed::demo_fleet_history(&pool, &t).await?; }
        finish(&pool, "demo.fleet_history", true).await?;
    }
    // One-time: readable page addresses (/e/x → /x, /f/ → /finance/, /a/ → /admin/, /g/ → /garage/,
    // /k/ → /kitchen/, /e/kitchen → /meal-marking) in links already stored in notifications.
    if pending(&pool, "paths.readable").await? {
        for (old, new) in [("/e/kitchen", "/meal-marking"), ("/e/", "/"), ("/f/", "/finance/"), ("/a/", "/admin/"), ("/g/", "/garage/"), ("/k/", "/kitchen/")] {
            sqlx::query("UPDATE notifications SET link = ? || substr(link, ?) WHERE substr(link, 1, ?) = ?")
                .bind(new).bind(old.len() as i64 + 1).bind(old.len() as i64).bind(old).execute(&pool).await?;
        }
        finish(&pool, "paths.readable", false).await?;
    }
    // Speed: indexes for the lookups every page makes (only where the table and columns exist).
    for (name, table, cols) in [
        ("idx_expenses_user", "expenses", "tenant_id, user_id, status"),
        ("idx_expenses_receipt", "expenses", "receipt_id"),
        ("idx_receipts_user", "receipts", "tenant_id, user_id, created_at"),
        ("idx_receipts_sha", "receipts", "tenant_id, sha256"),
        ("idx_ocr_docs_source", "ocr_documents", "source_receipt_id"),
        ("idx_ocr_docs_status", "ocr_documents", "status"),
        ("idx_ocr_receipts_doc", "ocr_receipts", "document_id, seq"),
        ("idx_requests_user", "requests", "tenant_id, user_id, status"),
        ("idx_events_entity", "entity_events", "entity_type, entity_id"),
        ("idx_sessions_user", "sessions", "user_id"),
        ("idx_payments_source", "payments", "source_type, source_id"),
        ("idx_group_members_user", "group_members", "user_id"),
    ] {
        let have = columns_of(&pool, table).await?;
        if !have.is_empty() && cols.split(", ").all(|c| have.iter().any(|h| h == c)) {
            sqlx::query(&format!("CREATE INDEX IF NOT EXISTS {name} ON {table} ({cols})")).execute(&pool).await?;
        }
    }
    // Let SQLite refresh its query planning statistics.
    sqlx::query("PRAGMA optimize").execute(&pool).await?;
    Ok(pool)
}

// ------------------------------------------------------------------ migration helpers

async fn columns_of(pool: &SqlitePool, table: &str) -> sqlx::Result<Vec<String>> {
    sqlx::query_scalar(&format!("SELECT name FROM pragma_table_info('{table}')")).fetch_all(pool).await
}

/// Adds the columns a table doesn't have yet (SQLite has no ADD COLUMN IF NOT EXISTS).
async fn add_columns(pool: &SqlitePool, table: &str, cols: &[(&str, &str)]) -> sqlx::Result<()> {
    let have = columns_of(pool, table).await?;
    for (col, ty) in cols {
        if !have.iter().any(|h| h == col) {
            sqlx::query(&format!("ALTER TABLE {table} ADD COLUMN {col} {ty}")).execute(pool).await?;
        }
    }
    Ok(())
}

/// Whether a one-time upgrade (recorded in app_upgrades) still has to run.
async fn pending(pool: &SqlitePool, name: &str) -> sqlx::Result<bool> {
    let done: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM app_upgrades WHERE name = ?").bind(name).fetch_one(pool).await?;
    Ok(done == 0)
}

/// Records a one-time upgrade as done. `perms`: it changed permissions, so everyone's menus refresh.
async fn finish(pool: &SqlitePool, name: &str, perms: bool) -> sqlx::Result<()> {
    if perms { sqlx::query("UPDATE tenants SET perm_version = perm_version + 1").execute(pool).await.ok(); }
    sqlx::query("INSERT INTO app_upgrades (name, applied_at) VALUES (?, datetime('now'))").bind(name).execute(pool).await?;
    Ok(())
}

/// Gives `grant` (feature, action) to every group that already has `having` (feature, action).
async fn grant_to_groups_with(pool: &SqlitePool, having: (&str, &str), grant: (&str, &str)) -> sqlx::Result<()> {
    sqlx::query("INSERT INTO group_permissions (group_id, tenant_id, feature, action)
                 SELECT DISTINCT g.group_id, g.tenant_id, ?, ? FROM group_permissions g
                 WHERE g.feature = ? AND g.action = ?
                   AND NOT EXISTS (SELECT 1 FROM group_permissions x WHERE x.group_id = g.group_id AND x.feature = ? AND x.action = ?)")
        .bind(grant.0).bind(grant.1).bind(having.0).bind(having.1).bind(grant.0).bind(grant.1)
        .execute(pool).await?;
    Ok(())
}

/// Companies a demo user belongs to (for demo data added in an upgrade).
async fn tenants_of(pool: &SqlitePool, email: &str) -> sqlx::Result<Vec<String>> {
    sqlx::query_scalar("SELECT DISTINCT tenant_id FROM users WHERE email = ?").bind(email).fetch_all(pool).await
}

pub fn row_json(row: &SqliteRow) -> Value {
    let mut m = Map::new();
    for (i, col) in row.columns().iter().enumerate() {
        let raw = row.try_get_raw(i).ok();
        let v = match raw {
            None => Value::Null,
            Some(r) if r.is_null() => Value::Null,
            Some(r) => match r.type_info().name() {
                "INTEGER" | "BOOLEAN" | "INT8" => row.try_get::<i64, _>(i).map(Value::from).unwrap_or(Value::Null),
                "REAL" => row.try_get::<f64, _>(i).map(Value::from).unwrap_or(Value::Null),
                _ => row
                    .try_get::<String, _>(i)
                    .map(Value::from)
                    .or_else(|_| row.try_get::<i64, _>(i).map(Value::from))
                    .or_else(|_| row.try_get::<f64, _>(i).map(Value::from))
                    .unwrap_or(Value::Null),
            },
        };
        m.insert(col.name().to_string(), v);
    }
    Value::Object(m)
}

pub async fn all<'q>(q: Query<'q, Sqlite, SqliteArguments<'q>>, db: &SqlitePool) -> sqlx::Result<Vec<Value>> {
    Ok(q.fetch_all(db).await?.iter().map(row_json).collect())
}

pub async fn one<'q>(q: Query<'q, Sqlite, SqliteArguments<'q>>, db: &SqlitePool) -> sqlx::Result<Option<Value>> {
    Ok(q.fetch_optional(db).await?.as_ref().map(row_json))
}
