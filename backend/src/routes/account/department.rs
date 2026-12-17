//! First sign-in: a person without a department chooses theirs (phone, web and desktop), and gets
//! the groups the Company Admin linked to that department — so what they see matches their
//! department. Only departments the admin allows to be chosen are offered; after that, only an
//! admin can move someone to another department.

use axum::{Json, Router, extract::{Path, State}, routing::get};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{auth::AuthUser, error::{AppError, AppResult, bad}, state::AppState};

/// Does this person still have to choose a department? (Company Admins aren't asked.)
pub async fn needs_department(st: &AppState, u: &AuthUser) -> bool {
    if u.role == "company_admin" || u.role == "garage" { return false; }
    let dept: Option<Option<String>> = crate::db::query_scalar("SELECT department_id FROM users WHERE id = ?").bind(&u.id).fetch_optional(&st.db).await.ok().flatten();
    let has_choices: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM departments WHERE tenant_id = ? AND self_select = 1").bind(&u.tenant_id).fetch_one(&st.db).await.unwrap_or(0);
    matches!(dept, Some(None)) && has_choices > 0
}

/// Details this person still has to give before using Vantora: employee number, job title and
/// (when there are departments to choose from) their department. Not asked of guests or garages.
pub async fn missing_details(st: &AppState, u: &AuthUser) -> Vec<&'static str> {
    if u.role == "garage" || u.guest_expires_at.is_some() || u.must_change { return vec![]; }
    let row: Option<(Option<String>, Option<String>, Option<String>)> = crate::db::query_as("SELECT employee_number, job_title, department_id FROM users WHERE id = ?")
        .bind(&u.id).fetch_optional(&st.db).await.ok().flatten();
    let Some((number, title, dept)) = row else { return vec![] };
    let empty = |v: &Option<String>| v.as_deref().is_none_or(|s| s.trim().is_empty());
    let mut out = vec![];
    if empty(&number) { out.push("employee_number"); }
    if empty(&title) { out.push("job_title"); }
    if empty(&dept) {
        let choices: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM departments WHERE tenant_id = ? AND self_select = 1").bind(&u.tenant_id).fetch_one(&st.db).await.unwrap_or(0);
        if choices > 0 { out.push("department_id"); }
    }
    out
}

/// An employee number belongs to one person in the company.
pub async fn number_is_free(st: &AppState, tenant: &str, number: &str, except: &str) -> AppResult<()> {
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM users WHERE tenant_id = ? AND lower(trim(employee_number)) = lower(trim(?)) AND id <> ? AND status <> 'deleted'")
        .bind(tenant).bind(number).bind(except).fetch_one(&st.db).await?;
    if n > 0 { return Err(bad("That employee number already belongs to someone else. Check the number on the card.")); }
    Ok(())
}

#[derive(Deserialize)]
struct Details { employee_number: Option<String>, job_title: Option<String>, department_id: Option<String> }

/// A person completes their own details: only what is still missing; after that an admin changes it.
async fn save_details(State(st): State<AppState>, u: AuthUser, Json(b): Json<Details>) -> AppResult<Json<Value>> {
    let missing = missing_details(&st, &u).await;
    if missing.is_empty() { return Err(bad("Your details are already complete. Ask your Company Admin to change them.")); }
    let given = |v: &Option<String>, max: usize| v.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(|s| s.chars().take(max).collect::<String>());
    let (number, title) = (given(&b.employee_number, 40), given(&b.job_title, 80));
    if missing.contains(&"employee_number") {
        number_is_free(&st, &u.tenant_id, number.as_deref().ok_or_else(|| bad("Enter your employee number (on your employee card)."))?, &u.id).await?;
    }
    if missing.contains(&"job_title") && title.is_none() { return Err(bad("Enter your job title.")); }
    if missing.contains(&"department_id") {
        let d = given(&b.department_id, 80).ok_or_else(|| bad("Choose your department."))?;
        set_department(&st, &u, &d).await?;
    }
    crate::db::query("UPDATE users SET employee_number = COALESCE(NULLIF(trim(employee_number), ''), ?), job_title = COALESCE(NULLIF(trim(job_title), ''), ?) WHERE id = ?")
        .bind(&number).bind(&title).bind(&u.id).execute(&st.db).await?;
    u.audit(&st, "user.details_completed", Some(&u.id), Some(&missing.join(", "))).await;
    Ok(Json(json!({ "ok": true })))
}

async fn choices(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    let items = crate::db::all(crate::db::query("SELECT id, name, code FROM departments WHERE tenant_id = ? AND self_select = 1 ORDER BY name").bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({ "items": items, "needed": needs_department(&st, &u).await, "missing": missing_details(&st, &u).await })))
}

#[derive(Deserialize)]
struct Choose { department_id: String }

async fn choose(State(st): State<AppState>, u: AuthUser, Json(b): Json<Choose>) -> AppResult<Json<Value>> {
    if !needs_department(&st, &u).await { return Err(bad("Your department is already set. Ask your Company Admin to change it.")); }
    let name = set_department(&st, &u, &b.department_id).await?;
    Ok(Json(json!({ "ok": true, "department": name })))
}

/// Puts the person in a department (if they have none) and gives them its groups.
async fn set_department(st: &AppState, u: &AuthUser, department: &str) -> AppResult<String> {
    let ok: Option<String> = crate::db::query_scalar("SELECT name FROM departments WHERE id = ? AND tenant_id = ? AND self_select = 1")
        .bind(department).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let Some(name) = ok else { return Err(bad("Choose one of the listed departments.")) };
    let mut tx = st.db.begin().await?;
    crate::db::query("UPDATE users SET department_id = ? WHERE id = ? AND department_id IS NULL").bind(department).bind(&u.id).execute(&mut *tx).await?;
    crate::db::query("INSERT INTO group_members (group_id, user_id, tenant_id) SELECT group_id, ?, tenant_id FROM department_groups WHERE department_id = ? AND tenant_id = ? ON CONFLICT DO NOTHING")
        .bind(&u.id).bind(department).bind(&u.tenant_id).execute(&mut *tx).await?;
    crate::db::query("UPDATE tenants SET perm_version = perm_version + 1 WHERE id = ?").bind(&u.tenant_id).execute(&mut *tx).await?;
    tx.commit().await?;
    u.audit(st, "user.department_chosen", Some(&name), None).await;
    Ok(name)
}

// ------------------------------------------------------------------ admin: department settings

async fn get_settings(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require_any(&[("adm.departments", "view"), ("adm.users", "view")])?;
    let d: Option<(String, i64)> = crate::db::query_as("SELECT name, self_select FROM departments WHERE id = ? AND tenant_id = ?").bind(&id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let Some((name, self_select)) = d else { return Err(AppError::NotFound) };
    let groups: Vec<String> = crate::db::query_scalar("SELECT group_id FROM department_groups WHERE department_id = ? AND tenant_id = ?").bind(&id).bind(&u.tenant_id).fetch_all(&st.db).await?;
    Ok(Json(json!({ "id": id, "name": name, "self_select": self_select != 0, "group_ids": groups })))
}

#[derive(Deserialize)]
struct Settings { self_select: Option<bool>, group_ids: Option<Vec<String>>, apply_to_members: Option<bool> }

async fn put_settings(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<Settings>) -> AppResult<Json<Value>> {
    u.require("adm.departments", "manage")?;
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM departments WHERE id = ? AND tenant_id = ?").bind(&id).bind(&u.tenant_id).fetch_one(&st.db).await?;
    if n == 0 { return Err(AppError::NotFound); }
    let mut tx = st.db.begin().await?;
    if let Some(v) = b.self_select {
        crate::db::query("UPDATE departments SET self_select = ? WHERE id = ?").bind(v as i64).bind(&id).execute(&mut *tx).await?;
    }
    if let Some(gs) = &b.group_ids {
        crate::db::query("DELETE FROM department_groups WHERE department_id = ? AND tenant_id = ?").bind(&id).bind(&u.tenant_id).execute(&mut *tx).await?;
        for g in gs {
            // Only this company's non-guest groups.
            crate::db::query("INSERT INTO department_groups (department_id, group_id, tenant_id) SELECT ?, id, tenant_id FROM groups WHERE id = ? AND tenant_id = ? AND is_guest = 0 ON CONFLICT DO NOTHING")
                .bind(&id).bind(g).bind(&u.tenant_id).execute(&mut *tx).await?;
        }
        if b.apply_to_members.unwrap_or(false) {
            crate::db::query("INSERT INTO group_members (group_id, user_id, tenant_id)
                         SELECT dg.group_id, us.id, us.tenant_id FROM department_groups dg JOIN users us ON us.department_id = dg.department_id
                         WHERE dg.department_id = ? AND us.status <> 'deleted' ON CONFLICT DO NOTHING").bind(&id).execute(&mut *tx).await?;
        }
        crate::db::query("UPDATE tenants SET perm_version = perm_version + 1 WHERE id = ?").bind(&u.tenant_id).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    u.audit(&st, "department.settings_changed", Some(&id), None).await;
    Ok(Json(json!({ "ok": true })))
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/me/department", get(choices).post(choose))
        .route("/api/me/details", axum::routing::post(save_details))
        .route("/api/admin/departments/{id}/settings", get(get_settings).put(put_settings))
}
