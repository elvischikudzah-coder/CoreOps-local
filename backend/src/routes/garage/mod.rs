//! Garage module: job cards and invoices, the service form outside garages fill in, and the
//! Fleet Manager's list of garages and their accounts.
//!
//! A garage account belongs to one garage (users.garage_id): it sees and changes only that
//! garage's jobs, and only vehicles that garage has worked on (or finds by number plate).

/// Job cards and invoices.
mod jobs;
/// Record a service by number plate; ready for collection.
mod services;
/// Fleet Manager: garages and their accounts (temporary passwords).
mod partners;

use axum::Router;

use crate::{
    auth::AuthUser,
    error::{AppError, AppResult},
    state::AppState,
};

pub fn routes() -> Router<AppState> {
    Router::new().merge(jobs::routes()).merge(services::routes()).merge(partners::routes())
}

/// The garage a garage account belongs to (None for company staff, who see every garage).
pub async fn garage_of(st: &AppState, u: &AuthUser) -> AppResult<Option<String>> {
    if u.role != "garage" { return Ok(None); }
    let g: Option<String> = crate::db::query_scalar("SELECT garage_id FROM users WHERE id = ?").bind(&u.id).fetch_one(&st.db).await?;
    Ok(g)
}

/// Not found unless the job is in the person's company and, for a garage account, their garage's.
pub(crate) async fn own_job(st: &AppState, u: &AuthUser, job: &str) -> AppResult<()> {
    let g = garage_of(st, u).await?;
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM garage_jobs WHERE id = ? AND tenant_id = ? AND (? IS NULL OR garage_id = ?)")
        .bind(job).bind(&u.tenant_id).bind(&g).bind(&g).fetch_one(&st.db).await?;
    if n == 0 { Err(AppError::NotFound) } else { Ok(()) }
}

/// Tells the garage a job belongs to. Its notification opens the job in the garage portal
/// (`page` is "/garage/jobs" or "/garage/invoices"). Outside garages hear only about their own
/// jobs; the company's own garage staff (no garage set) hear about every job.
pub(crate) async fn notify_garage(st: &AppState, tenant: &str, job: &str, kind: &str, title: String, body: String, page: &str) {
    let ids: Vec<String> = crate::db::query_scalar(
        "SELECT u.id FROM users u JOIN garage_jobs j ON j.id = ? AND j.tenant_id = u.tenant_id
         WHERE u.tenant_id = ? AND u.role = 'garage' AND u.status = 'active' AND (u.garage_id IS NULL OR u.garage_id = j.garage_id)",
    )
    .bind(job).bind(tenant).fetch_all(&st.db).await.unwrap_or_default();
    crate::notify::send(st, tenant, &ids, &crate::notify::Note { kind, title, body, link: Some(format!("{page}?open={job}")), dedupe: None }).await;
}

/// JOB-0101, JOB-0102, … (one more than the highest number used in the company).
pub(crate) async fn next_job_number(st: &AppState, tenant: &str) -> AppResult<String> {
    let max: Option<i64> = crate::db::query_scalar("SELECT MAX(CAST(substr(job_number, 5) AS BIGINT)) FROM garage_jobs WHERE tenant_id = ? AND job_number ILIKE 'JOB-%'")
        .bind(tenant).fetch_one(&st.db).await?;
    Ok(format!("JOB-{:04}", max.unwrap_or(100).max(100) + 1))
}

/// "aez-4512 " → "AEZ 4512" (trimmed, upper case, single spaces, dashes as spaces).
pub fn tidy_plate(p: &str) -> String {
    p.to_uppercase().replace('-', " ").split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The plate with nothing but letters and digits, for matching however it was typed.
pub fn plate_key(p: &str) -> String {
    p.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_uppercase()
}

/// SQL for the same key of a stored registration.
pub const PLATE_SQL: &str = "REPLACE(REPLACE(REPLACE(UPPER(registration), ' ', ''), '-', ''), '.', '')";

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn plates_match_however_typed() {
        assert_eq!(tidy_plate(" aez-4512 "), "AEZ 4512");
        assert_eq!(plate_key("AEZ 4512"), plate_key("aez4512"));
        assert_eq!(plate_key("AEZ-4512"), "AEZ4512");
    }
}
