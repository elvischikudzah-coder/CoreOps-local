//! Company Admin API. Every handler requires an adm.* permission, which only the
//! company_admin role can hold. Every query is scoped to the admin's own tenant.

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    routing::{get, post, put},
};
use chrono::Duration;
use serde::Deserialize;
use serde_json::{Value, json};

pub mod delete_users;

use crate::{
    auth::{self, AuthUser},
    error::{AppError, AppResult, bad},
    perms::{self, FEATURES, GRANTABLE_PORTALS, MODULES},
    state::AppState,
    util::*,
};

pub async fn bump_perm_version(st: &AppState, tenant_id: &str) -> AppResult<()> {
    crate::db::query("UPDATE tenants SET perm_version = perm_version + 1 WHERE id = ?")
        .bind(tenant_id)
        .execute(&st.db)
        .await?;
    Ok(())
}

async fn ensure_user_in_tenant(st: &AppState, tenant: &str, id: &str) -> AppResult<()> {
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM users WHERE id = ? AND tenant_id = ?")
        .bind(id)
        .bind(tenant)
        .fetch_one(&st.db)
        .await?;
    if n == 0 { Err(AppError::NotFound) } else { Ok(()) }
}

const ROLES: &[&str] = &["employee", "finance", "garage", "company_admin"];

// ------------------------------------------------------------------ dashboard

async fn summary(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("adm.users", "view")?;
    let t = &u.tenant_id;
    let (total, active, invited, suspended): (i64, i64, i64, i64) = crate::db::query_as(
        "SELECT COUNT(*), SUM(status='active'), SUM(status='invited'), SUM(status='suspended') FROM users WHERE tenant_id = ? AND status <> 'deleted'",
    ).bind(t).fetch_one(&st.db).await?;
    let guests: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM users WHERE tenant_id = ? AND guest_expires_at IS NOT NULL AND guest_expires_at > ?")
        .bind(t).bind(now()).fetch_one(&st.db).await?;
    let modules: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM tenant_modules WHERE tenant_id = ?").bind(t).fetch_one(&st.db).await?;
    let by_dept: Vec<(String, i64)> = crate::db::query_as(
        "SELECT COALESCE(d.name, 'Unassigned'), COUNT(*) FROM users u LEFT JOIN departments d ON d.id = u.department_id
         WHERE u.tenant_id = ? AND u.status <> 'deleted' GROUP BY 1 ORDER BY 2 DESC",
    ).bind(t).fetch_all(&st.db).await?;
    let by_role: Vec<(String, i64)> = crate::db::query_as("SELECT role, COUNT(*) FROM users WHERE tenant_id = ? AND status <> 'deleted' GROUP BY 1")
        .bind(t).fetch_all(&st.db).await?;
    let recent: Vec<(String, Option<String>, String, Option<String>)> = crate::db::query_as(
        "SELECT created_at, actor_email, action, target FROM audit_log WHERE tenant_id = ? AND actor_type <> 'platform' ORDER BY id DESC LIMIT 8",
    ).bind(t).fetch_all(&st.db).await?;
    let expiring: Vec<(String, String, String)> = crate::db::query_as(
        "SELECT name, email, guest_expires_at FROM users WHERE tenant_id = ? AND guest_expires_at > ? ORDER BY guest_expires_at LIMIT 5",
    ).bind(t).bind(now()).fetch_all(&st.db).await?;
    Ok(Json(json!({
        "cards": { "total": total, "active": active, "invited": invited, "suspended": suspended, "guests": guests, "modules": modules },
        "by_department": by_dept.into_iter().map(|(n, c)| json!({"name": n, "value": c})).collect::<Vec<_>>(),
        "by_role": by_role.into_iter().map(|(n, c)| json!({"name": n, "value": c})).collect::<Vec<_>>(),
        "recent": recent.into_iter().map(|(a, b, c, d)| json!({"time": a, "actor": b, "action": c, "target": d})).collect::<Vec<_>>(),
        "expiring_guests": expiring.into_iter().map(|(a, b, c)| json!({"name": a, "email": b, "expires": c})).collect::<Vec<_>>(),
    })))
}

// ------------------------------------------------------------------ users

#[derive(Deserialize)]
struct UserQuery {
    q: Option<String>,
    status: Option<String>,
    guests: Option<bool>,
}

#[derive(sqlx::FromRow, serde::Serialize)]
struct UserRow {
    id: String,
    name: String,
    email: String,
    employee_number: Option<String>,
    department_id: Option<String>,
    department: Option<String>,
    job_title: Option<String>,
    role: String,
    status: String,
    must_change_password: i64,
    guest_expires_at: Option<String>,
    last_login: Option<String>,
    created_at: String,
    groups: Option<String>,
    avatar: Option<String>,
    is_head: bool,
    last_active: Option<String>,
}

const USER_SELECT: &str = "SELECT u.id, u.name, u.email, u.employee_number, u.department_id, d.name AS department, u.job_title,
    u.role, u.status, u.must_change_password, u.guest_expires_at, u.last_login, u.created_at,
    (SELECT string_agg(g.name, ', ') FROM group_members gm JOIN groups g ON g.id = gm.group_id WHERE gm.user_id = u.id) AS groups,
    u.avatar, EXISTS (SELECT 1 FROM departments hd WHERE hd.head_user_id = u.id) AS is_head,
    COALESCE((SELECT MAX(s.last_seen_at) FROM sessions s WHERE s.user_id = u.id), u.last_login) AS last_active
    FROM users u LEFT JOIN departments d ON d.id = u.department_id";

#[derive(Deserialize)]
struct DeleteStart { ids: Vec<String> }
#[derive(Deserialize)]
struct DeleteConfirm { token: String, code: String }

/// Delete users, step 1: check them and show a code to type back.
async fn delete_start(State(st): State<AppState>, u: AuthUser, Json(b): Json<DeleteStart>) -> AppResult<Json<Value>> {
    u.require("adm.users", "manage")?;
    Ok(Json(delete_users::start(&st, &u.tenant_id, &delete_users::Actor::Company { id: &u.id }, &b.ids).await?))
}

/// Delete users, step 2: the code typed back.
async fn delete_confirm(State(st): State<AppState>, u: AuthUser, Json(b): Json<DeleteConfirm>) -> AppResult<Json<Value>> {
    u.require("adm.users", "manage")?;
    let (ids, removed, kept) = delete_users::confirm(&st, &u.tenant_id, &delete_users::Actor::Company { id: &u.id }, &b.token, &b.code).await?;
    u.audit(&st, "user.deleted", Some(&format!("{} user(s)", ids.len())), Some(&ids.join(","))).await;
    Ok(Json(json!({"deleted": ids.len(), "removed": removed, "kept_for_history": kept})))
}

async fn list_users(State(st): State<AppState>, u: AuthUser, Query(q): Query<UserQuery>) -> AppResult<Json<Value>> {
    u.require("adm.users", "view")?;
    let like = format!("%{}%", q.q.unwrap_or_default().trim());
    let rows: Vec<UserRow> = crate::db::query_as(&format!(
        "{USER_SELECT} WHERE u.tenant_id = ? AND u.status <> 'deleted' AND (u.name ILIKE ? OR u.email ILIKE ? OR COALESCE(u.employee_number,'') ILIKE ?)
         AND (? IS NULL OR u.status = ?) AND (? = 0 OR u.guest_expires_at IS NOT NULL) ORDER BY u.name"
    ))
    .bind(&u.tenant_id).bind(&like).bind(&like).bind(&like)
    .bind(&q.status).bind(&q.status)
    .bind(q.guests.unwrap_or(false) as i64)
    .fetch_all(&st.db).await?;
    Ok(Json(json!({ "items": rows })))
}

#[derive(Deserialize)]
struct NewUser {
    name: Option<String>,
    email: Option<String>,
    employee_number: Option<String>,
    department_id: Option<String>,
    job_title: Option<String>,
    role: Option<String>,
    group_ids: Option<Vec<String>>,
    guest_expires_at: Option<String>,
    /// "email" (default): send a set-password link. "password": admin sets a temporary password.
    delivery: Option<String>,
    temp_password: Option<String>,
}

/// Everything we keep about an employee is required: employee number, department and job title.
/// Guests and garage people don't have these. An employee number belongs to one person.
async fn check_details(st: &AppState, tenant: &str, id: &str, guest: bool, role: &str, number: &Option<String>, dept: &Option<String>, title: &Option<String>) -> AppResult<()> {
    let has = |v: &Option<String>| v.as_deref().is_some_and(|s| !s.trim().is_empty());
    if !guest && role != "garage" {
        if !has(number) { return Err(bad("Enter the employee number (on the employee card).")); }
        if !has(title) { return Err(bad("Enter the job title.")); }
        if !has(dept) { return Err(bad("Choose the department.")); }
    }
    if has(number) { crate::routes::account::department::number_is_free(st, tenant, number.as_deref().unwrap_or_default(), id).await?; }
    Ok(())
}

async fn create_user(State(st): State<AppState>, u: AuthUser, Json(b): Json<NewUser>) -> AppResult<Json<Value>> {
    u.require("adm.users", "create")?;
    let name = req_str(&b.name, "Name")?;
    let email = normalize_email(&req_str(&b.email, "Email")?);
    if !valid_email(&email) {
        return Err(bad("Enter a valid email address."));
    }
    let domain: String = crate::db::query_scalar("SELECT email_domain FROM tenants WHERE id = ?")
        .bind(&u.tenant_id).fetch_one(&st.db).await?;
    if email_domain(&email).as_deref() != Some(domain.as_str()) {
        return Err(bad(format!("Use a company email address ending in @{domain}.")));
    }
    let role = b.role.unwrap_or_else(|| "employee".into());
    if !ROLES.contains(&role.as_str()) {
        return Err(bad("Unknown role."));
    }
    if let Some(d) = b.department_id.as_ref().filter(|s| !s.is_empty()) {
        let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM departments WHERE id = ? AND tenant_id = ?")
            .bind(d).bind(&u.tenant_id).fetch_one(&st.db).await?;
        if n == 0 { return Err(bad("Unknown department.")); }
    }
    if b.delivery.as_deref() == Some("password") {
        check_password_policy(b.temp_password.as_deref().unwrap_or_default())?;
    }
    let guest = b.guest_expires_at.clone().filter(|s| !s.is_empty()).map(|d| format!("{d}T23:59:59Z"));
    let id = new_id();
    check_details(&st, &u.tenant_id, &id, guest.is_some(), &role, &b.employee_number, &b.department_id, &b.job_title).await?;
    let department = b.department_id.clone().filter(|s| !s.is_empty());
    crate::db::query(
        "INSERT INTO users (id, tenant_id, email, name, employee_number, department_id, job_title, role, status, guest_expires_at, created_at)
         VALUES (?,?,?,?,?,?,?,?, 'invited', ?, ?)",
    )
    .bind(&id).bind(&u.tenant_id).bind(&email).bind(&name)
    .bind(b.employee_number.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()))
    .bind(b.department_id.filter(|s| !s.is_empty()))
    .bind(b.job_title.filter(|s| !s.is_empty()))
    .bind(&role).bind(guest).bind(now())
    .execute(&st.db).await?;
    set_groups(&st, &u.tenant_id, &id, &b.group_ids.unwrap_or_default()).await?;
    // The groups the Company Admin linked to the department come with it.
    if let Some(d) = &department {
        crate::db::query("INSERT INTO group_members (group_id, user_id, tenant_id) SELECT group_id, ?, tenant_id FROM department_groups WHERE department_id = ? AND tenant_id = ? ON CONFLICT DO NOTHING")
            .bind(&id).bind(d).bind(&u.tenant_id).execute(&st.db).await?;
    }
    if b.delivery.as_deref() == Some("password") {
        auth::admin_set_user_password(&st, &id, b.temp_password.as_deref().unwrap_or_default()).await?;
    } else {
        auth::admin_send_user_link(&st, &id).await?;
    }
    bump_perm_version(&st, &u.tenant_id).await?;
    u.audit(&st, "user.created", Some(&email), Some(&format!("role={role}"))).await;
    Ok(Json(json!({ "id": id })))
}

async fn set_groups(st: &AppState, tenant: &str, user_id: &str, group_ids: &[String]) -> AppResult<()> {
    let mut tx = st.db.begin().await?;
    crate::db::query("DELETE FROM group_members WHERE user_id = ? AND tenant_id = ?")
        .bind(user_id).bind(tenant).execute(&mut *tx).await?;
    for g in group_ids {
        let row: Option<(i64, Option<i64>)> = crate::db::query_as("SELECT is_guest, guest_days FROM groups WHERE id = ? AND tenant_id = ?")
            .bind(g).bind(tenant).fetch_optional(&mut *tx).await?;
        let Some((is_guest, days)) = row else { return Err(bad("Unknown group.")) };
        crate::db::query("INSERT INTO group_members (group_id, user_id, tenant_id) VALUES (?,?,?)")
            .bind(g).bind(user_id).bind(tenant).execute(&mut *tx).await?;
        if is_guest == 1 {
            // Guests always get an expiry; default from the Guest group setting.
            let d = days.unwrap_or(30);
            crate::db::query("UPDATE users SET guest_expires_at = COALESCE(guest_expires_at, ?) WHERE id = ?")
                .bind(in_future(Duration::days(d))).bind(user_id).execute(&mut *tx).await?;
        }
    }
    tx.commit().await?;
    Ok(())
}

async fn get_user(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("adm.users", "view")?;
    let row: Option<UserRow> = crate::db::query_as(&format!("{USER_SELECT} WHERE u.id = ? AND u.tenant_id = ?"))
        .bind(&id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let Some(user) = row else { return Err(AppError::NotFound) };
    let groups: Vec<(String, String)> = crate::db::query_as(
        "SELECT g.id, g.name FROM group_members gm JOIN groups g ON g.id = gm.group_id WHERE gm.user_id = ? AND gm.tenant_id = ?",
    ).bind(&id).bind(&u.tenant_id).fetch_all(&st.db).await?;
    let overrides: Vec<(String, String, String)> = crate::db::query_as(
        "SELECT feature, action, effect FROM user_overrides WHERE user_id = ? AND tenant_id = ?",
    ).bind(&id).bind(&u.tenant_id).fetch_all(&st.db).await?;
    let eff = perms::effective(&st.db, &u.tenant_id, &id, &user.role).await?;
    // Source of each effective permission (which groups grant it, or override/role).
    let grants: Vec<(String, String, String)> = crate::db::query_as(
        "SELECT gp.feature, gp.action, g.name FROM group_permissions gp JOIN group_members gm ON gm.group_id = gp.group_id
         JOIN groups g ON g.id = gp.group_id WHERE gm.user_id = ? AND gp.tenant_id = ?",
    ).bind(&id).bind(&u.tenant_id).fetch_all(&st.db).await?;
    let mut effective = vec![];
    for (f, acts) in &eff.features {
        for a in acts {
            let mut src: Vec<String> = grants.iter().filter(|(gf, ga, _)| gf == f && ga == a).map(|(_, _, g)| g.clone()).collect();
            if overrides.iter().any(|(of, oa, e)| of == f && oa == a && e == "allow") { src.push("Per-person allow".into()); }
            if src.is_empty() { src.push("Role".into()); }
            let label = perms::feature(f).map(|x| x.label).unwrap_or("");
            effective.push(json!({"feature": f, "label": label, "action": a, "source": src}));
        }
    }
    let sessions: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM sessions WHERE user_id = ? AND expires_at > ?")
        .bind(&id).bind(now()).fetch_one(&st.db).await?;
    let two_step: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM users WHERE id = ? AND totp_secret IS NOT NULL").bind(&id).fetch_one(&st.db).await?;
    let activity: Vec<(String, String, Option<String>)> = crate::db::query_as(
        "SELECT created_at, action, target FROM audit_log WHERE tenant_id = ? AND actor_type <> 'platform' AND (actor_id = ? OR target = ?) ORDER BY id DESC LIMIT 20",
    ).bind(&u.tenant_id).bind(&id).bind(&user.email).fetch_all(&st.db).await?;
    Ok(Json(json!({
        "user": user,
        "groups": groups.into_iter().map(|(i, n)| json!({"id": i, "name": n})).collect::<Vec<_>>(),
        "overrides": overrides.into_iter().map(|(f, a, e)| json!({"feature": f, "action": a, "effect": e})).collect::<Vec<_>>(),
        "effective": effective,
        "portals": eff.portals,
        "active_sessions": sessions,
        "two_step": two_step != 0,
        "activity": activity.into_iter().map(|(t, a, g)| json!({"time": t, "action": a, "target": g})).collect::<Vec<_>>(),
    })))
}

#[derive(Deserialize)]
struct EditUser {
    name: Option<String>,
    employee_number: Option<String>,
    department_id: Option<String>,
    job_title: Option<String>,
    role: Option<String>,
    guest_expires_at: Option<String>,
}

async fn update_user(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<EditUser>) -> AppResult<Json<Value>> {
    u.require("adm.users", "edit")?;
    ensure_user_in_tenant(&st, &u.tenant_id, &id).await?;
    let role = b.role.unwrap_or_else(|| "employee".into());
    if !ROLES.contains(&role.as_str()) { return Err(bad("Unknown role.")); }
    if id == u.id && role != "company_admin" {
        return Err(bad("You cannot remove your own Company Admin role."));
    }
    if let Some(d) = b.department_id.as_ref().filter(|s| !s.is_empty()) {
        let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM departments WHERE id = ? AND tenant_id = ?")
            .bind(d).bind(&u.tenant_id).fetch_one(&st.db).await?;
        if n == 0 { return Err(bad("Unknown department.")); }
    }
    let guest = b.guest_expires_at.filter(|s| !s.is_empty()).map(|d| if d.len() == 10 { format!("{d}T23:59:59Z") } else { d });
    check_details(&st, &u.tenant_id, &id, guest.is_some(), &role, &b.employee_number, &b.department_id, &b.job_title).await?;
    crate::db::query(
        "UPDATE users SET name = ?, employee_number = ?, department_id = ?, job_title = ?, role = ?, guest_expires_at = ?
         WHERE id = ? AND tenant_id = ?",
    )
    .bind(req_str(&b.name, "Name")?)
    .bind(b.employee_number.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()))
    .bind(b.department_id.filter(|s| !s.is_empty()))
    .bind(b.job_title.filter(|s| !s.is_empty()))
    .bind(&role).bind(guest).bind(&id).bind(&u.tenant_id)
    .execute(&st.db).await?;
    bump_perm_version(&st, &u.tenant_id).await?;
    u.audit(&st, "user.updated", Some(&id), Some(&format!("role={role}"))).await;
    Ok(Json(json!({ "ok": true })))
}

async fn send_link(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("adm.users", "manage")?;
    ensure_user_in_tenant(&st, &u.tenant_id, &id).await?;
    auth::admin_send_user_link(&st, &id).await?;
    u.audit(&st, "user.password_link_sent", Some(&id), None).await;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct PwBody { password: String }

async fn set_password(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<PwBody>) -> AppResult<Json<Value>> {
    u.require("adm.users", "manage")?;
    ensure_user_in_tenant(&st, &u.tenant_id, &id).await?;
    if id == u.id { return Err(bad("Use Profile → Security to change your own password.")); }
    auth::admin_set_user_password(&st, &id, &b.password).await?;
    u.audit(&st, "user.temporary_password_set", Some(&id), None).await;
    Ok(Json(json!({ "ok": true })))
}

/// The person lost their authenticator and recovery codes: they set up a new one at the next sign-in.
/// Company Admins only, and never for yourself (someone at your unlocked computer could do that).
async fn reset_two_step(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("adm.users", "manage")?;
    if u.role != "company_admin" { return Err(bad("Only a Company Admin can reset two-step sign-in.")); }
    ensure_user_in_tenant(&st, &u.tenant_id, &id).await?;
    if id == u.id { return Err(bad("Another Company Admin must reset your two-step sign-in.")); }
    let email: String = crate::db::query_scalar("SELECT email FROM users WHERE id = ?").bind(&id).fetch_one(&st.db).await?;
    auth::reset_two_step(&st.db, auth::Realm::User, &email).await?;
    u.audit(&st, "user.two_step_reset", Some(&email), None).await;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct StatusBody { status: String }

async fn set_status(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<StatusBody>) -> AppResult<Json<Value>> {
    u.require("adm.users", "manage")?;
    ensure_user_in_tenant(&st, &u.tenant_id, &id).await?;
    if id == u.id { return Err(bad("You cannot suspend your own account.")); }
    let new = match b.status.as_str() {
        "suspended" => "suspended",
        "active" => {
            let has_pw: Option<String> = crate::db::query_scalar("SELECT password_hash FROM users WHERE id = ?").bind(&id).fetch_one(&st.db).await?;
            if has_pw.is_some() { "active" } else { "invited" }
        }
        _ => return Err(bad("Unknown status.")),
    };
    crate::db::query("UPDATE users SET status = ? WHERE id = ? AND tenant_id = ?").bind(new).bind(&id).bind(&u.tenant_id).execute(&st.db).await?;
    if new == "suspended" {
        crate::db::query("DELETE FROM sessions WHERE user_id = ?").bind(&id).execute(&st.db).await?;
    }
    u.audit(&st, &format!("user.{new}"), Some(&id), None).await;
    Ok(Json(json!({ "ok": true, "status": new })))
}

#[derive(Deserialize)]
struct GroupsBody { group_ids: Vec<String> }

async fn put_user_groups(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<GroupsBody>) -> AppResult<Json<Value>> {
    u.require("adm.groups", "manage")?;
    ensure_user_in_tenant(&st, &u.tenant_id, &id).await?;
    set_groups(&st, &u.tenant_id, &id, &b.group_ids).await?;
    bump_perm_version(&st, &u.tenant_id).await?;
    u.audit(&st, "user.groups_changed", Some(&id), Some(&b.group_ids.join(","))).await;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct Override { feature: String, action: String, effect: String }
#[derive(Deserialize)]
struct OverridesBody { overrides: Vec<Override> }

async fn put_overrides(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<OverridesBody>) -> AppResult<Json<Value>> {
    u.require("adm.groups", "manage")?;
    ensure_user_in_tenant(&st, &u.tenant_id, &id).await?;
    let mut tx = st.db.begin().await?;
    crate::db::query("DELETE FROM user_overrides WHERE user_id = ? AND tenant_id = ?").bind(&id).bind(&u.tenant_id).execute(&mut *tx).await?;
    for o in &b.overrides {
        let f = perms::feature(&o.feature).ok_or_else(|| bad("Unknown feature."))?;
        if f.portal == "admin" || !f.actions.contains(&o.action.as_str()) || !(o.effect == "allow" || o.effect == "deny") {
            return Err(bad("Invalid override."));
        }
        crate::db::query("INSERT INTO user_overrides (tenant_id, user_id, feature, action, effect) VALUES (?,?,?,?,?) ON CONFLICT (user_id, feature, action) DO UPDATE SET tenant_id = excluded.tenant_id, effect = excluded.effect")
            .bind(&u.tenant_id).bind(&id).bind(&o.feature).bind(&o.action).bind(&o.effect).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    bump_perm_version(&st, &u.tenant_id).await?;
    u.audit(&st, "user.overrides_changed", Some(&id), Some(&format!("{} overrides", b.overrides.len()))).await;
    Ok(Json(json!({ "ok": true })))
}

// ------------------------------------------------------------------ departments

async fn list_departments(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require_any(&[("adm.departments", "view"), ("adm.users", "view")])?;
    let items = crate::db::all(crate::db::query(
        "SELECT d.id, d.name, d.code, (SELECT COUNT(*) FROM users WHERE department_id = d.id) AS employees, d.created_at,
                d.head_user_id, h.name AS head_name, h.avatar AS head_avatar
         FROM departments d LEFT JOIN users h ON h.id = d.head_user_id WHERE d.tenant_id = ? ORDER BY d.name",
    ).bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({ "items": items })))
}

#[derive(Deserialize)]
struct NewDept { name: Option<String>, code: Option<String> }

async fn create_department(State(st): State<AppState>, u: AuthUser, Json(b): Json<NewDept>) -> AppResult<Json<Value>> {
    u.require("adm.departments", "manage")?;
    let name = req_str(&b.name, "Name")?;
    let code = req_str(&b.code, "Code")?.to_uppercase();
    let id = new_id();
    crate::db::query("INSERT INTO departments (id, tenant_id, name, code, created_at) VALUES (?,?,?,?,?)")
        .bind(&id).bind(&u.tenant_id).bind(&name).bind(&code).bind(now()).execute(&st.db).await?;
    u.audit(&st, "department.created", Some(&name), None).await;
    Ok(Json(json!({ "id": id })))
}

// ------------------------------------------------------------------ groups

async fn catalog(State(_st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("adm.groups", "view")?;
    let features: Vec<Value> = FEATURES.iter()
        .filter(|f| f.portal != "admin" && !perms::AUTO_FEATURES.contains(&f.key))
        .filter(|f| f.module.map(|m| u.perms.modules.iter().any(|x| x == m)).unwrap_or(true))
        .map(|f| json!({"key": f.key, "label": f.label, "portal": f.portal, "module": f.module, "actions": f.actions}))
        .collect();
    Ok(Json(json!({
        "features": features,
        "portals": GRANTABLE_PORTALS,
        "actions": perms::ACTIONS,
    })))
}

async fn list_groups(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require_any(&[("adm.groups", "view"), ("adm.users", "view")])?;
    let rows: Vec<(String, String, String, i64, Option<i64>, i64, i64, Option<String>, Option<String>)> = crate::db::query_as(
        "SELECT g.id, g.name, g.description, g.is_guest, g.guest_days,
           (SELECT COUNT(*) FROM group_members WHERE group_id = g.id),
           (SELECT COUNT(DISTINCT feature) FROM group_permissions WHERE group_id = g.id),
           (SELECT string_agg(portal, ',') FROM group_portals WHERE group_id = g.id),
           g.created_at
         FROM groups g WHERE g.tenant_id = ? ORDER BY g.name",
    ).bind(&u.tenant_id).fetch_all(&st.db).await?;
    // A few members per group, for the avatar stack in the list.
    let preview: Vec<(String, String, String, Option<String>)> = crate::db::query_as(
        "SELECT gm.group_id, u.id, u.name, u.avatar FROM group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.tenant_id = ? ORDER BY u.name",
    ).bind(&u.tenant_id).fetch_all(&st.db).await?;
    Ok(Json(json!({ "items": rows.into_iter().map(|(i, n, d, g, gd, m, f, p, c)| {
        let people: Vec<Value> = preview.iter().filter(|x| x.0 == i).take(4).map(|x| json!({"id": x.1, "name": x.2, "avatar": x.3})).collect();
        json!({
            "id": i, "name": n, "description": d, "is_guest": g == 1, "guest_days": gd, "members": m, "features": f,
            "portals": p.map(|s| s.split(',').map(String::from).collect::<Vec<_>>()).unwrap_or_default(),
            "created_at": c, "preview": people,
        })
    }).collect::<Vec<_>>() })))
}

async fn get_group(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("adm.groups", "view")?;
    let g: Option<(String, String, String, i64, Option<i64>)> = crate::db::query_as(
        "SELECT id, name, description, is_guest, guest_days FROM groups WHERE id = ? AND tenant_id = ?",
    ).bind(&id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let Some((gid, name, desc, is_guest, guest_days)) = g else { return Err(AppError::NotFound) };
    let perms_: Vec<(String, String)> = crate::db::query_as("SELECT feature, action FROM group_permissions WHERE group_id = ?")
        .bind(&gid).fetch_all(&st.db).await?;
    let portals: Vec<String> = crate::db::query_scalar("SELECT portal FROM group_portals WHERE group_id = ?").bind(&gid).fetch_all(&st.db).await?;
    let members: Vec<(String, String, String)> = crate::db::query_as(
        "SELECT u.id, u.name, u.email FROM group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.group_id = ? ORDER BY u.name",
    ).bind(&gid).fetch_all(&st.db).await?;
    Ok(Json(json!({
        "id": gid, "name": name, "description": desc, "is_guest": is_guest == 1, "guest_days": guest_days,
        "permissions": perms_.into_iter().map(|(f, a)| json!({"feature": f, "action": a})).collect::<Vec<_>>(),
        "portals": portals,
        "members": members.into_iter().map(|(i, n, e)| json!({"id": i, "name": n, "email": e})).collect::<Vec<_>>(),
    })))
}

#[derive(Deserialize)]
struct Perm { feature: String, action: String }
#[derive(Deserialize)]
struct GroupBody {
    name: Option<String>,
    description: Option<String>,
    is_guest: Option<bool>,
    guest_days: Option<i64>,
    permissions: Option<Vec<Perm>>,
    portals: Option<Vec<String>>,
    member_ids: Option<Vec<String>>,
}

async fn save_group(st: &AppState, u: &AuthUser, id: &str, b: GroupBody, create: bool) -> AppResult<()> {
    let name = req_str(&b.name, "Group name")?;
    let mut tx = st.db.begin().await?;
    if create {
        crate::db::query("INSERT INTO groups (id, tenant_id, name, description, is_guest, guest_days, created_at) VALUES (?,?,?,?,?,?,?)")
            .bind(id).bind(&u.tenant_id).bind(&name).bind(b.description.clone().unwrap_or_default())
            .bind(b.is_guest.unwrap_or(false) as i64).bind(b.guest_days).bind(now())
            .execute(&mut *tx).await?;
    } else {
        let r = crate::db::query("UPDATE groups SET name = ?, description = ?, is_guest = ?, guest_days = ? WHERE id = ? AND tenant_id = ?")
            .bind(&name).bind(b.description.clone().unwrap_or_default())
            .bind(b.is_guest.unwrap_or(false) as i64).bind(b.guest_days).bind(id).bind(&u.tenant_id)
            .execute(&mut *tx).await?;
        if r.rows_affected() == 0 { return Err(AppError::NotFound); }
    }
    if let Some(ps) = &b.permissions {
        crate::db::query("DELETE FROM group_permissions WHERE group_id = ?").bind(id).execute(&mut *tx).await?;
        for p in ps {
            let f = perms::feature(&p.feature).ok_or_else(|| bad("Unknown feature."))?;
            if f.portal == "admin" || !f.actions.contains(&p.action.as_str()) {
                return Err(bad(format!("“{}” cannot be granted through a group.", f.label)));
            }
            crate::db::query("INSERT INTO group_permissions (group_id, tenant_id, feature, action) VALUES (?,?,?,?) ON CONFLICT DO NOTHING")
                .bind(id).bind(&u.tenant_id).bind(&p.feature).bind(&p.action).execute(&mut *tx).await?;
        }
    }
    if let Some(portals) = &b.portals {
        crate::db::query("DELETE FROM group_portals WHERE group_id = ?").bind(id).execute(&mut *tx).await?;
        for p in portals {
            if !GRANTABLE_PORTALS.contains(&p.as_str()) {
                return Err(bad("This portal cannot be linked through a group."));
            }
            crate::db::query("INSERT INTO group_portals (group_id, tenant_id, portal) VALUES (?,?,?)")
                .bind(id).bind(&u.tenant_id).bind(p).execute(&mut *tx).await?;
        }
    }
    if let Some(members) = &b.member_ids {
        crate::db::query("DELETE FROM group_members WHERE group_id = ?").bind(id).execute(&mut *tx).await?;
        for m in members {
            let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM users WHERE id = ? AND tenant_id = ?")
                .bind(m).bind(&u.tenant_id).fetch_one(&mut *tx).await?;
            if n == 0 { return Err(bad("Unknown user.")); }
            crate::db::query("INSERT INTO group_members (group_id, user_id, tenant_id) VALUES (?,?,?)")
                .bind(id).bind(m).bind(&u.tenant_id).execute(&mut *tx).await?;
            if b.is_guest.unwrap_or(false) {
                crate::db::query("UPDATE users SET guest_expires_at = COALESCE(guest_expires_at, ?) WHERE id = ?")
                    .bind(in_future(Duration::days(b.guest_days.unwrap_or(30)))).bind(m).execute(&mut *tx).await?;
            }
        }
    }
    tx.commit().await?;
    bump_perm_version(st, &u.tenant_id).await?;
    u.audit(st, if create { "group.created" } else { "group.updated" }, Some(&name), None).await;
    Ok(())
}

async fn create_group(State(st): State<AppState>, u: AuthUser, Json(b): Json<GroupBody>) -> AppResult<Json<Value>> {
    u.require("adm.groups", "manage")?;
    let id = new_id();
    save_group(&st, &u, &id, b, true).await?;
    Ok(Json(json!({ "id": id })))
}

async fn update_group(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<GroupBody>) -> AppResult<Json<Value>> {
    u.require("adm.groups", "manage")?;
    save_group(&st, &u, &id, b, false).await?;
    Ok(Json(json!({ "ok": true })))
}

async fn delete_group(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("adm.groups", "manage")?;
    let r = crate::db::query("DELETE FROM groups WHERE id = ? AND tenant_id = ?").bind(&id).bind(&u.tenant_id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(AppError::NotFound); }
    bump_perm_version(&st, &u.tenant_id).await?;
    u.audit(&st, "group.deleted", Some(&id), None).await;
    Ok(Json(json!({ "ok": true })))
}

// ------------------------------------------------------------------ modules, audit, settings

async fn modules(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("adm.modules", "view")?;
    // available = switched on for the company by the platform; in_use = the company's own switch.
    let enabled: Vec<(String, String, Option<i64>, Option<String>)> = crate::db::query_as(
        "SELECT m.module, m.enabled_at, s.enabled, s.updated_at FROM tenant_modules m
         LEFT JOIN tenant_module_settings s ON s.tenant_id = m.tenant_id AND s.module = m.module WHERE m.tenant_id = ?")
        .bind(&u.tenant_id).fetch_all(&st.db).await?;
    let items: Vec<Value> = MODULES.iter().map(|(k, n)| {
        let e = enabled.iter().find(|(m, ..)| m == k);
        json!({"key": k, "name": n, "enabled": e.is_some(), "enabled_at": e.map(|x| x.1.clone()),
               "in_use": e.map(|x| x.2.unwrap_or(1) == 1).unwrap_or(false), "switched_at": e.and_then(|x| x.3.clone())})
    }).collect();
    Ok(Json(json!({ "items": items, "core": ["Receipts", "Petty cash", "Requests", "Users, groups and roles"] })))
}

#[derive(Deserialize)]
struct ModuleSwitch { in_use: bool }

/// Company Admin switches a module the platform made available on or off for the company.
/// Off hides its menus and blocks its pages and API (permission engine); its data is kept.
async fn switch_module(State(st): State<AppState>, u: AuthUser, Path(key): Path<String>, Json(b): Json<ModuleSwitch>) -> AppResult<Json<Value>> {
    u.require("adm.modules", "manage")?;
    if !MODULES.iter().any(|(k, _)| *k == key) { return Err(AppError::NotFound); }
    let available: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM tenant_modules WHERE tenant_id = ? AND module = ?")
        .bind(&u.tenant_id).bind(&key).fetch_one(&st.db).await?;
    if available == 0 { return Err(bad("This module isn't available for your company. Ask the Vantora platform team to enable it.")); }
    crate::db::query("INSERT INTO tenant_module_settings (tenant_id, module, enabled, updated_by, updated_at) VALUES (?,?,?,?,?)
                 ON CONFLICT (tenant_id, module) DO UPDATE SET enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = excluded.updated_at")
        .bind(&u.tenant_id).bind(&key).bind(b.in_use as i64).bind(&u.id).bind(now()).execute(&st.db).await?;
    bump_perm_version(&st, &u.tenant_id).await?;
    u.audit(&st, if b.in_use { "module.switched_on" } else { "module.switched_off" }, Some(&key), None).await;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct AuditQuery { q: Option<String> }

/// The company's audit log. Changes made by Vantora operators (Super Admin console) are kept in
/// the platform's own log and are not shown to the company.
async fn audit_log(State(st): State<AppState>, u: AuthUser, Query(q): Query<AuditQuery>) -> AppResult<Json<Value>> {
    u.require("adm.audit", "view")?;
    let like = format!("%{}%", q.q.unwrap_or_default());
    let rows: Vec<(i64, String, String, Option<String>, String, Option<String>, Option<String>)> = crate::db::query_as(
        "SELECT id, created_at, actor_type, actor_email, action, target, detail FROM audit_log
         WHERE tenant_id = ? AND actor_type <> 'platform' AND (action ILIKE ? OR COALESCE(actor_email,'') ILIKE ? OR COALESCE(target,'') ILIKE ?) ORDER BY id DESC LIMIT 300",
    ).bind(&u.tenant_id).bind(&like).bind(&like).bind(&like).fetch_all(&st.db).await?;
    Ok(Json(json!({ "items": rows.into_iter().map(|(i, t, at, ae, a, tg, d)| json!({
        "id": i, "time": t, "actor_type": at, "actor": ae, "action": a, "target": tg, "detail": d
    })).collect::<Vec<_>>() })))
}

async fn get_settings(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("adm.settings", "view")?;
    let (name, domain, currency, tz, plan, sv): (String, String, String, String, String, Option<String>) = crate::db::query_as(
        "SELECT name, email_domain, currency, timezone, plan, street_view_token FROM tenants WHERE id = ?",
    ).bind(&u.tenant_id).fetch_one(&st.db).await?;
    Ok(Json(json!({"name": name, "email_domain": domain, "currency": currency, "timezone": tz, "plan": plan,
        "street_view": sv.as_deref().is_some_and(|t| !t.is_empty())})))
}

#[derive(Deserialize)]
struct SettingsBody { currency: Option<String>, timezone: Option<String>, street_view_token: Option<String> }

async fn put_settings(State(st): State<AppState>, u: AuthUser, Json(b): Json<SettingsBody>) -> AppResult<Json<Value>> {
    u.require("adm.settings", "manage")?;
    let cur = req_str(&b.currency, "Currency")?.to_uppercase();
    if !["USD", "ZWG", "ZAR"].contains(&cur.as_str()) { return Err(bad("Choose USD, ZWG or ZAR.")); }
    crate::db::query("UPDATE tenants SET currency = ?, timezone = ? WHERE id = ?")
        .bind(&cur).bind(req_str(&b.timezone, "Time zone")?).bind(&u.tenant_id).execute(&st.db).await?;
    // Absent: unchanged. Empty: street view off. Otherwise a Mapillary client token ("MLY|…").
    if let Some(t) = &b.street_view_token {
        let t = t.trim();
        if !t.is_empty() && (t.len() > 200 || !t.starts_with("MLY|") || t.chars().any(|c| c.is_whitespace())) {
            return Err(bad("Paste the Mapillary client token. It starts with MLY|."));
        }
        crate::db::query("UPDATE tenants SET street_view_token = ? WHERE id = ?")
            .bind(if t.is_empty() { None } else { Some(crate::infra::crypt::seal_text(t)) }).bind(&u.tenant_id).execute(&st.db).await?;
        u.audit(&st, "settings.street_view", None, Some(if t.is_empty() { "off" } else { "on" })).await;
    }
    u.audit(&st, "settings.updated", None, Some(&cur)).await;
    Ok(Json(json!({ "ok": true })))
}

// ------------------------------------------------------------------ module access
// One card per small module; the admin adds or removes people directly. Adding writes
// per-person "allow" overrides; removing someone who still has it through a group writes
// "deny" overrides, so they lose only this module and keep the rest of the group.

fn assignable(f: &perms::Feature, modules: &[String]) -> bool {
    f.portal != "admin" && !perms::is_umbrella(f.key) && !perms::AUTO_FEATURES.contains(&f.key) && f.module.map(|m| modules.iter().any(|x| x == m)).unwrap_or(true)
}

async fn module_access(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("adm.groups", "view")?;
    let t = &u.tenant_id;
    let people: Vec<(String, String, String, String, Option<String>, Option<String>)> = crate::db::query_as(
        "SELECT u.id, u.name, u.email, u.role, u.job_title, d.name FROM users u LEFT JOIN departments d ON d.id = u.department_id
         WHERE u.tenant_id = ? AND u.status != 'suspended' ORDER BY u.name",
    ).bind(t).fetch_all(&st.db).await?;
    let grants: Vec<(String, String, String)> = crate::db::query_as(
        "SELECT gm.user_id, gp.feature, g.name FROM group_permissions gp JOIN group_members gm ON gm.group_id = gp.group_id
         JOIN groups g ON g.id = gp.group_id WHERE gp.tenant_id = ?",
    ).bind(t).fetch_all(&st.db).await?;
    let overrides: Vec<(String, String, String)> = crate::db::query_as(
        "SELECT user_id, feature, effect FROM user_overrides WHERE tenant_id = ?",
    ).bind(t).fetch_all(&st.db).await?;
    let mut eff = std::collections::HashMap::new();
    for p in &people {
        eff.insert(p.0.clone(), perms::effective(&st.db, t, &p.0, &p.3).await?);
    }
    let modules: Vec<Value> = FEATURES.iter().filter(|f| assignable(f, &u.perms.modules)).map(|f| {
        // Group sources include umbrella grants that expand into this module.
        let umbrellas: Vec<&str> = perms::EXPANDS.iter().filter(|e| e.2 == f.key).map(|e| e.0).collect();
        let members: Vec<Value> = people.iter().filter_map(|p| {
            let e = eff.get(&p.0)?;
            let acts = e.features.get(f.key)?;
            let mut groups: Vec<&str> = grants.iter().filter(|g| g.0 == p.0 && (g.1 == f.key || umbrellas.contains(&g.1.as_str()))).map(|g| g.2.as_str()).collect();
            groups.sort(); groups.dedup();
            let direct = overrides.iter().any(|o| o.0 == p.0 && o.1 == f.key && o.2 == "allow");
            Some(json!({"id": p.0, "name": p.1, "email": p.2, "role": p.3, "job_title": p.4, "department": p.5,
                        "actions": acts, "direct": direct, "groups": groups}))
        }).collect();
        let removed: Vec<Value> = people.iter()
            .filter(|p| overrides.iter().any(|o| o.0 == p.0 && o.1 == f.key && o.2 == "deny"))
            .filter(|p| eff.get(&p.0).map(|e| !e.has(f.key)).unwrap_or(true))
            .map(|p| json!({"id": p.0, "name": p.1, "email": p.2}))
            .collect();
        json!({"key": f.key, "label": f.label, "portal": f.portal, "module": f.module, "actions": f.actions, "members": members, "removed": removed})
    }).collect();
    let people: Vec<Value> = people.into_iter().map(|p| json!({"id": p.0, "name": p.1, "email": p.2, "role": p.3, "job_title": p.4, "department": p.5})).collect();
    Ok(Json(json!({"modules": modules, "people": people})))
}

#[derive(Deserialize)]
struct AddMember { user_id: String, actions: Option<Vec<String>> }

/// Explains why an assignment has no effect yet (portal not linked, Garage role, ...).
fn blocked_reason(f: &perms::Feature, role: &str) -> String {
    if role == "garage" {
        "Garage users can only use Garage features, so this has no effect for them.".into()
    } else if f.portal == "finance" {
        "They also need the Finance portal: add them to a group with Finance portal access (Roles and Groups → Cross-portal access).".into()
    } else if f.portal == "garage" {
        "They also need the Garage portal: add them to a group with Garage portal access.".into()
    } else {
        "They also need the Employee portal: add them to a group with Employee portal access.".into()
    }
}

async fn add_module_member(State(st): State<AppState>, u: AuthUser, Path(key): Path<String>, Json(b): Json<AddMember>) -> AppResult<Json<Value>> {
    u.require("adm.groups", "manage")?;
    let f = perms::feature(&key).filter(|f| assignable(f, &u.perms.modules)).ok_or(AppError::NotFound)?;
    let role: Option<(String, String)> = crate::db::query_as("SELECT role, name FROM users WHERE id = ? AND tenant_id = ?")
        .bind(&b.user_id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let (role, name) = role.ok_or(AppError::NotFound)?;
    let actions: Vec<&str> = match &b.actions {
        Some(a) if !a.is_empty() => {
            if let Some(bad_a) = a.iter().find(|x| !f.actions.contains(&x.as_str())) { return Err(bad(format!("{} has no \"{bad_a}\" action.", f.label))); }
            a.iter().map(String::as_str).collect()
        }
        _ => f.actions.to_vec(),
    };
    let mut tx = st.db.begin().await?;
    // Lift any earlier removal, then allow the chosen actions.
    crate::db::query("DELETE FROM user_overrides WHERE tenant_id = ? AND user_id = ? AND feature = ?")
        .bind(&u.tenant_id).bind(&b.user_id).bind(&key).execute(&mut *tx).await?;
    for a in &actions {
        crate::db::query("INSERT INTO user_overrides (tenant_id, user_id, feature, action, effect) VALUES (?,?,?,?, 'allow')")
            .bind(&u.tenant_id).bind(&b.user_id).bind(&key).bind(a).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    bump_perm_version(&st, &u.tenant_id).await?;
    u.audit(&st, "module.member_added", Some(&b.user_id), Some(&format!("{key}: {}", actions.join(", ")))).await;
    let now_eff = perms::effective(&st.db, &u.tenant_id, &b.user_id, &role).await?;
    let warning = (!now_eff.has(&key)).then(|| format!("{name} was added, but can't use {} yet. {}", f.label, blocked_reason(f, &role)));
    Ok(Json(json!({"ok": true, "warning": warning})))
}

async fn remove_module_member(State(st): State<AppState>, u: AuthUser, Path((key, uid)): Path<(String, String)>) -> AppResult<Json<Value>> {
    u.require("adm.groups", "manage")?;
    let f = perms::feature(&key).filter(|f| assignable(f, &u.perms.modules)).ok_or(AppError::NotFound)?;
    let role: Option<(String, String)> = crate::db::query_as("SELECT role, name FROM users WHERE id = ? AND tenant_id = ?")
        .bind(&uid).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let (role, name) = role.ok_or(AppError::NotFound)?;
    crate::db::query("DELETE FROM user_overrides WHERE tenant_id = ? AND user_id = ? AND feature = ?")
        .bind(&u.tenant_id).bind(&uid).bind(&key).execute(&st.db).await?;
    // Still has it through a group? Deny just this module for this person.
    let still = perms::effective(&st.db, &u.tenant_id, &uid, &role).await?;
    let note = if still.has(&key) {
        for a in f.actions {
            crate::db::query("INSERT INTO user_overrides (tenant_id, user_id, feature, action, effect) VALUES (?,?,?,?, 'deny') ON CONFLICT (user_id, feature, action) DO UPDATE SET tenant_id = excluded.tenant_id, effect = excluded.effect")
                .bind(&u.tenant_id).bind(&uid).bind(&key).bind(a).execute(&st.db).await?;
        }
        Some(format!("{name} gets {} through a group, so it was blocked for them only. Their other group access is unchanged.", f.label))
    } else { None };
    bump_perm_version(&st, &u.tenant_id).await?;
    u.audit(&st, "module.member_removed", Some(&uid), Some(&key)).await;
    Ok(Json(json!({"ok": true, "note": note})))
}

/// The Company Admin API does not exist for anyone else: non-admins get 404, not 403.
async fn admins_only(u: AuthUser, req: axum::extract::Request, next: axum::middleware::Next) -> Result<axum::response::Response, AppError> {
    if u.role != "company_admin" {
        return Err(AppError::NotFound);
    }
    Ok(next.run(req).await)
}

pub fn routes(st: AppState) -> Router<AppState> {
    Router::new()
        .route("/api/admin/summary", get(summary))
        .route("/api/admin/users", get(list_users).post(create_user))
        .route("/api/admin/users/{id}", get(get_user).put(update_user))
        .route("/api/admin/users/delete/start", post(delete_start))
        .route("/api/admin/users/delete", post(delete_confirm))
        .route("/api/admin/users/{id}/send-link", post(send_link))
        .route("/api/admin/users/{id}/set-password", post(set_password))
        .route("/api/admin/users/{id}/reset-two-step", post(reset_two_step))
        .route("/api/admin/users/{id}/status", post(set_status))
        .route("/api/admin/users/{id}/groups", put(put_user_groups))
        .route("/api/admin/users/{id}/overrides", put(put_overrides))
        .route("/api/admin/departments", get(list_departments).post(create_department))
        .route("/api/admin/catalog", get(catalog))
        .route("/api/admin/groups", get(list_groups).post(create_group))
        .route("/api/admin/groups/{id}", get(get_group).put(update_group).delete(delete_group))
        .route("/api/admin/modules", get(modules))
        .route("/api/admin/modules/{key}", put(switch_module))
        .route("/api/admin/module-access", get(module_access))
        .route("/api/admin/module-access/{key}/members", post(add_module_member))
        .route("/api/admin/module-access/{key}/members/{uid}", axum::routing::delete(remove_module_member))
        .route("/api/admin/audit", get(audit_log))
        .route("/api/admin/settings", get(get_settings).put(put_settings))
        .route_layer(axum::middleware::from_fn_with_state(st, admins_only))
}
