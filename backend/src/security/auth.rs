//! Authentication: sessions, extractors, password links.
//!
//! Company users and platform staff are completely separate: different tables,
//! different session cookies, different listeners (ports). The company app has
//! no platform routes at all.

use axum::{
    Json, Router,
    extract::{FromRequestParts, Query, State},
    http::request::Parts,
    routing::{get, post},
};
use axum_extra::extract::cookie::{Cookie, CookieJar, SameSite};
use chrono::Duration;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    audit,
    error::{AppError, AppResult, bad},
    mail,
    perms::{self, Perms},
    state::AppState,
    util::*,
};

pub const USER_COOKIE: &str = "vantora_session";
pub const CONSOLE_COOKIE: &str = "vantora_console";
const SESSION_HOURS: i64 = 12;
const LINK_HOURS: i64 = 24;
const MAX_FAILED: i64 = 5;

#[derive(Clone, Copy, PartialEq)]
pub enum Realm {
    User,
    Platform,
}

impl Realm {
    fn users_table(self) -> &'static str {
        match self {
            Realm::User => "users",
            Realm::Platform => "platform_users",
        }
    }
    fn sessions_table(self) -> &'static str {
        match self {
            Realm::User => "sessions",
            Realm::Platform => "platform_sessions",
        }
    }
    fn subject(self) -> &'static str {
        match self {
            Realm::User => "user",
            Realm::Platform => "platform",
        }
    }
    fn cookie(self) -> &'static str {
        match self {
            Realm::User => USER_COOKIE,
            Realm::Platform => CONSOLE_COOKIE,
        }
    }
    fn base_url(self, st: &AppState) -> String {
        match self {
            Realm::User => st.cfg.app_url.clone(),
            Realm::Platform => st.cfg.console_url.clone(),
        }
    }
}

// ------------------------------------------------------------------ extractors

#[derive(Clone)]
pub struct AuthUser {
    pub id: String,
    pub tenant_id: String,
    pub tenant_name: String,
    pub email: String,
    pub name: String,
    pub role: String,
    pub must_change: bool,
    pub guest_expires_at: Option<String>,
    pub perm_version: i64,
    pub perms: Perms,
    /// Hash of this sign-in's session token (Settings → Security: "This device").
    pub session: String,
}

impl AuthUser {
    pub fn require(&self, feature: &str, action: &str) -> AppResult<()> {
        if self.perms.can(feature, action) {
            Ok(())
        } else {
            Err(AppError::Forbidden)
        }
    }
    pub fn require_any(&self, list: &[(&str, &str)]) -> AppResult<()> {
        if list.iter().any(|(f, a)| self.perms.can(f, a)) {
            Ok(())
        } else {
            Err(AppError::Forbidden)
        }
    }
    pub async fn audit(&self, st: &AppState, action: &str, target: Option<&str>, detail: Option<&str>) {
        audit::log(
            &st.db,
            Some(&self.tenant_id),
            "user",
            Some(&self.id),
            Some(&self.email),
            action,
            target,
            detail,
        )
        .await;
    }
}

#[derive(sqlx::FromRow)]
struct SessionRow {
    id: String,
    tenant_id: String,
    tenant_name: String,
    tenant_status: String,
    email: String,
    name: String,
    role: String,
    status: String,
    must_change_password: i64,
    guest_expires_at: Option<String>,
    perm_version: i64,
}

const PW_CHANGE_ALLOWED: &[&str] = &["/api/me", "/api/auth/change-password", "/api/auth/logout"];

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, st: &AppState) -> Result<Self, Self::Rejection> {
        let jar = CookieJar::from_headers(&parts.headers);
        // Browsers send the session cookie; the Vantora mobile app sends the same kind of
        // session as "Authorization: Bearer app_<token>".
        let bearer = parts.headers.get(axum::http::header::AUTHORIZATION).and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer app_")).map(|t| t.trim().to_string());
        let token = jar
            .get(USER_COOKIE)
            .map(|c| c.value().to_string())
            .or(bearer)
            .ok_or_else(|| AppError::Unauthorized("Please sign in.".into()))?;
        let th = sha256_hex(token.as_bytes());
        let row: Option<SessionRow> = crate::db::query_as(
            "SELECT u.id, u.tenant_id, t.name AS tenant_name, t.status AS tenant_status, u.email, u.name,
                    u.role, u.status, u.must_change_password, u.guest_expires_at, t.perm_version
             FROM sessions s JOIN users u ON u.id = s.user_id JOIN tenants t ON t.id = u.tenant_id
             WHERE s.token_hash = ? AND s.expires_at > ?",
        )
        .bind(&th)
        .bind(now())
        .fetch_optional(&st.db)
        .await?;
        let Some(r) = row else {
            return Err(AppError::Unauthorized("Your session has ended. Please sign in.".into()));
        };
        let guest_expired = r.guest_expires_at.as_deref().map(is_past).unwrap_or(false);
        if r.status != "active" || r.tenant_status != "active" || guest_expired {
            crate::db::query("DELETE FROM sessions WHERE user_id = ?")
                .bind(&r.id)
                .execute(&st.db)
                .await?;
            return Err(AppError::Unauthorized("Your access has ended.".into()));
        }
        let must_change = r.must_change_password != 0;
        if must_change && !PW_CHANGE_ALLOWED.contains(&parts.uri.path()) {
            return Err(AppError::PasswordChangeRequired);
        }
        let perms = perms::effective(&st.db, &r.tenant_id, &r.id, &r.role).await?;
        // Device list (Settings → Security): which browser this session is, and when it was last used.
        // Written at most every 5 minutes per session.
        let agent = parts.headers.get(axum::http::header::USER_AGENT).and_then(|v| v.to_str().ok()).unwrap_or("").chars().take(300).collect::<String>();
        let stale = (chrono::Utc::now() - chrono::Duration::minutes(5)).to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let _ = crate::db::query("UPDATE sessions SET last_seen_at = ?, user_agent = COALESCE(user_agent, ?) WHERE token_hash = ? AND (last_seen_at IS NULL OR last_seen_at < ?)")
            .bind(now()).bind(&agent).bind(&th).bind(&stale).execute(&st.db).await;
        Ok(AuthUser {
            id: r.id,
            tenant_id: r.tenant_id,
            tenant_name: r.tenant_name,
            email: r.email,
            name: r.name,
            role: r.role,
            must_change,
            guest_expires_at: r.guest_expires_at,
            perm_version: r.perm_version,
            perms,
            session: th,
        })
    }
}

#[derive(Clone)]
pub struct PlatformUser {
    pub id: String,
    pub email: String,
    pub name: String,
}

impl PlatformUser {
    pub async fn audit(&self, st: &AppState, tenant: Option<&str>, action: &str, target: Option<&str>, detail: Option<&str>) {
        audit::log(&st.db, tenant, "platform", Some(&self.id), Some(&self.email), action, target, detail).await;
    }
}

impl FromRequestParts<AppState> for PlatformUser {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, st: &AppState) -> Result<Self, Self::Rejection> {
        let jar = CookieJar::from_headers(&parts.headers);
        let token = jar
            .get(CONSOLE_COOKIE)
            .map(|c| c.value().to_string())
            .ok_or_else(|| AppError::Unauthorized("Please sign in.".into()))?;
        let row: Option<(String, String, String, String)> = crate::db::query_as(
            "SELECT p.id, p.email, p.name, p.status FROM platform_sessions s
             JOIN platform_users p ON p.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?",
        )
        .bind(sha256_hex(token.as_bytes()))
        .bind(now())
        .fetch_optional(&st.db)
        .await?;
        match row {
            Some((id, email, name, status)) if status == "active" => Ok(PlatformUser { id, email, name }),
            _ => Err(AppError::Unauthorized("Please sign in.".into())),
        }
    }
}

// ------------------------------------------------------------------ links

/// Creates a single-use set/reset password link and emails it. Older unused links are revoked.
pub async fn issue_password_link(
    st: &AppState,
    realm: Realm,
    subject_id: &str,
    to_email: &str,
    name: &str,
    company: &str,
    invited: bool,
) -> AppResult<()> {
    crate::db::query("DELETE FROM auth_tokens WHERE subject_type = ? AND subject_id = ? AND used_at IS NULL")
        .bind(realm.subject())
        .bind(subject_id)
        .execute(&st.db)
        .await?;
    let token = random_token();
    let kind = if invited { "set_password" } else { "reset_password" };
    crate::db::query(
        "INSERT INTO auth_tokens (token_hash, kind, subject_type, subject_id, expires_at, created_at)
         VALUES (?,?,?,?,?,?)",
    )
    .bind(sha256_hex(token.as_bytes()))
    .bind(kind)
    .bind(realm.subject())
    .bind(subject_id)
    .bind(in_future(Duration::hours(LINK_HOURS)))
    .bind(now())
    .execute(&st.db)
    .await?;
    let link = format!("{}/set-password?token={}", realm.base_url(st), token);
    let subject = if invited {
        format!("Set your Vantora password — {company}")
    } else {
        "Reset your Vantora password".to_string()
    };
    mail::send(st, to_email, &subject, &mail::set_password_body(name, company, &link, invited), Some(&link)).await;
    Ok(())
}

async fn recent_links(st: &AppState, realm: Realm, subject_id: &str) -> AppResult<i64> {
    let since = in_future(Duration::minutes(-15));
    Ok(crate::db::query_scalar(
        "SELECT COUNT(*) FROM auth_tokens WHERE subject_type = ? AND subject_id = ? AND created_at > ?",
    )
    .bind(realm.subject())
    .bind(subject_id)
    .bind(since)
    .fetch_one(&st.db)
    .await?)
}

fn session_cookie(st: &AppState, realm: Realm, token: String) -> Cookie<'static> {
    let mut c = Cookie::new(realm.cookie(), token);
    c.set_http_only(true);
    c.set_same_site(SameSite::Strict);
    c.set_path("/");
    c.set_secure(st.cfg.secure_cookies);
    c.set_max_age(time::Duration::hours(SESSION_HOURS));
    c
}

async fn create_session(st: &AppState, realm: Realm, user_id: &str, tenant_id: Option<&str>) -> AppResult<String> {
    let token = random_token();
    let th = sha256_hex(token.as_bytes());
    let exp = in_future(Duration::hours(SESSION_HOURS));
    match realm {
        Realm::User => {
            crate::db::query("INSERT INTO sessions (token_hash, user_id, tenant_id, expires_at, created_at) VALUES (?,?,?,?,?)")
                .bind(th).bind(user_id).bind(tenant_id.unwrap_or("")).bind(exp).bind(now())
                .execute(&st.db).await?;
        }
        Realm::Platform => {
            crate::db::query("INSERT INTO platform_sessions (token_hash, user_id, expires_at, created_at) VALUES (?,?,?,?)")
                .bind(th).bind(user_id).bind(exp).bind(now())
                .execute(&st.db).await?;
        }
    }
    Ok(token)
}

// ------------------------------------------------------------------ handlers

#[derive(Deserialize)]
pub struct LoginBody {
    email: String,
    password: String,
    /// Sent from the garage sign-in page. Garage accounts sign in only there, staff only on the
    /// main page.
    #[serde(default)]
    garage: bool,
    /// Two-step sign-in: the code from the authenticator app, or a recovery code.
    #[serde(default)]
    otp: Option<String>,
}

pub const GARAGE_PAGE_ONLY: &str = "This is a garage account. Sign in on the garage sign-in page.";
pub const STAFF_PAGE_ONLY: &str = "This page is for garages. Company staff sign in on the main Vantora sign-in page.";

#[derive(Deserialize)]
pub struct EmailBody {
    email: String,
}

#[derive(Deserialize)]
pub struct SetPwBody {
    token: String,
    password: String,
}

#[derive(Deserialize)]
pub struct TokenQuery {
    token: String,
}

#[derive(Deserialize)]
pub struct ChangePwBody {
    current_password: String,
    new_password: String,
}

/// The same answer for an unknown email, a wrong password and a locked account, so nobody can
/// find out which emails have accounts. It still tells a locked-out person what to do.
const BAD_LOGIN: &str = "Email or password is incorrect. After 5 wrong tries the account is locked for 15 minutes; you can reset your password.";

#[derive(sqlx::FromRow)]
struct LoginRow {
    id: String,
    tenant_id: Option<String>,
    email: String,
    password_hash: Option<String>,
    status: String,
    locked_until: Option<String>,
    guest_expires_at: Option<String>,
    tenant_status: Option<String>,
    email_domain: Option<String>,
    /// An account at an outside garage: signs in with the garage's own email address.
    outside: i64,
    role: String,
    totp_secret: Option<String>,
    totp_pending: Option<String>,
}

pub struct LoginOk {
    pub id: String,
    pub tenant: Option<String>,
    pub email: String,
    /// Marks this browser or phone as one the person has signed in on (see known_devices).
    pub device: String,
    /// Only right after two-step sign-in is set up: shown once.
    pub recovery: Option<Vec<String>>,
}

pub enum Login {
    Ok(LoginOk),
    /// The password is right; the code from the authenticator app is needed too.
    NeedCode,
    /// The password is right; this account must set up an authenticator app first.
    Setup { secret: String, email: String },
}

const DEVICE_DAYS: i64 = 180;

impl Realm {
    fn device_cookie(self) -> &'static str {
        match self { Realm::User => "vantora_device", Realm::Platform => "vantora_console_device" }
    }
}

/// Removes someone's authenticator and recovery codes, and signs them out. True if the account exists.
pub async fn reset_two_step(db: &sqlx::PgPool, realm: Realm, email: &str) -> AppResult<bool> {
    let tbl = realm.users_table();
    let id: Option<String> = crate::db::query_scalar(&format!("UPDATE {tbl} SET totp_secret = NULL, totp_pending = NULL WHERE email = ? RETURNING id")).bind(email).fetch_optional(db).await?;
    let Some(id) = id else { return Ok(false) };
    crate::db::query("DELETE FROM recovery_codes WHERE realm = ? AND user_id = ?").bind(realm.subject()).bind(&id).execute(db).await?;
    crate::db::query(&format!("DELETE FROM {} WHERE user_id = ?", realm.sessions_table())).bind(&id).execute(db).await?;
    Ok(true)
}

/// Checks a two-step code and uses it up (each code, and each recovery code, works once).
async fn use_code(st: &AppState, realm: Realm, u: &LoginRow, sealed: &str, code: &str) -> AppResult<bool> {
    let code: String = code.chars().filter(|c| !c.is_whitespace() && *c != '-').collect::<String>().to_uppercase();
    if code.len() == 6 {
        let secret = crate::infra::crypt::open_text(sealed);
        let Some(step) = super::two_step::step_of(&secret, &code, chrono::Utc::now().timestamp()) else { return Ok(false) };
        let tbl = realm.users_table();
        return Ok(crate::db::query(&format!("UPDATE {tbl} SET totp_last_step = ? WHERE id = ? AND totp_last_step < ?"))
            .bind(step).bind(&u.id).bind(step).execute(&st.db).await?.rows_affected() == 1);
    }
    Ok(crate::db::query("UPDATE recovery_codes SET used_at = ? WHERE realm = ? AND user_id = ? AND code_hash = ? AND used_at IS NULL")
        .bind(now()).bind(realm.subject()).bind(&u.id).bind(sha256_hex(code.as_bytes())).execute(&st.db).await?.rows_affected() == 1)
}

async fn login_impl(st: &AppState, realm: Realm, jar: CookieJar, body: LoginBody) -> AppResult<(CookieJar, Json<Value>)> {
    let device = jar.get(realm.device_cookie()).map(|c| c.value().to_string());
    let ok = match verify_login(st, realm, &body.email, &body.password, body.otp.as_deref(), device.as_deref()).await? {
        Login::Ok(ok) => ok,
        Login::NeedCode => return Ok((jar, Json(json!({ "ok": false, "two_step": "code" })))),
        Login::Setup { secret, email } => {
            let qr = qrcode::QrCode::new(super::two_step::uri(&email, &secret).as_bytes())
                .map_err(|e| AppError::Internal(anyhow::anyhow!("qr: {e}")))?
                .render::<qrcode::render::svg::Color>().min_dimensions(200, 200).quiet_zone(true).build();
            return Ok((jar, Json(json!({ "ok": false, "two_step": "setup", "secret": secret, "qr_svg": qr }))));
        }
    };
    if realm == Realm::User {
        // Checked after the password, so the pages don't tell a stranger which kind an email is.
        let role: String = crate::db::query_scalar("SELECT role FROM users WHERE id = ?").bind(&ok.id).fetch_one(&st.db).await?;
        if role == "garage" && !body.garage { return Err(AppError::Unauthorized(GARAGE_PAGE_ONLY.into())); }
        if role != "garage" && body.garage { return Err(AppError::Unauthorized(STAFF_PAGE_ONLY.into())); }
    }
    let token = create_session(st, realm, &ok.id, ok.tenant.as_deref()).await?;
    audit::log(&st.db, ok.tenant.as_deref(), realm.subject(), Some(&ok.id), Some(&ok.email), "auth.login", None, None).await;
    let mut known = Cookie::new(realm.device_cookie(), ok.device);
    known.set_http_only(true);
    known.set_same_site(SameSite::Strict);
    known.set_path("/api");
    known.set_secure(st.cfg.secure_cookies);
    known.set_max_age(time::Duration::days(DEVICE_DAYS));
    Ok((jar.add(known).add(session_cookie(st, realm, token)), Json(json!({ "ok": true, "recovery_codes": ok.recovery }))))
}

/// Checks an email + password with every sign-in rule (company domain, lockout after failed
/// attempts, two-step codes, inactive accounts and companies, expired guests). Used by the web and
/// the mobile app. `device`: the mark from an earlier sign-in on this browser or phone, which has
/// its own count of wrong passwords, so a stranger can't lock the owner out.
pub async fn verify_login(st: &AppState, realm: Realm, email_in: &str, password: &str, otp: Option<&str>, device: Option<&str>) -> AppResult<Login> {
    let wrong = || AppError::Unauthorized(BAD_LOGIN.into());
    let email = normalize_email(email_in);
    if !valid_email(&email) {
        return Err(bad("Enter your company email address."));
    }
    let row: Option<LoginRow> = match realm {
        Realm::User => crate::db::query_as(
            "SELECT u.id, u.tenant_id, u.email, u.password_hash, u.status, u.locked_until, u.role, u.totp_secret, u.totp_pending,
                    u.guest_expires_at, t.status AS tenant_status, t.email_domain,
                    CASE WHEN u.role = 'garage' AND u.garage_id IS NOT NULL THEN 1 ELSE 0 END::bigint AS outside
             FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE u.email = ?",
        ),
        Realm::Platform => crate::db::query_as(
            "SELECT id, NULL AS tenant_id, email, password_hash, status, locked_until, 'platform' AS role, totp_secret, totp_pending,
                    NULL AS guest_expires_at, 'active' AS tenant_status, NULL AS email_domain, 0::bigint AS outside
             FROM platform_users WHERE email = ?",
        ),
    }
    .bind(&email)
    .fetch_optional(&st.db)
    .await?;

    let Some(u) = row else {
        dummy_verify();
        return Err(wrong());
    };
    // A browser or phone this person signed in on before?
    let known: Option<(String, Option<String>)> = match device {
        Some(d) => crate::db::query_as("SELECT token_hash, locked_until FROM known_devices WHERE token_hash = ? AND realm = ? AND user_id = ?")
            .bind(sha256_hex(d.as_bytes())).bind(realm.subject()).bind(&u.id).fetch_optional(&st.db).await?,
        None => None,
    };
    let locked = match &known { Some((_, l)) => l, None => &u.locked_until };
    if locked.as_deref().is_some_and(|l| !is_past(l)) {
        dummy_verify();
        return Err(wrong());
    }
    // Company users must sign in with their company email domain.
    if realm == Realm::User && u.outside == 0 && email_domain(&u.email) != u.email_domain {
        dummy_verify();
        return Err(wrong());
    }
    let ok = match &u.password_hash {
        Some(h) => verify_password(password, h),
        None => {
            dummy_verify();
            false
        }
    };
    if !ok {
        count_failure(st, realm, &u, known.as_ref().map(|k| k.0.as_str())).await?;
        return Err(wrong());
    }
    let guest_expired = u.guest_expires_at.as_deref().map(is_past).unwrap_or(false);
    if u.status != "active" || u.tenant_status.as_deref() != Some("active") || guest_expired {
        return Err(AppError::Unauthorized(
            "This account is not active. Contact your company admin.".into(),
        ));
    }

    // Two-step sign-in. Wrong codes count like wrong passwords, and the count is not cleared until
    // the code is right too.
    let tbl = realm.users_table();
    let otp = otp.map(str::trim).filter(|o| !o.is_empty());
    let mut recovery = None;
    let needed = st.cfg.two_step && (realm == Realm::Platform || ["company_admin", "finance"].contains(&u.role.as_str()));
    if let Some(sealed) = u.totp_secret.as_deref().filter(|_| st.cfg.two_step) {
        let Some(code) = otp else { return Ok(Login::NeedCode) };
        if !use_code(st, realm, &u, sealed, code).await? {
            count_failure(st, realm, &u, known.as_ref().map(|k| k.0.as_str())).await?;
            return Err(AppError::Unauthorized(BAD_CODE.into()));
        }
    } else if needed {
        match (otp, u.totp_pending.as_deref()) {
            (Some(code), Some(sealed)) if code.chars().filter(char::is_ascii_digit).count() == 6 => {
                if !use_code(st, realm, &u, sealed, code).await? {
                    count_failure(st, realm, &u, known.as_ref().map(|k| k.0.as_str())).await?;
                    return Err(AppError::Unauthorized(BAD_CODE.into()));
                }
                let mut tx = st.db.begin().await?;
                let set = crate::db::query(&format!("UPDATE {tbl} SET totp_secret = totp_pending, totp_pending = NULL WHERE id = ? AND totp_secret IS NULL AND totp_pending = ?"))
                    .bind(&u.id).bind(sealed).execute(&mut *tx).await?.rows_affected();
                if set != 1 { return Err(AppError::Unauthorized(BAD_CODE.into())); }
                crate::db::query("DELETE FROM recovery_codes WHERE realm = ? AND user_id = ?").bind(realm.subject()).bind(&u.id).execute(&mut *tx).await?;
                let codes: Vec<String> = (0..8).map(|_| crate::routes::account::mobile::new_code()).collect();
                for c in &codes {
                    crate::db::query("INSERT INTO recovery_codes (realm, user_id, code_hash, created_at) VALUES (?,?,?,?)")
                        .bind(realm.subject()).bind(&u.id).bind(sha256_hex(c.replace('-', "").as_bytes())).bind(now()).execute(&mut *tx).await?;
                }
                tx.commit().await?;
                audit::log(&st.db, u.tenant_id.as_deref(), realm.subject(), Some(&u.id), Some(&u.email), "auth.two_step_on", None, None).await;
                recovery = Some(codes);
            }
            _ => {
                // The same secret is shown again until it is confirmed, so a reload doesn't break the QR code.
                let mut secret = u.totp_pending.as_deref().map(crate::infra::crypt::open_text).unwrap_or_default();
                if secret.is_empty() {
                    secret = super::two_step::new_secret();
                    crate::db::query(&format!("UPDATE {tbl} SET totp_pending = ?, totp_last_step = 0 WHERE id = ?"))
                        .bind(crate::infra::crypt::seal_text(&secret)).bind(&u.id).execute(&st.db).await?;
                }
                return Ok(Login::Setup { secret, email: u.email });
            }
        }
    }

    // In. This browser or phone is known from now on.
    let device = match (known, device) {
        (Some((hash, _)), Some(d)) => {
            crate::db::query("UPDATE known_devices SET failed = 0, locked_until = NULL, last_used = ? WHERE token_hash = ?").bind(now()).bind(&hash).execute(&st.db).await?;
            crate::db::query(&format!("UPDATE {tbl} SET last_login = ? WHERE id = ?")).bind(now()).bind(&u.id).execute(&st.db).await?;
            d.to_string()
        }
        _ => {
            crate::db::query(&format!("UPDATE {tbl} SET failed_logins = 0, locked_until = NULL, last_login = ? WHERE id = ?")).bind(now()).bind(&u.id).execute(&st.db).await?;
            crate::db::query("DELETE FROM known_devices WHERE realm = ? AND user_id = ? AND last_used < ?").bind(realm.subject()).bind(&u.id).bind(in_future(Duration::days(-DEVICE_DAYS))).execute(&st.db).await?;
            let d = random_token();
            crate::db::query("INSERT INTO known_devices (token_hash, realm, user_id, created_at, last_used) VALUES (?,?,?,?,?)")
                .bind(sha256_hex(d.as_bytes())).bind(realm.subject()).bind(&u.id).bind(now()).bind(now()).execute(&st.db).await?;
            d
        }
    };
    Ok(Login::Ok(LoginOk { id: u.id, tenant: u.tenant_id, email: u.email, device, recovery }))
}

const BAD_CODE: &str = "That code isn't right, or was already used. Wait for the next code in your authenticator app and try again.";

/// One more wrong password or code; the fifth locks for 15 minutes. Counted in one step, so many
/// guesses sent at the same moment are all counted.
async fn count_failure(st: &AppState, realm: Realm, u: &LoginRow, known: Option<&str>) -> AppResult<()> {
    let (tbl, col, key, id) = match known {
        Some(hash) => ("known_devices", "failed", "token_hash", hash),
        None => (realm.users_table(), "failed_logins", "id", u.id.as_str()),
    };
    crate::db::query(&format!("UPDATE {tbl} SET locked_until = CASE WHEN {col} + 1 >= ? THEN ? ELSE locked_until END, {col} = CASE WHEN {col} + 1 >= ? THEN 0 ELSE {col} + 1 END WHERE {key} = ?"))
        .bind(MAX_FAILED).bind(in_future(Duration::minutes(15))).bind(MAX_FAILED).bind(id).execute(&st.db).await?;
    audit::log(&st.db, u.tenant_id.as_deref(), realm.subject(), Some(&u.id), Some(&u.email), "auth.login_failed", None, None).await;
    Ok(())
}

async fn request_link_impl(st: &AppState, realm: Realm, body: EmailBody) -> AppResult<Json<Value>> {
    let email = normalize_email(&body.email);
    let generic = Json(json!({
        "ok": true,
        "message": "If this email belongs to an account, a link to set a new password has been sent to it."
    }));
    if !valid_email(&email) {
        return Err(bad("Enter your company email address."));
    }
    let row: Option<(String, String, String, String, String, Option<String>)> = match realm {
        // Outside garage accounts use their garage's own email domain.
        Realm::User => crate::db::query_as(
            "SELECT u.id, u.name, u.status, t.name, t.status,
                    CASE WHEN u.role = 'garage' AND u.garage_id IS NOT NULL THEN lower(substr(u.email, strpos(u.email, '@') + 1)) ELSE t.email_domain END
             FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE u.email = ?",
        ),
        Realm::Platform => crate::db::query_as(
            "SELECT id, name, status, 'Vantora Platform', 'active', NULL FROM platform_users WHERE email = ?",
        ),
    }
    .bind(&email)
    .fetch_optional(&st.db)
    .await?;
    let Some((id, name, status, company, tstatus, domain)) = row else {
        return Ok(generic);
    };
    if status == "suspended" || tstatus != "active" {
        return Ok(generic);
    }
    if realm == Realm::User && email_domain(&email) != domain {
        return Ok(generic);
    }
    if recent_links(st, realm, &id).await? >= 3 {
        return Ok(generic);
    }
    issue_password_link(st, realm, &id, &email, &name, &company, status == "invited").await?;
    Ok(generic)
}

async fn find_token(st: &AppState, realm: Realm, token: &str) -> AppResult<Option<(String, String)>> {
    let row: Option<(String, String)> = crate::db::query_as(
        "SELECT subject_id, kind FROM auth_tokens
         WHERE token_hash = ? AND subject_type = ? AND used_at IS NULL AND expires_at > ?",
    )
    .bind(sha256_hex(token.as_bytes()))
    .bind(realm.subject())
    .bind(now())
    .fetch_optional(&st.db)
    .await?;
    Ok(row)
}

async fn check_token_impl(st: &AppState, realm: Realm, q: TokenQuery) -> AppResult<Json<Value>> {
    let Some((sid, kind)) = find_token(st, realm, &q.token).await? else {
        return Ok(Json(json!({ "valid": false })));
    };
    let tbl = realm.users_table();
    let (email, name): (String, String) =
        crate::db::query_as(&format!("SELECT email, name FROM {tbl} WHERE id = ?"))
            .bind(&sid)
            .fetch_one(&st.db)
            .await?;
    Ok(Json(json!({ "valid": true, "email": email, "name": name, "kind": kind })))
}

async fn set_password_impl(st: &AppState, realm: Realm, body: SetPwBody) -> AppResult<Json<Value>> {
    check_password_policy(&body.password)?;
    let Some((sid, _)) = find_token(st, realm, &body.token).await? else {
        return Err(bad("This link has expired or was already used. Request a new one."));
    };
    let hash = hash_password(&body.password)?;
    let tbl = realm.users_table();
    let mut tx = st.db.begin().await?;
    // Claim the link in one step, so two uses at the same moment can't both succeed.
    let claimed = crate::db::query("UPDATE auth_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL")
        .bind(now())
        .bind(sha256_hex(body.token.as_bytes()))
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if claimed != 1 {
        return Err(bad("This link has expired or was already used. Request a new one."));
    }
    crate::db::query(&format!(
        "UPDATE {tbl} SET password_hash = ?, failed_logins = 0, locked_until = NULL,
         status = CASE WHEN status = 'invited' THEN 'active' ELSE status END
         {} WHERE id = ?",
        if realm == Realm::User { ", must_change_password = 0, password_changed_at = iso(now())" } else { "" }
    ))
    .bind(hash)
    .bind(&sid)
    .execute(&mut *tx)
    .await?;
    // Browsers and phones used before must earn their place again after a reset.
    crate::db::query("DELETE FROM known_devices WHERE realm = ? AND user_id = ?").bind(realm.subject()).bind(&sid).execute(&mut *tx).await?;
    // Sign out every existing session for this account.
    crate::db::query(&format!("DELETE FROM {} WHERE user_id = ?", realm.sessions_table()))
        .bind(&sid)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    let tenant: Option<String> = if realm == Realm::User {
        crate::db::query_scalar("SELECT tenant_id FROM users WHERE id = ?").bind(&sid).fetch_optional(&st.db).await?
    } else {
        None
    };
    audit::log(&st.db, tenant.as_deref(), realm.subject(), Some(&sid), None, "auth.password_set_via_link", None, None).await;
    Ok(Json(json!({ "ok": true })))
}

async fn logout_impl(st: &AppState, realm: Realm, jar: CookieJar) -> AppResult<(CookieJar, Json<Value>)> {
    if let Some(c) = jar.get(realm.cookie()) {
        crate::db::query(&format!("DELETE FROM {} WHERE token_hash = ?", realm.sessions_table()))
            .bind(sha256_hex(c.value().as_bytes()))
            .execute(&st.db)
            .await?;
    }
    let mut c = Cookie::new(realm.cookie(), "");
    c.set_path("/");
    Ok((jar.remove(c), Json(json!({ "ok": true }))))
}

async fn change_password_impl(st: &AppState, realm: Realm, id: &str, jar: &CookieJar, keep: Option<&str>, body: ChangePwBody) -> AppResult<Json<Value>> {
    let tbl = realm.users_table();
    let hash: Option<String> = crate::db::query_scalar(&format!("SELECT password_hash FROM {tbl} WHERE id = ?"))
        .bind(id)
        .fetch_one(&st.db)
        .await?;
    if !hash.map(|h| verify_password(&body.current_password, &h)).unwrap_or(false) {
        return Err(bad("Your current password is incorrect."));
    }
    if body.current_password == body.new_password {
        return Err(bad("Choose a password different from the current one."));
    }
    check_password_policy(&body.new_password)?;
    crate::db::query(&format!(
        "UPDATE {tbl} SET password_hash = ? {} WHERE id = ?",
        if realm == Realm::User { ", must_change_password = 0, password_changed_at = iso(now())" } else { "" }
    ))
    .bind(hash_password(&body.new_password)?)
    .bind(id)
    .execute(&st.db)
    .await?;
    // Keep this session, end all others.
    // (The mobile app signs in with a bearer token, not a cookie: keep that session instead.)
    let current = keep.map(String::from).unwrap_or_else(|| jar.get(realm.cookie()).map(|c| sha256_hex(c.value().as_bytes())).unwrap_or_default());
    crate::db::query(&format!("DELETE FROM {} WHERE user_id = ? AND token_hash != ?", realm.sessions_table()))
        .bind(id)
        .bind(current)
        .execute(&st.db)
        .await?;
    Ok(Json(json!({ "ok": true })))
}

// ---- company app routes

async fn u_login(State(st): State<AppState>, headers: axum::http::HeaderMap, jar: CookieJar, Json(b): Json<LoginBody>) -> AppResult<(CookieJar, Json<Value>)> {
    let out = login_impl(&st, Realm::User, jar, b).await?;
    // Settings → Security lists devices by browser: note it at sign-in.
    if let Some(c) = out.0.get(USER_COOKIE) {
        let agent: String = headers.get(axum::http::header::USER_AGENT).and_then(|v| v.to_str().ok()).unwrap_or("").chars().take(300).collect();
        let _ = crate::db::query("UPDATE sessions SET user_agent = ?, last_seen_at = ? WHERE token_hash = ?")
            .bind(agent).bind(now()).bind(sha256_hex(c.value().as_bytes())).execute(&st.db).await;
    }
    Ok(out)
}
async fn u_request_link(State(st): State<AppState>, Json(b): Json<EmailBody>) -> AppResult<Json<Value>> {
    request_link_impl(&st, Realm::User, b).await
}
async fn u_check(State(st): State<AppState>, Query(q): Query<TokenQuery>) -> AppResult<Json<Value>> {
    check_token_impl(&st, Realm::User, q).await
}
async fn u_set(State(st): State<AppState>, Json(b): Json<SetPwBody>) -> AppResult<Json<Value>> {
    set_password_impl(&st, Realm::User, b).await
}
async fn u_logout(State(st): State<AppState>, jar: CookieJar) -> AppResult<(CookieJar, Json<Value>)> {
    logout_impl(&st, Realm::User, jar).await
}
async fn u_change(State(st): State<AppState>, u: AuthUser, jar: CookieJar, Json(b): Json<ChangePwBody>) -> AppResult<Json<Value>> {
    let r = change_password_impl(&st, Realm::User, &u.id, &jar, Some(&u.session), b).await?;
    u.audit(&st, "auth.password_changed", None, None).await;
    Ok(r)
}

pub fn user_routes() -> Router<AppState> {
    Router::new()
        .route("/api/auth/login", post(u_login))
        .route("/api/auth/request-link", post(u_request_link))
        .route("/api/auth/check-token", get(u_check))
        .route("/api/auth/set-password", post(u_set))
        .route("/api/auth/logout", post(u_logout))
        .route("/api/auth/change-password", post(u_change))
}

// ---- console routes

async fn p_login(State(st): State<AppState>, jar: CookieJar, Json(b): Json<LoginBody>) -> AppResult<(CookieJar, Json<Value>)> {
    login_impl(&st, Realm::Platform, jar, b).await
}
async fn p_request_link(State(st): State<AppState>, Json(b): Json<EmailBody>) -> AppResult<Json<Value>> {
    request_link_impl(&st, Realm::Platform, b).await
}
async fn p_check(State(st): State<AppState>, Query(q): Query<TokenQuery>) -> AppResult<Json<Value>> {
    check_token_impl(&st, Realm::Platform, q).await
}
async fn p_set(State(st): State<AppState>, Json(b): Json<SetPwBody>) -> AppResult<Json<Value>> {
    set_password_impl(&st, Realm::Platform, b).await
}
async fn p_logout(State(st): State<AppState>, jar: CookieJar) -> AppResult<(CookieJar, Json<Value>)> {
    logout_impl(&st, Realm::Platform, jar).await
}
async fn p_change(State(st): State<AppState>, p: PlatformUser, jar: CookieJar, Json(b): Json<ChangePwBody>) -> AppResult<Json<Value>> {
    change_password_impl(&st, Realm::Platform, &p.id, &jar, None, b).await
}
async fn p_me(p: PlatformUser) -> Json<Value> {
    Json(json!({ "id": p.id, "email": p.email, "name": p.name }))
}

pub fn console_routes() -> Router<AppState> {
    Router::new()
        .route("/api/console/auth/login", post(p_login))
        .route("/api/console/auth/request-link", post(p_request_link))
        .route("/api/console/auth/check-token", get(p_check))
        .route("/api/console/auth/set-password", post(p_set))
        .route("/api/console/auth/logout", post(p_logout))
        .route("/api/console/auth/change-password", post(p_change))
        .route("/api/console/me", get(p_me))
}

/// Used by admins: send a fresh set-password link to a company user.
pub async fn admin_send_user_link(st: &AppState, user_id: &str) -> AppResult<()> {
    let (email, name, status, company): (String, String, String, String) = crate::db::query_as(
        "SELECT u.email, u.name, u.status, t.name FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE u.id = ?",
    )
    .bind(user_id)
    .fetch_one(&st.db)
    .await?;
    if status == "suspended" {
        return Err(bad("Reactivate this user before sending a password link."));
    }
    issue_password_link(st, Realm::User, user_id, &email, &name, &company, status == "invited").await
}

/// Used by admins: set a temporary password directly. The user must change it at next sign-in.
pub async fn admin_set_user_password(st: &AppState, user_id: &str, password: &str) -> AppResult<()> {
    check_password_policy(password)?;
    let mut tx = st.db.begin().await?;
    crate::db::query(
        "UPDATE users SET password_hash = ?, must_change_password = 1, failed_logins = 0, locked_until = NULL, password_changed_at = iso(now()),
         status = CASE WHEN status = 'invited' THEN 'active' ELSE status END WHERE id = ?",
    )
    .bind(hash_password(password)?)
    .bind(user_id)
    .execute(&mut *tx)
    .await?;
    crate::db::query("DELETE FROM sessions WHERE user_id = ?").bind(user_id).execute(&mut *tx).await?;
    crate::db::query("DELETE FROM auth_tokens WHERE subject_type = 'user' AND subject_id = ? AND used_at IS NULL")
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}
