//! Garage: job cards (open → in progress → completed) and their invoices to Finance.

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    auth::AuthUser,
    db::all,
    error::{AppResult, bad},
    state::AppState,
    util::*,
};

// ================================================================== Garage jobs

#[derive(Deserialize)]
struct JobQ { status: Option<String> }

async fn jobs(State(st): State<AppState>, u: AuthUser, Query(q): Query<JobQ>) -> AppResult<Json<Value>> {
    u.require_any(&[("gar.jobs", "view"), ("ops.fleet", "view"), ("gar.invoices", "view")])?;
    let g = super::garage_of(&st, &u).await?;
    let status = match q.status.as_deref() { Some("open") => "Open", Some("in-progress") => "In progress", Some("completed") => "Completed", Some("waiting") => "Waiting for parts", _ => "%" };
    let items = all(crate::db::query(
        "SELECT j.id, j.job_number, j.job_type, j.description, j.status, j.technician, j.parts_total/100.0::float8 AS parts, j.labour_total/100.0::float8 AS labour,
                (j.parts_total + j.labour_total)/100.0::float8 AS total, j.invoice_status, j.opened_at, j.due_at, j.completed_at,
                j.mileage_at_service, j.work_summary, j.parts_replaced, j.recommendations,
                j.ready_for_collection, j.ready_at, j.collected_at, j.next_service_km, j.vehicle_id, gp.name AS garage,
                (SELECT string_agg(p.part, ', ') FROM garage_job_parts p WHERE p.job_id = j.id) AS parts_list,
                v.registration, v.make || ' ' || v.model AS vehicle, v.mileage
         FROM garage_jobs j JOIN vehicles v ON v.id = j.vehicle_id LEFT JOIN garage_partners gp ON gp.id = j.garage_id
         WHERE j.tenant_id = ? AND j.status ILIKE ? AND (? IS NULL OR j.garage_id = ?) ORDER BY j.opened_at DESC"
    ).bind(&u.tenant_id).bind(status).bind(&g).bind(&g), &st.db).await?;
    let by_status = all(crate::db::query("SELECT status AS name, COUNT(*) AS value FROM garage_jobs WHERE tenant_id = ? AND (? IS NULL OR garage_id = ?) GROUP BY 1").bind(&u.tenant_id).bind(&g).bind(&g), &st.db).await?;
    let mut over_time = all(crate::db::query("SELECT substr(opened_at,1,7) AS name, COUNT(*) AS value FROM garage_jobs WHERE tenant_id = ? AND (? IS NULL OR garage_id = ?) GROUP BY 1 ORDER BY 1 DESC LIMIT 6").bind(&u.tenant_id).bind(&g).bind(&g), &st.db).await?;
    over_time.reverse();
    Ok(Json(json!({"items": items, "by_status": by_status, "over_time": over_time})))
}

#[derive(Deserialize)]
struct JobBody { vehicle_id: Option<String>, job_type: Option<String>, description: Option<String>, due_at: Option<String>, technician: Option<String> }

async fn create_job(State(st): State<AppState>, u: AuthUser, Json(b): Json<JobBody>) -> AppResult<Json<Value>> {
    u.require("gar.jobs", "create")?;
    let vid = req_str(&b.vehicle_id, "Vehicle")?;
    let ok: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM vehicles WHERE id = ? AND tenant_id = ?").bind(&vid).bind(&u.tenant_id).fetch_one(&st.db).await?;
    if ok == 0 { return Err(bad("Unknown vehicle.")); }
    let jt = req_str(&b.job_type, "Job type")?;
    if !["Service", "Repair", "Inspection", "Accident"].contains(&jt.as_str()) { return Err(bad("Choose a job type.")); }
    let id = new_id();
    let num = super::next_job_number(&st, &u.tenant_id).await?;
    let g = super::garage_of(&st, &u).await?;
    crate::db::query("INSERT INTO garage_jobs (id, tenant_id, job_number, vehicle_id, job_type, description, status, technician, opened_at, due_at, garage_id, created_by) VALUES (?,?,?,?,?,?, 'Open', ?, ?, ?, ?, ?)")
        .bind(&id).bind(&u.tenant_id).bind(&num).bind(&vid).bind(&jt).bind(req_str(&b.description, "Reported issue")?)
        .bind(b.technician.filter(|s| !s.is_empty())).bind(now()).bind(b.due_at.filter(|s| !s.is_empty())).bind(&g).bind(&u.id).execute(&st.db).await?;
    u.audit(&st, "job.created", Some(&num), None).await;
    if u.role != "garage" {
        let reg: String = crate::db::query_scalar("SELECT registration FROM vehicles WHERE id = ?").bind(&vid).fetch_one(&st.db).await?;
        super::notify_garage(&st, &u.tenant_id, &id, "garage.job", format!("New job {num}: {jt} for {reg}"), format!("Opened by {}.", u.name), "/garage/jobs").await;
    }
    Ok(Json(json!({"id": id, "job_number": num})))
}

#[derive(Deserialize)]
struct JobUpdate {
    status: Option<String>, parts: Option<f64>, labour: Option<f64>, technician: Option<String>,
    mileage_at_service: Option<i64>, work_summary: Option<String>, parts_replaced: Option<String>, recommendations: Option<String>,
    /// Completing a service: the odometer reading the next service is due at (sets the interval).
    next_service_km: Option<i64>,
}

async fn update_job(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<JobUpdate>) -> AppResult<Json<Value>> {
    u.require("gar.jobs", "edit")?;
    let status = req_str(&b.status, "Status")?;
    if !["Open", "In progress", "Waiting for parts", "Completed"].contains(&status.as_str()) { return Err(bad("Unknown status.")); }
    super::own_job(&st, &u, &id).await?;
    let r = crate::db::query(
        "UPDATE garage_jobs SET status = ?, parts_total = COALESCE(?, parts_total), labour_total = COALESCE(?, labour_total), technician = COALESCE(?, technician),
         completed_at = CASE WHEN ? = 'Completed' THEN COALESCE(completed_at, ?) ELSE NULL END,
         invoice_status = CASE WHEN ? = 'Completed' THEN COALESCE(invoice_status, 'Draft') ELSE invoice_status END
         WHERE id = ? AND tenant_id = ? AND COALESCE(invoice_status,'Draft') = 'Draft'")
        .bind(&status).bind(b.parts.map(to_cents)).bind(b.labour.map(to_cents)).bind(b.technician.filter(|s| !s.is_empty()))
        .bind(&status).bind(now()).bind(&status).bind(&id).bind(&u.tenant_id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(bad("This job cannot be changed after its invoice is submitted.")); }
    // Service record for the driver (My Vehicle): mileage at service, work done, recommendations.
    if b.mileage_at_service.is_some_and(|m| !(0..=2_000_000).contains(&m)) { return Err(bad("Enter the mileage in kilometres.")); }
    let txt = |s: &Option<String>| s.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(String::from);
    crate::db::query("UPDATE garage_jobs SET mileage_at_service = COALESCE(?, mileage_at_service), work_summary = COALESCE(?, work_summary),
                 parts_replaced = COALESCE(?, parts_replaced), recommendations = COALESCE(?, recommendations) WHERE id = ? AND tenant_id = ?")
        .bind(b.mileage_at_service).bind(txt(&b.work_summary)).bind(txt(&b.parts_replaced)).bind(txt(&b.recommendations)).bind(&id).bind(&u.tenant_id)
        .execute(&st.db).await?;
    if status == "Completed" { after_completed(&st, &id, b.next_service_km).await?; }
    u.audit(&st, "job.updated", Some(&id), Some(&status)).await;
    Ok(Json(json!({"ok": true})))
}

async fn submit_invoice(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("gar.invoices", "submit")?;
    super::own_job(&st, &u, &id).await?;
    let r = crate::db::query("UPDATE garage_jobs SET invoice_status = 'Submitted' WHERE id = ? AND tenant_id = ? AND status = 'Completed' AND invoice_status IN ('Draft','Disputed') AND parts_total + labour_total > 0")
        .bind(&id).bind(&u.tenant_id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(bad("Complete the job and add parts or labour before submitting the invoice.")); }
    u.audit(&st, "garage_invoice.submitted", Some(&id), None).await;
    send_to_finance(&st, &u.tenant_id, &id).await?;
    Ok(Json(json!({"ok": true})))
}

/// The garage's invoice goes to Finance: its amount waits on Payments until Finance pays it (with
/// the bank reference) or disputes it, and the people who pay are told.
pub(super) async fn send_to_finance(st: &AppState, tenant: &str, id: &str) -> AppResult<()> {
    crate::routes::employee::schedule_payment(st, tenant, "garage_invoice", id).await?;
    let (num, reg, total, currency): (String, String, i64, String) = crate::db::query_as("SELECT j.job_number, v.registration, j.parts_total + j.labour_total, t.currency FROM garage_jobs j JOIN vehicles v ON v.id = j.vehicle_id JOIN tenants t ON t.id = j.tenant_id WHERE j.id = ?")
        .bind(id).fetch_one(&st.db).await?;
    let mut finance = crate::notify::people_with(&st.db, tenant, "fin.payments", "manage").await;
    for p in crate::notify::people_with(&st.db, tenant, "fin.garage_invoices", "approve").await { if !finance.contains(&p) { finance.push(p); } }
    crate::notify::send(st, tenant, &finance, &crate::notify::Note {
        kind: "garage.invoice_submitted", title: format!("Garage invoice {num} to pay"),
        body: format!("{reg} · {currency} {:.2}", total as f64 / 100.0), link: Some("/finance/payments/pending".into()), dedupe: None,
    }).await;
    Ok(())
}

/// A job was completed: the vehicle's odometer and, for a service, its last service and the
/// interval to the next one (the garage says at what km the next service is due).
pub(super) async fn after_completed(st: &AppState, id: &str, next_service_km: Option<i64>) -> AppResult<()> {
    // A completed service restarts the service intervals; a hand-set next date is cleared.
    crate::db::query("UPDATE vehicles SET mileage = GREATEST(COALESCE(mileage, 0), COALESCE(j.mileage_at_service, 0)),
                   last_service_date = CASE WHEN j.job_type = 'Service' THEN substr(j.completed_at, 1, 10) ELSE last_service_date END,
                   last_service_km = CASE WHEN j.job_type = 'Service' THEN COALESCE(j.mileage_at_service, vehicles.mileage) ELSE last_service_km END,
                   next_service = CASE WHEN j.job_type = 'Service' THEN NULL ELSE next_service END
                 FROM (SELECT vehicle_id, job_type, completed_at, mileage_at_service FROM garage_jobs WHERE id = ?) AS j WHERE vehicles.id = j.vehicle_id")
        .bind(id).execute(&st.db).await?;
    if let Some(next) = next_service_km {
        let at: Option<(Option<i64>, String)> = crate::db::query_as("SELECT COALESCE(j.mileage_at_service, v.mileage), j.job_type FROM garage_jobs j JOIN vehicles v ON v.id = j.vehicle_id WHERE j.id = ?")
            .bind(id).fetch_optional(&st.db).await?;
        if let Some((Some(km), jt)) = at {
            if jt == "Service" {
                if next <= km || next - km > 100_000 { return Err(bad("The next service must be after the mileage at this service.")); }
                crate::db::query("UPDATE vehicles SET service_interval_km = ? WHERE id = (SELECT vehicle_id FROM garage_jobs WHERE id = ?)")
                    .bind(next - km).bind(id).execute(&st.db).await?;
                crate::db::query("UPDATE garage_jobs SET next_service_km = ? WHERE id = ?").bind(next).bind(id).execute(&st.db).await?;
            }
        }
    }
    Ok(())
}

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/garage/jobs", get(jobs).post(create_job))
        .route("/api/garage/jobs/{id}", post(update_job))
        .route("/api/garage/jobs/{id}/invoice", post(submit_invoice))
}
