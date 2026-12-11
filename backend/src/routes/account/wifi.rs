//! Company Wi-Fi. The Company Admin registers the office networks (one or more SSIDs) and what
//! should happen when someone's phone or PC is on one of them:
//!   • lunch — today's lunch is requested for them (before the kitchen cut-off, once a day, only
//!     if they haven't ordered; they can still cancel it in Meals);
//!   • sync  — the phone sends everything waiting (receipts, claims…) straight away.
//! The phone and the desktop app report the network name (`POST /api/wifi/here`); the server
//! decides, so the list of networks never has to be trusted to the device.

use axum::{Json, Router, extract::{Path, State}, routing::{delete, get, post}};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{auth::AuthUser, error::{AppError, AppResult, bad}, state::AppState, util::*};

// ------------------------------------------------------------------ admin

async fn list(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("adm.settings", "view")?;
    let items = crate::db::all(crate::db::query("SELECT id, ssid, label, auto_lunch, auto_sync, created_at FROM company_wifi WHERE tenant_id = ? ORDER BY ssid").bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({ "items": items })))
}

#[derive(Deserialize)]
struct WifiBody { ssid: Option<String>, label: Option<String>, auto_lunch: Option<bool>, auto_sync: Option<bool> }

async fn add(State(st): State<AppState>, u: AuthUser, Json(b): Json<WifiBody>) -> AppResult<Json<Value>> {
    u.require("adm.settings", "manage")?;
    let ssid = req_str(&b.ssid, "Wi-Fi name (SSID)")?;
    if ssid.chars().count() > 32 { return Err(bad("A Wi-Fi name is at most 32 characters.")); }
    let id = new_id();
    crate::db::query("INSERT INTO company_wifi (id, tenant_id, ssid, label, auto_lunch, auto_sync, created_at) VALUES (?,?,?,?,?,?,?)
                 ON CONFLICT (tenant_id, ssid) DO UPDATE SET label = excluded.label, auto_lunch = excluded.auto_lunch, auto_sync = excluded.auto_sync")
        .bind(&id).bind(&u.tenant_id).bind(&ssid).bind(b.label.as_deref().map(str::trim).filter(|s| !s.is_empty()))
        .bind(b.auto_lunch.unwrap_or(true) as i64).bind(b.auto_sync.unwrap_or(true) as i64).bind(now()).execute(&st.db).await?;
    u.audit(&st, "wifi.saved", Some(&ssid), None).await;
    Ok(Json(json!({ "ok": true })))
}

async fn remove(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("adm.settings", "manage")?;
    let ssid: Option<String> = crate::db::query_scalar("SELECT ssid FROM company_wifi WHERE id = ? AND tenant_id = ?").bind(&id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let Some(ssid) = ssid else { return Err(AppError::NotFound) };
    crate::db::query("DELETE FROM company_wifi WHERE id = ?").bind(&id).execute(&st.db).await?;
    u.audit(&st, "wifi.removed", Some(&ssid), None).await;
    Ok(Json(json!({ "ok": true })))
}

// ------------------------------------------------------------------ devices

#[derive(Deserialize)]
struct Here { ssid: String }

/// "I'm on this Wi-Fi": runs what the admin chose for it, at most once a day per person.
async fn here(State(st): State<AppState>, u: AuthUser, Json(b): Json<Here>) -> AppResult<Json<Value>> {
    let ssid = b.ssid.trim().trim_matches('"').to_string();
    let row: Option<(String, Option<String>, i64, i64)> = crate::db::query_as(
        "SELECT ssid, label, auto_lunch, auto_sync FROM company_wifi WHERE tenant_id = ? AND ssid = ?")
        .bind(&u.tenant_id).bind(&ssid).fetch_optional(&st.db).await?;
    let Some((ssid, label, lunch, sync)) = row else { return Ok(Json(json!({ "company": false }))) };
    let day = today();
    let mut done: Vec<String> = vec![];
    if lunch != 0 && u.perms.can("emp.meals", "create") && first_today(&st, &u.id, &day, "lunch").await? {
        match crate::routes::kitchen::orders::place(State(st.clone()), u.clone(), Json(crate::routes::kitchen::orders::OrderBody::for_me_today())).await {
            Ok(_) => done.push("Lunch requested for today. You can cancel it in Meals before the cut-off.".into()),
            Err(_) => {} // already ordered, past the cut-off, weekend, not served: nothing to do
        }
    }
    Ok(Json(json!({ "company": true, "name": label.unwrap_or(ssid), "sync": sync != 0, "done": done })))
}

/// Marks the action as done for today; false if it already ran.
async fn first_today(st: &AppState, user: &str, day: &str, action: &str) -> AppResult<bool> {
    let r = crate::db::query("INSERT INTO wifi_runs (user_id, day, action, at) VALUES (?,?,?,?) ON CONFLICT DO NOTHING")
        .bind(user).bind(day).bind(action).bind(now()).execute(&st.db).await?;
    Ok(r.rows_affected() == 1)
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/admin/wifi", get(list).post(add))
        .route("/api/admin/wifi/{id}", delete(remove))
        .route("/api/wifi/here", post(here))
}
