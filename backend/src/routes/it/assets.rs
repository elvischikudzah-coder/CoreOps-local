//! IT assets: the register of laptops, screens and other equipment, and who has them.

use axum::{
    Json, Router,
    extract::{Path, State},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    auth::AuthUser,
    db::all,
    error::{AppError, AppResult, bad},
    state::AppState,
    util::*,
};

// ================================================================== IT assets

async fn assets(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("ops.it_assets", "view")?;
    let items = all(crate::db::query(
        "SELECT a.id, a.asset_tag, a.device_type, a.make, a.model, a.serial, a.status, a.purchase_date, a.cost/100.0::float8 AS cost, a.currency, a.warranty_end, a.assigned_to, u.name AS assigned_name
         FROM it_assets a LEFT JOIN users u ON u.id = a.assigned_to WHERE a.tenant_id = ? ORDER BY a.asset_tag"
    ).bind(&u.tenant_id), &st.db).await?;
    let by_type = all(crate::db::query("SELECT device_type AS name, COUNT(*) AS value FROM it_assets WHERE tenant_id = ? GROUP BY 1").bind(&u.tenant_id), &st.db).await?;
    let by_status = all(crate::db::query("SELECT status AS name, COUNT(*) AS value FROM it_assets WHERE tenant_id = ? GROUP BY 1").bind(&u.tenant_id), &st.db).await?;
    let people = all(crate::db::query("SELECT id, name FROM users WHERE tenant_id = ? AND status != 'suspended' ORDER BY name").bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({"items": items, "by_type": by_type, "by_status": by_status, "people": people})))
}

#[derive(Deserialize)]
struct AssetBody { device_type: Option<String>, make: Option<String>, model: Option<String>, serial: Option<String>, purchase_date: Option<String>, cost: Option<f64>, currency: Option<String>, warranty_end: Option<String> }

async fn create_asset(State(st): State<AppState>, u: AuthUser, Json(b): Json<AssetBody>) -> AppResult<Json<Value>> {
    u.require("ops.it_assets", "create")?;
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM it_assets WHERE tenant_id = ?").bind(&u.tenant_id).fetch_one(&st.db).await?;
    let tag = format!("AST-{:05}", n + 1);
    let id = new_id();
    crate::db::query("INSERT INTO it_assets (id, tenant_id, asset_tag, device_type, make, model, serial, purchase_date, cost, currency, warranty_end, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(&id).bind(&u.tenant_id).bind(&tag).bind(req_str(&b.device_type, "Device type")?).bind(req_str(&b.make, "Make")?).bind(req_str(&b.model, "Model")?)
        .bind(req_str(&b.serial, "Serial number")?).bind(b.purchase_date.filter(|s| !s.is_empty())).bind(b.cost.map(to_cents)).bind(b.currency.unwrap_or_else(|| "USD".into()))
        .bind(b.warranty_end.filter(|s| !s.is_empty())).bind(now()).execute(&st.db).await
        .map_err(|e| match AppError::from(e) { AppError::Conflict(_) => bad("This serial number is already registered."), o => o })?;
    u.audit(&st, "asset.created", Some(&tag), None).await;
    Ok(Json(json!({"id": id, "asset_tag": tag})))
}

#[derive(Deserialize)]
struct AssignBody { user_id: Option<String> }

async fn assign_asset(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<AssignBody>) -> AppResult<Json<Value>> {
    u.require("ops.it_assets", "edit")?;
    let uid = b.user_id.filter(|s| !s.is_empty());
    if let Some(x) = &uid {
        let ok: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM users WHERE id = ? AND tenant_id = ?").bind(x).bind(&u.tenant_id).fetch_one(&st.db).await?;
        if ok == 0 { return Err(bad("Unknown person.")); }
    }
    let status = if uid.is_some() { "Assigned" } else { "In stock" };
    let r = crate::db::query("UPDATE it_assets SET assigned_to = ?, status = ? WHERE id = ? AND tenant_id = ?").bind(&uid).bind(status).bind(&id).bind(&u.tenant_id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(AppError::NotFound); }
    u.audit(&st, if uid.is_some() { "asset.assigned" } else { "asset.returned" }, Some(&id), uid.as_deref()).await;
    Ok(Json(json!({"ok": true})))
}

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/it-assets", get(assets).post(create_asset))
        .route("/api/it-assets/{id}/assign", post(assign_asset))
}
