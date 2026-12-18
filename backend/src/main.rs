//! Vantora — local PC build.
//!
//! Two listeners, both bound to this computer only (127.0.0.1):
//!   * Company app   http://localhost:8080  — Employee, Finance, Company Admin, Garage portals
//!   * Operator console http://localhost:8090 — Platform Super Admin + local email inbox
//! The company app has no platform routes at all, so company users cannot reach the Super Admin site.

mod infra;
mod routes;
mod security;

// Short paths used throughout the code (crate::db, crate::auth, …).
use infra::{audit, db, error, mail, notify, realtime, seed, state, util};
use security::{auth, perms};

use std::{net::SocketAddr, path::PathBuf};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    http::{HeaderValue, StatusCode, header},
    response::IntoResponse,
    routing::{any, get},
};
use serde_json::json;
use tower_http::{
    services::{ServeDir, ServeFile},
    set_header::SetResponseHeaderLayer,
};

use crate::state::{AppState, Config, EmailConfig};

fn env(k: &str, d: &str) -> String {
    std::env::var(k).ok().filter(|v| !v.trim().is_empty()).unwrap_or_else(|| d.to_string())
}

async fn api_not_found() -> impl IntoResponse {
    (StatusCode::NOT_FOUND, Json(json!({"error": "not_found", "message": "Not found."})))
}

async fn health() -> impl IntoResponse {
    Json(json!({"ok": true}))
}

/// The local email inbox. Platform staff who are signed in see every email. Signed out, it shows
/// only the first-run emails of platform accounts that have no password yet (the Super Admin's
/// first link) — never company invitations or password links, which would let anyone on this PC
/// take over an account.
async fn mailbox(State(st): State<AppState>, who: Result<auth::PlatformUser, error::AppError>) -> Result<impl IntoResponse, error::AppError> {
    let signed_in = who.is_ok();
    let items = db::all(
        crate::db::query(&format!(
            "SELECT id, to_addr, subject, body_text, link, delivered_via, created_at FROM outbox_emails {} ORDER BY created_at DESC LIMIT 200",
            if signed_in { "" } else { "WHERE lower(to_addr) IN (SELECT lower(email) FROM platform_users WHERE password_hash IS NULL)" }
        )),
        &st.db,
    )
    .await?;
    Ok(Json(json!({"items": items, "signed_in": signed_in})))
}

/// Strict CSP for the operator console.
const CONSOLE_CSP: &str = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';     img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

/// Company app CSP: also allows the Google Maps JavaScript API (per Google's CSP guide)
/// and the map tile hosts used when no Google key is configured, plus OpenFreeMap (MapLibre vector
/// tiles and fonts) and OSRM (road routes on the Booths & Branches map).
const APP_CSP: &str = "default-src 'self'; script-src 'self' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob: https://server.arcgisonline.com https://*.mapillary.com https://*.fbcdn.net; font-src 'self' data: https://fonts.gstatic.com; connect-src 'self' https://tiles.openfreemap.org https://router.project-osrm.org https://routing.openstreetmap.de https://server.arcgisonline.com https://*.mapillary.com https://*.fbcdn.net data: blob:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

/// Through an HTTPS proxy (the Cloudflare link, with TRUST_PROXY=true): browsers are told to use
/// HTTPS only for this address, and the sign-in cookie is only ever sent over HTTPS. Plain http on
/// this PC or the Wi-Fi is unchanged.
async fn https_only(req: axum::extract::Request, next: axum::middleware::Next) -> axum::response::Response {
    static TRUST: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    let https = *TRUST.get_or_init(|| std::env::var("TRUST_PROXY").map(|v| v == "true").unwrap_or(false))
        && req.headers().get("x-forwarded-proto").and_then(|v| v.to_str().ok()) == Some("https");
    let mut res = next.run(req).await;
    if https {
        let h = res.headers_mut();
        h.insert(header::STRICT_TRANSPORT_SECURITY, HeaderValue::from_static("max-age=31536000"));
        let cookies: Vec<HeaderValue> = h.get_all(header::SET_COOKIE).iter().cloned().collect();
        if !cookies.is_empty() {
            h.remove(header::SET_COOKIE);
            for c in cookies {
                let secure = c.to_str().ok().filter(|s| !s.to_ascii_lowercase().contains("; secure")).and_then(|s| HeaderValue::from_str(&format!("{s}; Secure")).ok());
                h.append(header::SET_COOKIE, secure.unwrap_or(c));
            }
        }
    }
    res
}

fn security_headers(r: Router, csp: &'static str) -> Router {
    r.layer(axum::middleware::from_fn(https_only))
        .layer(SetResponseHeaderLayer::overriding(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY")))
        .layer(SetResponseHeaderLayer::overriding(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff")))
        .layer(SetResponseHeaderLayer::overriding(header::REFERRER_POLICY, HeaderValue::from_static("strict-origin-when-cross-origin")))
        .layer(SetResponseHeaderLayer::overriding(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static(csp)))
        // Web files: always revalidate, so a rebuilt app shows up on the next visit
        // (API responses already set no-store, which this leaves alone).
        .layer(SetResponseHeaderLayer::if_not_present(header::CACHE_CONTROL, HeaderValue::from_static("no-cache")))
}

pub fn app_router(st: AppState) -> Router {
    let dist = st.cfg.web_dir.join("app");
    let spa = ServeDir::new(&dist).fallback(ServeFile::new(dist.join("index.html")));
    let api = Router::new()
        .merge(auth::user_routes())
        .merge(routes::account::me::routes())
        .merge(routes::account::department::routes())
        .merge(routes::account::wifi::routes())
        .merge(routes::admin::routes(st.clone()))
        .merge(routes::employee::routes())
        .merge(routes::finance::routes())
        .merge(routes::operations::routes())
        .merge(routes::kitchen::routes())
        .merge(routes::it::routes())
        .merge(routes::garage::routes())
        .merge(routes::operations::maptiles::routes())
        .merge(routes::receipts::ocr::routes())
        .merge(routes::account::stats::routes())
        .merge(routes::receipts::review::routes())
        .merge(routes::finance::department_dashboard::routes())
        .merge(routes::account::search::routes())
        .merge(routes::account::profile::routes())
        .merge(routes::account::notifications::routes())
        .merge(routes::account::mobile::routes())
        .route("/api/live", get(realtime::company_socket))
        .route("/api/health", get(health))
        .route("/api/{*rest}", any(api_not_found))
        .layer(axum::middleware::from_fn_with_state(st.clone(), realtime::announce))
        // Offline apps resend changes: the same Idempotency-Key never does the work twice.
        .layer(axum::middleware::from_fn_with_state(st.clone(), infra::idempotency::layer))
        .layer(DefaultBodyLimit::max(60 * 1024 * 1024))
        .layer(SetResponseHeaderLayer::overriding(header::CACHE_CONTROL, HeaderValue::from_static("no-store")))
        // Flood protection: per-IP limits and IP locking, a time limit per request, and a cap
        // on requests in flight (extra ones wait their turn instead of overwhelming the server).
        .layer(tower_http::timeout::TimeoutLayer::with_status_code(axum::http::StatusCode::SERVICE_UNAVAILABLE, std::time::Duration::from_secs(180)))
        .layer(tower::limit::ConcurrencyLimitLayer::new(512))
        .layer(axum::middleware::from_fn_with_state(st.clone(), infra::shield::layer))
        .layer(axum::middleware::from_fn(log_request))
        .with_state(st);
    security_headers(api.fallback_service(spa), APP_CSP)
}

/// One line per API call: method, path (no query string or body: nothing personal), status,
/// time taken and the client (web or the phone app). REQUEST_LOG=off turns it off.
async fn log_request(req: axum::extract::Request, next: axum::middleware::Next) -> axum::response::Response {
    static ON: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    if !*ON.get_or_init(|| std::env::var("REQUEST_LOG").map(|v| v != "off" && v != "0").unwrap_or(true)) { return next.run(req).await; }
    let (method, path) = (req.method().clone(), req.uri().path().to_string());
    let app = req.headers().get(header::USER_AGENT).and_then(|v| v.to_str().ok()).map(|a| if a.contains("Dart") { "phone app" } else { "web" }).unwrap_or("-");
    let t = std::time::Instant::now();
    let res = next.run(req).await;
    tracing::info!("{method} {path} → {} in {} ms ({app})", res.status().as_u16(), t.elapsed().as_millis());
    res
}

pub fn console_router(st: AppState) -> Router {
    let dist = st.cfg.web_dir.join("console");
    let spa = ServeDir::new(&dist).fallback(ServeFile::new(dist.join("index.html")));
    let api = Router::new()
        .merge(auth::console_routes())
        .merge(routes::platform::routes())
        .route("/api/dev/mailbox", get(mailbox))
        .route("/api/console/live", get(realtime::console_socket))
        .route("/api/health", get(health))
        .route("/api/{*rest}", any(api_not_found))
        .layer(axum::middleware::from_fn_with_state(st.clone(), realtime::announce))
        .layer(SetResponseHeaderLayer::overriding(header::CACHE_CONTROL, HeaderValue::from_static("no-store")))
        .layer(tower_http::timeout::TimeoutLayer::with_status_code(axum::http::StatusCode::SERVICE_UNAVAILABLE, std::time::Duration::from_secs(60)))
        .layer(tower::limit::ConcurrencyLimitLayer::new(128))
        .layer(axum::middleware::from_fn_with_state(st.clone(), infra::shield::layer))
        .with_state(st);
    security_headers(api.fallback_service(spa), CONSOLE_CSP)
}

fn loopback_only(addr: &SocketAddr, name: &str) -> anyhow::Result<()> {
    if !addr.ip().is_loopback() && env("ALLOW_LAN", "false") != "true" {
        anyhow::bail!("{name} must bind to 127.0.0.1 (this build is for local PC use only). Set ALLOW_LAN=true to override.");
    }
    Ok(())
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let _ = dotenvy::dotenv();
    tracing_subscriber::fmt().with_target(false).init();

    let data_dir = PathBuf::from(env("DATA_DIR", "./data"));
    std::fs::create_dir_all(&data_dir)?;
    let app_bind: SocketAddr = env("APP_BIND", "127.0.0.1:8080").parse()?;
    let console_bind: SocketAddr = env("CONSOLE_BIND", "127.0.0.1:8090").parse()?;
    loopback_only(&app_bind, "APP_BIND")?;
    loopback_only(&console_bind, "CONSOLE_BIND")?;

    // Email: Resend when RESEND_API_KEY is set, else the local inbox only.
    let email = std::env::var("RESEND_API_KEY").ok().map(|k| k.trim().to_string()).filter(|k| !k.is_empty()).map(|api_key| EmailConfig {
        api_key,
        from: env("EMAIL_FROM", "Vantora <no-reply@vantora.local>"),
    });
    // HTTPS with Vantora's own certificate (HTTPS=on): see infra/tls.rs.
    let https = env("HTTPS", "off") == "on";
    let cfg = Config {
        app_url: env("APP_URL", &format!("http://localhost:{}", app_bind.port())),
        phone_url: Some(env("PHONE_URL", "").trim().trim_end_matches('/').to_string()).filter(|s| !s.is_empty()),
        console_url: env("CONSOLE_URL", &format!("http://localhost:{}", console_bind.port())),
        web_dir: PathBuf::from(env("WEB_DIR", "../web/dist")),
        data_dir: data_dir.clone(),
        email,
        two_step: env("TWO_STEP", "on") != "off",
        secure_cookies: https, // with HTTPS on, the sign-in cookie never travels over plain http
        google_maps_key: std::env::var("GOOGLE_MAPS_API_KEY").ok().map(|k| k.trim().to_string()).filter(|k| !k.is_empty()),
        ocr: routes::receipts::ocr::detect_tools(),
    };
    // The database: Postgres with PostGIS (docker compose starts one; see docker-compose.yml).
    let pool = db::connect(&env("DATABASE_URL", "postgres://vantora:vantora@localhost:5432/vantora")).await?;
    // Maintenance: `vantora-api --restore-access` gives every account its matching groups and
    // department again (after data was cleared), then exits.
    // Maintenance before publishing: list (--demo-passwords) or suspend (--lock-demo-passwords, keeping
    // the emails given after it) the accounts that still use the shared demo password.
    let args: Vec<String> = std::env::args().collect();
    if let Some(i) = args.iter().position(|a| a == "--demo-passwords" || a == "--lock-demo-passwords") {
        let lock = args[i] == "--lock-demo-passwords";
        let keep: Vec<String> = args[i + 1..].iter().map(|e| e.to_lowercase()).collect();
        let rows: Vec<(String, String, String, Option<String>)> = crate::db::query_as("SELECT id, email, status, password_hash FROM users WHERE status = 'active'").fetch_all(&pool).await?;
        for (id, email, _status, hash) in rows {
            let demo = hash.as_deref().is_some_and(|h| util::verify_password(seed::DEMO_PASSWORD, h));
            if !demo { continue; }
            if lock && !keep.contains(&email.to_lowercase()) {
                crate::db::query("UPDATE users SET status = 'suspended' WHERE id = ?").bind(&id).execute(&pool).await?;
                crate::db::query("DELETE FROM sessions WHERE user_id = ?").bind(&id).execute(&pool).await?;
                println!("suspended {email}");
            } else {
                println!("{} {email}", if lock { "kept     " } else { "demo password:" });
            }
        }
        return Ok(());
    }
    // Maintenance: `--create-user <email> <name> <role> <password>` adds an active account to the
    // company (role: employee, finance, garage or company_admin), with the everyday employee group.
    if let Some(i) = args.iter().position(|a| a == "--create-user") {
        let (email, name, role, pw) = match &args[i + 1..] {
            [e, n, r, p, ..] => (util::normalize_email(e), n.clone(), r.clone(), p.clone()),
            _ => anyhow::bail!("usage: --create-user <email> <name> <role> <password>"),
        };
        if !["employee", "finance", "garage", "company_admin"].contains(&role.as_str()) { anyhow::bail!("unknown role {role}"); }
        util::check_password_policy(&pw).map_err(|e| anyhow::anyhow!("{e:?}"))?;
        let tenant: String = crate::db::query_scalar("SELECT id FROM tenants WHERE status = 'active' ORDER BY created_at, id LIMIT 1").fetch_one(&pool).await?;
        let exists: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM users WHERE lower(email) = ?").bind(&email).fetch_one(&pool).await?;
        if exists > 0 { anyhow::bail!("{email} already has an account"); }
        let id = util::new_id();
        let hash = util::hash_password(&pw).map_err(|e| anyhow::anyhow!("{e:?}"))?;
        crate::db::query("INSERT INTO users (id, tenant_id, email, name, role, status, password_hash, must_change_password, created_at, password_changed_at) VALUES (?,?,?,?,?, 'active', ?, 0, ?, ?)")
            .bind(&id).bind(&tenant).bind(&email).bind(&name).bind(&role).bind(&hash).bind(util::now()).bind(util::now()).execute(&pool).await?;
        if role != "garage" {
            crate::db::query("INSERT INTO group_members (group_id, user_id, tenant_id) SELECT id, ?, tenant_id FROM groups WHERE tenant_id = ? AND name = 'General Employees' ON CONFLICT DO NOTHING")
                .bind(&id).bind(&tenant).execute(&pool).await?;
        }
        audit::log(&pool, Some(&tenant), "system", None, None, "user.created", Some(&email), Some(&format!("role={role} (maintenance)"))).await;
        println!("created {email} ({role})");
        return Ok(());
    }
    // Maintenance: `--reset-two-step <email>` — the person lost their authenticator and recovery codes.
    // They set up a new one at their next sign-in.
    if let Some(i) = args.iter().position(|a| a == "--reset-two-step") {
        let email = util::normalize_email(args.get(i + 1).map(String::as_str).unwrap_or(""));
        let mut done = false;
        for realm in [auth::Realm::User, auth::Realm::Platform] { done |= auth::reset_two_step(&pool, realm, &email).await.map_err(|e| anyhow::anyhow!("{e:?}"))?; }
        if !done { anyhow::bail!("no account with that email"); }
        audit::log(&pool, None, "system", None, None, "auth.two_step_reset", Some(&email), Some("maintenance")).await;
        println!("two-step sign-in reset for {email}");
        return Ok(());
    }
    if std::env::args().any(|a| a == "--restore-access") {
        seed::restore_access(&pool).await?;
        tracing::info!("Access restored: groups, departments and memberships match each account.");
        return Ok(());
    }
    let files = infra::files::Files::from_env(&data_dir)?;
    tracing::info!("Files are kept in {}", files.place);
    match infra::crypt::cipher() {
        Some(_) => tracing::info!("Encryption at rest: on (receipts, photos and saved secrets are sealed with AES-256-GCM)."),
        None => tracing::warn!("Encryption at rest: OFF. Set VANTORA_DATA_KEY to seal stored files and secrets."),
    }
    let st = AppState { db: pool, cfg, files };

    if env("SEED_DEMO", "false") == "true" {
        seed::demo(&st).await?;
    }
    seed::bootstrap(&st, &env("SUPERADMIN_EMAIL", "superadmin@vantora.local")).await?;
    // One company per installation: any other company left in an older database is switched off
    // (suspended, not deleted — its users can no longer sign in).
    let off = crate::db::query("UPDATE tenants SET status = 'suspended' WHERE status = 'active' AND id <> (SELECT id FROM tenants ORDER BY created_at, id LIMIT 1)")
        .execute(&st.db).await?.rows_affected();
    if off > 0 {
        crate::db::query("DELETE FROM sessions WHERE tenant_id <> (SELECT id FROM tenants ORDER BY created_at, id LIMIT 1)").execute(&st.db).await?;
        tracing::warn!("{off} other company record(s) suspended: this installation runs one company only.");
    }
    // Pick up OCR documents that were queued or mid-processing when Vantora last stopped.
    // Transactional outbox: delivers emails and live updates saved with each change (retries, breaker).
    infra::outbox::start(st.clone());
    routes::receipts::ocr::resume(&st).await;
    routes::receipts::ocr::backfill_claim_receipts(&st).await;
    match &st.cfg.ocr {
        Some(t) => tracing::info!("Receipt scanner: {} at {}{}", t.version, t.tesseract.display(), if t.pdftoppm.is_some() { " (PDF support on)" } else { " (no pdftoppm: PDFs disabled)" }),
        None => tracing::warn!("Tesseract was not found: the Receipt scanner (OCR) will refuse uploads. Install it or set TESSERACT_PATH."),
    }

    // Housekeeping: drop expired sessions and links every hour.
    let hk = st.clone();
    tokio::spawn(async move {
        loop {
            let n = util::now();
            let _ = crate::db::query("DELETE FROM sessions WHERE expires_at < ?").bind(&n).execute(&hk.db).await;
            let _ = crate::db::query("DELETE FROM platform_sessions WHERE expires_at < ?").bind(&n).execute(&hk.db).await;
            let _ = crate::db::query("DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE guest_expires_at < ?)").bind(&n).execute(&hk.db).await;
            tokio::time::sleep(std::time::Duration::from_secs(3600)).await;
        }
    });

    // Vehicle service-due and document-expiry reminders (bell + live updates).
    routes::operations::vehicles::spawn_reminders(st.db.clone());
    // Lost-phone location history is deleted after the retention period.
    routes::it::devices::spawn_housekeeping(st.db.clone());
    routes::kitchen::lunch::spawn_sync(st.db.clone());

    // Files and secrets stored before encryption was turned on are sealed in the background.
    if infra::crypt::cipher().is_some() {
        let (f, db) = (st.files.clone(), st.db.clone());
        tokio::spawn(async move {
            match f.encrypt_existing().await {
                Ok(0) => {}
                Ok(n) => tracing::info!("Encrypted {n} file(s) stored before encryption was on."),
                Err(e) => tracing::error!("Encrypting stored files: {e}"),
            }
            match seal_saved_secrets(&db).await {
                Ok(0) => {}
                Ok(n) => tracing::info!("Encrypted {n} saved secret(s)."),
                Err(e) => tracing::error!("Encrypting saved secrets: {e}"),
            }
        });
    }

    let tls = if https {
        let dir = std::env::var("TLS_DIR").map(PathBuf::from).unwrap_or_else(|_| data_dir.join("tls"));
        let mut names = vec![st.cfg.app_url.clone(), st.cfg.console_url.clone()];
        names.extend(st.cfg.phone_url.clone());
        names.extend(env("TLS_HOSTS", "").split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()));
        let t = infra::tls::load_or_create(&dir, infra::tls::hosts_from(&names))?;
        tracing::info!("HTTPS: on (Vantora's own certificate; the CA is at /vantora-ca.crt).");
        Some(t)
    } else {
        tracing::warn!("HTTPS: off. Set HTTPS=on to encrypt traffic on the office network.");
        None
    };
    let mut app = app_router(st.clone());
    if let Some(t) = &tls {
        // The public CA certificate, for setting up other computers' browsers (never the key).
        let pem = t.ca_pem.clone();
        app = app.route("/vantora-ca.crt", get(move || async move {
            ([(header::CONTENT_TYPE, "application/x-x509-ca-cert"), (header::CONTENT_DISPOSITION, "attachment; filename=\"vantora-ca.crt\"")], pem)
        }));
    }
    let console = console_router(st.clone());
    let l1 = tokio::net::TcpListener::bind(app_bind).await?;
    let l2 = tokio::net::TcpListener::bind(console_bind).await?;
    tracing::info!("Company app:      {}", st.cfg.app_url);
    tracing::info!("Operator console: {} (Super Admin + local email inbox at /mailbox)", st.cfg.console_url);
    // Blocks from before a restart stay in force; old rate-limit entries are swept.
    infra::shield::load_blocks(&st).await;
    infra::shield::start_sweeper();
    tokio::try_join!(
        infra::tls::serve(l1, app, tls.map(|t| t.config)),
        axum::serve(l2, console.into_make_service_with_connect_info::<SocketAddr>())
    )?;
    Ok(())
}

/// Secrets saved before encryption was on (Microsoft 365 app secret, street-view token) are sealed.
async fn seal_saved_secrets(db: &sqlx::PgPool) -> anyhow::Result<usize> {
    let mut n = 0;
    let rows: Vec<(String, String)> = crate::db::query_as("SELECT tenant_id, client_secret FROM kitchen_m365 WHERE client_secret IS NOT NULL AND client_secret <> ''").fetch_all(db).await?;
    for (id, v) in rows.into_iter().filter(|(_, v)| !infra::crypt::is_sealed_text(v)) {
        crate::db::query("UPDATE kitchen_m365 SET client_secret = ? WHERE tenant_id = ?").bind(infra::crypt::seal_text(&v)).bind(&id).execute(db).await?;
        n += 1;
    }
    let rows: Vec<(String, String)> = crate::db::query_as("SELECT id, street_view_token FROM tenants WHERE street_view_token IS NOT NULL AND street_view_token <> ''").fetch_all(db).await?;
    for (id, v) in rows.into_iter().filter(|(_, v)| !infra::crypt::is_sealed_text(v)) {
        crate::db::query("UPDATE tenants SET street_view_token = ? WHERE id = ?").bind(infra::crypt::seal_text(&v)).bind(&id).execute(db).await?;
        n += 1;
    }
    Ok(n)
}

#[cfg(test)]
mod tests;
