//! Live updates over WebSocket — instead of browsers asking for data on a timer.
//!
//! The server sends a small notice — `{"type":"changed","areas":["expenses"]}` — to the browsers
//! that should know, and only when something actually changed. Notices carry no data: each
//! browser then refetches just what it has on screen, through the normal API and its own
//! permissions, so nothing leaks between people.
//!
//! * Company app (`/api/live`): notices for changes in the same company.
//! * Operator console (`/api/console/live`): notices for platform changes and the local inbox.
//!
//! Where notices come from:
//! * `announce` — middleware on the API: every successful change (POST/PUT/PATCH/DELETE) by a
//!   signed-in person, except a few that change nothing others can see (see `QUIET`).
//! * `publish` — direct calls for changes that don't come from a request, such as the receipt
//!   scanner finishing in the background, or an email arriving in the local inbox.
//!
//! Notices for the same browser are gathered for a moment and sent together, so a burst of
//! changes costs one refetch, not dozens.

use std::{collections::BTreeSet, sync::OnceLock, time::Duration};

use axum::{
    extract::{FromRequestParts, Request, State, ws::{Message, WebSocket, WebSocketUpgrade}},
    http::Method,
    middleware::Next,
    response::Response,
};
use serde_json::json;
use tokio::sync::broadcast;

use crate::{
    auth::{AuthUser, PlatformUser},
    state::AppState,
};

/// Who a notice is for.
#[derive(Clone, Debug, PartialEq)]
pub enum Audience {
    /// Everyone signed in to this company.
    Company(String),
    /// The operator console.
    Platform,
}

#[derive(Clone, Debug)]
pub struct Change {
    pub audience: Audience,
    /// What changed, by API area: "expenses", "ocr", "admin", …
    pub area: String,
}

fn hub() -> &'static broadcast::Sender<Change> {
    static HUB: OnceLock<broadcast::Sender<Change>> = OnceLock::new();
    HUB.get_or_init(|| broadcast::channel(1024).0)
}

/// Tell the browsers of a company (or the console) that an area changed.
pub fn publish(audience: Audience, area: &str) {
    // No listeners is fine (nobody has the app open).
    let _ = hub().send(Change { audience, area: area.to_string() });
}

pub fn publish_company(tenant: &str, area: &str) {
    publish(Audience::Company(tenant.to_string()), area);
}

/// Successful requests that change nothing other people need to see.
const QUIET: &[&str] = &[
    "/api/auth/", "/api/console/auth/", "/api/stats/", "/api/me/prefs", "/api/me/sessions",
    "/api/expenses/policy-check", "/api/notifications/", "/api/me/app-code", "/heartbeat",
];

fn quiet(path: &str) -> bool {
    QUIET.iter().any(|q| path.starts_with(q) || (q.starts_with("/heartbeat") && path.ends_with(q)))
        || (path.starts_with("/api/receipts/") && path.ends_with("/read"))
}

/// "/api/ocr/review/people/…" → "ocr"; "/api/console/tenants/…" → "tenants".
fn area_of(path: &str) -> String {
    let mut parts = path.trim_start_matches('/').split('/').skip(1);
    let first = parts.next().unwrap_or("");
    if first == "console" { parts.next().unwrap_or("console").to_string() } else { first.to_string() }
}

/// Middleware: after a successful change, notify the people it concerns.
pub async fn announce(State(st): State<AppState>, req: Request, next: Next) -> Response {
    let changes = !matches!(*req.method(), Method::GET | Method::HEAD | Method::OPTIONS);
    let path = req.uri().path().to_string();
    if !changes || !path.starts_with("/api/") || quiet(&path) {
        return next.run(req).await;
    }
    // Who is making the change (read before the handler runs; sign-in requests have nobody yet).
    let (mut parts, body) = req.into_parts();
    let audience = if path.starts_with("/api/console/") {
        PlatformUser::from_request_parts(&mut parts, &st).await.ok().map(|_| Audience::Platform)
    } else {
        AuthUser::from_request_parts(&mut parts, &st).await.ok().map(|u| Audience::Company(u.tenant_id))
    };
    let res = next.run(Request::from_parts(parts, body)).await;
    if let Some(a) = audience {
        if res.status().is_success() {
            publish(a, &area_of(&path));
        }
    }
    res
}

// ------------------------------------------------------------------ the sockets

/// Company app: `GET /api/live` (signed-in people only).
pub async fn company_socket(u: AuthUser, ws: WebSocketUpgrade) -> Response {
    let audience = Audience::Company(u.tenant_id);
    ws.on_upgrade(move |socket| serve(socket, audience))
}

/// Operator console: `GET /api/console/live` (platform staff only).
pub async fn console_socket(_p: PlatformUser, ws: WebSocketUpgrade) -> Response {
    ws.on_upgrade(move |socket| serve(socket, Audience::Platform))
}

async fn serve(mut socket: WebSocket, audience: Audience) {
    let mut rx = hub().subscribe();
    let mut pending: BTreeSet<String> = BTreeSet::new();
    // Keep-alive so idle connections aren't dropped; cheap, once every 45 seconds.
    let mut ping = tokio::time::interval(Duration::from_secs(45));
    ping.tick().await;
    let flush = tokio::time::sleep(Duration::from_secs(3600));
    tokio::pin!(flush);
    let _ = socket.send(Message::Text(json!({"type": "hello"}).to_string().into())).await;
    loop {
        tokio::select! {
            msg = rx.recv() => match msg {
                Ok(c) if c.audience == audience => {
                    // Gather changes for 250 ms and send them as one notice.
                    if pending.is_empty() { flush.as_mut().reset(tokio::time::Instant::now() + Duration::from_millis(250)); }
                    pending.insert(c.area);
                }
                Ok(_) => {}
                Err(broadcast::error::RecvError::Lagged(_)) => {
                    // Too many changes to list: ask the browser to refresh what it shows.
                    if socket.send(Message::Text(json!({"type": "resync"}).to_string().into())).await.is_err() { break; }
                }
                Err(broadcast::error::RecvError::Closed) => break,
            },
            _ = &mut flush, if !pending.is_empty() => {
                let areas: Vec<String> = std::mem::take(&mut pending).into_iter().collect();
                if socket.send(Message::Text(json!({"type": "changed", "areas": areas}).to_string().into())).await.is_err() { break; }
                flush.as_mut().reset(tokio::time::Instant::now() + Duration::from_secs(3600));
            }
            _ = ping.tick() => {
                if socket.send(Message::Ping(Vec::new().into())).await.is_err() { break; }
            }
            incoming = socket.recv() => match incoming {
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                Some(Ok(_)) => {}
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn areas_and_quiet_paths() {
        assert_eq!(area_of("/api/ocr/review/people/x/start"), "ocr");
        assert_eq!(area_of("/api/expenses"), "expenses");
        assert_eq!(area_of("/api/console/tenants/abc/status"), "tenants");
        assert!(quiet("/api/auth/login"));
        assert!(quiet("/api/ocr/review/people/abc/heartbeat"));
        assert!(quiet("/api/receipts/abc/read"));
        assert!(quiet("/api/stats/history"));
        assert!(!quiet("/api/ocr/review/receipts/abc"));
        assert!(!quiet("/api/admin/users/abc/status"));
    }

    #[tokio::test]
    async fn notices_reach_only_their_audience() {
        let mut rx = hub().subscribe();
        publish_company("t1", "expenses");
        publish(Audience::Platform, "mailbox");
        let a = rx.recv().await.unwrap();
        let b = rx.recv().await.unwrap();
        assert_eq!(a.audience, Audience::Company("t1".into()));
        assert_eq!(a.area, "expenses");
        assert_eq!(b.audience, Audience::Platform);
    }
}
