//! In-app notifications (the bell in the top bar), shared by every module.
//!
//! A notification belongs to one person. Creating one tells that company's open browsers that
//! the "notifications" area changed (live updates); each browser then asks for its own list, so
//! nobody sees anyone else's notifications.

use sqlx::PgPool;

use crate::{
    perms,
    realtime,
    state::AppState,
    util::{new_id, now},
};

pub struct Note<'a> {
    pub kind: &'a str,
    pub title: String,
    pub body: String,
    /// In-app path to open, e.g. "/my-vehicle/issues/…".
    pub link: Option<String>,
    /// Reminders with the same key are sent to a person only once.
    pub dedupe: Option<String>,
}

/// Sends a notification to each person: it goes in their bell list only. Nothing pops up on
/// screen and nothing goes to phones or Windows (the company asked for the bell only, 17 Dec 2026).
/// Never fails the calling request: a notification that can't be stored is logged and skipped.
pub async fn send(st: &AppState, tenant: &str, users: &[String], note: &Note<'_>) {
    send_db(&st.db, tenant, users, note).await;
}

pub async fn send_db(db: &PgPool, tenant: &str, users: &[String], note: &Note<'_>) -> usize {
    let mut sent = 0;
    for u in users {
        let r = crate::db::query(
            "INSERT INTO notifications (id, tenant_id, user_id, kind, title, body, link, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING",
        )
        .bind(new_id()).bind(tenant).bind(u).bind(note.kind).bind(&note.title).bind(&note.body)
        .bind(&note.link).bind(&note.dedupe).bind(now())
        .execute(db)
        .await;
        match r {
            Ok(r) => sent += r.rows_affected() as usize,
            Err(e) => tracing::warn!("notification not stored: {e}"),
        }
    }
    if sent > 0 {
        realtime::publish_company(tenant, "notifications");
    }
    sent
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
