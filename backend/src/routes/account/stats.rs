//! Daily stat-card history. Each signed-in person's stat cards record their value once a day;
//! the card draws its sparkline from the last 30 days. Values are only ever the person's own
//! view of a card (scoped by user), so this never exposes data across people or companies.

use axum::{Json, Router, extract::{Query, State}, routing::get};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{auth::AuthUser, error::{AppResult, bad}, state::AppState, util::today};

#[derive(Deserialize)]
struct KeyQ { key: String }

#[derive(Deserialize)]
struct Snap { key: String, value: f64 }

fn check_key(k: &str) -> AppResult<()> {
    if k.is_empty() || k.len() > 160 || k.chars().any(|c| c.is_control()) { return Err(bad("Invalid key.")); }
    Ok(())
}

async fn history(State(st): State<AppState>, u: AuthUser, Query(q): Query<KeyQ>) -> AppResult<Json<Value>> {
    check_key(&q.key)?;
    let rows: Vec<(String, f64)> = crate::db::query_as(
        "SELECT day, value FROM stat_snapshots WHERE user_id = ? AND tenant_id = ? AND key = ? ORDER BY day DESC LIMIT 30",
    ).bind(&u.id).bind(&u.tenant_id).bind(&q.key).fetch_all(&st.db).await?;
    let mut items: Vec<Value> = rows.into_iter().map(|(d, v)| json!({"day": d, "value": v})).collect();
    items.reverse();
    Ok(Json(json!({"items": items})))
}

async fn snapshot(State(st): State<AppState>, u: AuthUser, Json(b): Json<Snap>) -> AppResult<Json<Value>> {
    check_key(&b.key)?;
    if !b.value.is_finite() { return Err(bad("Invalid value.")); }
    crate::db::query("INSERT INTO stat_snapshots (tenant_id, user_id, key, day, value) VALUES (?,?,?,?,?)
                 ON CONFLICT(user_id, key, day) DO UPDATE SET value = excluded.value")
        .bind(&u.tenant_id).bind(&u.id).bind(&b.key).bind(today()).bind(b.value).execute(&st.db).await?;
    Ok(Json(json!({"ok": true})))
}

pub fn routes() -> Router<AppState> {
    Router::new().route("/api/stats/history", get(history).post(snapshot))
}
