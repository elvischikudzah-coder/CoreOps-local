//! Operator console API for the one company this installation runs (no company list, no adding companies).
//! Platform Super Admin API. Served ONLY on the operator console listener
//! (127.0.0.1:8090 by default). The company app listener has none of these routes.

use axum::{
    Json, Router,
    extract::{Path, State},
    routing::{get, post, put},
};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    auth::{self, PlatformUser, Realm},
    error::{AppError, AppResult, bad},
    perms::MODULES,
    state::AppState,
    util::*,
};

/// The one company this installation runs (the first one created).
pub async fn company_id(st: &AppState) -> AppResult<String> {
    existing_company(st).await?.ok_or(AppError::NotFound)
}

async fn existing_company(st: &AppState) -> AppResult<Option<String>> {
    Ok(crate::db::query_scalar("SELECT id FROM tenants ORDER BY created_at, id LIMIT 1").fetch_optional(&st.db).await?)
}

#[derive(Deserialize)]
struct NewCompany { name: Option<String>, email_domain: Option<String>, currency: Option<String>, admin_name: Option<String>, admin_email: Option<String> }

/// First start without demo data: creates the one company this installation runs, with every
/// module on, the standard groups, and its first Company Admin (emailed a set-password link).
async fn setup_company(State(st): State<AppState>, p: PlatformUser, Json(b): Json<NewCompany>) -> AppResult<Json<Value>> {
    if existing_company(&st).await?.is_some() { return Err(bad("The company is already set up.")); }
    let name = req_str(&b.name, "Company name")?;
    let domain = req_str(&b.email_domain, "Email domain")?.trim().trim_start_matches('@').to_lowercase();
    let valid_domain = domain.contains('.') && !domain.starts_with('.') && !domain.ends_with('.')
        && domain.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
    if !valid_domain { return Err(bad("Enter the email domain, like yourcompany.co.zw.")); }
    let currency = b.currency.as_deref().map(str::trim).filter(|c| !c.is_empty()).unwrap_or("USD").to_uppercase();
    if !["USD", "ZWG", "ZAR"].contains(&currency.as_str()) { return Err(bad("Currency must be USD, ZWG or ZAR.")); }
    let admin_name = req_str(&b.admin_name, "Admin name")?;
    let admin_email = normalize_email(&req_str(&b.admin_email, "Admin email")?);
    if email_domain(&admin_email).as_deref() != Some(domain.as_str()) { return Err(bad(format!("The admin's email must end in @{domain}."))); }

    let tid = new_id();
    let uid = new_id();
    let mut tx = st.db.begin().await?;
    crate::db::query("INSERT INTO tenants (id, name, email_domain, currency, created_at) VALUES (?,?,?,?,?)")
        .bind(&tid).bind(&name).bind(&domain).bind(&currency).bind(now()).execute(&mut *tx).await?;
    for (m, _) in MODULES {
        crate::db::query("INSERT INTO tenant_modules (tenant_id, module, enabled_at) VALUES (?,?,?)").bind(&tid).bind(m).bind(now()).execute(&mut *tx).await?;
    }
    crate::db::query("INSERT INTO users (id, tenant_id, email, name, role, status, created_at) VALUES (?,?,?,?, 'company_admin', 'invited', ?)")
        .bind(&uid).bind(&tid).bind(&admin_email).bind(&admin_name).bind(now()).execute(&mut *tx).await?;
    tx.commit().await?;
    crate::seed::default_groups(&st.db, &tid).await?;
    auth::issue_password_link(&st, Realm::User, &uid, &admin_email, &admin_name, &name, true).await?;
    p.audit(&st, Some(&tid), "tenant.created", Some(&name), None).await;
    p.audit(&st, Some(&tid), "tenant.admin_added", Some(&admin_email), None).await;
    Ok(Json(json!({"id": tid, "admin_id": uid})))
}

async fn overview(State(st): State<AppState>, _p: PlatformUser) -> AppResult<Json<Value>> {
    let Some(tid) = existing_company(&st).await? else { return Ok(Json(json!({"setup": true, "cards": {}}))) };
    let (name, status): (String, String) = crate::db::query_as("SELECT name, status FROM tenants WHERE id = ?").bind(&tid).fetch_one(&st.db).await?;
    let (users, active): (i64, i64) = crate::db::query_as("SELECT COUNT(*), COALESCE(SUM(status='active'),0) FROM users WHERE tenant_id = ? AND status <> 'deleted'").bind(&tid).fetch_one(&st.db).await?;
    let sessions: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM sessions WHERE tenant_id = ? AND expires_at > ?").bind(&tid).bind(now()).fetch_one(&st.db).await?;
    let modules: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM tenant_modules WHERE tenant_id = ?").bind(&tid).fetch_one(&st.db).await?;
    let emails: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM outbox_emails").fetch_one(&st.db).await?;
    Ok(Json(json!({
        "company": {"name": name, "status": status},
        "cards": {"users": users, "active_users": active, "sessions": sessions, "modules": modules, "modules_total": MODULES.len(), "emails": emails},
        "health": [
            {"service": "API", "status": "Operational"},
            {"service": "Database (SQLite)", "status": "Operational"},
            {"service": "Email", "status": if st.cfg.email.is_some() { "Resend + local inbox" } else { "Local inbox only" }},
            {"service": "OCR (receipt reading)", "status": match &st.cfg.ocr {
                Some(t) => format!("{} on this PC{}", t.version, if t.pdftoppm.is_some() { " · PDF on" } else { " · images only (install Poppler for PDF)" }),
                None => "Not available — install Tesseract".to_string(),
            }},
            {"service": "Maps", "status": "OpenStreetMap data (OpenFreeMap) · routes OSRM · street view Mapillary when set"},
        ],
        // Reliability: circuit breakers (OCR worker, mail server) and the transactional outbox backlog.
        "reliability": {"breakers": crate::infra::resilience::status()["breakers"], "outbox": crate::infra::outbox::status(&st.db).await},
    })))
}

async fn get_tenant(State(st): State<AppState>, _p: PlatformUser) -> AppResult<Json<Value>> {
    // A new installation has no company yet: the console shows the set-up form.
    let Some(id) = existing_company(&st).await? else { return Ok(Json(json!({"setup": true}))) };
    let t: Option<(String, String, String, String, String, String, String)> = crate::db::query_as(
        "SELECT id, name, email_domain, plan, status, currency, created_at FROM tenants WHERE id = ?",
    ).bind(&id).fetch_optional(&st.db).await?;
    let Some((tid, name, domain, plan, status, currency, created)) = t else { return Err(AppError::NotFound) };
    let modules: Vec<String> = crate::db::query_scalar("SELECT module FROM tenant_modules WHERE tenant_id = ?").bind(&tid).fetch_all(&st.db).await?;
    // Platform staff see only the company admins, not employee data.
    let admins = crate::db::all(crate::db::query(
        "SELECT u.id, u.name, u.email, u.status, u.job_title, u.created_at, u.avatar, EXISTS (SELECT 1 FROM departments hd WHERE hd.head_user_id = u.id) AS is_head,
                COALESCE((SELECT MAX(s.last_seen_at) FROM sessions s WHERE s.user_id = u.id), u.last_login) AS last_login
         FROM users u WHERE u.tenant_id = ? AND u.role = 'company_admin' AND u.status <> 'deleted' ORDER BY u.name",
    ).bind(&tid), &st.db).await?;
    let (users, active): (i64, i64) = crate::db::query_as("SELECT COUNT(*), COALESCE(SUM(status='active'),0) FROM users WHERE tenant_id = ? AND status <> 'deleted'")
        .bind(&tid).fetch_one(&st.db).await?;
    Ok(Json(json!({
        "id": tid, "name": name, "email_domain": domain, "plan": plan, "status": status, "currency": currency, "created_at": created,
        "modules": modules, "users": users, "active_users": active,
        "admins": admins,
        "catalogue": MODULES.iter().map(|(k, n)| json!({"key": k, "name": n})).collect::<Vec<_>>(),
    })))
}

#[derive(Deserialize)]
struct ModulesBody { modules: Vec<String> }

async fn put_modules(State(st): State<AppState>, p: PlatformUser, Json(b): Json<ModulesBody>) -> AppResult<Json<Value>> {
    let id = company_id(&st).await?;
    if b.modules.iter().any(|m| !MODULES.iter().any(|(k, _)| k == m)) {
        return Err(bad("Unknown module."));
    }
    let exists: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM tenants WHERE id = ?").bind(&id).fetch_one(&st.db).await?;
    if exists == 0 { return Err(AppError::NotFound); }
    let mut tx = st.db.begin().await?;
    crate::db::query("DELETE FROM tenant_modules WHERE tenant_id = ? AND module NOT IN (SELECT value FROM json_each(?))")
        .bind(&id).bind(serde_json::to_string(&b.modules).unwrap()).execute(&mut *tx).await?;
    for m in &b.modules {
        crate::db::query("INSERT INTO tenant_modules (tenant_id, module, enabled_at) VALUES (?,?,?) ON CONFLICT DO NOTHING").bind(&id).bind(m).bind(now()).execute(&mut *tx).await?;
    }
    crate::db::query("UPDATE tenants SET perm_version = perm_version + 1 WHERE id = ?").bind(&id).execute(&mut *tx).await?;
    tx.commit().await?;
    p.audit(&st, Some(&id), "tenant.modules_changed", Some(&id), Some(&b.modules.join(","))).await;
    Ok(Json(json!({"ok": true})))
}

#[derive(Deserialize)]
struct StatusBody { status: String }

async fn tenant_status(State(st): State<AppState>, p: PlatformUser, Json(b): Json<StatusBody>) -> AppResult<Json<Value>> {
    let id = company_id(&st).await?;
    if !["active", "suspended"].contains(&b.status.as_str()) { return Err(bad("Unknown status.")); }
    let r = crate::db::query("UPDATE tenants SET status = ? WHERE id = ?").bind(&b.status).bind(&id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(AppError::NotFound); }
    if b.status == "suspended" {
        crate::db::query("DELETE FROM sessions WHERE tenant_id = ?").bind(&id).execute(&st.db).await?;
    }
    p.audit(&st, Some(&id), &format!("tenant.{}", b.status), Some(&id), None).await;
    Ok(Json(json!({"ok": true})))
}

#[derive(Deserialize)]
struct DeleteStart { ids: Vec<String> }
#[derive(Deserialize)]
struct DeleteConfirm { token: String, code: String }

/// Delete company admins (one or many), step 1: check them and show a code to type back.
async fn admins_delete_start(State(st): State<AppState>, p: PlatformUser, Json(b): Json<DeleteStart>) -> AppResult<Json<Value>> {
    let tid = company_id(&st).await?;
    Ok(Json(crate::routes::admin::delete_users::start(&st, &tid, &crate::routes::admin::delete_users::Actor::Platform { id: &p.id }, &b.ids).await?))
}

async fn admins_delete_confirm(State(st): State<AppState>, p: PlatformUser, Json(b): Json<DeleteConfirm>) -> AppResult<Json<Value>> {
    let tid = company_id(&st).await?;
    let (ids, removed, kept) = crate::routes::admin::delete_users::confirm(&st, &tid, &crate::routes::admin::delete_users::Actor::Platform { id: &p.id }, &b.token, &b.code).await?;
    p.audit(&st, Some(&tid), "tenant.admins_deleted", Some(&format!("{} admin(s)", ids.len())), Some(&ids.join(","))).await;
    Ok(Json(json!({"deleted": ids.len(), "removed": removed, "kept_for_history": kept})))
}

async fn ensure_company_admin(st: &AppState, tid: &str, uid: &str) -> AppResult<()> {
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM users WHERE id = ? AND tenant_id = ? AND role = 'company_admin'")
        .bind(uid).bind(tid).fetch_one(&st.db).await?;
    if n == 0 { Err(AppError::NotFound) } else { Ok(()) }
}

#[derive(Deserialize)]
struct NewAdmin { name: Option<String>, email: Option<String> }

async fn add_admin(State(st): State<AppState>, p: PlatformUser, Json(b): Json<NewAdmin>) -> AppResult<Json<Value>> {
    let id = company_id(&st).await?;
    let (tname, domain): (String, String) = crate::db::query_as("SELECT name, email_domain FROM tenants WHERE id = ?")
        .bind(&id).fetch_optional(&st.db).await?.ok_or(AppError::NotFound)?;
    let email = normalize_email(&req_str(&b.email, "Email")?);
    if email_domain(&email).as_deref() != Some(domain.as_str()) {
        return Err(bad(format!("Use an @{domain} email.")));
    }
    let name = req_str(&b.name, "Name")?;
    let uid = new_id();
    crate::db::query("INSERT INTO users (id, tenant_id, email, name, role, status, created_at) VALUES (?,?,?,?, 'company_admin', 'invited', ?)")
        .bind(&uid).bind(&id).bind(&email).bind(&name).bind(now()).execute(&st.db).await?;
    auth::issue_password_link(&st, Realm::User, &uid, &email, &name, &tname, true).await?;
    p.audit(&st, Some(&id), "tenant.admin_added", Some(&email), None).await;
    Ok(Json(json!({"id": uid})))
}

async fn admin_send_link(State(st): State<AppState>, p: PlatformUser, Path(uid): Path<String>) -> AppResult<Json<Value>> {
    let tid = company_id(&st).await?;
    ensure_company_admin(&st, &tid, &uid).await?;
    auth::admin_send_user_link(&st, &uid).await?;
    p.audit(&st, Some(&tid), "tenant.admin_password_link_sent", Some(&uid), None).await;
    Ok(Json(json!({"ok": true})))
}

#[derive(Deserialize)]
struct PwBody { password: String }

#[derive(Deserialize)]
struct AdminStatus { status: String }

/// Access switch for a company admin (suspended admins are signed out at once).
async fn admin_status(State(st): State<AppState>, p: PlatformUser, Path(uid): Path<String>, Json(b): Json<AdminStatus>) -> AppResult<Json<Value>> {
    let tid = company_id(&st).await?;
    ensure_company_admin(&st, &tid, &uid).await?;
    let new = match b.status.as_str() {
        "suspended" => {
            let others: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM users WHERE tenant_id = ? AND role = 'company_admin' AND status = 'active' AND id != ?")
                .bind(&tid).bind(&uid).fetch_one(&st.db).await?;
            if others == 0 { return Err(bad("This is the company's only active admin. Add another admin before suspending this one.")); }
            "suspended"
        }
        "active" => {
            let pw: Option<String> = crate::db::query_scalar("SELECT password_hash FROM users WHERE id = ?").bind(&uid).fetch_one(&st.db).await?;
            if pw.is_some() { "active" } else { "invited" }
        }
        _ => return Err(bad("Unknown status.")),
    };
    crate::db::query("UPDATE users SET status = ? WHERE id = ?").bind(new).bind(&uid).execute(&st.db).await?;
    if new == "suspended" { crate::db::query("DELETE FROM sessions WHERE user_id = ?").bind(&uid).execute(&st.db).await?; }
    p.audit(&st, Some(&tid), &format!("tenant.admin_{new}"), Some(&uid), None).await;
    Ok(Json(json!({"status": new})))
}

/// A company admin's uploaded photo, for the console's admin list.
async fn admin_photo(State(st): State<AppState>, _p: PlatformUser, Path(uid): Path<String>) -> AppResult<axum::response::Response> {
    let tid = company_id(&st).await?;
    ensure_company_admin(&st, &tid, &uid).await?;
    let bytes = st.files.get(&crate::routes::account::profile::photo_key(&tid, &uid)).await?;
    Ok(axum::response::Response::builder().header(axum::http::header::CONTENT_TYPE, "image/png").header(axum::http::header::CACHE_CONTROL, "private, max-age=86400")
        .body(axum::body::Body::from(bytes)).unwrap())
}

async fn admin_set_password(State(st): State<AppState>, p: PlatformUser, Path(uid): Path<String>, Json(b): Json<PwBody>) -> AppResult<Json<Value>> {
    let tid = company_id(&st).await?;
    ensure_company_admin(&st, &tid, &uid).await?;
    auth::admin_set_user_password(&st, &uid, &b.password).await?;
    p.audit(&st, Some(&tid), "tenant.admin_temporary_password_set", Some(&uid), None).await;
    Ok(Json(json!({"ok": true})))
}

async fn platform_audit(State(st): State<AppState>, _p: PlatformUser) -> AppResult<Json<Value>> {
    let rows: Vec<(i64, String, Option<String>, String, Option<String>, String, Option<String>, Option<String>)> = crate::db::query_as(
        "SELECT a.id, a.created_at, t.name, a.actor_type, a.actor_email, a.action, a.target, a.detail
         FROM audit_log a LEFT JOIN tenants t ON t.id = a.tenant_id WHERE a.tenant_id IS NULL OR a.tenant_id = ? ORDER BY a.id DESC LIMIT 300",
    ).bind(company_id(&st).await?).fetch_all(&st.db).await?;
    Ok(Json(json!({"items": rows.into_iter().map(|(i, tm, tn, at, ae, a, tg, d)| json!({
        "id": i, "time": tm, "tenant": tn, "actor_type": at, "actor": ae, "action": a, "target": tg, "detail": d
    })).collect::<Vec<_>>()})))
}

async fn staff(State(st): State<AppState>, _p: PlatformUser) -> AppResult<Json<Value>> {
    let rows: Vec<(String, String, String, String, Option<String>)> =
        crate::db::query_as("SELECT id, name, email, status, last_login FROM platform_users ORDER BY name").fetch_all(&st.db).await?;
    Ok(Json(json!({"items": rows.into_iter().map(|(i, n, e, s, l)| json!({"id": i, "name": n, "email": e, "status": s, "last_login": l})).collect::<Vec<_>>()})))
}

async fn invite_staff(State(st): State<AppState>, p: PlatformUser, Json(b): Json<NewAdmin>) -> AppResult<Json<Value>> {
    let email = normalize_email(&req_str(&b.email, "Email")?);
    if !valid_email(&email) { return Err(bad("Enter a valid email.")); }
    let name = req_str(&b.name, "Name")?;
    let id = new_id();
    crate::db::query("INSERT INTO platform_users (id, email, name, status, created_at) VALUES (?,?,?, 'invited', ?)")
        .bind(&id).bind(&email).bind(&name).bind(now()).execute(&st.db).await?;
    auth::issue_password_link(&st, Realm::Platform, &id, &email, &name, "Vantora Platform", true).await?;
    p.audit(&st, None, "platform.staff_invited", Some(&email), None).await;
    Ok(Json(json!({"id": id})))
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/console/overview", get(overview))
        .route("/api/console/company", get(get_tenant))
        .route("/api/console/company/setup", post(setup_company))
        .route("/api/console/company/modules", put(put_modules))
        .route("/api/console/company/status", post(tenant_status))
        .route("/api/console/company/admins", post(add_admin))
        .route("/api/console/company/admins/{uid}/send-link", post(admin_send_link))
        .route("/api/console/company/admins/{uid}/set-password", post(admin_set_password))
        .route("/api/console/company/admins/{uid}/status", post(admin_status))
        .route("/api/console/company/admins/{uid}/photo", get(admin_photo))
        .route("/api/console/audit", get(platform_audit))
        .route("/api/console/company/admins/delete/start", post(admins_delete_start))
        .route("/api/console/company/admins/delete", post(admins_delete_confirm))
        .route("/api/console/staff", get(staff).post(invite_staff))
}
