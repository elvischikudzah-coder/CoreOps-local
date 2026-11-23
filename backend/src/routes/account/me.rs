use axum::{Json, Router, routing::get};
use serde_json::{Value, json};

use crate::{auth::AuthUser, perms, state::AppState};

/// The single source of truth for the client: who am I, what may I do, what is my menu.
/// The web app polls this so revoked access disappears without signing out.
async fn me(u: AuthUser) -> Json<Value> {
    let nav = if u.must_change { vec![] } else { perms::build_nav(&u.perms) };
    Json(json!({
        "user": {
            "id": u.id, "name": u.name, "email": u.email, "role": u.role,
            "tenant_id": u.tenant_id, "tenant_name": u.tenant_name,
            "must_change_password": u.must_change, "guest_expires_at": u.guest_expires_at,
        },
        "perm_version": u.perm_version,
        "permissions": u.perms.features,
        "portals": u.perms.portals,
        "modules": u.perms.modules,
        "nav": nav,
    }))
}

pub fn routes() -> Router<AppState> {
    Router::new().route("/api/me", get(me))
}
