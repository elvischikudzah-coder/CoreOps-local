//! Log scrubbing and pseudonymization.
//!
//! The audit logs (Company Admin → Audit log, the admin dashboard, a user's activity, the Super
//! Admin console) and the server's own log never show who someone is: people appear as a short ID
//! taken from their account (U-1A2B3C4D for company users, P-… for platform staff), and email
//! addresses or names inside a log entry are replaced with that ID. An address that isn't anyone's
//! account is masked (***@domain). The ID can be matched to the person in Company Admin → Users by
//! someone allowed to see users; the log alone doesn't reveal it.

use std::sync::OnceLock;

use regex::Regex;
use sqlx::SqlitePool;

/// The short ID shown for a company user (U-…) or platform staff (P-…).
pub fn pseudonym(kind: &str, id: &str) -> String {
    let short: String = id.chars().filter(|c| c.is_ascii_alphanumeric()).take(8).collect::<String>().to_uppercase();
    format!("{}-{short}", if kind == "platform" { "P" } else { "U" })
}

fn email_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"(?i)[a-z0-9._%+\-]+@([a-z0-9\-]+\.)+[a-z]{2,}").unwrap())
}

/// An email address for the server's own log: ***@domain.
pub fn mask_email(e: &str) -> String {
    match e.split_once('@') { Some((_, d)) => format!("***@{d}"), None => "***".into() }
}

/// Replaces emails and the names of known people in `text` with their IDs.
pub async fn scrub(db: &SqlitePool, tenant: Option<&str>, text: &str) -> String {
    if text.is_empty() { return String::new(); }
    let mut out = text.to_string();
    // Emails → the account's ID (or masked when it's nobody's account).
    let emails: Vec<String> = email_re().find_iter(text).map(|m| m.as_str().to_string()).collect();
    for e in emails {
        let id: Option<(String, &str)> = match sqlx::query_scalar::<_, String>("SELECT id FROM users WHERE lower(email) = lower(?)").bind(&e).fetch_optional(db).await.ok().flatten() {
            Some(id) => Some((id, "user")),
            None => sqlx::query_scalar::<_, String>("SELECT id FROM platform_users WHERE lower(email) = lower(?)").bind(&e).fetch_optional(db).await.ok().flatten().map(|id| (id, "platform")),
        };
        out = out.replace(&e, &match id { Some((id, k)) => pseudonym(k, &id), None => mask_email(&e) });
    }
    // Names of people in this company (longest first, so "Chipo Marufu" goes before "Chipo").
    if let Some(t) = tenant {
        let mut people: Vec<(String, String)> = sqlx::query_as("SELECT id, name FROM users WHERE tenant_id = ? AND length(name) >= 3")
            .bind(t).fetch_all(db).await.unwrap_or_default();
        people.sort_by_key(|(_, n)| std::cmp::Reverse(n.len()));
        for (id, name) in people {
            let name = name.trim_end_matches(" (deleted)").to_string();
            if name.len() >= 3 && out.contains(&name) { out = out.replace(&name, &pseudonym("user", &id)); }
        }
    }
    out
}

/// Existing audit entries: actors and their details pseudonymized once (the log is append-only,
/// so its guard is lifted only for this one change).
pub async fn pseudonymize_existing(db: &SqlitePool) -> sqlx::Result<()> {
    let done: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM app_upgrades WHERE name = 'audit.pseudonymized'").fetch_one(db).await?;
    if done > 0 { return Ok(()); }
    let rows: Vec<(i64, Option<String>, String, Option<String>, Option<String>, Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT id, tenant_id, actor_type, actor_id, actor_email, target, detail FROM audit_log").fetch_all(db).await?;
    let mut fixed = vec![];
    for (id, tenant, kind, actor, email, target, detail) in rows {
        let who = actor.as_deref().map(|a| pseudonym(&kind, a)).or(email.as_deref().map(mask_email));
        let t = match &target { Some(x) => Some(scrub(db, tenant.as_deref(), x).await), None => None };
        let d = match &detail { Some(x) => Some(scrub(db, tenant.as_deref(), x).await), None => None };
        if who != email || t != target || d != detail { fixed.push((id, who, t, d)); }
    }
    let triggers: Vec<(String, String)> = sqlx::query_as("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'audit_log'").fetch_all(db).await?;
    let mut tx = db.begin().await?;
    for (name, _) in &triggers { sqlx::query(&format!("DROP TRIGGER IF EXISTS \"{name}\"")).execute(&mut *tx).await?; }
    for (id, who, t, d) in &fixed {
        sqlx::query("UPDATE audit_log SET actor_email = ?, target = ?, detail = ? WHERE id = ?").bind(who).bind(t).bind(d).bind(id).execute(&mut *tx).await?;
    }
    for (_, sql) in &triggers { sqlx::query(sql).execute(&mut *tx).await?; }
    sqlx::query("INSERT OR IGNORE INTO app_upgrades (name, applied_at) VALUES ('audit.pseudonymized', datetime('now'))").execute(&mut *tx).await?;
    tx.commit().await?;
    if !fixed.is_empty() { tracing::info!("Audit log: {} entries pseudonymized.", fixed.len()); }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_not_people() {
        assert_eq!(pseudonym("user", "1a2b3c4d-5e6f-7a8b"), "U-1A2B3C4D");
        assert_eq!(pseudonym("platform", "9f8e7d6c-0000"), "P-9F8E7D6C");
        assert_eq!(mask_email("tariro@demo.co.zw"), "***@demo.co.zw");
    }
}
