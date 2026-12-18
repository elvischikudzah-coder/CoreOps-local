//! Signing in to the Vantora mobile app with a one-time code.
//!
//! * Anyone signed in to the web can show a QR code (or a short code to type) for themselves:
//!   Settings → Mobile app. Valid 15 minutes.
//! * A Company Admin can create one for a person (Users → person → App sign-in code). Valid 24 h.
//!
//! The app exchanges the code once for an ordinary Vantora session (90 days), which it sends as
//! `Authorization: Bearer app_<token>`. Every permission check is the same as on the web; the
//! session appears under Settings → Security and can be signed out from there. Only hashes of
//! codes and sessions are stored.

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::HeaderMap,
    response::Html,
    routing::{get, post},
};
use chrono::Duration;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    auth::AuthUser,
    error::{AppError, AppResult, bad},
    state::AppState,
    util::*,
};

const MOBILE_SESSION_DAYS: i64 = 90;
/// No 0/O, 1/I/L: easy to read aloud and type.
const ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/// "K7QM2-XR9TP": 10 characters, ~49 bits. One use, short-lived.
pub fn new_code() -> String {
    let raw = random_token();
    let bytes = hex::decode(&raw).unwrap_or_default();
    let chars: String = bytes.iter().take(10).map(|b| ALPHABET[*b as usize % ALPHABET.len()] as char).collect();
    format!("{}-{}", &chars[..5], &chars[5..])
}

/// Codes are compared without spaces, dashes or case.
pub fn normalise(code: &str) -> String {
    code.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_uppercase()
}

fn is_local(host: &str) -> bool {
    let name = host.rsplit_once(':').map_or(host, |(n, _)| n);
    matches!(name, "localhost" | "127.0.0.1" | "[::1]")
}

fn server_url(st: &AppState, h: &HeaderMap) -> String {
    // The address the browser used, so the phone can reach the same server. "localhost" would be
    // the phone itself: use the address set for phones instead.
    let host = h.get("host").and_then(|v| v.to_str().ok());
    if let Some(phone) = st.cfg.phone_url.as_ref().filter(|_| host.is_none_or(is_local)) { return phone.clone(); }
    host
        .map(|host| format!("{}://{host}", if st.cfg.secure_cookies { "https" } else { "http" }))
        .unwrap_or_else(|| st.cfg.app_url.clone())
}

async fn issue(st: &AppState, h: &HeaderMap, tenant: &str, user: &str, by: &str, valid: Duration) -> AppResult<Value> {
    // A new code replaces any unused one for the same person.
    crate::db::query("UPDATE app_signin_codes SET expires_at = ? WHERE user_id = ? AND used_at IS NULL AND expires_at > ?")
        .bind(now()).bind(user).bind(now()).execute(&st.db).await?;
    let code = new_code();
    let expires = in_future(valid);
    crate::db::query("INSERT INTO app_signin_codes (id, tenant_id, user_id, code_hash, created_by, created_at, expires_at) VALUES (?,?,?,?,?,?,?)")
        .bind(new_id()).bind(tenant).bind(user).bind(sha256_hex(normalise(&code).as_bytes())).bind(by).bind(now()).bind(&expires)
        .execute(&st.db).await?;
    let server = server_url(st, h);
    let payload = json!({"vantora": "signin", "server": server, "code": code}).to_string();
    let qr = qrcode::QrCode::new(payload.as_bytes()).map_err(|e| AppError::Internal(anyhow::anyhow!("qr: {e}")))?
        .render::<qrcode::render::svg::Color>().min_dimensions(240, 240).quiet_zone(true).build();
    let link = format!("{server}/app-signin?code={}", normalise(&code));
    Ok(json!({"code": code, "server": server, "expires_at": expires, "qr_svg": qr, "link": link}))
}

/// Percent-encodes everything but letters, digits and `-._~` (for the app link).
fn enc(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

#[derive(Deserialize)]
struct LinkQ { code: Option<String> }

/// The sign-in link sent to a phone (WhatsApp, email, SMS): opened on an Android phone it hands
/// the code to the Vantora app (vantora://app/signin?…), which signs in by itself. Elsewhere it
/// shows the code to type. The code is checked only when the app uses it.
async fn link_page(State(st): State<AppState>, h: HeaderMap, Query(q): Query<LinkQ>) -> Html<String> {
    let code = normalise(q.code.as_deref().unwrap_or_default());
    let code = if (8..=16).contains(&code.len()) { code } else { String::new() };
    let server = server_url(&st, &h);
    let app = format!("vantora://app/signin?server={}&code={code}", enc(&server));
    let intent = format!("intent://app/signin?server={}&code={code}#Intent;scheme=vantora;package=co.vantora.app;end", enc(&server));
    let shown = if code.len() == 10 { format!("{}-{}", &code[..5], &code[5..]) } else { code.clone() };
    let body = if code.is_empty() {
        "<p>This sign-in link is not complete. Ask for a new one.</p>".to_string()
    } else {
        format!(r#"<p>Opening the Vantora app…</p><p><a class="btn" href="{intent}">Open in the Vantora app</a></p>
<p class="small">If nothing happens, open the Vantora app, choose <b>Sign in with a code</b> and type:</p><p class="code">{shown}</p>
<script>var a=/Android/i.test(navigator.userAgent);location.href=a?{intent:?}:{app:?};</script>"#)
    };
    Html(format!(r#"<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Sign in to Vantora</title><style>body{{font-family:system-ui,sans-serif;max-width:420px;margin:15vh auto;padding:0 24px;text-align:center;color:#13285B}}
.btn{{display:inline-block;background:#2F5BEA;color:#fff;padding:14px 22px;border-radius:14px;text-decoration:none;font-weight:600}}.code{{font:600 24px monospace;letter-spacing:.2em}}.small{{color:#556}}</style></head>
<body><h1>Vantora</h1>{body}</body></html>"#))
}

/// Settings → Mobile app: a code for yourself (15 minutes).
async fn my_code(State(st): State<AppState>, h: HeaderMap, u: AuthUser) -> AppResult<Json<Value>> {
    let r = issue(&st, &h, &u.tenant_id, &u.id, &u.id, Duration::minutes(15)).await?;
    u.audit(&st, "mobile.code_created", Some(&u.email), Some("self")).await;
    Ok(Json(r))
}

/// Company Admin: a code for a person (24 hours), to hand over when setting up their phone.
async fn user_code(State(st): State<AppState>, h: HeaderMap, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("adm.users", "manage")?;
    let who: Option<(String, String)> = crate::db::query_as("SELECT email, role FROM users WHERE id = ? AND tenant_id = ? AND status = 'active'")
        .bind(&id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let (email, role) = who.ok_or_else(|| bad("Only active people can sign in to the app."))?;
    if role == "garage" { return Err(bad("Garage accounts use the web Garage portal only.")); }
    let r = issue(&st, &h, &u.tenant_id, &id, &u.id, Duration::hours(24)).await?;
    u.audit(&st, "mobile.code_created", Some(&email), Some("by Company Admin")).await;
    Ok(Json(r))
}

#[derive(Deserialize)]
struct SigninBody { code: Option<String>, device_name: Option<String> }

/// The app: exchange a code for a session. Each code works once.
async fn signin(State(st): State<AppState>, Json(b): Json<SigninBody>) -> AppResult<Json<Value>> {
    let code = normalise(&req_str(&b.code, "Code")?);
    if code.len() != 10 { return Err(bad("Enter the 10-character code from Vantora on the web.")); }
    let hash = sha256_hex(code.as_bytes());
    // Claim the code atomically, so it can't be used twice.
    let claimed = crate::db::query("UPDATE app_signin_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?")
        .bind(now()).bind(&hash).bind(now()).execute(&st.db).await?;
    if claimed.rows_affected() == 0 {
        crate::audit::log(&st.db, None, "system", None, None, "mobile.signin_failed", None, None).await;
        return Err(bad("This code is not valid, has expired or was already used. Create a new one on the web."));
    }
    let (user, tenant): (String, String) = crate::db::query_as("SELECT user_id, tenant_id FROM app_signin_codes WHERE code_hash = ?").bind(&hash).fetch_one(&st.db).await?;
    let ok: Option<(String, String, String, String)> = crate::db::query_as(
        "SELECT u.name, u.email, u.role, t.name FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE u.id = ? AND u.status = 'active' AND t.status = 'active'")
        .bind(&user).fetch_optional(&st.db).await?;
    let (name, email, role, company) = ok.ok_or_else(|| bad("This account can't sign in. Ask your Company Admin."))?;
    let token = random_token();
    let device = b.device_name.as_deref().map(|d| d.chars().take(80).collect::<String>()).unwrap_or_else(|| "phone".into());
    crate::db::query("INSERT INTO sessions (token_hash, user_id, tenant_id, expires_at, created_at, user_agent, last_seen_at) VALUES (?,?,?,?,?,?,?)")
        .bind(sha256_hex(token.as_bytes())).bind(&user).bind(&tenant).bind(in_future(Duration::days(MOBILE_SESSION_DAYS))).bind(now())
        .bind(format!("Vantora app · {device}")).bind(now()).execute(&st.db).await?;
    crate::audit::log(&st.db, Some(&tenant), "user", Some(&user), Some(&email), "mobile.signed_in", Some(&device), None).await;
    Ok(Json(json!({"token": format!("app_{token}"), "user": {"id": user, "name": name, "email": email, "role": role}, "company": company})))
}

#[derive(Deserialize)]
struct LoginBody { email: Option<String>, password: Option<String>, device_name: Option<String>,
    /// Two-step code (authenticator app, or a recovery code), and the "known device" mark from an earlier sign-in.
    otp: Option<String>, device: Option<String> }

/// The app: sign in with company email and password (same rules as the web: company domain,
/// lockout after failed attempts, inactive accounts). Returns an app session token.
async fn login(State(st): State<AppState>, Json(b): Json<LoginBody>) -> AppResult<Json<Value>> {
    let ok = match crate::auth::verify_login(&st, crate::auth::Realm::User, &req_str(&b.email, "Email")?, b.password.as_deref().unwrap_or(""), b.otp.as_deref(), b.device.as_deref()).await? {
        crate::auth::Login::Ok(ok) => ok,
        crate::auth::Login::NeedCode => return Ok(Json(json!({"two_step": "code"}))),
        crate::auth::Login::Setup { .. } => return Err(bad("Your account needs two-step sign-in. Sign in to Vantora on a computer once to set it up, then sign in here.")),
    };
    let (user, tenant, email) = (ok.id, ok.tenant, ok.email);
    let tenant = tenant.ok_or_else(|| bad("This account can't sign in. Ask your Company Admin."))?;
    let (name, role, company, must_change): (String, String, String, bool) = crate::db::query_as(
        "SELECT u.name, u.role, t.name, COALESCE(u.must_change_password, 0) <> 0 FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE u.id = ?")
        .bind(&user).fetch_one(&st.db).await?;
    let token = random_token();
    let device = b.device_name.as_deref().map(|d| d.chars().take(80).collect::<String>()).unwrap_or_else(|| "phone".into());
    crate::db::query("INSERT INTO sessions (token_hash, user_id, tenant_id, expires_at, created_at, user_agent, last_seen_at) VALUES (?,?,?,?,?,?,?)")
        .bind(sha256_hex(token.as_bytes())).bind(&user).bind(&tenant).bind(in_future(Duration::days(MOBILE_SESSION_DAYS))).bind(now())
        .bind(format!("Vantora app · {device}")).bind(now()).execute(&st.db).await?;
    crate::db::query("UPDATE users SET last_login = ? WHERE id = ?").bind(now()).bind(&user).execute(&st.db).await?;
    crate::audit::log(&st.db, Some(&tenant), "user", Some(&user), Some(&email), "mobile.signed_in", Some(&device), Some("password")).await;
    Ok(Json(json!({"token": format!("app_{token}"), "user": {"id": user, "name": name, "email": email, "role": role}, "company": company, "must_change_password": must_change, "device": ok.device})))
}

/// The app signs out: its session ends on the server too.
async fn logout(State(st): State<AppState>, u: crate::auth::AuthUser) -> AppResult<Json<Value>> {
    crate::db::query("DELETE FROM sessions WHERE token_hash = ? AND user_id = ?").bind(&u.session).bind(&u.id).execute(&st.db).await?;
    Ok(Json(json!({"ok": true})))
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/me/app-code", post(my_code))
        .route("/api/admin/users/{id}/app-code", post(user_code))
        .route("/api/mobile/signin", post(signin))
        .route("/api/mobile/login", post(login))
        .route("/api/mobile/logout", post(logout))
        .route("/app-signin", get(link_page))
}

#[cfg(test)]
mod tests {
    #[test]
    fn codes_are_readable_and_normalised() {
        let c = super::new_code();
        assert_eq!(c.len(), 11);
        assert_eq!(&c[5..6], "-");
        assert!(!c.contains('0') && !c.contains('O') && !c.contains('I') && !c.contains('1'));
        assert_eq!(super::normalise(" k7qm2-xr9tp "), "K7QM2XR9TP");
    }
}

#[cfg(test)]
mod address_tests {
    use super::is_local;

    #[test]
    fn only_this_computer_is_local() {
        for h in ["localhost", "localhost:8080", "127.0.0.1:8080", "[::1]:8080"] { assert!(is_local(h), "{h}"); }
        for h in ["192.168.0.106:8080", "app.vantora.app", "localhost.example.com:80"] { assert!(!is_local(h), "{h}"); }
    }
}
