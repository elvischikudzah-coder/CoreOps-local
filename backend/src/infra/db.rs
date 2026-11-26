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
    // 003: raw OCR text per receipt (Tesseract). SQLite has no ADD COLUMN IF NOT EXISTS.
    let cols: Vec<String> = sqlx::query_scalar("SELECT name FROM pragma_table_info('ocr_receipts')").fetch_all(&pool).await?;
    for (col, ty) in [("raw_text", "TEXT"), ("crop_key", "TEXT"), ("region", "TEXT"), ("reviewed_by", "TEXT"), ("reviewed_at", "TEXT"), ("review_note", "TEXT")] {
        if !cols.iter().any(|c| c == col) {
            sqlx::query(&format!("ALTER TABLE ocr_receipts ADD COLUMN {col} {ty}")).execute(&pool).await?;
        }
    }
    sqlx::raw_sql(include_str!("../../migrations/003_receipt_review.sql")).execute(&pool).await?;
    sqlx::raw_sql(include_str!("../../migrations/004_budgets.sql")).execute(&pool).await?;
    // 005: profile pictures, heads of department, devices (columns), then the one-time data changes.
    for (table, col, ty) in [("users", "avatar", "TEXT"), ("users", "password_changed_at", "TEXT"), ("users", "prefs", "TEXT"),
                             ("departments", "head_user_id", "TEXT"), ("sessions", "user_agent", "TEXT"), ("sessions", "last_seen_at", "TEXT")] {
        let cols: Vec<String> = sqlx::query_scalar(&format!("SELECT name FROM pragma_table_info('{table}')")).fetch_all(&pool).await?;
        if !cols.iter().any(|c| c == col) {
            sqlx::query(&format!("ALTER TABLE {table} ADD COLUMN {col} {ty}")).execute(&pool).await?;
        }
    }
    sqlx::raw_sql(include_str!("../../migrations/005_profiles.sql")).execute(&pool).await?;
    // One-time: groups that approve expenses may also see and set department budgets.
    let done: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM app_upgrades WHERE name = 'fin.budgets'").fetch_one(&pool).await?;
    if done == 0 {
        for action in ["view", "manage"] {
            sqlx::query("INSERT INTO group_permissions (group_id, tenant_id, feature, action)
                         SELECT DISTINCT g.group_id, g.tenant_id, 'fin.budgets', ? FROM group_permissions g
                         WHERE g.feature = 'fin.expenses' AND g.action = 'approve'
                           AND NOT EXISTS (SELECT 1 FROM group_permissions x WHERE x.group_id = g.group_id AND x.feature = 'fin.budgets' AND x.action = ?)")
                .bind(action).bind(action).execute(&pool).await?;
        }
        sqlx::query("UPDATE tenants SET perm_version = perm_version + 1").execute(&pool).await.ok();
        sqlx::query("INSERT INTO app_upgrades (name, applied_at) VALUES ('fin.budgets', datetime('now'))").execute(&pool).await?;
    }
    // Claim receipts (Expenses → receipt upload) are read by the scanner too; this links the scan to the receipt.
    let dcols: Vec<String> = sqlx::query_scalar("SELECT name FROM pragma_table_info('ocr_documents')").fetch_all(&pool).await?;
    if !dcols.iter().any(|c| c == "source_receipt_id") {
        sqlx::query("ALTER TABLE ocr_documents ADD COLUMN source_receipt_id TEXT").execute(&pool).await?;
    }
    // One-time: groups that could see OCR results may now also review them (fin.ocr approve).
    let done: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM app_upgrades WHERE name = 'fin.ocr.approve'").fetch_one(&pool).await?;
    if done == 0 {
        sqlx::query("INSERT INTO group_permissions (group_id, tenant_id, feature, action)
                     SELECT g.group_id, g.tenant_id, 'fin.ocr', 'approve' FROM group_permissions g
                     WHERE g.feature = 'fin.ocr' AND g.action = 'view'
                       AND NOT EXISTS (SELECT 1 FROM group_permissions x WHERE x.group_id = g.group_id AND x.feature = 'fin.ocr' AND x.action = 'approve')")
            .execute(&pool).await?;
        sqlx::query("INSERT INTO app_upgrades (name, applied_at) VALUES ('fin.ocr.approve', datetime('now'))").execute(&pool).await?;
    }
    // One-time: groups that approve expenses (the Finance Team) may also see and review receipts.
    let done: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM app_upgrades WHERE name = 'fin.ocr.expense_approvers'").fetch_one(&pool).await?;
    if done == 0 {
        for action in ["view", "approve"] {
            sqlx::query("INSERT INTO group_permissions (group_id, tenant_id, feature, action)
                         SELECT DISTINCT g.group_id, g.tenant_id, 'fin.ocr', ? FROM group_permissions g
                         WHERE g.feature = 'fin.expenses' AND g.action = 'approve'
                           AND NOT EXISTS (SELECT 1 FROM group_permissions x WHERE x.group_id = g.group_id AND x.feature = 'fin.ocr' AND x.action = ?)")
                .bind(action).bind(action).execute(&pool).await?;
        }
        sqlx::query("UPDATE tenants SET perm_version = perm_version + 1").execute(&pool).await.ok();
        sqlx::query("INSERT INTO app_upgrades (name, applied_at) VALUES ('fin.ocr.expense_approvers', datetime('now'))").execute(&pool).await?;
    }
    // 006: My Vehicle — fleet details the driver sees, service intervals, document expiry dates,
    // what drivers may see; service records gain mileage, work summary and visibility.
    for (table, col, ty) in [
        ("vehicles", "colour", "TEXT"), ("vehicles", "vin", "TEXT"), ("vehicles", "fuel_type", "TEXT"), ("vehicles", "engine", "TEXT"),
        ("vehicles", "service_interval_km", "INTEGER"), ("vehicles", "service_interval_months", "INTEGER"),
        ("vehicles", "last_service_date", "TEXT"), ("vehicles", "last_service_km", "INTEGER"),
        ("vehicles", "insurance_expiry", "TEXT"), ("vehicles", "licence_expiry", "TEXT"), ("vehicles", "inspection_expiry", "TEXT"),
        ("vehicles", "fleet_contact", "TEXT"),
        ("vehicles", "show_history", "INTEGER NOT NULL DEFAULT 1"), ("vehicles", "show_documents", "INTEGER NOT NULL DEFAULT 1"),
        ("vehicles", "show_costs", "INTEGER NOT NULL DEFAULT 0"),
        ("garage_jobs", "mileage_at_service", "INTEGER"), ("garage_jobs", "work_summary", "TEXT"), ("garage_jobs", "parts_replaced", "TEXT"),
        ("garage_jobs", "recommendations", "TEXT"), ("garage_jobs", "employee_visible", "INTEGER NOT NULL DEFAULT 1"),
    ] {
        let cols: Vec<String> = sqlx::query_scalar(&format!("SELECT name FROM pragma_table_info('{table}')")).fetch_all(&pool).await?;
        if !cols.iter().any(|c| c == col) {
            sqlx::query(&format!("ALTER TABLE {table} ADD COLUMN {col} {ty}")).execute(&pool).await?;
        }
    }
    sqlx::raw_sql(include_str!("../../migrations/006_vehicles_kitchen_notifications.sql")).execute(&pool).await?;
    // One-time: existing service records give each vehicle its last service; default intervals.
    let done: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM app_upgrades WHERE name = 'fleet.my_vehicle'").fetch_one(&pool).await?;
    if done == 0 {
        sqlx::query("UPDATE vehicles SET service_interval_km = COALESCE(service_interval_km, 10000), service_interval_months = COALESCE(service_interval_months, 6),
                       last_service_date = COALESCE(last_service_date, (SELECT substr(MAX(completed_at),1,10) FROM garage_jobs j WHERE j.vehicle_id = vehicles.id AND j.status = 'Completed' AND j.job_type = 'Service'))")
            .execute(&pool).await?;
        // The demo company gets drivers and readings so My Vehicle can be tried straight away.
        let demo: Vec<String> = sqlx::query_scalar("SELECT DISTINCT tenant_id FROM users WHERE email = 'tariro@demo.co.zw'").fetch_all(&pool).await?;
        for t in demo {
            crate::seed::demo_vehicles(&pool, &t).await?;
        }
        sqlx::query("INSERT INTO app_upgrades (name, applied_at) VALUES ('fleet.my_vehicle', datetime('now'))").execute(&pool).await?;
    }
    // One-time: kitchen roles (groups) for companies that existed before the Kitchen portal.
    let done: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM app_upgrades WHERE name = 'kitchen.roles'").fetch_one(&pool).await?;
    if done == 0 {
        let tenants: Vec<String> = sqlx::query_scalar("SELECT id FROM tenants").fetch_all(&pool).await?;
        for t in tenants {
            crate::seed::kitchen_roles(&pool, &t).await?;
        }
        sqlx::query("UPDATE tenants SET perm_version = perm_version + 1").execute(&pool).await.ok();
        sqlx::query("INSERT INTO app_upgrades (name, applied_at) VALUES ('kitchen.roles', datetime('now'))").execute(&pool).await?;
    }
    sqlx::raw_sql(include_str!("../../migrations/007_devices.sql")).execute(&pool).await?;
    sqlx::raw_sql(include_str!("../../migrations/008_mobile_orders.sql")).execute(&pool).await?;
    sqlx::raw_sql(include_str!("../../migrations/009_kitchen_lunch.sql")).execute(&pool).await?;
    // Dietary needs (asked the first time someone opens the food portal) and the dish ordered.
    let ucols: Vec<String> = sqlx::query_scalar("SELECT name FROM pragma_table_info('users')").fetch_all(&pool).await?;
    for (col, ty) in [("dietary", "TEXT"), ("dietary_note", "TEXT"), ("dietary_set_at", "TEXT")] {
        if !ucols.iter().any(|c| c == col) { sqlx::query(&format!("ALTER TABLE users ADD COLUMN {col} {ty}")).execute(&pool).await?; }
    }
    let ocols: Vec<String> = sqlx::query_scalar("SELECT name FROM pragma_table_info('meal_orders')").fetch_all(&pool).await?;
    if !ocols.iter().any(|c| c == "dish_id") { sqlx::query("ALTER TABLE meal_orders ADD COLUMN dish_id TEXT").execute(&pool).await?; }
    // Petty cash: the approver the requester chose (before Finance), and floats issued to a department.
    let qcols: Vec<String> = sqlx::query_scalar("SELECT name FROM pragma_table_info('requests')").fetch_all(&pool).await?;
    for (col, ty) in [("approver_id", "TEXT"), ("approver_decided_at", "TEXT"), ("department_id", "TEXT"), ("batch_ref", "TEXT")] {
        if !qcols.iter().any(|c| c == col) { sqlx::query(&format!("ALTER TABLE requests ADD COLUMN {col} {ty}")).execute(&pool).await?; }
    }
    // Locations removed from the map (soft removal: history and inspections are kept).
    let lcols: Vec<String> = sqlx::query_scalar("SELECT name FROM pragma_table_info('locations')").fetch_all(&pool).await?;
    for (col, ty) in [("removed_at", "TEXT"), ("removed_by", "TEXT"), ("removed_reason", "TEXT")] {
        if !lcols.iter().any(|c| c == col) { sqlx::query(&format!("ALTER TABLE locations ADD COLUMN {col} {ty}")).execute(&pool).await?; }
    }
    // Receipt categories: guessed by the reader (editable), and each company's own extra categories.
    let ocols2: Vec<String> = sqlx::query_scalar("SELECT name FROM pragma_table_info('ocr_receipts')").fetch_all(&pool).await?;
    if !ocols2.iter().any(|c| c == "category") { sqlx::query("ALTER TABLE ocr_receipts ADD COLUMN category TEXT").execute(&pool).await?; }
    // Hybrid OCR: per-field evidence (engine, confidence, box, image copy, status) as JSON, and
    // the audit trail of who verified or corrected each field, and when.
    if !ocols2.iter().any(|c| c == "fields") { sqlx::query("ALTER TABLE ocr_receipts ADD COLUMN fields TEXT").execute(&pool).await?; }
    sqlx::query("CREATE TABLE IF NOT EXISTS ocr_field_history (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
                 receipt_id TEXT NOT NULL REFERENCES ocr_receipts(id) ON DELETE CASCADE, field TEXT NOT NULL, old_value TEXT, new_value TEXT,
                 action TEXT NOT NULL, engine TEXT, confidence REAL, user_id TEXT NOT NULL, created_at TEXT NOT NULL)")
        .execute(&pool).await?;
    sqlx::query("CREATE INDEX IF NOT EXISTS ocr_field_history_receipt ON ocr_field_history (receipt_id, created_at)").execute(&pool).await?;
    sqlx::query("CREATE TABLE IF NOT EXISTS expense_categories (tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, name TEXT NOT NULL, created_by TEXT, created_at TEXT NOT NULL, PRIMARY KEY (tenant_id, name))")
        .execute(&pool).await?;
    // The CoreOps app's own reading of a receipt photo (JSON), merged with the server's OCR.
    let rcols: Vec<String> = sqlx::query_scalar("SELECT name FROM pragma_table_info('receipts')").fetch_all(&pool).await?;
    if !rcols.iter().any(|c| c == "device_reading") {
        sqlx::query("ALTER TABLE receipts ADD COLUMN device_reading TEXT").execute(&pool).await?;
    }
    // The app's OpenCV-enhanced copy of a receipt photo (the original is kept unchanged).
    if !rcols.iter().any(|c| c == "enhanced_key") {
        sqlx::query("ALTER TABLE receipts ADD COLUMN enhanced_key TEXT").execute(&pool).await?;
    }
    // Shield: addresses blocked for floods or password guessing (see infra/shield.rs).
    sqlx::query("CREATE TABLE IF NOT EXISTS ip_blocks (ip TEXT PRIMARY KEY, reason TEXT NOT NULL, blocked_until TEXT NOT NULL, hits INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL)").execute(&pool).await?;
    // Speed: indexes for the lookups every page makes (only where the table/column exists).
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
        let have: Vec<String> = sqlx::query_scalar(&format!("SELECT name FROM pragma_table_info('{table}')")).fetch_all(&pool).await?;
        if !have.is_empty() && cols.split(", ").all(|c| have.iter().any(|h| h == c)) {
            sqlx::query(&format!("CREATE INDEX IF NOT EXISTS {name} ON {table} ({cols})")).execute(&pool).await?;
        }
    }
    // Let SQLite refresh its query planning statistics.
    sqlx::query("PRAGMA optimize").execute(&pool).await?;
    // Offline apps: stored responses for Idempotency-Key retries (kept 30 days).
    sqlx::query("CREATE TABLE IF NOT EXISTS idempotency_keys (user_id TEXT NOT NULL, key TEXT NOT NULL, scope TEXT NOT NULL,
                 status INTEGER NOT NULL, body BLOB, content_type TEXT, created_at TEXT NOT NULL, PRIMARY KEY (user_id, key))").execute(&pool).await?;
    sqlx::query("DELETE FROM idempotency_keys WHERE created_at < datetime('now', '-30 days')").execute(&pool).await?;
    // Receipt hub: when a receipt was checked, and by whom ('auto' = read cleanly by CoreOps).
    let rcols: Vec<String> = sqlx::query_scalar("SELECT name FROM pragma_table_info('receipts')").fetch_all(&pool).await?;
    for col in ["reviewed_at", "reviewed_by"] {
        if !rcols.iter().any(|c| c == col) { sqlx::query(&format!("ALTER TABLE receipts ADD COLUMN {col} TEXT")).execute(&pool).await?; }
    }
    // The demographic heat map was removed: drop access rows that pointed at it.
    sqlx::query("DELETE FROM group_permissions WHERE feature = 'ops.heatmap'").execute(&pool).await?;
    sqlx::query("DELETE FROM user_overrides WHERE feature = 'ops.heatmap'").execute(&pool).await?;
    // Street address of a location (imported locations are placed from it).
    let lcols: Vec<String> = sqlx::query_scalar("SELECT name FROM pragma_table_info('locations')").fetch_all(&pool).await?;
    if !lcols.iter().any(|c| c == "address") {
        sqlx::query("ALTER TABLE locations ADD COLUMN address TEXT").execute(&pool).await?;
    }
    // Street view (Mapillary) client key, set by the Company Admin.
    let tcols: Vec<String> = sqlx::query_scalar("SELECT name FROM pragma_table_info('tenants')").fetch_all(&pool).await?;
    if !tcols.iter().any(|c| c == "street_view_token") {
        sqlx::query("ALTER TABLE tenants ADD COLUMN street_view_token TEXT").execute(&pool).await?;
    }
    // One-time: everyone who sees My Meals may also order food.
    let done: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM app_upgrades WHERE name = 'meals.order'").fetch_one(&pool).await?;
    if done == 0 {
        sqlx::query("INSERT OR IGNORE INTO group_permissions (group_id, tenant_id, feature, action)
                     SELECT DISTINCT group_id, tenant_id, 'emp.meals', 'create' FROM group_permissions WHERE feature = 'emp.meals' AND action = 'view'")
            .execute(&pool).await?;
        sqlx::query("UPDATE tenants SET perm_version = perm_version + 1").execute(&pool).await.ok();
        sqlx::query("INSERT INTO app_upgrades (name, applied_at) VALUES ('meals.order', datetime('now'))").execute(&pool).await?;
    }
    // One-time: groups that manage IT assets also manage phones and lost-phone tracking.
    let done: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM app_upgrades WHERE name = 'it.devices'").fetch_one(&pool).await?;
    if done == 0 {
        for (f, a) in [("ops.devices", "view"), ("ops.devices", "manage"), ("ops.devices_track", "view"), ("ops.devices_track", "manage"), ("ops.devices_wipe", "manage")] {
            sqlx::query("INSERT OR IGNORE INTO group_permissions (group_id, tenant_id, feature, action)
                         SELECT DISTINCT g.group_id, g.tenant_id, ?, ? FROM group_permissions g WHERE g.feature = 'ops.it_assets' AND g.action = 'manage'")
                .bind(f).bind(a).execute(&pool).await?;
        }
        sqlx::query("UPDATE tenants SET perm_version = perm_version + 1").execute(&pool).await.ok();
        sqlx::query("INSERT INTO app_upgrades (name, applied_at) VALUES ('it.devices', datetime('now'))").execute(&pool).await?;
    }
    let done: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM app_upgrades WHERE name = 'demo.kitchen'").fetch_one(&pool).await?;
    if done == 0 {
        let demo: Vec<String> = sqlx::query_scalar("SELECT DISTINCT tenant_id FROM users WHERE email = 'kitchen@demo.co.zw'").fetch_all(&pool).await?;
        for t in demo {
            crate::seed::demo_kitchen(&pool, &t).await?;
        }
        sqlx::query("INSERT INTO app_upgrades (name, applied_at) VALUES ('demo.kitchen', datetime('now'))").execute(&pool).await?;
    }
    // Everyone who can upload receipts can also bulk-upload and check them (the receipt scanner).
    // Once only, so an admin can still take it away from a group later.
    let done: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM app_upgrades WHERE name = 'emp.ocr.for.receipts'").fetch_one(&pool).await?;
    if done == 0 {
        for action in ["view", "create"] {
            sqlx::query("INSERT INTO group_permissions (group_id, tenant_id, feature, action)
                         SELECT DISTINCT gp.group_id, gp.tenant_id, 'emp.ocr', ? FROM group_permissions gp
                         WHERE gp.feature = 'emp.receipts' AND gp.action = 'create'
                           AND NOT EXISTS (SELECT 1 FROM group_permissions x WHERE x.group_id = gp.group_id AND x.feature = 'emp.ocr' AND x.action = ?)")
                .bind(action).bind(action).execute(&pool).await?;
        }
        sqlx::query("UPDATE tenants SET perm_version = perm_version + 1").execute(&pool).await.ok();
        sqlx::query("INSERT INTO app_upgrades (name, applied_at) VALUES ('emp.ocr.for.receipts', datetime('now'))").execute(&pool).await?;
    }
    Ok(pool)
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
