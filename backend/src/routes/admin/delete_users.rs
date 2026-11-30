//! Deleting users — one or many — from the Company Admin pages and the Super Admin console.
//!
//! Two steps, so nobody is deleted by accident:
//!   1. `start` checks the selection and returns a short code shown on screen (valid 5 minutes,
//!      5 tries, only for the person who asked and only for exactly these users);
//!   2. `confirm` deletes them once that code is typed back.
//!
//! A user nothing refers to is removed completely. A user with history (claims, receipts,
//! requests, inspections, fuel logs…) can't be removed without breaking that history, so the
//! account is deleted instead: they can't sign in, they're gone from every list, their email can be
//! used again and their personal details are wiped; old records keep showing "Name (deleted)".
//! Rules: you can't delete yourself, the company always keeps an active Company Admin, and someone
//! who still has requests waiting for their approval must have those reassigned first.

use rand::Rng;
use serde_json::{Value, json};

use crate::{
    error::{AppError, AppResult, bad},
    state::AppState,
    util::*,
};

/// Tables that keep history pointing at a user (a user found here is kept as "deleted").
const HISTORY: &[(&str, &str)] = &[
    ("receipts", "user_id"), ("receipts", "reviewed_by"), ("expenses", "user_id"), ("expenses", "decided_by"),
    ("requests", "user_id"), ("requests", "approver_id"), ("ocr_documents", "user_id"), ("ocr_receipts", "user_id"),
    ("ocr_receipts", "reviewed_by"), ("ocr_review_tasks", "assigned_by"), ("ocr_review_tasks", "reviewer_id"),
    ("budget_allocations", "updated_by"), ("vehicle_mileage_logs", "user_id"), ("vehicle_mileage_logs", "reviewed_by"),
    ("vehicle_issues", "user_id"), ("vehicle_fuel_logs", "user_id"), ("vehicle_documents", "uploaded_by"),
    ("vehicle_assignments", "assigned_by"), ("vehicle_assignments", "ended_by"), ("meal_orders", "ordered_by"),
    ("meal_orders", "served_by"), ("meal_entries", "marked_by"), ("locations", "created_by"), ("locations", "removed_by"),
    ("inspections", "submitted_by"), ("kitchen_dishes", "created_by"), ("kitchen_sheets", "created_by"),
    ("expense_categories", "created_by"), ("device_lost_reports", "reported_by"), ("device_commands", "created_by"),
];

const CODE_CHARS: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";

pub async fn ensure_table(db: &sqlx::SqlitePool) -> sqlx::Result<()> {
    sqlx::query("CREATE TABLE IF NOT EXISTS user_delete_codes (token TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, actor TEXT NOT NULL,
        ids TEXT NOT NULL, code TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, expires_at TEXT NOT NULL)").execute(db).await?;
    Ok(())
}

/// Who is deleting: a company user or a Super Admin (platform staff may only delete company admins).
pub enum Actor<'a> {
    Company { id: &'a str },
    Platform { id: &'a str },
}

impl Actor<'_> {
    fn key(&self) -> String {
        match self { Actor::Company { id } => format!("user:{id}"), Actor::Platform { id } => format!("platform:{id}") }
    }
}

/// Step 1: check the selection and hand out the confirmation code.
pub async fn start(st: &AppState, tenant: &str, actor: &Actor<'_>, ids: &[String]) -> AppResult<Value> {
    let mut ids: Vec<String> = ids.iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
    ids.sort();
    ids.dedup();
    if ids.is_empty() { return Err(bad("Choose at least one user to delete.")); }
    if ids.len() > 500 { return Err(bad("Delete at most 500 users at a time.")); }
    let users = check(st, tenant, actor, &ids).await?;
    let mut with_history = 0;
    for id in &ids { if has_history(st, id).await? { with_history += 1; } }

    let code: String = { let mut r = rand::thread_rng(); (0..6).map(|_| CODE_CHARS[r.gen_range(0..CODE_CHARS.len())] as char).collect() };
    let token = random_token();
    sqlx::query("DELETE FROM user_delete_codes WHERE expires_at < ?").bind(now()).execute(&st.db).await?;
    sqlx::query("INSERT INTO user_delete_codes (token, tenant_id, actor, ids, code, expires_at) VALUES (?,?,?,?,?,?)")
        .bind(&token).bind(tenant).bind(actor.key()).bind(serde_json::to_string(&ids).unwrap_or_default()).bind(&code)
        .bind(in_future(chrono::Duration::minutes(5))).execute(&st.db).await?;
    Ok(json!({
        "token": token, "code": code, "count": ids.len(), "with_history": with_history, "expires_in": 300,
        "users": users.iter().take(8).map(|(_, n, e)| json!({"name": n, "email": e})).collect::<Vec<_>>(),
    }))
}

/// Step 2: the code typed back → delete. Returns the deleted users' ids.
pub async fn confirm(st: &AppState, tenant: &str, actor: &Actor<'_>, token: &str, code: &str) -> AppResult<(Vec<String>, usize, usize)> {
    let row: Option<(String, String, String, i64, String)> = sqlx::query_as(
        "SELECT ids, code, actor, tries, expires_at FROM user_delete_codes WHERE token = ? AND tenant_id = ?")
        .bind(token).bind(tenant).fetch_optional(&st.db).await?;
    let Some((ids, want, who, tries, expires)) = row else { return Err(bad("This confirmation has expired. Start again.")) };
    if who != actor.key() { return Err(AppError::NotFound); }
    if is_past(&expires) || tries >= 5 {
        sqlx::query("DELETE FROM user_delete_codes WHERE token = ?").bind(token).execute(&st.db).await?;
        return Err(bad("This confirmation has expired. Start again."));
    }
    if code.trim().to_uppercase().replace(' ', "") != want {
        sqlx::query("UPDATE user_delete_codes SET tries = tries + 1 WHERE token = ?").bind(token).execute(&st.db).await?;
        return Err(bad(&format!("That code doesn't match. {} tr{} left.", 4 - tries, if 4 - tries == 1 { "y" } else { "ies" })));
    }
    sqlx::query("DELETE FROM user_delete_codes WHERE token = ?").bind(token).execute(&st.db).await?;
    let ids: Vec<String> = serde_json::from_str(&ids).unwrap_or_default();
    check(st, tenant, actor, &ids).await?; // still allowed now (nothing changed meanwhile)

    let (mut removed, mut kept) = (0, 0);
    let mut tx = st.db.begin().await?;
    for id in &ids {
        // Assignments that would otherwise point at a missing person.
        sqlx::query("DELETE FROM location_managers WHERE user_id = ?").bind(id).execute(&mut *tx).await?;
        sqlx::query("UPDATE it_assets SET assigned_to = NULL WHERE assigned_to = ?").bind(id).execute(&mut *tx).await?;
        sqlx::query("UPDATE departments SET head_user_id = NULL WHERE head_user_id = ?").bind(id).execute(&mut *tx).await?;
        for t in ["sessions", "group_members", "user_overrides", "notifications", "app_signin_codes", "auth_tokens", "idempotency_keys"] {
            sqlx::query(&format!("DELETE FROM {t} WHERE user_id = ?")).bind(id).execute(&mut *tx).await.ok();
        }
        let mut history = false;
        for (t, c) in HISTORY {
            let n: i64 = sqlx::query_scalar(&format!("SELECT COUNT(*) FROM {t} WHERE {c} = ?")).bind(id).fetch_one(&mut *tx).await.unwrap_or(0);
            if n > 0 { history = true; break; }
        }
        if history {
            sqlx::query("UPDATE users SET status = 'deleted', name = name || ' (deleted)', email = 'deleted-' || id || '@deleted.invalid',
                         password_hash = NULL, employee_number = NULL, job_title = NULL, department_id = NULL, avatar = NULL, prefs = NULL,
                         dietary = NULL, dietary_note = NULL, guest_expires_at = NULL, must_change_password = 0 WHERE id = ? AND tenant_id = ?")
                .bind(id).bind(tenant).execute(&mut *tx).await?;
            kept += 1;
        } else {
            sqlx::query("DELETE FROM users WHERE id = ? AND tenant_id = ?").bind(id).bind(tenant).execute(&mut *tx).await?;
            removed += 1;
        }
    }
    sqlx::query("UPDATE tenants SET perm_version = perm_version + 1 WHERE id = ?").bind(tenant).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok((ids, removed, kept))
}

async fn has_history(st: &AppState, id: &str) -> AppResult<bool> {
    for (t, c) in HISTORY {
        let n: i64 = sqlx::query_scalar(&format!("SELECT COUNT(*) FROM {t} WHERE {c} = ?")).bind(id).fetch_one(&st.db).await.unwrap_or(0);
        if n > 0 { return Ok(true); }
    }
    Ok(false)
}

/// The selection is allowed: all in this company, not yourself, an admin left, no stuck approvals.
async fn check(st: &AppState, tenant: &str, actor: &Actor<'_>, ids: &[String]) -> AppResult<Vec<(String, String, String)>> {
    let mut users = Vec::new();
    for id in ids {
        let u: Option<(String, String, String, String)> = sqlx::query_as(
            "SELECT id, name, email, role FROM users WHERE id = ? AND tenant_id = ? AND status <> 'deleted'")
            .bind(id).bind(tenant).fetch_optional(&st.db).await?;
        let Some((uid, name, email, role)) = u else { return Err(bad("Some of these users no longer exist. Refresh and try again.")) };
        match actor {
            Actor::Company { id: me } if *me == uid => return Err(bad("You can't delete your own account.")),
            Actor::Platform { .. } if role != "company_admin" => return Err(AppError::NotFound),
            _ => {}
        }
        let waiting: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM requests WHERE approver_id = ? AND status = 'Awaiting approver'")
            .bind(&uid).fetch_one(&st.db).await?;
        if waiting > 0 {
            return Err(bad(&format!("{name} still has {waiting} request{} waiting for their approval. Reassign {} first.",
                if waiting == 1 { "" } else { "s" }, if waiting == 1 { "it" } else { "them" })));
        }
        users.push((uid, name, email));
    }
    let admins_left: i64 = sqlx::query_scalar(&format!(
        "SELECT COUNT(*) FROM users WHERE tenant_id = ? AND role = 'company_admin' AND status = 'active' AND id NOT IN ({})",
        vec!["?"; ids.len()].join(",")))
        .bind(tenant).bind_all(ids).fetch_one(&st.db).await?;
    if admins_left == 0 { return Err(bad("The company must keep at least one active Company Admin. Leave one out, or add another admin first.")); }
    Ok(users)
}

trait BindAll<'q> { fn bind_all(self, v: &'q [String]) -> Self; }
impl<'q, O> BindAll<'q> for sqlx::query::QueryScalar<'q, sqlx::Sqlite, O, sqlx::sqlite::SqliteArguments<'q>> {
    fn bind_all(mut self, v: &'q [String]) -> Self { for x in v { self = self.bind(x); } self }
}
