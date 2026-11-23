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
        .busy_timeout(std::time::Duration::from_secs(5));
    let pool = SqlitePoolOptions::new().max_connections(8).connect_with(opts).await?;
    sqlx::raw_sql(include_str!("../migrations/001_init.sql")).execute(&pool).await?;
    sqlx::raw_sql(include_str!("../migrations/002_modules_ocr.sql")).execute(&pool).await?;
    // 003: raw OCR text per receipt (Tesseract). SQLite has no ADD COLUMN IF NOT EXISTS.
    let cols: Vec<String> = sqlx::query_scalar("SELECT name FROM pragma_table_info('ocr_receipts')").fetch_all(&pool).await?;
    for (col, ty) in [("raw_text", "TEXT"), ("crop_key", "TEXT"), ("region", "TEXT"), ("reviewed_by", "TEXT"), ("reviewed_at", "TEXT"), ("review_note", "TEXT")] {
        if !cols.iter().any(|c| c == col) {
            sqlx::query(&format!("ALTER TABLE ocr_receipts ADD COLUMN {col} {ty}")).execute(&pool).await?;
        }
    }
    sqlx::raw_sql(include_str!("../migrations/003_receipt_review.sql")).execute(&pool).await?;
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
