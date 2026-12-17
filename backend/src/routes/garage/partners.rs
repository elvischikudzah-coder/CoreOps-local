//! Garages (Fleet Manager): the outside workshops that service company vehicles, and the people
//! at each who sign in to the Garage portal. The Fleet Manager adds a person with their email and
//! a temporary password; they must change it the first time they sign in. Garage accounts only
//! ever have the Garage portal, so no company data beyond vehicles and service records is shown.

use axum::{
    Json, Router,
    extract::{Path, State},
    routing::{get, post, put},
};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    auth::{self, AuthUser},
    db::all,
    error::{AppError, AppResult, bad},
    mail,
    state::AppState,
    util::*,
};

async fn list(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "view")?;
    let mut garages = all(crate::db::query(
        "SELECT g.id, g.name, g.phone, g.email, g.address, g.active, g.created_at,
                (SELECT COUNT(*) FROM garage_jobs j WHERE j.garage_id = g.id) AS jobs,
                (SELECT MAX(COALESCE(j.completed_at, j.opened_at)) FROM garage_jobs j WHERE j.garage_id = g.id) AS last_job,
                (SELECT COALESCE(SUM(j.parts_total + j.labour_total), 0)/100.0::float8 FROM garage_jobs j WHERE j.garage_id = g.id AND j.status = 'Completed') AS spend
         FROM garage_partners g WHERE g.tenant_id = ? ORDER BY g.active DESC, g.name").bind(&u.tenant_id), &st.db).await?;
    let people = all(crate::db::query(
        "SELECT id, name, email, status, must_change_password, last_login, created_at, garage_id FROM users
         WHERE tenant_id = ? AND role = 'garage' ORDER BY name").bind(&u.tenant_id), &st.db).await?;
    for g in garages.iter_mut() {
        let id = g["id"].clone();
        g["people"] = json!(people.iter().filter(|p| p["garage_id"] == id).cloned().collect::<Vec<_>>());
    }
    let unassigned: Vec<&Value> = people.iter().filter(|p| p["garage_id"].is_null()).collect();
    Ok(Json(json!({"items": garages, "unassigned": unassigned})))
}

#[derive(Deserialize)]
struct GarageIn { name: Option<String>, phone: Option<String>, email: Option<String>, address: Option<String>, active: Option<bool> }

fn opt(s: &Option<String>) -> Option<String> {
    s.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(String::from)
}

async fn create(State(st): State<AppState>, u: AuthUser, Json(b): Json<GarageIn>) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "edit")?;
    let name = req_str(&b.name, "Garage name")?;
    if name.len() > 80 { return Err(bad("The garage name is too long.")); }
    if let Some(e) = opt(&b.email) { if !valid_email(&normalize_email(&e)) { return Err(bad("Enter a valid email address for the garage.")); } }
    let id = new_id();
    let r = crate::db::query("INSERT INTO garage_partners (id, tenant_id, name, phone, email, address, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)")
        .bind(&id).bind(&u.tenant_id).bind(&name).bind(opt(&b.phone)).bind(opt(&b.email).map(|e| normalize_email(&e))).bind(opt(&b.address)).bind(&u.id).bind(now())
        .execute(&st.db).await;
    if r.is_err() { return Err(bad(format!("There is already a garage called {name}."))); }
    u.audit(&st, "garage.added", Some(&name), None).await;
    Ok(Json(json!({"id": id})))
}

async fn update(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<GarageIn>) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "edit")?;
    let name: String = crate::db::query_scalar("SELECT name FROM garage_partners WHERE id = ? AND tenant_id = ?").bind(&id).bind(&u.tenant_id)
        .fetch_optional(&st.db).await?.ok_or(AppError::NotFound)?;
    crate::db::query("UPDATE garage_partners SET name = COALESCE(?, name), phone = ?, email = ?, address = ?, active = COALESCE(?, active) WHERE id = ?")
        .bind(opt(&b.name)).bind(opt(&b.phone)).bind(opt(&b.email).map(|e| normalize_email(&e))).bind(opt(&b.address)).bind(b.active.map(|a| a as i64)).bind(&id)
        .execute(&st.db).await.map_err(|_| bad("There is already a garage with that name."))?;
    // A garage that stops working for the company: its people can no longer sign in.
    if b.active == Some(false) {
        let ids: Vec<String> = crate::db::query_scalar("UPDATE users SET status = 'suspended' WHERE garage_id = ? AND tenant_id = ? AND role = 'garage' AND status = 'active' RETURNING id")
            .bind(&id).bind(&u.tenant_id).fetch_all(&st.db).await?;
        for p in ids { crate::db::query("DELETE FROM sessions WHERE user_id = ?").bind(&p).execute(&st.db).await?; }
    }
    u.audit(&st, "garage.updated", Some(&name), b.active.map(|a| if a { "active" } else { "stopped" })).await;
    Ok(Json(json!({"ok": true})))
}

/// The "Garage Staff" group (Garage portal: jobs, vehicles, invoices); made if missing.
async fn garage_group(st: &AppState, tenant: &str) -> AppResult<String> {
    if let Some(g) = crate::db::query_scalar::<_, String>(
        "SELECT g.id FROM groups g WHERE g.tenant_id = ? AND EXISTS (SELECT 1 FROM group_permissions p WHERE p.group_id = g.id AND p.feature = 'gar.jobs' AND p.action = 'create')
           AND EXISTS (SELECT 1 FROM group_portals o WHERE o.group_id = g.id AND o.portal = 'garage') ORDER BY g.name = 'Garage Staff' DESC LIMIT 1")
        .bind(tenant).fetch_optional(&st.db).await? { return Ok(g); }
    let gid = new_id();
    crate::db::query("INSERT INTO groups (id, tenant_id, name, description, is_guest, created_at) VALUES (?,?, 'Garage Staff', 'Garage portal: jobs, vehicles and invoices.', 0, ?)")
        .bind(&gid).bind(tenant).bind(now()).execute(&st.db).await?;
    for (f, a) in [("gar.jobs", "view"), ("gar.jobs", "create"), ("gar.jobs", "edit"), ("gar.vehicles", "view"), ("gar.invoices", "view"), ("gar.invoices", "create"), ("gar.invoices", "submit")] {
        crate::db::query("INSERT INTO group_permissions (group_id, tenant_id, feature, action) VALUES (?,?,?,?)").bind(&gid).bind(tenant).bind(f).bind(a).execute(&st.db).await?;
    }
    crate::db::query("INSERT INTO group_portals (group_id, tenant_id, portal) VALUES (?,?, 'garage')").bind(&gid).bind(tenant).execute(&st.db).await?;
    Ok(gid)
}

#[derive(Deserialize)]
struct PersonIn { name: Option<String>, email: Option<String>, temp_password: Option<String> }

/// Adds a person at a garage with a temporary password (changed at first sign-in).
async fn add_person(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<PersonIn>) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "edit")?;
    let (gname, active): (String, i64) = crate::db::query_as("SELECT name, active FROM garage_partners WHERE id = ? AND tenant_id = ?").bind(&id).bind(&u.tenant_id)
        .fetch_optional(&st.db).await?.ok_or(AppError::NotFound)?;
    if active == 0 { return Err(bad(format!("{gname} is stopped. Turn it back on first."))); }
    let name = req_str(&b.name, "Name")?;
    let email = normalize_email(&req_str(&b.email, "Email")?);
    if !valid_email(&email) { return Err(bad("Enter a valid email address.")); }
    let pw = b.temp_password.clone().unwrap_or_default();
    check_password_policy(&pw)?;
    let taken: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM users WHERE lower(email) = ?").bind(&email).fetch_one(&st.db).await?;
    if taken > 0 { return Err(bad(format!("{email} already has an account."))); }
    let uid = new_id();
    crate::db::query("INSERT INTO users (id, tenant_id, email, name, job_title, role, status, garage_id, created_at) VALUES (?,?,?,?,?, 'garage', 'invited', ?, ?)")
        .bind(&uid).bind(&u.tenant_id).bind(&email).bind(&name).bind(format!("{gname}")).bind(&id).bind(now()).execute(&st.db).await?;
    let gid = garage_group(&st, &u.tenant_id).await?;
    crate::db::query("INSERT INTO group_members (group_id, user_id, tenant_id) VALUES (?,?,?) ON CONFLICT DO NOTHING").bind(&gid).bind(&uid).bind(&u.tenant_id).execute(&st.db).await?;
    auth::admin_set_user_password(&st, &uid, &pw).await?;
    crate::routes::admin::bump_perm_version(&st, &u.tenant_id).await?;
    // The password is not emailed: the Fleet Manager gives it to the person.
    let link = format!("{}/garage-sign-in", st.cfg.app_url.trim_end_matches('/'));
    mail::send(&st, &email, &format!("Your {} Garage portal account", u.tenant_name),
        &format!("Hello {name},\n\n{} has given {gname} access to the {} Garage portal, to record services on company vehicles.\n\nSign in with this email address and the temporary password {} gave you. You will choose your own password the first time you sign in.\n",
            u.name, u.tenant_name, u.name), Some(&link)).await;
    u.audit(&st, "garage.person_added", Some(&email), Some(&gname)).await;
    Ok(Json(json!({"id": uid})))
}

#[derive(Deserialize)]
struct PersonAction { action: Option<String>, temp_password: Option<String> }

/// New temporary password, suspend or reactivate a garage account.
async fn person(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<PersonAction>) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "edit")?;
    let email: String = crate::db::query_scalar("SELECT email FROM users WHERE id = ? AND tenant_id = ? AND role = 'garage'").bind(&id).bind(&u.tenant_id)
        .fetch_optional(&st.db).await?.ok_or(AppError::NotFound)?;
    match b.action.as_deref() {
        Some("reset") => {
            auth::admin_set_user_password(&st, &id, b.temp_password.as_deref().unwrap_or_default()).await?;
            u.audit(&st, "garage.password_reset", Some(&email), None).await;
        }
        Some("suspend") => {
            crate::db::query("UPDATE users SET status = 'suspended' WHERE id = ?").bind(&id).execute(&st.db).await?;
            crate::db::query("DELETE FROM sessions WHERE user_id = ?").bind(&id).execute(&st.db).await?;
            u.audit(&st, "garage.person_suspended", Some(&email), None).await;
        }
        Some("activate") => {
            crate::db::query("UPDATE users SET status = 'active', failed_logins = 0, locked_until = NULL WHERE id = ? AND password_hash IS NOT NULL").bind(&id).execute(&st.db).await?;
            u.audit(&st, "garage.person_activated", Some(&email), None).await;
        }
        _ => return Err(bad("Unknown action.")),
    }
    Ok(Json(json!({"ok": true})))
}

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/fleet/garages", get(list).post(create))
        .route("/api/fleet/garages/{id}", put(update))
        .route("/api/fleet/garages/{id}/people", post(add_person))
        .route("/api/fleet/garage-people/{id}", post(person))
}
