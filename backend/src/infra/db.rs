//! The database: Postgres (with PostGIS), reached through DATABASE_URL.
//!
//! Queries are written with `?` placeholders; `query`, `query_as` and `query_scalar` below turn
//! them into Postgres' `$1, $2, …` (once per distinct statement) and otherwise behave exactly
//! like the sqlx functions of the same name. Statements are prepared with the types of the values
//! bound each time (not kept per connection), so the same SQL may be run with an i32 here and an
//! i64 there, as it could with SQLite.

use std::{
    collections::HashMap,
    str::FromStr,
    sync::{Mutex, OnceLock},
};

use serde_json::{Map, Value};
use sqlx::{
    Column, FromRow, PgPool, Postgres, Row, TypeInfo, ValueRef,
    postgres::{PgArguments, PgConnectOptions, PgPoolOptions, PgRow},
    query::{Query, QueryAs, QueryScalar},
};

pub async fn connect(url: &str) -> anyhow::Result<PgPool> {
    // The app's SQL helpers (whole-number SUM, ROUND with places) are in `public`, ahead of the
    // built-in ones.
    let opts = PgConnectOptions::from_str(url)?.options([("search_path", "public,pg_catalog")]);
    let pool = PgPoolOptions::new()
        .max_connections(20)
        .min_connections(2)
        .acquire_timeout(std::time::Duration::from_secs(10))
        .connect_with(opts)
        .await?;
    sqlx::migrate!("./migrations").run(&pool).await?;
    sqlx::query("DELETE FROM idempotency_keys WHERE created_at < $1")
        .bind((chrono::Utc::now() - chrono::Duration::days(30)).to_rfc3339())
        .execute(&pool)
        .await?;
    Ok(pool)
}

// ------------------------------------------------------------------ placeholders

/// The statement with `?` placeholders numbered for Postgres (`$1`, `$2`, …). Question marks in
/// quoted text or names are left alone. Each distinct statement is converted once and kept.
pub fn pg(sql: &str) -> &'static str {
    static CACHE: OnceLock<Mutex<HashMap<String, &'static str>>> = OnceLock::new();
    let cache = CACHE.get_or_init(Default::default);
    if let Some(s) = cache.lock().unwrap().get(sql) {
        return s;
    }
    let out: &'static str = Box::leak(number_placeholders(sql).into_boxed_str());
    cache.lock().unwrap().insert(sql.to_string(), out);
    out
}

fn number_placeholders(sql: &str) -> String {
    let mut out = String::with_capacity(sql.len() + 16);
    let (mut n, mut quote) = (0, None::<char>);
    let mut chars = sql.chars().peekable();
    while let Some(c) = chars.next() {
        match (quote, c) {
            (None, '\'' | '"') => { quote = Some(c); out.push(c); }
            (Some(q), _) if c == q => { quote = None; out.push(c); }
            (None, '?') => {
                out.push('$');
                // `?3` names the third value itself (as `$3` does); a plain `?` takes the next one.
                if chars.peek().is_some_and(|d| d.is_ascii_digit()) {
                    while let Some(d) = chars.next_if(|d| d.is_ascii_digit()) { out.push(d); }
                } else {
                    n += 1;
                    out.push_str(&n.to_string());
                }
            }
            _ => out.push(c),
        }
    }
    out
}

pub fn query<'q>(sql: impl AsRef<str>) -> Query<'q, Postgres, PgArguments> {
    sqlx::query(pg(sql.as_ref())).persistent(false)
}

pub fn query_as<'q, S: AsRef<str>, O>(sql: S) -> QueryAs<'q, Postgres, O, PgArguments>
where
    O: for<'r> FromRow<'r, PgRow>,
{
    sqlx::query_as(pg(sql.as_ref())).persistent(false)
}

pub fn query_scalar<'q, S: AsRef<str>, O>(sql: S) -> QueryScalar<'q, Postgres, O, PgArguments>
where
    (O,): for<'r> FromRow<'r, PgRow>,
{
    sqlx::query_scalar(pg(sql.as_ref())).persistent(false)
}

// ------------------------------------------------------------------ rows as JSON

pub fn row_json(row: &PgRow) -> Value {
    let mut m = Map::new();
    for (i, col) in row.columns().iter().enumerate() {
        let ty = col.type_info().name().to_string();
        // PostGIS columns are for the database's own searches; the app reads lat/lng.
        if ty == "geography" || ty == "geometry" { continue; }
        let v = match row.try_get_raw(i) {
            Err(_) => Value::Null,
            Ok(r) if r.is_null() => Value::Null,
            Ok(_) => match ty.as_str() {
                "INT8" => row.try_get::<i64, _>(i).map(Value::from).unwrap_or(Value::Null),
                "INT4" => row.try_get::<i32, _>(i).map(Value::from).unwrap_or(Value::Null),
                "INT2" => row.try_get::<i16, _>(i).map(Value::from).unwrap_or(Value::Null),
                "FLOAT8" => row.try_get::<f64, _>(i).map(Value::from).unwrap_or(Value::Null),
                "FLOAT4" => row.try_get::<f32, _>(i).map(|f| Value::from(f as f64)).unwrap_or(Value::Null),
                "BOOL" => row.try_get::<bool, _>(i).map(|b| Value::from(b as i64)).unwrap_or(Value::Null),
                "NUMERIC" => row.try_get::<rust_decimal::Decimal, _>(i).map(decimal_json).unwrap_or(Value::Null),
                "BYTEA" => Value::Null,
                _ => row.try_get::<String, _>(i).map(Value::from).unwrap_or(Value::Null),
            },
        };
        m.insert(col.name().to_string(), v);
    }
    Value::Object(m)
}

/// A decimal as a JSON number: whole numbers stay whole.
fn decimal_json(d: rust_decimal::Decimal) -> Value {
    use rust_decimal::prelude::ToPrimitive;
    if d.fract().is_zero() {
        if let Some(i) = d.to_i64() { return Value::from(i); }
    }
    d.to_f64().map(Value::from).unwrap_or(Value::Null)
}

pub async fn all<'q>(q: Query<'q, Postgres, PgArguments>, db: &PgPool) -> sqlx::Result<Vec<Value>> {
    Ok(q.fetch_all(db).await?.iter().map(row_json).collect())
}

pub async fn one<'q>(q: Query<'q, Postgres, PgArguments>, db: &PgPool) -> sqlx::Result<Option<Value>> {
    Ok(q.fetch_optional(db).await?.as_ref().map(row_json))
}

#[cfg(test)]
mod placeholder_tests {
    use super::number_placeholders as n;
    #[test]
    fn numbers_placeholders_outside_quotes() {
        assert_eq!(n("SELECT a FROM t WHERE x = ? AND y IN (?,?)"), "SELECT a FROM t WHERE x = $1 AND y IN ($2,$3)");
        assert_eq!(n("SELECT '?' || ? FROM \"q?\""), "SELECT '?' || $1 FROM \"q?\"");
        assert_eq!(n("SELECT 'it''s ?', ?"), "SELECT 'it''s ?', $1");
        assert_eq!(n("WHERE a = ?1 AND b = ?2 OR c = ?1"), "WHERE a = $1 AND b = $2 OR c = $1");
    }
}
