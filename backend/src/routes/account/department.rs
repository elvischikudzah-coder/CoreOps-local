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

async fn choices(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    let items = crate::db::all(crate::db::query("SELECT id, name, code FROM departments WHERE tenant_id = ? AND self_select = 1 ORDER BY name").bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({ "items": items, "needed": needs_department(&st, &u).await })))
}

#[derive(Deserialize)]
struct Choose { department_id: String }

async fn choose(State(st): State<AppState>, u: AuthUser, Json(b): Json<Choose>) -> AppResult<Json<Value>> {
    if !needs_department(&st, &u).await { return Err(bad("Your department is already set. Ask your Company Admin to change it.")); }
    let ok: Option<String> = crate::db::query_scalar("SELECT name FROM departments WHERE id = ? AND tenant_id = ? AND self_select = 1")
        .bind(&b.department_id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let Some(name) = ok else { return Err(bad("Choose one of the listed departments.")) };
    let mut tx = st.db.begin().await?;
    crate::db::query("UPDATE users SET department_id = ? WHERE id = ? AND department_id IS NULL").bind(&b.department_id).bind(&u.id).execute(&mut *tx).await?;
    crate::db::query("INSERT INTO group_members (group_id, user_id, tenant_id) SELECT group_id, ?, tenant_id FROM department_groups WHERE department_id = ? AND tenant_id = ? ON CONFLICT DO NOTHING")
        .bind(&u.id).bind(&b.department_id).bind(&u.tenant_id).execute(&mut *tx).await?;
    crate::db::query("UPDATE tenants SET perm_version = perm_version + 1 WHERE id = ?").bind(&u.tenant_id).execute(&mut *tx).await?;
    tx.commit().await?;
    u.audit(&st, "user.department_chosen", Some(&name), None).await;
    Ok(Json(json!({ "ok": true, "department": name })))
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
        .route("/api/admin/departments/{id}/settings", get(get_settings).put(put_settings))
}
