//! Shield: protection against floods (DoS), password guessing and abusive clients.
//!
//! * **Rate limits per IP address** (token buckets, in memory): ordinary API use, sign-in
//!   attempts and uploads each have their own budget. Over budget → `429 Too Many Requests`
//!   with `Retry-After`.
//! * **IP locking**: an address that keeps failing to sign in, or keeps hitting the limits, is
//!   blocked for a while (`403`). Blocks are stored in the database, so they survive a restart,
//!   and every block is written to the server log.
//! * **Shared addresses**: the PC itself (127.0.0.1) and, in Docker, the container's gateway (every
//!   browser and phone on the PC or the Wi-Fi arrives from it) stand for many people. They are never
//!   blocked — one person's wrong passwords must not lock the whole company out — and get ten times
//!   the budget. Password guessing is still stopped per account (locked after 5 wrong passwords).
//! * **Global caps** (set in main.rs): a maximum number of requests in flight and a time limit
//!   per request, so a flood can't exhaust the server.
//!
//! Behind a reverse proxy (the Cloudflare link) set `TRUST_PROXY=true`: the client's address is then
//! taken from `CF-Connecting-IP`, else the last `X-Forwarded-For` entry (the one the proxy added;
//! earlier entries are whatever the client sent). Those headers are only believed when the
//! connection comes from our own proxy (another container on Vantora's Docker network, or this PC
//! when not in Docker), never from the gateway or the Wi-Fi, so nobody can fake an address. That
//! makes it safe to leave on. Otherwise the connection's own address is used (it can't be spoofed).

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

/// The default gateway in a Linux routing table (/proc/net/route): in Docker, the address every
/// connection from outside the container network arrives from.
fn parse_gateway(route: &str) -> Option<IpAddr> {
    route.lines().skip(1).find_map(|l| {
        let f: Vec<&str> = l.split_whitespace().collect();
        if f.get(1) != Some(&"00000000") { return None; }
        let g = u32::from_str_radix(f.get(2)?, 16).ok().filter(|g| *g != 0)?;
        Some(IpAddr::from(g.to_le_bytes()))
    })
}

/// The container network itself (address, mask) from the routing table: where other containers
/// (the Cloudflare link) connect from.
fn parse_subnet(route: &str) -> Option<(u32, u32)> {
    route.lines().skip(1).find_map(|l| {
        let f: Vec<&str> = l.split_whitespace().collect();
        if f.get(2) != Some(&"00000000") || f.get(1) == Some(&"00000000") { return None; }
        let dest = u32::from_str_radix(f.get(1)?, 16).ok()?;
        let mask = u32::from_str_radix(f.get(7)?, 16).ok()?;
        Some((u32::from_be_bytes(dest.to_le_bytes()), u32::from_be_bytes(mask.to_le_bytes())))
    })
}

fn route_table() -> Option<&'static str> {
    static R: OnceLock<Option<String>> = OnceLock::new();
    R.get_or_init(|| {
        if !std::path::Path::new("/.dockerenv").exists() { return None; }
        std::fs::read_to_string("/proc/net/route").ok()
    }).as_deref()
}

fn docker_gateway() -> Option<IpAddr> {
    static G: OnceLock<Option<IpAddr>> = OnceLock::new();
    *G.get_or_init(|| route_table().and_then(parse_gateway))
}

/// Whether a connection comes from a proxy we run ourselves: another container on Vantora's own
/// Docker network (never the gateway, which is everyone outside), or this PC when not in Docker.
fn from_our_proxy(peer: IpAddr, table: Option<&str>, gateway: Option<IpAddr>) -> bool {
    match (table, peer) {
        (None, p) => p.is_loopback(),
        (Some(t), IpAddr::V4(p)) => Some(IpAddr::V4(p)) != gateway
            && parse_subnet(t).is_some_and(|(net, mask)| u32::from(p) & mask == net & mask),
        _ => false,
    }
}

/// An address that stands for many people (see the top of this file).
fn shared(ip: IpAddr) -> bool {
    ip.is_loopback() || Some(ip) == docker_gateway()
}

/// A connection that never left this machine: Docker's health check inside the container, or our
/// own proxy container (the Cloudflare link). Plain http is allowed only for these.
pub fn inside_this_machine(peer: IpAddr) -> bool {
    peer.is_loopback() || (route_table().is_some() && from_our_proxy(peer, route_table(), docker_gateway()))
}

fn forwarded(h: &axum::http::HeaderMap) -> Option<IpAddr> {
    let get = |n: &str| h.get(n).and_then(|v| v.to_str().ok());
    get("cf-connecting-ip").and_then(|v| v.trim().parse().ok())
        .or_else(|| get("x-forwarded-for").and_then(|v| v.rsplit(',').next()).and_then(|v| v.trim().parse().ok()))
}

fn client_ip(req: &Request) -> Option<IpAddr> {
    let peer = req.extensions().get::<ConnectInfo<SocketAddr>>().map(|c| c.0.ip());
    if trust_proxy() && peer.is_some_and(|p| from_our_proxy(p, route_table(), docker_gateway())) {
        if let Some(ip) = forwarded(req.headers()) { return Some(ip); }
    }
    peer
}

fn budget_for(path: &str, method: &axum::http::Method) -> (&'static str, Budget) {
    if path.ends_with("/auth/login") || path == "/api/mobile/login" || path == "/api/mobile/signin" || path == "/api/device/enroll" || path.ends_with("/auth/request-link") || path.ends_with("/auth/set-password") || path.contains("/auth/app-code") {
        ("sign-in", SIGN_IN)
    } else if method == axum::http::Method::POST && (path.starts_with("/api/receipts") || path.starts_with("/api/ocr/documents") || path.contains("/photo") || path.contains("/documents")) {
        ("upload", UPLOAD)
    } else {
        ("api", API)
    }
}

enum Verdict { Ok, Limited(u64), Blocked(u64) }

fn check(ip: IpAddr, kind: &'static str, b: Budget) -> (Verdict, bool) {
    let b = if shared(ip) { Budget { burst: b.burst * 10.0, per_sec: b.per_sec * 10.0 } } else { b };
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
    // A shared address (everyone on a local install) is rate-limited but never locked out.
    if e.strikes >= MAX_STRIKES && !shared(ip) {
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
    if e.failed >= MAX_FAILED && !shared(ip) { e.blocked_until = Some(now + BLOCK_FOR); return true; }
    false
}

async fn remember_block(st: &AppState, ip: IpAddr, why: &str) {
    tracing::warn!("Shield: blocked {ip} for {} minutes ({why})", BLOCK_FOR.as_secs() / 60);
    let until = (chrono::Utc::now() + chrono::Duration::seconds(BLOCK_FOR.as_secs() as i64)).to_rfc3339();
    if let Err(e) = crate::db::query("INSERT INTO ip_blocks (ip, reason, blocked_until, created_at) VALUES (?,?,?,iso(now()))
                         ON CONFLICT(ip) DO UPDATE SET reason = excluded.reason, blocked_until = excluded.blocked_until, hits = ip_blocks.hits + 1")
        .bind(ip.to_string()).bind(why).bind(until).execute(&st.db).await { tracing::error!("Shield: couldn't save the block: {e}"); }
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
    if kind == "sign-in" && (path.ends_with("/auth/login") || path.starts_with("/api/mobile/")) && matches!(res.status(), StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN | StatusCode::BAD_REQUEST)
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
    fn docker_gateway_is_read_from_the_routing_table() {
        let route = "Iface\tDestination\tGateway \tFlags\neth0\t00000000\t010012AC\t0003\neth0\t000012AC\t00000000\t0001\n";
        assert_eq!(parse_gateway(route), Some("172.18.0.1".parse().unwrap()));
        assert_eq!(parse_gateway("Iface\tDestination\tGateway\neth0\t000012AC\t00000000\n"), None);
    }

    #[test]
    fn only_our_own_proxy_may_say_who_the_visitor_is() {
        let route = "Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\neth0\t00000000\t010012AC\t0003\t0\t0\t0\t00000000\neth0\t000012AC\t00000000\t0001\t0\t0\t0\t0000FFFF\n";
        let gw = parse_gateway(route);
        let ip = |s: &str| s.parse::<IpAddr>().unwrap();
        assert!(from_our_proxy(ip("172.18.0.5"), Some(route), gw), "the Cloudflare link's container");
        assert!(!from_our_proxy(ip("172.18.0.1"), Some(route), gw), "the gateway: everyone on the Wi-Fi");
        assert!(!from_our_proxy(ip("192.168.1.50"), Some(route), gw), "a phone seen directly");
        assert!(!from_our_proxy(ip("127.0.0.1"), Some(route), gw));
        assert!(from_our_proxy(ip("127.0.0.1"), None, None), "not in Docker: a proxy on this PC");
        assert!(!from_our_proxy(ip("192.168.1.50"), None, None));
    }

    #[test]
    fn the_proxy_address_header_cant_be_faked_by_the_client() {
        let mut h = axum::http::HeaderMap::new();
        h.insert("x-forwarded-for", "6.6.6.6, 203.0.113.50".parse().unwrap());
        assert_eq!(forwarded(&h), Some("203.0.113.50".parse().unwrap()), "the entry the proxy added, not the client's");
        h.insert("cf-connecting-ip", "198.51.100.1".parse().unwrap());
        assert_eq!(forwarded(&h), Some("198.51.100.1".parse().unwrap()));
    }

    #[test]
    fn a_shared_address_gets_a_bigger_budget() {
        let ip: IpAddr = "127.0.0.1".parse().unwrap();
        for _ in 0..50 { assert!(matches!(check(ip, "sign-in-shared", SIGN_IN).0, Verdict::Ok)); }
    }

    #[test]
    fn failed_sign_ins_block_the_address() {
        let ip: IpAddr = "198.51.100.9".parse().unwrap();
        for _ in 0..MAX_FAILED - 1 { assert!(!failed_sign_in(ip)); }
        assert!(failed_sign_in(ip));
        assert!(matches!(check(ip, "api", API).0, Verdict::Blocked(_)));
    }
}
