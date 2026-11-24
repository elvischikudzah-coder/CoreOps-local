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
    seed,
    state::AppState,
    util::*,
};

async fn overview(State(st): State<AppState>, p: PlatformUser) -> AppResult<Json<Value>> {
    let _ = p;
    let (tenants, active, suspended): (i64, i64, i64) = sqlx::query_as(
        "SELECT COUNT(*), IFNULL(SUM(status='active'),0), IFNULL(SUM(status='suspended'),0) FROM tenants",
    ).fetch_one(&st.db).await?;
    let users: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users").fetch_one(&st.db).await?;
    let sessions: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sessions WHERE expires_at > ?").bind(now()).fetch_one(&st.db).await?;
    let month = &today()[..7];
    let new_month: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tenants WHERE substr(created_at,1,7) = ?").bind(month).fetch_one(&st.db).await?;
    let by_plan: Vec<(String, i64)> = sqlx::query_as("SELECT plan, COUNT(*) FROM tenants GROUP BY 1").fetch_all(&st.db).await?;
    let adoption: Vec<(String, i64)> = sqlx::query_as("SELECT module, COUNT(*) FROM tenant_modules GROUP BY 1").fetch_all(&st.db).await?;
    let emails: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM outbox_emails").fetch_one(&st.db).await?;
    Ok(Json(json!({
        "cards": {"tenants": tenants, "active": active, "suspended": suspended, "users": users, "sessions": sessions, "new_this_month": new_month, "emails": emails},
        "by_plan": by_plan.into_iter().map(|(n, v)| json!({"name": n, "value": v})).collect::<Vec<_>>(),
        "adoption": MODULES.iter().map(|(k, n)| json!({"name": n, "value": adoption.iter().find(|(m, _)| m == k).map(|x| x.1).unwrap_or(0)})).collect::<Vec<_>>(),
        "health": [
            {"service": "API", "status": "Operational"},
            {"service": "Database (SQLite)", "status": "Operational"},
            {"service": "Email", "status": if st.cfg.smtp.is_some() { "SMTP + local inbox" } else { "Local inbox only" }},
            {"service": "OCR (receipt reading)", "status": match &st.cfg.ocr {
                Some(t) => format!("{} on this PC{}", t.version, if t.pdftoppm.is_some() { " · PDF on" } else { " · images only (install Poppler for PDF)" }),
                None => "Not available — install Tesseract".to_string(),
            }},
            {"service": "Maps", "status": if st.cfg.google_maps_key.is_some() { "Google Maps" } else { "OpenStreetMap (set GOOGLE_MAPS_API_KEY for Google Maps)" }},
        ],
    })))
}

async fn list_tenants(State(st): State<AppState>, _p: PlatformUser) -> AppResult<Json<Value>> {
    let rows: Vec<(String, String, String, String, String, String, i64, Option<String>, String)> = sqlx::query_as(
        "SELECT t.id, t.name, t.email_domain, t.plan, t.status, t.currency,
           (SELECT COUNT(*) FROM users WHERE tenant_id = t.id),
           (SELECT GROUP_CONCAT(module, ',') FROM tenant_modules WHERE tenant_id = t.id),
           t.created_at
         FROM tenants t ORDER BY t.name",
    ).fetch_all(&st.db).await?;
    Ok(Json(json!({"items": rows.into_iter().map(|(i, n, d, pl, s, c, u, m, cr)| json!({
        "id": i, "name": n, "email_domain": d, "plan": pl, "status": s, "currency": c, "users": u,
        "modules": m.map(|x| x.split(',').map(String::from).collect::<Vec<_>>()).unwrap_or_default(), "created_at": cr
    })).collect::<Vec<_>>(), "catalogue": MODULES.iter().map(|(k, n)| json!({"key": k, "name": n})).collect::<Vec<_>>()})))
}

#[derive(Deserialize)]
struct NewTenant {
    name: Option<String>,
    email_domain: Option<String>,
    plan: Option<String>,
    currency: Option<String>,
    modules: Option<Vec<String>>,
    admin_name: Option<String>,
    admin_email: Option<String>,
}

async fn create_tenant(State(st): State<AppState>, p: PlatformUser, Json(b): Json<NewTenant>) -> AppResult<Json<Value>> {
    let name = req_str(&b.name, "Company name")?;
    let domain = req_str(&b.email_domain, "Company email domain")?.trim_start_matches('@').to_lowercase();
    if email_domain(&format!("x@{domain}")).is_none() {
        return Err(bad("Enter a domain like company.co.zw"));
    }
    let admin_email = normalize_email(&req_str(&b.admin_email, "Company Admin email")?);
    if email_domain(&admin_email).as_deref() != Some(domain.as_str()) {
        return Err(bad(format!("The Company Admin must use an @{domain} email.")));
    }
    let admin_name = req_str(&b.admin_name, "Company Admin name")?;
    let mods = b.modules.unwrap_or_default();
    if mods.iter().any(|m| !MODULES.iter().any(|(k, _)| k == m)) {
        return Err(bad("Unknown module."));
    }
    let tid = new_id();
    sqlx::query("INSERT INTO tenants (id, name, email_domain, plan, currency, created_at) VALUES (?,?,?,?,?,?)")
        .bind(&tid).bind(&name).bind(&domain).bind(b.plan.unwrap_or_else(|| "standard".into()))
        .bind(b.currency.unwrap_or_else(|| "USD".into())).bind(now())
        .execute(&st.db).await?;
    for m in &mods {
        sqlx::query("INSERT INTO tenant_modules (tenant_id, module, enabled_at) VALUES (?,?,?)").bind(&tid).bind(m).bind(now()).execute(&st.db).await?;
    }
    seed::default_groups(&st.db, &tid).await?;
    let uid = new_id();
    sqlx::query("INSERT INTO users (id, tenant_id, email, name, role, status, created_at) VALUES (?,?,?,?, 'company_admin', 'invited', ?)")
        .bind(&uid).bind(&tid).bind(&admin_email).bind(&admin_name).bind(now())
        .execute(&st.db).await?;
    auth::issue_password_link(&st, Realm::User, &uid, &admin_email, &admin_name, &name, true).await?;
    p.audit(&st, Some(&tid), "tenant.created", Some(&name), Some(&format!("admin={admin_email}"))).await;
    Ok(Json(json!({"id": tid})))
}

async fn get_tenant(State(st): State<AppState>, _p: PlatformUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    let t: Option<(String, String, String, String, String, String, String)> = sqlx::query_as(
        "SELECT id, name, email_domain, plan, status, currency, created_at FROM tenants WHERE id = ?",
    ).bind(&id).fetch_optional(&st.db).await?;
    let Some((tid, name, domain, plan, status, currency, created)) = t else { return Err(AppError::NotFound) };
    let modules: Vec<String> = sqlx::query_scalar("SELECT module FROM tenant_modules WHERE tenant_id = ?").bind(&tid).fetch_all(&st.db).await?;
    // Platform staff see only the company admins, not employee data.
    let admins = crate::db::all(sqlx::query(
        "SELECT u.id, u.name, u.email, u.status, u.job_title, u.created_at, u.avatar, EXISTS (SELECT 1 FROM departments hd WHERE hd.head_user_id = u.id) AS is_head,
                COALESCE((SELECT MAX(s.last_seen_at) FROM sessions s WHERE s.user_id = u.id), u.last_login) AS last_login
         FROM users u WHERE u.tenant_id = ? AND u.role = 'company_admin' ORDER BY u.name",
    ).bind(&tid), &st.db).await?;
    let (users, active): (i64, i64) = sqlx::query_as("SELECT COUNT(*), IFNULL(SUM(status='active'),0) FROM users WHERE tenant_id = ?")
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

async fn put_modules(State(st): State<AppState>, p: PlatformUser, Path(id): Path<String>, Json(b): Json<ModulesBody>) -> AppResult<Json<Value>> {
    if b.modules.iter().any(|m| !MODULES.iter().any(|(k, _)| k == m)) {
        return Err(bad("Unknown module."));
    }
    let exists: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tenants WHERE id = ?").bind(&id).fetch_one(&st.db).await?;
    if exists == 0 { return Err(AppError::NotFound); }
    let mut tx = st.db.begin().await?;
    sqlx::query("DELETE FROM tenant_modules WHERE tenant_id = ? AND module NOT IN (SELECT value FROM json_each(?))")
        .bind(&id).bind(serde_json::to_string(&b.modules).unwrap()).execute(&mut *tx).await?;
    for m in &b.modules {
        sqlx::query("INSERT OR IGNORE INTO tenant_modules (tenant_id, module, enabled_at) VALUES (?,?,?)").bind(&id).bind(m).bind(now()).execute(&mut *tx).await?;
    }
    sqlx::query("UPDATE tenants SET perm_version = perm_version + 1 WHERE id = ?").bind(&id).execute(&mut *tx).await?;
    tx.commit().await?;
    p.audit(&st, Some(&id), "tenant.modules_changed", Some(&id), Some(&b.modules.join(","))).await;
    Ok(Json(json!({"ok": true})))
}

#[derive(Deserialize)]
struct StatusBody { status: String }

async fn tenant_status(State(st): State<AppState>, p: PlatformUser, Path(id): Path<String>, Json(b): Json<StatusBody>) -> AppResult<Json<Value>> {
    if !["active", "suspended"].contains(&b.status.as_str()) { return Err(bad("Unknown status.")); }
    let r = sqlx::query("UPDATE tenants SET status = ? WHERE id = ?").bind(&b.status).bind(&id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(AppError::NotFound); }
    if b.status == "suspended" {
        sqlx::query("DELETE FROM sessions WHERE tenant_id = ?").bind(&id).execute(&st.db).await?;
    }
    p.audit(&st, Some(&id), &format!("tenant.{}", b.status), Some(&id), None).await;
    Ok(Json(json!({"ok": true})))
}

async fn ensure_company_admin(st: &AppState, tid: &str, uid: &str) -> AppResult<()> {
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users WHERE id = ? AND tenant_id = ? AND role = 'company_admin'")
        .bind(uid).bind(tid).fetch_one(&st.db).await?;
    if n == 0 { Err(AppError::NotFound) } else { Ok(()) }
}

#[derive(Deserialize)]
struct NewAdmin { name: Option<String>, email: Option<String> }

async fn add_admin(State(st): State<AppState>, p: PlatformUser, Path(id): Path<String>, Json(b): Json<NewAdmin>) -> AppResult<Json<Value>> {
    let (tname, domain): (String, String) = sqlx::query_as("SELECT name, email_domain FROM tenants WHERE id = ?")
        .bind(&id).fetch_optional(&st.db).await?.ok_or(AppError::NotFound)?;
    let email = normalize_email(&req_str(&b.email, "Email")?);
    if email_domain(&email).as_deref() != Some(domain.as_str()) {
        return Err(bad(format!("Use an @{domain} email.")));
    }
    let name = req_str(&b.name, "Name")?;
    let uid = new_id();
    sqlx::query("INSERT INTO users (id, tenant_id, email, name, role, status, created_at) VALUES (?,?,?,?, 'company_admin', 'invited', ?)")
        .bind(&uid).bind(&id).bind(&email).bind(&name).bind(now()).execute(&st.db).await?;
    auth::issue_password_link(&st, Realm::User, &uid, &email, &name, &tname, true).await?;
    p.audit(&st, Some(&id), "tenant.admin_added", Some(&email), None).await;
    Ok(Json(json!({"id": uid})))
}

async fn admin_send_link(State(st): State<AppState>, p: PlatformUser, Path((tid, uid)): Path<(String, String)>) -> AppResult<Json<Value>> {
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
async fn admin_status(State(st): State<AppState>, p: PlatformUser, Path((tid, uid)): Path<(String, String)>, Json(b): Json<AdminStatus>) -> AppResult<Json<Value>> {
    ensure_company_admin(&st, &tid, &uid).await?;
    let new = match b.status.as_str() {
        "suspended" => {
            let others: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users WHERE tenant_id = ? AND role = 'company_admin' AND status = 'active' AND id != ?")
                .bind(&tid).bind(&uid).fetch_one(&st.db).await?;
            if others == 0 { return Err(bad("This is the company's only active admin. Add another admin before suspending this one.")); }
            "suspended"
        }
        "active" => {
            let pw: Option<String> = sqlx::query_scalar("SELECT password_hash FROM users WHERE id = ?").bind(&uid).fetch_one(&st.db).await?;
            if pw.is_some() { "active" } else { "invited" }
        }
        _ => return Err(bad("Unknown status.")),
    };
    sqlx::query("UPDATE users SET status = ? WHERE id = ?").bind(new).bind(&uid).execute(&st.db).await?;
    if new == "suspended" { sqlx::query("DELETE FROM sessions WHERE user_id = ?").bind(&uid).execute(&st.db).await?; }
    p.audit(&st, Some(&tid), &format!("tenant.admin_{new}"), Some(&uid), None).await;
    Ok(Json(json!({"status": new})))
}

/// A company admin's uploaded photo, for the console's admin list.
async fn admin_photo(State(st): State<AppState>, _p: PlatformUser, Path((tid, uid)): Path<(String, String)>) -> AppResult<axum::response::Response> {
    ensure_company_admin(&st, &tid, &uid).await?;
    let bytes = tokio::fs::read(st.cfg.data_dir.join(format!("avatars/{tid}/{uid}.png"))).await.map_err(|_| AppError::NotFound)?;
    Ok(axum::response::Response::builder().header(axum::http::header::CONTENT_TYPE, "image/png").header(axum::http::header::CACHE_CONTROL, "private, max-age=86400")
        .body(axum::body::Body::from(bytes)).unwrap())
}

async fn admin_set_password(State(st): State<AppState>, p: PlatformUser, Path((tid, uid)): Path<(String, String)>, Json(b): Json<PwBody>) -> AppResult<Json<Value>> {
    ensure_company_admin(&st, &tid, &uid).await?;
    auth::admin_set_user_password(&st, &uid, &b.password).await?;
    p.audit(&st, Some(&tid), "tenant.admin_temporary_password_set", Some(&uid), None).await;
    Ok(Json(json!({"ok": true})))
}

async fn platform_audit(State(st): State<AppState>, _p: PlatformUser) -> AppResult<Json<Value>> {
    let rows: Vec<(i64, String, Option<String>, String, Option<String>, String, Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT a.id, a.created_at, t.name, a.actor_type, a.actor_email, a.action, a.target, a.detail
         FROM audit_log a LEFT JOIN tenants t ON t.id = a.tenant_id ORDER BY a.id DESC LIMIT 300",
    ).fetch_all(&st.db).await?;
    Ok(Json(json!({"items": rows.into_iter().map(|(i, tm, tn, at, ae, a, tg, d)| json!({
        "id": i, "time": tm, "tenant": tn, "actor_type": at, "actor": ae, "action": a, "target": tg, "detail": d
    })).collect::<Vec<_>>()})))
}

async fn staff(State(st): State<AppState>, _p: PlatformUser) -> AppResult<Json<Value>> {
    let rows: Vec<(String, String, String, String, Option<String>)> =
        sqlx::query_as("SELECT id, name, email, status, last_login FROM platform_users ORDER BY name").fetch_all(&st.db).await?;
    Ok(Json(json!({"items": rows.into_iter().map(|(i, n, e, s, l)| json!({"id": i, "name": n, "email": e, "status": s, "last_login": l})).collect::<Vec<_>>()})))
}

async fn invite_staff(State(st): State<AppState>, p: PlatformUser, Json(b): Json<NewAdmin>) -> AppResult<Json<Value>> {
    let email = normalize_email(&req_str(&b.email, "Email")?);
    if !valid_email(&email) { return Err(bad("Enter a valid email.")); }
    let name = req_str(&b.name, "Name")?;
    let id = new_id();
    sqlx::query("INSERT INTO platform_users (id, email, name, status, created_at) VALUES (?,?,?, 'invited', ?)")
        .bind(&id).bind(&email).bind(&name).bind(now()).execute(&st.db).await?;
    auth::issue_password_link(&st, Realm::Platform, &id, &email, &name, "CoreOps Platform", true).await?;
    p.audit(&st, None, "platform.staff_invited", Some(&email), None).await;
    Ok(Json(json!({"id": id})))
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/console/overview", get(overview))
        .route("/api/console/tenants", get(list_tenants).post(create_tenant))
        .route("/api/console/tenants/{id}", get(get_tenant))
        .route("/api/console/tenants/{id}/modules", put(put_modules))
        .route("/api/console/tenants/{id}/status", post(tenant_status))
        .route("/api/console/tenants/{id}/admins", post(add_admin))
        .route("/api/console/tenants/{tid}/admins/{uid}/send-link", post(admin_send_link))
        .route("/api/console/tenants/{tid}/admins/{uid}/set-password", post(admin_set_password))
        .route("/api/console/tenants/{tid}/admins/{uid}/status", post(admin_status))
        .route("/api/console/tenants/{tid}/admins/{uid}/photo", get(admin_photo))
        .route("/api/console/audit", get(platform_audit))
        .route("/api/console/staff", get(staff).post(invite_staff))
}
