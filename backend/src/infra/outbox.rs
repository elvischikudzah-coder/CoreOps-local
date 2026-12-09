//! Transactional outbox (server side).
//!
//! Side effects of a change — emails, live updates to open screens — are written as rows in
//! `event_outbox` *in the same database transaction* as the change itself, so they happen if and
//! only if the change was saved. A background dispatcher then delivers them: each kind through its
//! own bulkhead and circuit breaker, with retries and backoff; an event that keeps failing is
//! parked after `MAX_ATTEMPTS` (still in the table, with the error) instead of being lost.
//! (The phone and web apps have their own outbox for changes made offline.)

use std::time::Duration;

use serde_json::{Value, json};
use sqlx::{SqliteConnection, SqlitePool};

use crate::{
    infra::resilience,
    state::AppState,
    util::{new_id, now},
};

const MAX_ATTEMPTS: i64 = 8;

pub async fn ensure_table(db: &SqlitePool) -> sqlx::Result<()> {
    sqlx::query("CREATE TABLE IF NOT EXISTS event_outbox (id TEXT PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, next_at TEXT NOT NULL, last_error TEXT,
        created_at TEXT NOT NULL, done_at TEXT)").execute(db).await?;
    sqlx::query("CREATE INDEX IF NOT EXISTS event_outbox_due ON event_outbox (status, next_at)").execute(db).await?;
    Ok(())
}

/// Adds an event inside the caller's transaction (it's delivered only if the transaction commits).
pub async fn enqueue_tx(conn: &mut SqliteConnection, kind: &str, payload: Value) -> sqlx::Result<()> {
    sqlx::query("INSERT INTO event_outbox (id, kind, payload, next_at, created_at) VALUES (?,?,?,?,?)")
        .bind(new_id()).bind(kind).bind(payload.to_string()).bind(now()).bind(now())
        .execute(conn).await?;
    wake();
    Ok(())
}

/// Adds an event on its own (when there's no surrounding transaction).
pub async fn enqueue(db: &SqlitePool, kind: &str, payload: Value) {
    let mut c = match db.acquire().await { Ok(c) => c, Err(e) => { tracing::error!("outbox: {e}"); return; } };
    if let Err(e) = enqueue_tx(&mut c, kind, payload).await { tracing::error!("outbox: {e}"); }
}

/// An email, delivered by the dispatcher (local inbox always; SMTP when configured).
pub fn email(to: &str, subject: &str, body: &str, link: Option<&str>) -> Value {
    json!({"to": to, "subject": subject, "body": body, "link": link})
}

fn signal() -> &'static tokio::sync::Notify {
    static N: std::sync::OnceLock<tokio::sync::Notify> = std::sync::OnceLock::new();
    N.get_or_init(tokio::sync::Notify::new)
}
fn wake() { signal().notify_one(); }

/// The dispatcher: delivers due events, oldest first; wakes on new events or every 3 s.
pub fn start(st: AppState) {
    tokio::spawn(async move {
        loop {
            let _ = tokio::time::timeout(Duration::from_secs(3), signal().notified()).await;
            if let Err(e) = dispatch_due(&st).await { tracing::warn!("outbox dispatch: {e}"); }
        }
    });
}

pub async fn dispatch_due(st: &AppState) -> sqlx::Result<usize> {
    let due: Vec<(String, String, String, i64)> = sqlx::query_as(
        "SELECT id, kind, payload, attempts FROM event_outbox WHERE status = 'pending' AND next_at <= ? ORDER BY created_at LIMIT 50")
        .bind(now()).fetch_all(&st.db).await?;
    let mut done = 0;
    for (id, kind, payload, attempts) in due {
        let p: Value = serde_json::from_str(&payload).unwrap_or(Value::Null);
        match deliver(st, &kind, &p).await {
            Ok(()) => {
                sqlx::query("UPDATE event_outbox SET status = 'done', attempts = attempts + 1, done_at = ?, last_error = NULL WHERE id = ?")
                    .bind(now()).bind(&id).execute(&st.db).await?;
                done += 1;
            }
            Err(e) => {
                let n = attempts + 1;
                let (status, next) = if n >= MAX_ATTEMPTS {
                    tracing::error!("outbox event {id} ({kind}) parked after {n} attempts: {e}");
                    ("parked", now())
                } else {
                    // Backoff between deliveries: 5 s, 10 s, 20 s… up to 10 minutes.
                    let wait = (5i64 << n.min(7)).min(600);
                    ("pending", (chrono::Utc::now() + chrono::Duration::seconds(wait)).to_rfc3339_opts(chrono::SecondsFormat::Secs, true))
                };
                sqlx::query("UPDATE event_outbox SET status = ?, attempts = ?, next_at = ?, last_error = ? WHERE id = ?")
                    .bind(status).bind(n).bind(next).bind(&e).bind(&id).execute(&st.db).await?;
            }
        }
    }
    Ok(done)
}

async fn deliver(st: &AppState, kind: &str, p: &Value) -> Result<(), String> {
    match kind {
        "email" => {
            let _slot = resilience::bulkhead("email").acquire().await.map_err(|e| e.to_string())?;
            crate::infra::mail::deliver(st, p["inbox_id"].as_str().unwrap_or_default(), p["to"].as_str().unwrap_or_default(),
                p["subject"].as_str().unwrap_or_default(), p["body"].as_str().unwrap_or_default()).await
        }
        "live.company" => { crate::realtime::publish_company(p["tenant"].as_str().unwrap_or_default(), p["area"].as_str().unwrap_or_default()); Ok(()) }
        other => Err(format!("unknown event kind {other}")),
    }
}

/// Backlog for the Super Admin console: what's waiting, what's parked.
pub async fn status(db: &SqlitePool) -> Value {
    let rows: Vec<(String, i64)> = sqlx::query_as("SELECT status, COUNT(*) FROM event_outbox GROUP BY status").fetch_all(db).await.unwrap_or_default();
    let mut v = json!({"pending": 0, "done": 0, "parked": 0});
    for (s, n) in rows { v[s] = json!(n); }
    v
}

