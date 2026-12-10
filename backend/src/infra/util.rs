use argon2::{
    Argon2,
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString, rand_core::OsRng},
};
use chrono::{Duration, Utc};
use rand::RngCore;
use sha2::{Digest, Sha256};

use crate::error::{AppError, AppResult, bad};

pub fn now() -> String {
    Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

pub fn in_future(d: Duration) -> String {
    (Utc::now() + d).to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

pub fn is_past(ts: &str) -> bool {
    chrono::DateTime::parse_from_rfc3339(ts)
        .map(|t| t < Utc::now())
        .unwrap_or(true)
}

pub fn today() -> String {
    Utc::now().format("%Y-%m-%d").to_string()
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// 256-bit random token, URL-safe hex. Only its SHA-256 hash is ever stored.
pub fn random_token() -> String {
    let mut b = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut b);
    hex::encode(b)
}

pub fn sha256_hex(s: &[u8]) -> String {
    hex::encode(Sha256::digest(s))
}

pub fn hash_password(pw: &str) -> AppResult<String> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(pw.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| AppError::Internal(anyhow::anyhow!("hash: {e}")))
}

pub fn verify_password(pw: &str, hash: &str) -> bool {
    PasswordHash::new(hash)
        .map(|h| Argon2::default().verify_password(pw.as_bytes(), &h).is_ok())
        .unwrap_or(false)
}

/// Dummy verify to keep timing similar when the account does not exist.
pub fn dummy_verify() {
    static DUMMY: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    let h = DUMMY.get_or_init(|| hash_password("dummy-password-1").unwrap_or_default());
    let _ = verify_password("x", h);
}

pub fn check_password_policy(pw: &str) -> AppResult<()> {
    let long = pw.chars().count() >= 10;
    let letter = pw.chars().any(|c| c.is_alphabetic());
    let digit = pw.chars().any(|c| c.is_ascii_digit());
    if long && letter && digit && pw.len() <= 128 {
        Ok(())
    } else {
        Err(bad(
            "Use at least 10 characters with both letters and numbers.",
        ))
    }
}

pub fn normalize_email(e: &str) -> String {
    e.trim().to_lowercase()
}

pub fn email_domain(e: &str) -> Option<String> {
    let (local, domain) = e.rsplit_once('@')?;
    if local.is_empty() || !domain.contains('.') || domain.starts_with('.') || domain.ends_with('.')
    {
        return None;
    }
    Some(domain.to_string())
}

pub fn valid_email(e: &str) -> bool {
    email_domain(e).is_some() && !e.contains(char::is_whitespace) && e.len() <= 254
}

pub fn to_cents(v: f64) -> i64 {
    (v * 100.0).round() as i64
}

pub fn from_cents(c: i64) -> f64 {
    c as f64 / 100.0
}

pub fn req_str(v: &Option<String>, field: &str) -> AppResult<String> {
    match v.as_deref().map(str::trim) {
        Some(s) if !s.is_empty() => Ok(s.to_string()),
        _ => Err(bad(format!("{field} is required."))),
    }
}

/// 60000 → "60,000".
pub fn thousands(n: i64) -> String {
    let s = n.abs().to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i) % 3 == 0 { out.push(','); }
        out.push(c);
    }
    if n < 0 { format!("-{out}") } else { out }
}
