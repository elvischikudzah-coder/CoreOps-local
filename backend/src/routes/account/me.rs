use axum::{Json, Router, extract::State, routing::get};
use serde_json::{Value, json};

use crate::{auth::AuthUser, perms, state::AppState};

/// The single source of truth for the client: who am I, what may I do, what is my menu.
/// The web app polls this so revoked access disappears without signing out.
async fn me(State(st): State<AppState>, u: AuthUser) -> Json<Value> {
    let extra: Option<(Option<String>, i64, Option<String>)> = crate::db::query_as(
        "SELECT u.avatar, EXISTS (SELECT 1 FROM departments hd WHERE hd.head_user_id = u.id), u.prefs FROM users u WHERE u.id = ?",
    ).bind(&u.id).fetch_optional(&st.db).await.ok().flatten();
    let (avatar, is_head, prefs) = extra.unwrap_or((None, 0, None));
    let nav = if u.must_change { vec![] } else { perms::build_nav(&u.perms) };
    Json(json!({
        "user": {
            "id": u.id, "name": u.name, "email": u.email, "role": u.role,
            "tenant_id": u.tenant_id, "tenant_name": u.tenant_name,
            "must_change_password": u.must_change, "guest_expires_at": u.guest_expires_at,
            "avatar": avatar, "is_head": is_head != 0,
        },
        "prefs": prefs.and_then(|p| serde_json::from_str::<Value>(&p).ok()),
        "perm_version": u.perm_version,
        "permissions": u.perms.features,
        "portals": u.perms.portals,
        "modules": u.perms.modules,
        "nav": nav,
        // First sign-in: choose your department before anything else.
        "needs_department": super::department::needs_department(&st, &u).await,
        // Employee number, job title or department still missing.
        "needs_details": super::department::missing_details(&st, &u).await,
    }))
}

pub fn routes() -> Router<AppState> {
    Router::new().route("/api/me", get(me))
}
