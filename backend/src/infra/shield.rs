//! Shield: protection against floods (DoS), password guessing and abusive clients.
//!
//! * **Rate limits per IP address** (token buckets, in memory): ordinary API use, sign-in
//!   attempts and uploads each have their own budget. Over budget → `429 Too Many Requests`
//!   with `Retry-After`.
//! * **IP locking**: an address that keeps failing to sign in, or keeps hitting the limits, is
//!   blocked for a while (`403`). The PC itself (127.0.0.1) is never blocked — on a local install
//!   everyone comes from there — but its limits still apply. Blocks are stored in the database, so they survive a restart,
//!   and every block is written to the server log.
//! * **Global caps** (set in main.rs): a maximum number of requests in flight and a time limit
//!   per request, so a flood can't exhaust the server.
//!
//! Behind a reverse proxy set `TRUST_PROXY=true` so the client's address is taken from
//! `X-Forwarded-For`; otherwise the connection's own address is used (it can't be spoofed).

use std::{
    collections::HashMap,
    net::{IpAddr, SocketAddr},
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

use axum::{
    extract::{ConnectInfo, Request, State},
    http::{HeaderValue, StatusCode, header},
    middleware::Next,
    response::{IntoResponse, Response},
};
use serde_json::json;

use crate::state::AppState;

/// (requests allowed in a burst, refill per second)
#[derive(Clone, Copy)]
struct Budget { burst: f64, per_sec: f64 }
const API: Budget = Budget { burst: 240.0, per_sec: 8.0 };       // ~480 a minute, bursts of 240
const SIGN_IN: Budget = Budget { burst: 10.0, per_sec: 10.0 / 60.0 }; // 10 a minute
const UPLOAD: Budget = Budget { burst: 60.0, per_sec: 1.0 };      // 60 a minute

/// Failed sign-ins from one address within the window before it is blocked.
const MAX_FAILED: u32 = 20;
/// Times an address may run over a limit within the window before it is blocked.
const MAX_STRIKES: u32 = 30;
const WINDOW: Duration = Duration::from_secs(15 * 60);
const BLOCK_FOR: Duration = Duration::from_secs(30 * 60);

#[derive(Default)]
struct Ip { buckets: HashMap<&'static str, (f64, Instant)>, failed: u32, strikes: u32, since: Option<Instant>, blocked_until: Option<Instant> }

fn table() -> &'static Mutex<HashMap<IpAddr, Ip>> {
    static T: OnceLock<Mutex<HashMap<IpAddr, Ip>>> = OnceLock::new();
    T.get_or_init(Default::default)
}

fn trust_proxy() -> bool {
    static T: OnceLock<bool> = OnceLock::new();
    *T.get_or_init(|| std::env::var("TRUST_PROXY").map(|v| v == "true").unwrap_or(false))
}

fn client_ip(req: &Request) -> Option<IpAddr> {
    if trust_proxy() {
        if let Some(ip) = req.headers().get("x-forwarded-for").and_then(|v| v.to_str().ok())
            .and_then(|v| v.split(',').next()).and_then(|v| v.trim().parse().ok()) { return Some(ip); }
    }
    req.extensions().get::<ConnectInfo<SocketAddr>>().map(|c| c.0.ip())
}

fn budget_for(path: &str, method: &axum::http::Method) -> (&'static str, Budget) {
    if path.ends_with("/auth/login") || path.ends_with("/auth/request-link") || path.ends_with("/auth/set-password") || path.contains("/auth/app-code") {
        ("sign-in", SIGN_IN)
    } else if method == axum::http::Method::POST && (path.starts_with("/api/receipts") || path.starts_with("/api/ocr/documents") || path.contains("/photo") || path.contains("/documents")) {
        ("upload", UPLOAD)
    } else {
        ("api", API)
    }
}

enum Verdict { Ok, Limited(u64), Blocked(u64) }

fn check(ip: IpAddr, kind: &'static str, b: Budget) -> (Verdict, bool) {
    let now = Instant::now();
    let mut t = table().lock().unwrap_or_else(|e| e.into_inner());
    let e = t.entry(ip).or_default();
    if let Some(until) = e.blocked_until {
        if until > now { return (Verdict::Blocked((until - now).as_secs().max(1)), false); }
        e.blocked_until = None;
    }
    if e.since.map(|s| now - s > WINDOW).unwrap_or(true) { e.since = Some(now); e.failed = 0; e.strikes = 0; }
    let (tokens, last) = e.buckets.entry(kind).or_insert((b.burst, now));
    *tokens = (*tokens + (now - *last).as_secs_f64() * b.per_sec).min(b.burst);
    *last = now;
    if *tokens >= 1.0 { *tokens -= 1.0; return (Verdict::Ok, false); }
    e.strikes += 1;
    let wait = ((1.0 - *tokens) / b.per_sec).ceil() as u64;
    // This PC itself (everyone on a local install) is rate-limited but never locked out.
    if e.strikes >= MAX_STRIKES && !ip.is_loopback() {
        e.blocked_until = Some(now + BLOCK_FOR);
        return (Verdict::Blocked(BLOCK_FOR.as_secs()), true);
    }
    (Verdict::Limited(wait.max(1)), false)
}

/// A failed sign-in from this address; true if the address is now blocked.
fn failed_sign_in(ip: IpAddr) -> bool {
    let now = Instant::now();
    let mut t = table().lock().unwrap_or_else(|e| e.into_inner());
    let e = t.entry(ip).or_default();
    if e.since.map(|s| now - s > WINDOW).unwrap_or(true) { e.since = Some(now); e.failed = 0; e.strikes = 0; }
    e.failed += 1;
    if e.failed >= MAX_FAILED && !ip.is_loopback() { e.blocked_until = Some(now + BLOCK_FOR); return true; }
    false
}

async fn remember_block(st: &AppState, ip: IpAddr, why: &str) {
    tracing::warn!("Shield: blocked {ip} for {} minutes ({why})", BLOCK_FOR.as_secs() / 60);
    let until = (chrono::Utc::now() + chrono::Duration::seconds(BLOCK_FOR.as_secs() as i64)).to_rfc3339();
    let _ = crate::db::query("INSERT INTO ip_blocks (ip, reason, blocked_until, created_at) VALUES (?,?,?,iso(now()))
                         ON CONFLICT(ip) DO UPDATE SET reason = excluded.reason, blocked_until = excluded.blocked_until, hits = hits + 1")
        .bind(ip.to_string()).bind(why).bind(until).execute(&st.db).await;
}

/// Blocks still in force from before a restart.
pub async fn load_blocks(st: &AppState) {
    let rows: Vec<(String, String)> = crate::db::query_as("SELECT ip, blocked_until FROM ip_blocks WHERE blocked_until > ?")
        .bind(chrono::Utc::now().to_rfc3339()).fetch_all(&st.db).await.unwrap_or_default();
    let mut t = table().lock().unwrap_or_else(|e| e.into_inner());
    for (ip, until) in rows {
        let (Ok(ip), Ok(until)) = (ip.parse::<IpAddr>(), chrono::DateTime::parse_from_rfc3339(&until)) else { continue };
        let left = (until.with_timezone(&chrono::Utc) - chrono::Utc::now()).to_std().unwrap_or_default();
        t.entry(ip).or_default().blocked_until = Some(Instant::now() + left);
    }
}

/// Forget old buckets now and then, so the table can't grow without end.
pub fn start_sweeper() {
    tokio::spawn(async {
        loop {
            tokio::time::sleep(Duration::from_secs(300)).await;
            let now = Instant::now();
            if let Ok(mut t) = table().lock() {
                t.retain(|_, e| e.blocked_until.is_some_and(|u| u > now) || e.buckets.values().any(|(_, last)| now - *last < WINDOW));
            }
        }
    });
}

fn too_many(wait: u64) -> Response {
    let mut r = (StatusCode::TOO_MANY_REQUESTS, axum::Json(json!({"error": "rate_limited", "message": format!("Too many requests. Try again in {wait} seconds.")}))).into_response();
    if let Ok(v) = HeaderValue::from_str(&wait.to_string()) { r.headers_mut().insert(header::RETRY_AFTER, v); }
    r
}

fn blocked(wait: u64) -> Response {
    let mut r = (StatusCode::FORBIDDEN, axum::Json(json!({"error": "ip_blocked", "message": format!("Too many failed or excessive requests from your network. Try again in {} minutes.", wait.div_ceil(60))}))).into_response();
    if let Ok(v) = HeaderValue::from_str(&wait.to_string()) { r.headers_mut().insert(header::RETRY_AFTER, v); }
    r
}

pub async fn layer(State(st): State<AppState>, req: Request, next: Next) -> Response {
    let Some(ip) = client_ip(&req) else { return next.run(req).await };
    let path = req.uri().path().to_string();
    if !path.starts_with("/api/") { return next.run(req).await; }
    let (kind, b) = budget_for(&path, req.method());
    match check(ip, kind, b) {
        (Verdict::Blocked(w), newly) => {
            if newly { remember_block(&st, ip, "kept going over the request limits").await; }
            return blocked(w);
        }
        (Verdict::Limited(w), _) => return too_many(w),
        (Verdict::Ok, _) => {}
    }
    let res = next.run(req).await;
    if kind == "sign-in" && path.ends_with("/auth/login") && matches!(res.status(), StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN | StatusCode::BAD_REQUEST)
        && failed_sign_in(ip) {
        remember_block(&st, ip, "too many failed sign-ins").await;
    }
    res
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sign_in_budget_then_limit_then_block() {
        let ip: IpAddr = "203.0.113.7".parse().unwrap();
        for _ in 0..10 { assert!(matches!(check(ip, "sign-in", SIGN_IN).0, Verdict::Ok)); }
        assert!(matches!(check(ip, "sign-in", SIGN_IN).0, Verdict::Limited(_)));
        // Other budgets are separate: ordinary pages still load.
        assert!(matches!(check(ip, "api", API).0, Verdict::Ok));
        // Keep hammering → the address is blocked.
        let mut newly = false;
        for _ in 0..MAX_STRIKES { newly |= check(ip, "sign-in", SIGN_IN).1; }
        assert!(newly);
        assert!(matches!(check(ip, "api", API).0, Verdict::Blocked(_)));
    }

    #[test]
    fn this_pc_is_never_blocked() {
        let ip: IpAddr = "127.0.0.1".parse().unwrap();
        for _ in 0..MAX_FAILED + 5 { assert!(!failed_sign_in(ip)); }
        for _ in 0..(MAX_STRIKES + 20) { let _ = check(ip, "sign-in", SIGN_IN); }
        assert!(!matches!(check(ip, "api", API).0, Verdict::Blocked(_)));
    }

    #[test]
    fn failed_sign_ins_block_the_address() {
        let ip: IpAddr = "198.51.100.9".parse().unwrap();
        for _ in 0..MAX_FAILED - 1 { assert!(!failed_sign_in(ip)); }
        assert!(failed_sign_in(ip));
        assert!(matches!(check(ip, "api", API).0, Verdict::Blocked(_)));
    }
}
