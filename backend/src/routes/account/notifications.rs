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
    let items = all(sqlx::query(
        "SELECT id, kind, title, body, link, created_at, read_at FROM notifications
         WHERE tenant_id = ? AND user_id = ? AND (? = 0 OR read_at IS NULL) ORDER BY created_at DESC LIMIT 60",
    ).bind(&u.tenant_id).bind(&u.id).bind(only_unread as i64), &st.db).await?;
    let unread: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM notifications WHERE tenant_id = ? AND user_id = ? AND read_at IS NULL")
        .bind(&u.tenant_id).bind(&u.id).fetch_one(&st.db).await?;
    Ok(Json(json!({"items": items, "unread": unread})))
}

async fn mark_read(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    sqlx::query("UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ? AND tenant_id = ? AND user_id = ?")
        .bind(now()).bind(&id).bind(&u.tenant_id).bind(&u.id).execute(&st.db).await?;
    Ok(Json(json!({"ok": true})))
}

async fn mark_all_read(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    sqlx::query("UPDATE notifications SET read_at = ? WHERE tenant_id = ? AND user_id = ? AND read_at IS NULL")
        .bind(now()).bind(&u.tenant_id).bind(&u.id).execute(&st.db).await?;
    Ok(Json(json!({"ok": true})))
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/notifications", get(list))
        .route("/api/notifications/read-all", post(mark_all_read))
        .route("/api/notifications/{id}/read", post(mark_read))
}
