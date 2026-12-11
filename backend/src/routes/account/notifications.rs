//! The signed-in person's notifications (bell in the top bar). Everyone may read and clear
//! their own; nobody can read another person's.

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    auth::AuthUser,
    db::all,
    error::AppResult,
    state::AppState,
    util::now,
};

#[derive(Deserialize)]
struct ListQ { unread: Option<bool> }

async fn list(State(st): State<AppState>, u: AuthUser, Query(q): Query<ListQ>) -> AppResult<Json<Value>> {
    let only_unread = q.unread.unwrap_or(false);
    let items = all(crate::db::query(
        "SELECT id, kind, title, body, link, created_at, read_at FROM notifications
         WHERE tenant_id = ? AND user_id = ? AND (? = 0 OR read_at IS NULL) ORDER BY created_at DESC LIMIT 60",
    ).bind(&u.tenant_id).bind(&u.id).bind(only_unread as i64), &st.db).await?;
    let unread: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM notifications WHERE tenant_id = ? AND user_id = ? AND read_at IS NULL")
        .bind(&u.tenant_id).bind(&u.id).fetch_one(&st.db).await?;
    Ok(Json(json!({"items": items, "unread": unread})))
}

async fn mark_read(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    crate::db::query("UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ? AND tenant_id = ? AND user_id = ?")
        .bind(now()).bind(&id).bind(&u.tenant_id).bind(&u.id).execute(&st.db).await?;
    Ok(Json(json!({"ok": true})))
}

async fn mark_all_read(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    crate::db::query("UPDATE notifications SET read_at = ? WHERE tenant_id = ? AND user_id = ? AND read_at IS NULL")
        .bind(now()).bind(&u.tenant_id).bind(&u.id).execute(&st.db).await?;
    Ok(Json(json!({"ok": true})))
}

/// The signed-in person's recent activity: what they did (audit log, sign-ins left out) and what
/// others did to their expenses and requests (approvals, payments, …). Only their own.
async fn activity(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    let items = all(crate::db::query(
        "SELECT * FROM (
           SELECT 'you' AS who, a.action AS action, a.target AS target, a.detail AS detail, NULL AS actor, NULL AS link, a.created_at AS created_at
             FROM audit_log a WHERE a.tenant_id = ?1 AND a.actor_id = ?2 AND a.actor_type <> 'platform' AND a.action NOT ILIKE 'auth.%' AND a.action NOT ILIKE 'session.%'
           UNION ALL
           SELECT 'others', ev.event, COALESCE(e.reference, r.reference), COALESCE(e.merchant, r.title), ev.actor_name,
                  CASE WHEN e.id IS NOT NULL THEN '/expenses/all' WHEN r.kind = 'petty_cash' THEN '/petty-cash/mine' ELSE '/requests/mine' END, ev.created_at
             FROM entity_events ev
             LEFT JOIN expenses e ON ev.entity_type = 'expense' AND e.id = ev.entity_id
             LEFT JOIN requests r ON ev.entity_type = 'request' AND r.id = ev.entity_id
            WHERE ev.tenant_id = ?1 AND (e.user_id = ?2 OR r.user_id = ?2) AND COALESCE(ev.actor_name, '') <> ?3
         ) ORDER BY created_at DESC LIMIT 20",
    ).bind(&u.tenant_id).bind(&u.id).bind(&u.name), &st.db).await?;
    Ok(Json(json!({"items": items})))
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/notifications", get(list))
        .route("/api/notifications/activity", get(activity))
        .route("/api/notifications/read-all", post(mark_all_read))
        .route("/api/notifications/{id}/read", post(mark_read))
}
