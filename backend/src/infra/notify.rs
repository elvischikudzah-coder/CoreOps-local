//! In-app notifications (the bell in the top bar), shared by every module.
//!
//! A notification belongs to one person. Creating one tells that company's open browsers that
//! the "notifications" area changed (live updates); each browser then asks for its own list, so
//! nobody sees anyone else's notifications.

use sqlx::PgPool;

use crate::{perms, state::AppState};

#[allow(dead_code)] // kept for when notifications are switched on again
pub struct Note<'a> {
    pub kind: &'a str,
    pub title: String,
    pub body: String,
    /// In-app path to open, e.g. "/my-vehicle/issues/…".
    pub link: Option<String>,
    /// Reminders with the same key are sent to a person only once.
    pub dedupe: Option<String>,
}

/// Notifications are switched off (17 Dec 2026: the company asked for no bell, phone pop-ups or
/// service-done calls). Callers still say what they would announce, so turning them back on is
/// this one place; nothing is stored or sent.
pub async fn send(st: &AppState, tenant: &str, users: &[String], note: &Note<'_>) {
    send_db(&st.db, tenant, users, note).await;
}

pub async fn send_db(_db: &PgPool, _tenant: &str, _users: &[String], _note: &Note<'_>) -> usize {
    0
}

/// Active people in a company who hold (feature, action) — e.g. the Fleet Managers.
pub async fn people_with(db: &PgPool, tenant: &str, feature: &str, action: &str) -> Vec<String> {
    let people: Vec<(String, String)> = crate::db::query_as("SELECT id, role FROM users WHERE tenant_id = ? AND status = 'active'")
        .bind(tenant)
        .fetch_all(db)
        .await
        .unwrap_or_default();
    let mut out = Vec::new();
    for (id, role) in people {
        if let Ok(p) = perms::effective(db, tenant, &id, &role).await {
            if p.can(feature, action) {
                out.push(id);
            }
        }
    }
    out
}
