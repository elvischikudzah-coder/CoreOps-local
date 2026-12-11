//! My Vehicle (Employee portal) and the Fleet Manager tools behind it.
//!
//! Drivers see only vehicles currently assigned to them (`emp.vehicle`, granted automatically
//! while an assignment is open). Every employee endpoint checks the assignment on the server and
//! answers "not found" for any other vehicle. Drivers never see costs, invoices or internal
//! notes unless the Fleet Manager turns costs on for that vehicle.
//!
//! Fleet Managers (`ops.fleet`) assign drivers, keep vehicle details, documents and service
//! intervals, answer reported issues, and review mileage readings that look wrong.

use axum::{
    Json, Router,
    body::Body,
    extract::{Multipart, Path, Query, State},
    http::header,
    response::Response,
    routing::{delete, get, post, put},
};
use chrono::{Duration, Months, NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::{
    auth::AuthUser,
    db::{all, one},
    error::{AppError, AppResult, bad},
    notify::{self, Note},
    state::AppState,
    util::*,
};

pub const ISSUE_CATEGORIES: &[&str] = &[
    "Mechanical", "Electrical", "Tyres", "Brakes", "Lights", "Warning light", "Body damage", "Accident", "Fuel or leaks", "Air conditioning", "Other",
];
pub const SEVERITIES: &[&str] = &["Low", "Medium", "High", "Critical"];
pub const ISSUE_STATUSES: &[&str] = &["Submitted", "Under review", "Scheduled", "In repair", "Resolved", "Closed", "Rejected"];
const CLOSED: &[&str] = &["Closed", "Rejected"];
pub const DOC_TYPES: &[&str] = &["Insurance", "Licence", "Inspection", "Registration", "Manual", "Other"];

/// A reading that implies more than this per day since the last one is held for review.
const MAX_KM_PER_DAY: f64 = 800.0;
/// A single jump larger than this is held for review whatever the dates say.
const MAX_JUMP_KM: i64 = 20_000;

// ================================================================== service status (pure)

fn day(s: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(s.get(..10)?, "%Y-%m-%d").ok()
}

fn level(km_left: Option<i64>, days_left: Option<i64>) -> Option<u8> {
    let k = km_left.map(|k| if k < 0 { 3 } else if k <= 200 { 2 } else if k <= 1000 { 1 } else { 0 });
    let d = days_left.map(|d| if d < 0 { 3 } else if d <= 7 { 2 } else if d <= 30 { 1 } else { 0 });
    k.max(d)
}

pub struct ServiceInput<'a> {
    pub today: NaiveDate,
    pub mileage: Option<i64>,
    pub interval_km: Option<i64>,
    pub interval_months: Option<i64>,
    pub last_date: Option<&'a str>,
    pub last_km: Option<i64>,
    /// A date the Fleet Manager set by hand; wins over the date interval.
    pub next_service: Option<&'a str>,
    /// Average from recent accepted readings; only used for the labelled estimate.
    pub km_per_day: Option<f64>,
}

/// Next service: due by whichever comes first of the mileage and the date interval.
/// Up to date · Due soon (≤ 1,000 km or ≤ 30 days) · Due (≤ 200 km or ≤ 7 days) · Overdue.
/// The date the mileage limit will be reached is an *estimate* from recorded readings only.
pub fn service_status(i: &ServiceInput) -> Value {
    let due_km = match (i.last_km, i.interval_km) { (Some(l), Some(n)) if n > 0 => Some(l + n), _ => None };
    let km_left = match (due_km, i.mileage) { (Some(d), Some(m)) => Some(d - m), _ => None };
    let due_date = i.next_service.and_then(day).or_else(|| match (i.last_date.and_then(day), i.interval_months) {
        (Some(d), Some(n)) if n > 0 => d.checked_add_months(Months::new(n as u32)),
        _ => None,
    });
    let days_left = due_date.map(|d| (d - i.today).num_days());
    let estimate = match (km_left, i.km_per_day) {
        (Some(k), Some(r)) if k >= 0 && r > 0.0 => Some(i.today + Duration::days((k as f64 / r).ceil() as i64)),
        _ => None,
    };
    let status = match level(km_left, days_left) {
        None => "Unknown",
        Some(0) => "Up to date",
        Some(1) => "Due soon",
        Some(2) => "Due",
        _ => "Overdue",
    };
    // Which limit comes first.
    let (next_due, estimated, basis) = match (due_date, estimate) {
        _ if km_left.is_some_and(|k| k < 0) && !days_left.is_some_and(|d| d < 0) => (due_date, false, Some("mileage")),
        (Some(d), Some(e)) if e < d => (Some(e), true, Some("mileage")),
        (Some(d), _) => (Some(d), false, Some("date")),
        (None, Some(e)) => (Some(e), true, Some("mileage")),
        (None, None) => (None, false, km_left.map(|_| "mileage")),
    };
    json!({
        "status": status, "due_km": due_km, "km_left": km_left,
        "due_date": due_date.map(|d| d.to_string()), "days_left": days_left,
        "mileage_estimate_date": estimate.map(|d| d.to_string()),
        "next_due": next_due.map(|d| d.to_string()), "next_due_estimated": estimated, "basis": basis,
        "km_per_day": i.km_per_day.map(|r| (r * 10.0).round() / 10.0),
    })
}

/// Valid · Expires soon (≤ 30 days) · Expired.
pub fn expiry_status(today: NaiveDate, date: Option<&str>) -> Option<&'static str> {
    let d = date.and_then(day)?;
    let left = (d - today).num_days();
    Some(if left < 0 { "Expired" } else if left <= 30 { "Expires soon" } else { "Valid" })
}

/// Average km a day from accepted readings in the last 120 days (needs a week of history).
async fn km_per_day(db: &PgPool, vehicle: &str) -> Option<f64> {
    let since = (Utc::now() - Duration::days(120)).format("%Y-%m-%d").to_string();
    let r: Option<(Option<String>, Option<String>, Option<i64>, Option<i64>)> = crate::db::query_as(
        "SELECT MIN(recorded_on), MAX(recorded_on), MIN(reading), MAX(reading) FROM vehicle_mileage_logs
         WHERE vehicle_id = ? AND status = 'Accepted' AND recorded_on >= ?",
    ).bind(vehicle).bind(&since).fetch_optional(db).await.ok()?;
    let (Some(a), Some(b), Some(lo), Some(hi)) = r? else { return None };
    let days = (day(&b)? - day(&a)?).num_days();
    if days < 7 || hi <= lo { return None; }
    Some((hi - lo) as f64 / days as f64)
}

async fn service_of(db: &PgPool, v: &Value) -> Value {
    let id = v["id"].as_str().unwrap_or_default();
    let rate = km_per_day(db, id).await;
    // The latest odometer: from the fuel stop (photo of the odometer) when that's the newest.
    let fuel: Option<(i64, String, Option<String>)> = crate::db::query_as(
        "SELECT f.reading, f.filled_on, f.station FROM vehicle_fuel_logs f JOIN vehicle_mileage_logs m ON m.id = f.mileage_log_id
         WHERE f.vehicle_id = ? AND m.status = 'Accepted' ORDER BY f.reading DESC LIMIT 1").bind(id).fetch_optional(db).await.ok().flatten();
    let reading: Option<(i64, String)> = crate::db::query_as(
        "SELECT reading, recorded_on FROM vehicle_mileage_logs WHERE vehicle_id = ? AND status = 'Accepted' ORDER BY reading DESC LIMIT 1")
        .bind(id).fetch_optional(db).await.ok().flatten();
    // The last service the garage completed.
    let job: Option<(String, Option<String>, Option<i64>)> = crate::db::query_as(
        "SELECT job_number, completed_at, mileage_at_service FROM garage_jobs WHERE vehicle_id = ? AND job_type = 'Service' AND status = 'Completed'
         ORDER BY completed_at DESC LIMIT 1").bind(id).fetch_optional(db).await.ok().flatten();
    let mileage = [v["mileage"].as_i64(), fuel.as_ref().map(|f| f.0), reading.as_ref().map(|r| r.0)].into_iter().flatten().max();
    let odometer = match (&fuel, &reading) {
        (Some(f), Some(r)) if r.0 > f.0 => json!({"km": r.0, "date": r.1, "source": "reading"}),
        (Some(f), _) => json!({"km": f.0, "date": f.1, "source": "fuel", "station": f.2}),
        (None, Some(r)) => json!({"km": r.0, "date": r.1, "source": "reading"}),
        _ => json!({"km": v["mileage"], "source": "vehicle"}),
    };
    let mut out = service_of_inner(v, mileage, rate);
    out["odometer"] = odometer;
    out["last_service"] = match &job {
        Some((n, at, km)) => json!({"job": n, "date": at.as_deref().map(|d| &d[..10.min(d.len())]), "km": km.or(v["last_service_km"].as_i64())}),
        None => json!({"date": v["last_service_date"], "km": v["last_service_km"]}),
    };
    out["interval_km"] = v["service_interval_km"].clone();
    out
}

fn service_of_inner(v: &Value, mileage: Option<i64>, rate: Option<f64>) -> Value {
    service_status(&ServiceInput {
        today: Utc::now().date_naive(),
        mileage,
        interval_km: v["service_interval_km"].as_i64(),
        interval_months: v["service_interval_months"].as_i64(),
        last_date: v["last_service_date"].as_str(),
        last_km: v["last_service_km"].as_i64(),
        next_service: v["next_service"].as_str(),
        km_per_day: rate,
    })
}

fn expiries(v: &Value) -> Value {
    let today = Utc::now().date_naive();
    json!([
        ("Insurance", "insurance_expiry"), ("Vehicle licence", "licence_expiry"), ("Inspection / roadworthy", "inspection_expiry"),
    ].iter().map(|(label, col)| {
        let d = v[*col].as_str();
        json!({"label": label, "date": d, "status": expiry_status(today, d)})
    }).collect::<Vec<_>>())
}

// ================================================================== files

fn sniff(d: &[u8], images_only: bool) -> Option<(&'static str, &'static str)> {
    if d.starts_with(&[0xFF, 0xD8, 0xFF]) { Some(("image/jpeg", "jpg")) }
    else if d.starts_with(&[0x89, b'P', b'N', b'G']) { Some(("image/png", "png")) }
    else if !images_only && d.starts_with(b"%PDF") { Some(("application/pdf", "pdf")) }
    else { None }
}

async fn store_file(st: &AppState, tenant: &str, data: &[u8], images_only: bool, name: &str) -> AppResult<(String, &'static str)> {
    if data.len() > 10 * 1024 * 1024 { return Err(bad(format!("{name} is larger than 10 MB."))); }
    let (mime, ext) = sniff(data, images_only).ok_or_else(|| bad(if images_only {
        format!("{name}: only JPEG or PNG photos are accepted.")
    } else {
        format!("{name}: only PDF, JPEG or PNG files are accepted.")
    }))?;
    let key = format!("vehicles/{tenant}/{}.{ext}", new_id());
    let path = st.cfg.data_dir.join(&key);
    tokio::fs::create_dir_all(path.parent().unwrap()).await.map_err(anyhow::Error::from)?;
    tokio::fs::write(&path, data).await.map_err(anyhow::Error::from)?;
    Ok((key, mime))
}

/// A vehicle document or issue photo. Fleet Managers see all of their company's; a driver sees
/// documents marked visible for a vehicle assigned to them, and photos of their own reports.
async fn vehicle_file(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Response> {
    let row: Option<(String, String, String, Option<String>, i64, i64)> = crate::db::query_as(
        "SELECT d.file_key, d.mime, d.vehicle_id, d.issue_id, d.employee_visible, v.show_documents FROM vehicle_documents d
         JOIN vehicles v ON v.id = d.vehicle_id WHERE d.id = ? AND d.tenant_id = ?",
    ).bind(&id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let Some((key, mime, vehicle, issue, visible, show_docs)) = row else { return Err(AppError::NotFound) };
    let fleet = u.perms.can("ops.fleet", "view");
    let ok = fleet || match &issue {
        Some(iid) => {
            let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM vehicle_issues WHERE id = ? AND tenant_id = ? AND user_id = ?")
                .bind(iid).bind(&u.tenant_id).bind(&u.id).fetch_one(&st.db).await?;
            n > 0
        }
        None => visible == 1 && show_docs == 1 && is_driver(&st, &u, &vehicle).await?,
    };
    if !ok { return Err(AppError::NotFound); }
    let bytes = tokio::fs::read(st.cfg.data_dir.join(key)).await.map_err(|_| AppError::NotFound)?;
    Ok(Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, "private, no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(Body::from(bytes))
        .unwrap())
}

// ================================================================== employee: My Vehicle

async fn is_driver(st: &AppState, u: &AuthUser, vehicle: &str) -> AppResult<bool> {
    if !u.perms.can("emp.vehicle", "view") { return Ok(false); }
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM vehicle_assignments WHERE tenant_id = ? AND user_id = ? AND vehicle_id = ? AND ended_at IS NULL")
        .bind(&u.tenant_id).bind(&u.id).bind(vehicle).fetch_one(&st.db).await?;
    Ok(n > 0)
}

/// 404 (not 403) for vehicles that aren't the driver's, so other vehicles can't be discovered.
pub(super) async fn require_driver(st: &AppState, u: &AuthUser, vehicle: &str) -> AppResult<()> {
    u.require("emp.vehicle", "view")?;
    if is_driver(st, u, vehicle).await? { Ok(()) } else { Err(AppError::NotFound) }
}

/// Vehicle columns a driver may see (no cost or internal fields).
const DRIVER_COLS: &str = "v.id, v.registration, v.make, v.model, v.year, v.vtype, v.colour, v.vin, v.fuel_type, v.engine, v.department, v.mileage,
    v.next_service, v.status, v.service_interval_km, v.service_interval_months, v.last_service_date, v.last_service_km,
    v.insurance_expiry, v.licence_expiry, v.inspection_expiry, v.fleet_contact, v.show_history, v.show_documents, v.show_costs";

async fn my_vehicles(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("emp.vehicle", "view")?;
    let rows = all(crate::db::query(&format!(
        "SELECT {DRIVER_COLS}, a.assigned_at,
           (SELECT COUNT(*) FROM vehicle_issues i WHERE i.vehicle_id = v.id AND i.user_id = ? AND i.status NOT IN ('Resolved','Closed','Rejected')) AS open_issues,
           (SELECT COUNT(*) FROM garage_jobs j WHERE j.vehicle_id = v.id AND j.status != 'Completed') AS in_garage
         FROM vehicle_assignments a JOIN vehicles v ON v.id = a.vehicle_id
         WHERE a.tenant_id = ? AND a.user_id = ? AND a.ended_at IS NULL ORDER BY v.registration"
    )).bind(&u.id).bind(&u.tenant_id).bind(&u.id), &st.db).await?;
    let mut items = Vec::new();
    for mut v in rows {
        v["service"] = service_of(&st.db, &v).await;
        v["expiries"] = expiries(&v);
        items.push(v);
    }
    Ok(Json(json!({"items": items})))
}

async fn my_vehicle(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    require_driver(&st, &u, &id).await?;
    let mut v = one(crate::db::query(&format!(
        "SELECT {DRIVER_COLS}, a.assigned_at FROM vehicles v JOIN vehicle_assignments a ON a.vehicle_id = v.id AND a.user_id = ? AND a.ended_at IS NULL
         WHERE v.id = ? AND v.tenant_id = ?"
    )).bind(&u.id).bind(&id).bind(&u.tenant_id), &st.db).await?.ok_or(AppError::NotFound)?;
    let show_history = v["show_history"].as_i64() == Some(1);
    let show_docs = v["show_documents"].as_i64() == Some(1);
    let show_costs = v["show_costs"].as_i64() == Some(1);
    let history = if show_history {
        let cost = if show_costs { ", (j.parts_total + j.labour_total)/100.0 AS cost" } else { "" };
        all(crate::db::query(&format!(
            "SELECT j.id, j.job_number, j.job_type, j.description, j.status, j.opened_at, j.completed_at, j.mileage_at_service,
                    j.work_summary, j.parts_replaced, j.recommendations{cost}
             FROM garage_jobs j WHERE j.vehicle_id = ? AND j.tenant_id = ? AND j.employee_visible = 1 ORDER BY COALESCE(j.completed_at, j.opened_at) DESC"
        )).bind(&id).bind(&u.tenant_id), &st.db).await?
    } else { vec![] };
    let documents = if show_docs {
        all(crate::db::query("SELECT id, doc_type, title, mime, size, expires_on, created_at FROM vehicle_documents
                         WHERE vehicle_id = ? AND tenant_id = ? AND issue_id IS NULL AND employee_visible = 1 ORDER BY doc_type, created_at DESC")
            .bind(&id).bind(&u.tenant_id), &st.db).await?
    } else { vec![] };
    let readings = all(crate::db::query("SELECT id, reading, previous, recorded_on, note, status, flag_reason, created_at FROM vehicle_mileage_logs
                                    WHERE vehicle_id = ? AND tenant_id = ? AND user_id = ? ORDER BY recorded_on DESC, created_at DESC LIMIT 30")
        .bind(&id).bind(&u.tenant_id).bind(&u.id), &st.db).await?;
    let issues = all(crate::db::query("SELECT id, reference, category, severity, title, status, safety_risk, created_at, updated_at FROM vehicle_issues
                                  WHERE vehicle_id = ? AND tenant_id = ? AND user_id = ? ORDER BY created_at DESC")
        .bind(&id).bind(&u.tenant_id).bind(&u.id), &st.db).await?;
    let in_garage: Option<(String, String)> = crate::db::query_as("SELECT job_type, status FROM garage_jobs WHERE vehicle_id = ? AND status != 'Completed' ORDER BY opened_at DESC LIMIT 1")
        .bind(&id).fetch_optional(&st.db).await?;
    // Ready for collection at a garage (and not collected yet).
    let ready = one(crate::db::query(
        "SELECT j.id, j.job_number, j.job_type, j.ready_at, j.work_summary, g.name AS garage, g.address, g.phone FROM garage_jobs j
         LEFT JOIN garage_partners g ON g.id = j.garage_id
         WHERE j.vehicle_id = ? AND j.ready_for_collection = 1 AND j.collected_at IS NULL ORDER BY j.ready_at DESC LIMIT 1").bind(&id), &st.db).await?;
    v["service"] = service_of(&st.db, &v).await;
    v["expiries"] = expiries(&v);
    Ok(Json(json!({
        "vehicle": v, "history": history, "documents": documents, "readings": readings, "issues": issues,
        "in_garage": in_garage.map(|(t, s)| json!({"job_type": t, "status": s})), "ready": ready,
        "options": {"categories": ISSUE_CATEGORIES, "severities": SEVERITIES},
    })))
}

/// The driver collected the vehicle from the garage.
async fn collected(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    require_driver(&st, &u, &id).await?;
    let jobs: Vec<String> = crate::db::query_scalar("UPDATE garage_jobs SET collected_at = ? WHERE vehicle_id = ? AND tenant_id = ? AND ready_for_collection = 1 AND collected_at IS NULL RETURNING id")
        .bind(now()).bind(&id).bind(&u.tenant_id).fetch_all(&st.db).await?;
    if jobs.is_empty() { return Err(bad("Nothing is waiting for collection.")); }
    let reg: String = crate::db::query_scalar("SELECT registration FROM vehicles WHERE id = ?").bind(&id).fetch_one(&st.db).await?;
    u.audit(&st, "vehicle.collected", Some(&reg), None).await;
    for job in &jobs {
        crate::routes::garage::notify_garage(&st, &u.tenant_id, job, "garage.collected", format!("{reg} was collected"), format!("{} picked it up.", u.name), "/garage/jobs").await;
    }
    Ok(Json(json!({"ok": true})))
}

#[derive(Deserialize)]
struct MileageBody { reading: Option<i64>, recorded_on: Option<String>, note: Option<String> }

/// Checks a reading against the vehicle's last one. Pure, so it can be tested.
/// Ok(None) = accept; Ok(Some(reason)) = keep but hold for the Fleet Manager; Err = refuse.
pub fn check_reading(reading: i64, previous: Option<i64>, days_since: i64) -> Result<Option<String>, String> {
    if !(0..=2_000_000).contains(&reading) { return Err("Enter the odometer reading in kilometres.".into()); }
    let Some(prev) = previous else { return Ok(None) };
    if reading < prev {
        return Err(format!("Mileage can't go down: the last recorded reading is {prev} km. If the odometer was replaced, contact your fleet manager."));
    }
    let jump = reading - prev;
    let per_day = jump as f64 / days_since.max(1) as f64;
    if jump > MAX_JUMP_KM {
        return Ok(Some(format!("{jump} km more than the last reading — larger than usual.")));
    }
    if per_day > MAX_KM_PER_DAY {
        return Ok(Some(format!("{jump} km in {} day(s) — more than {} km a day.", days_since.max(1), MAX_KM_PER_DAY as i64)));
    }
    Ok(None)
}

async fn submit_mileage(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<MileageBody>) -> AppResult<Json<Value>> {
    require_driver(&st, &u, &id).await?;
    u.require("emp.vehicle", "create")?;
    let reading = b.reading.ok_or_else(|| bad("Enter the odometer reading."))?;
    let (lid, status, flag) = record_mileage(&st, &u, &id, reading, b.recorded_on.as_deref(), b.note.as_deref()).await?;
    Ok(Json(json!({"id": lid, "status": status, "flag_reason": flag})))
}

/// Records an odometer reading (checked against the last one; unusual jumps go to the fleet
/// manager). Used by "Submit mileage" and by fuel fill-ups. Returns (id, status, flag reason).
async fn record_mileage(st: &AppState, u: &AuthUser, id: &str, reading: i64, recorded_on: Option<&str>, note: Option<&str>) -> AppResult<(String, &'static str, Option<String>)> {
    let today = Utc::now().date_naive();
    let on = match recorded_on.filter(|s| !s.is_empty()) {
        Some(s) => day(s).ok_or_else(|| bad("Choose the date of the reading."))?,
        None => today,
    };
    if on > today { return Err(bad("The reading date can't be in the future.")); }
    if (today - on).num_days() > 31 { return Err(bad("Readings older than a month can't be added. Ask your fleet manager.")); }
    let (mileage, reg): (Option<i64>, String) = crate::db::query_as("SELECT mileage, registration FROM vehicles WHERE id = ?").bind(id).fetch_one(&st.db).await?;
    // Days since the last accepted reading (or since the vehicle's mileage was last set).
    let last_on: Option<String> = crate::db::query_scalar("SELECT MAX(recorded_on) FROM vehicle_mileage_logs WHERE vehicle_id = ? AND status = 'Accepted'")
        .bind(id).fetch_one(&st.db).await?;
    let days = last_on.as_deref().and_then(day).map(|d| (on - d).num_days()).unwrap_or(30);
    if days < 0 && mileage.is_some_and(|m| reading > m) {
        return Err(bad("A later reading is already recorded. Enter today's reading instead."));
    }
    let flag = check_reading(reading, mileage, days).map_err(bad)?;
    let status = if flag.is_some() { "Flagged" } else { "Accepted" };
    let lid = new_id();
    crate::db::query("INSERT INTO vehicle_mileage_logs (id, tenant_id, vehicle_id, user_id, reading, previous, recorded_on, note, status, flag_reason, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .bind(&lid).bind(&u.tenant_id).bind(id).bind(&u.id).bind(reading).bind(mileage).bind(on.to_string())
        .bind(note.map(str::trim).filter(|s| !s.is_empty())).bind(status).bind(&flag).bind(now())
        .execute(&st.db).await?;
    if flag.is_none() {
        crate::db::query("UPDATE vehicles SET mileage = GREATEST(COALESCE(mileage, 0), ?) WHERE id = ?").bind(reading).bind(id).execute(&st.db).await?;
    } else {
        let fleet = notify::people_with(&st.db, &u.tenant_id, "ops.fleet", "edit").await;
        notify::send(st, &u.tenant_id, &fleet, &Note {
            kind: "vehicle.mileage_flagged", title: format!("Mileage to check: {reg}"),
            body: format!("{} entered {reading} km. {}", u.name, flag.clone().unwrap_or_default()),
            link: Some("/fleet/mileage".into()), dedupe: None,
        }).await;
    }
    u.audit(st, "vehicle.mileage_submitted", Some(&reg), Some(&format!("{reading} km ({status})"))).await;
    Ok((lid, status, flag))
}

/// Fuel fill-up: the odometer reading with a photo of the odometer, and the fuel receipt (which
/// also goes to the driver's Receipts, is read there and can be claimed). Litres, amount and
/// station are optional — the receipt's reading fills them in for the fleet view.
async fn add_fuel(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, headers: axum::http::HeaderMap, mut mp: Multipart) -> AppResult<Json<Value>> {
    require_driver(&st, &u, &id).await?;
    u.require("emp.vehicle", "create")?;
    let (mut fields, mut odometer, mut receipt) = (std::collections::HashMap::<String, String>::new(), None, None);
    while let Some(field) = mp.next_field().await.map_err(|_| bad("Upload failed."))? {
        let fname = field.name().unwrap_or("").to_string();
        let file = field.file_name().map(String::from);
        match (fname.as_str(), file) {
            ("odometer", Some(f)) => odometer = Some((f, field.bytes().await.map_err(|_| bad("The odometer photo is too large (max 10 MB)."))?)),
            ("receipt", Some(f)) => receipt = Some((f, field.bytes().await.map_err(|_| bad("The receipt is too large (max 10 MB)."))?)),
            (k, None) => { fields.insert(k.to_string(), field.text().await.unwrap_or_default().trim().to_string()); }
            _ => {}
        }
    }
    let get = |k: &str| fields.get(k).filter(|v| !v.is_empty()).cloned();
    let reading: i64 = get("reading").and_then(|v| v.replace([',', ' '], "").parse().ok()).ok_or_else(|| bad("Enter the odometer reading."))?;
    let (odo_name, odo) = odometer.ok_or_else(|| bad("Add a photo of the odometer."))?;
    if receipt.is_none() { return Err(bad("Add the fuel receipt.")); }
    let num = |k: &str| get(k).and_then(|v| v.replace(',', "").parse::<f64>().ok()).filter(|v| *v > 0.0);
    let litres = num("litres");
    let amount = num("amount").map(to_cents);
    let currency = get("currency").filter(|c| ["USD", "ZWG", "ZAR", "ZWL"].contains(&c.as_str()));

    // A saga: reading → odometer photo → receipt → fuel log. If a later step fails, the earlier
    // ones are undone (newest first), so there's never a reading without its fill-up, or files
    // and rows left half-saved.
    let mut saga = crate::infra::resilience::Saga::new("fuel fill-up");
    let before: Option<i64> = crate::db::query_scalar("SELECT mileage FROM vehicles WHERE id = ?").bind(&id).fetch_one(&st.db).await?;
    let (lid, status, flag) = record_mileage(&st, &u, &id, reading, get("recorded_on").as_deref(), get("note").as_deref()).await?;
    {
        let (db, lid, vid) = (st.db.clone(), lid.clone(), id.clone());
        saga.done("mileage reading", move || async move {
            let _ = crate::db::query("DELETE FROM vehicle_mileage_logs WHERE id = ?").bind(&lid).execute(&db).await;
            let _ = crate::db::query("UPDATE vehicles SET mileage = ? WHERE id = ?").bind(before).bind(&vid).execute(&db).await;
        });
    }
    let r = async {
        let (key, mime) = store_file(&st, &u.tenant_id, &odo, true, &odo_name).await?;
        {
            let path = st.cfg.data_dir.join(&key);
            saga.done("odometer photo file", move || async move { let _ = tokio::fs::remove_file(path).await; });
        }
        let doc = new_id();
        crate::db::query("INSERT INTO vehicle_documents (id, tenant_id, vehicle_id, doc_type, title, file_key, mime, size, employee_visible, uploaded_by, created_at) VALUES (?,?,?, 'Odometer photo', ?,?,?,?, 1, ?, ?)")
            .bind(&doc).bind(&u.tenant_id).bind(&id).bind(format!("Odometer {reading} km")).bind(&key).bind(mime).bind(odo.len() as i64).bind(&u.id).bind(now())
            .execute(&st.db).await?;
        {
            let (db, doc) = (st.db.clone(), doc.clone());
            saga.done("odometer photo record", move || async move { let _ = crate::db::query("DELETE FROM vehicle_documents WHERE id = ?").bind(&doc).execute(&db).await; });
        }
        let (rname, rdata) = receipt.clone().unwrap();
        let (rid, _, dup) = crate::routes::employee::store_receipt(&st, &u, &rname, &rdata, None, crate::routes::employee::client_of(&headers)).await?;
        {
            let (db, dir, rid) = (st.db.clone(), st.cfg.data_dir.clone(), rid.clone());
            saga.done("fuel receipt", move || async move {
                let key: Option<String> = crate::db::query_scalar("SELECT file_key FROM receipts WHERE id = ?").bind(&rid).fetch_optional(&db).await.ok().flatten();
                let _ = crate::db::query("DELETE FROM ocr_receipts WHERE document_id IN (SELECT id FROM ocr_documents WHERE source_receipt_id = ?)").bind(&rid).execute(&db).await;
                let _ = crate::db::query("DELETE FROM ocr_documents WHERE source_receipt_id = ?").bind(&rid).execute(&db).await;
                let _ = crate::db::query("DELETE FROM expenses WHERE receipt_id = ? AND status = 'Draft'").bind(&rid).execute(&db).await;
                let _ = crate::db::query("DELETE FROM receipts WHERE id = ?").bind(&rid).execute(&db).await;
                if let Some(k) = key { let _ = tokio::fs::remove_file(dir.join(k)).await; }
            });
        }
        // The fuel log and its details in one transaction (all or nothing).
        let fid = new_id();
        let mut tx = st.db.begin().await?;
        crate::db::query("INSERT INTO vehicle_fuel_logs (id, tenant_id, vehicle_id, user_id, mileage_log_id, odometer_doc_id, receipt_id, reading, litres, amount, currency, station, filled_on, created_at)
                     SELECT ?,?,?,?,?,?,?,?,?,?,?,?, recorded_on, ? FROM vehicle_mileage_logs WHERE id = ?")
            .bind(&fid).bind(&u.tenant_id).bind(&id).bind(&u.id).bind(&lid).bind(&doc).bind(&rid).bind(reading).bind(litres).bind(amount).bind(&currency)
            .bind(get("station")).bind(now()).bind(&lid)
            .execute(&mut *tx).await?;
        // The receipt's other details, as read and checked on the form. A card number is kept as its last 4 digits only.
        for (col, _) in super::fuel_read::FUEL_DETAILS {
            let Some(mut v) = get(col) else { continue };
            if *col == "card_last4" {
                let digits: String = v.chars().filter(|c| c.is_ascii_digit()).collect();
                v = digits[digits.len().saturating_sub(4)..].to_string();
            }
            v.truncate(60);
            if *col == "unit_price" {
                let Ok(p) = v.replace(',', ".").parse::<f64>() else { continue };
                crate::db::query("UPDATE vehicle_fuel_logs SET unit_price = ? WHERE id = ?").bind(p).bind(&fid).execute(&mut *tx).await?;
            } else {
                crate::db::query(&format!("UPDATE vehicle_fuel_logs SET {col} = ? WHERE id = ?")).bind(v).bind(&fid).execute(&mut *tx).await?;
            }
        }
        tx.commit().await?;
        Ok::<_, AppError>((fid, rid, dup))
    }.await;
    let (fid, rid, dup) = match r {
        Ok(v) => { saga.commit(); v }
        Err(e) => { saga.fail(&format!("{e:?}")).await; return Err(e); }
    };
    u.audit(&st, "vehicle.fuel_added", Some(&fid), Some(&format!("{reading} km"))).await;
    Ok(Json(json!({"id": fid, "status": status, "flag_reason": flag, "receipt_id": rid, "possible_duplicate": dup})))
}

/// Fill-ups with distance since the previous one and km per litre (full-tank method). Litres,
/// amount and station fall back to what was read from the receipt.
pub(crate) async fn fuel_rows(st: &AppState, tenant: &str, vehicle: Option<&str>, user: Option<&str>) -> AppResult<Vec<Value>> {
    let mut rows = all(crate::db::query(
        "SELECT f.id, f.vehicle_id, v.registration, u.name AS driver, f.reading, f.filled_on, f.created_at, f.odometer_doc_id, f.receipt_id,
                COALESCE(f.litres, NULL) AS litres, COALESCE(f.amount, o.total) / 100.0::float8 AS amount, COALESCE(f.currency, o.currency) AS currency,
                COALESCE(f.station, o.shop_name) AS station, m.status AS reading_status, m.flag_reason,
                f.receipt_number, f.filled_time, f.pump, f.attendant, f.product, f.unit_price, f.payment_method, f.card_last4,
                f.card_transaction, f.card_balance_before, f.fuel_redeemed, f.card_balance_after, f.payment_status
         FROM vehicle_fuel_logs f JOIN vehicles v ON v.id = f.vehicle_id JOIN users u ON u.id = f.user_id
         LEFT JOIN vehicle_mileage_logs m ON m.id = f.mileage_log_id
         LEFT JOIN ocr_documents d ON d.source_receipt_id = f.receipt_id LEFT JOIN ocr_receipts o ON o.document_id = d.id AND o.seq = 1
         WHERE f.tenant_id = ? AND (? IS NULL OR f.vehicle_id = ?) AND (? IS NULL OR f.user_id = ?)
         ORDER BY f.vehicle_id, f.reading")
        .bind(tenant).bind(vehicle).bind(vehicle).bind(user).bind(user), &st.db).await?;
    for i in 0..rows.len() {
        let prev = if i > 0 && rows[i - 1]["vehicle_id"] == rows[i]["vehicle_id"] { rows[i - 1]["reading"].as_i64() } else { None };
        let km = prev.and_then(|p| rows[i]["reading"].as_i64().map(|r| r - p)).filter(|d| *d > 0);
        let per_l = km.zip(rows[i]["litres"].as_f64()).filter(|(_, l)| *l > 0.0).map(|(d, l)| (d as f64 / l * 10.0).round() / 10.0);
        rows[i]["distance"] = json!(km);
        rows[i]["km_per_litre"] = json!(per_l);
    }
    rows.reverse();
    Ok(rows)
}

async fn my_fuel(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    require_driver(&st, &u, &id).await?;
    Ok(Json(json!({"items": fuel_rows(&st, &u.tenant_id, Some(&id), Some(&u.id)).await?})))
}

#[derive(Deserialize)]
struct FuelQ { vehicle: Option<String> }

async fn fleet_fuel(State(st): State<AppState>, u: AuthUser, Query(q): Query<FuelQ>) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "view")?;
    Ok(Json(json!({"items": fuel_rows(&st, &u.tenant_id, q.vehicle.as_deref(), None).await?})))
}

#[derive(Deserialize)]
struct IssueBody {
    category: Option<String>, severity: Option<String>, title: Option<String>, description: Option<String>,
    safety_risk: Option<bool>, drivable: Option<bool>, mileage: Option<i64>, location: Option<String>,
}

async fn report_issue(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<IssueBody>) -> AppResult<Json<Value>> {
    require_driver(&st, &u, &id).await?;
    u.require("emp.vehicle", "create")?;
    let category = req_str(&b.category, "Category")?;
    if !ISSUE_CATEGORIES.contains(&category.as_str()) { return Err(bad("Choose a category.")); }
    let severity = req_str(&b.severity, "Severity")?;
    if !SEVERITIES.contains(&severity.as_str()) { return Err(bad("Choose how serious it is.")); }
    let title = req_str(&b.title, "Short summary")?;
    let description = req_str(&b.description, "Description")?;
    if title.chars().count() > 120 { return Err(bad("Keep the summary under 120 characters.")); }
    if description.chars().count() > 4000 { return Err(bad("The description is too long.")); }
    if b.mileage.is_some_and(|m| !(0..=2_000_000).contains(&m)) { return Err(bad("Enter the mileage in kilometres.")); }
    let safety = b.safety_risk.unwrap_or(false) || severity == "Critical";
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM vehicle_issues WHERE tenant_id = ?").bind(&u.tenant_id).fetch_one(&st.db).await?;
    let reference = format!("VI-{:04}", n + 1);
    let iid = new_id();
    let at = now();
    crate::db::query("INSERT INTO vehicle_issues (id, tenant_id, reference, vehicle_id, user_id, category, severity, title, description, safety_risk, drivable, mileage, location, status, created_at, updated_at)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, 'Submitted', ?, ?)")
        .bind(&iid).bind(&u.tenant_id).bind(&reference).bind(&id).bind(&u.id).bind(&category).bind(&severity).bind(&title).bind(&description)
        .bind(safety as i64).bind(b.drivable.unwrap_or(true) as i64).bind(b.mileage)
        .bind(b.location.as_deref().map(str::trim).filter(|s| !s.is_empty())).bind(&at).bind(&at)
        .execute(&st.db).await?;
    crate::db::query("INSERT INTO vehicle_issue_updates (id, tenant_id, issue_id, author_id, author_name, status, message, created_at) VALUES (?,?,?,?,?, 'Submitted', NULL, ?)")
        .bind(new_id()).bind(&u.tenant_id).bind(&iid).bind(&u.id).bind(&u.name).bind(&at).execute(&st.db).await?;
    let reg: String = crate::db::query_scalar("SELECT registration FROM vehicles WHERE id = ?").bind(&id).fetch_one(&st.db).await?;
    let fleet = notify::people_with(&st.db, &u.tenant_id, "ops.fleet", "view").await;
    notify::send(&st, &u.tenant_id, &fleet, &Note {
        kind: "vehicle.issue_reported",
        title: format!("{}{reg}: {title}", if safety { "Safety issue — " } else { "" }),
        body: format!("{} reported a {} {} issue ({reference}).", u.name, severity.to_lowercase(), category.to_lowercase()),
        link: Some(format!("/fleet/issues?open={iid}")), dedupe: None,
    }).await;
    u.audit(&st, "vehicle.issue_reported", Some(&reference), Some(&format!("{reg} · {severity} · {category}"))).await;
    Ok(Json(json!({"id": iid, "reference": reference})))
}

async fn own_issue(st: &AppState, u: &AuthUser, id: &str) -> AppResult<(String, String, String)> {
    u.require("emp.vehicle", "view")?;
    let r: Option<(String, String, String)> = crate::db::query_as("SELECT vehicle_id, status, reference FROM vehicle_issues WHERE id = ? AND tenant_id = ? AND user_id = ?")
        .bind(id).bind(&u.tenant_id).bind(&u.id).fetch_optional(&st.db).await?;
    let r = r.ok_or(AppError::NotFound)?;
    // Only while the vehicle is still theirs.
    if !is_driver(st, u, &r.0).await? { return Err(AppError::NotFound); }
    Ok(r)
}

async fn add_issue_photos(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, mut mp: Multipart) -> AppResult<Json<Value>> {
    u.require("emp.vehicle", "create")?;
    let (vehicle, status, reference) = own_issue(&st, &u, &id).await?;
    if CLOSED.contains(&status.as_str()) { return Err(bad("This report is closed.")); }
    let have: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM vehicle_documents WHERE issue_id = ?").bind(&id).fetch_one(&st.db).await?;
    let mut added = 0;
    while let Some(field) = mp.next_field().await.map_err(|_| bad("Upload failed."))? {
        let name = field.file_name().unwrap_or("photo").to_string();
        let data = field.bytes().await.map_err(|_| bad("Upload failed or file too large (max 10 MB)."))?;
        if have + added >= 6 { return Err(bad("Up to 6 photos per report.")); }
        let (key, mime) = store_file(&st, &u.tenant_id, &data, true, &name).await?;
        crate::db::query("INSERT INTO vehicle_documents (id, tenant_id, vehicle_id, issue_id, doc_type, title, file_key, mime, size, employee_visible, uploaded_by, created_at) VALUES (?,?,?,?, 'Issue photo', ?,?,?,?, 1, ?, ?)")
            .bind(new_id()).bind(&u.tenant_id).bind(&vehicle).bind(&id).bind(&name).bind(&key).bind(mime).bind(data.len() as i64).bind(&u.id).bind(now())
            .execute(&st.db).await?;
        added += 1;
    }
    if added > 0 { u.audit(&st, "vehicle.issue_photos", Some(&reference), Some(&format!("{added} photo(s)"))).await; }
    Ok(Json(json!({"added": added})))
}

async fn my_issues(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("emp.vehicle", "view")?;
    let items = all(crate::db::query(
        "SELECT i.id, i.reference, i.category, i.severity, i.title, i.status, i.safety_risk, i.created_at, i.updated_at, v.registration, v.make || ' ' || v.model AS vehicle
         FROM vehicle_issues i JOIN vehicles v ON v.id = i.vehicle_id
         JOIN vehicle_assignments a ON a.vehicle_id = i.vehicle_id AND a.user_id = i.user_id AND a.ended_at IS NULL
         WHERE i.tenant_id = ? AND i.user_id = ? ORDER BY i.created_at DESC"
    ).bind(&u.tenant_id).bind(&u.id), &st.db).await?;
    Ok(Json(json!({"items": items})))
}

async fn issue_detail(st: &AppState, tenant: &str, id: &str, internal: bool) -> AppResult<Value> {
    let mut issue = one(crate::db::query(
        "SELECT i.*, v.registration, v.make || ' ' || v.model AS vehicle, u.name AS reporter, j.job_number, j.status AS job_status
         FROM vehicle_issues i JOIN vehicles v ON v.id = i.vehicle_id JOIN users u ON u.id = i.user_id
         LEFT JOIN garage_jobs j ON j.id = i.garage_job_id WHERE i.id = ? AND i.tenant_id = ?"
    ).bind(id).bind(tenant), &st.db).await?.ok_or(AppError::NotFound)?;
    issue["updates"] = json!(all(crate::db::query(
        "SELECT id, author_name, status, message, internal, created_at FROM vehicle_issue_updates WHERE issue_id = ? AND (? OR internal = 0) ORDER BY created_at"
    ).bind(id).bind(internal), &st.db).await?);
    issue["photos"] = json!(all(crate::db::query("SELECT id, title, mime FROM vehicle_documents WHERE issue_id = ? ORDER BY created_at").bind(id), &st.db).await?);
    Ok(issue)
}

async fn my_issue(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    own_issue(&st, &u, &id).await?;
    let mut d = issue_detail(&st, &u.tenant_id, &id, false).await?;
    // Garage job number only; never its costs.
    if let Some(o) = d.as_object_mut() { o.remove("garage_job_id"); }
    Ok(Json(d))
}

#[derive(Deserialize)]
struct CommentBody { message: Option<String> }

async fn comment_issue(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<CommentBody>) -> AppResult<Json<Value>> {
    u.require("emp.vehicle", "create")?;
    let (_, status, reference) = own_issue(&st, &u, &id).await?;
    if CLOSED.contains(&status.as_str()) { return Err(bad("This report is closed. Report a new issue if the problem is back.")); }
    let msg = req_str(&b.message, "Message")?;
    if msg.chars().count() > 2000 { return Err(bad("The message is too long.")); }
    crate::db::query("INSERT INTO vehicle_issue_updates (id, tenant_id, issue_id, author_id, author_name, message, created_at) VALUES (?,?,?,?,?,?,?)")
        .bind(new_id()).bind(&u.tenant_id).bind(&id).bind(&u.id).bind(&u.name).bind(&msg).bind(now()).execute(&st.db).await?;
    crate::db::query("UPDATE vehicle_issues SET updated_at = ? WHERE id = ?").bind(now()).bind(&id).execute(&st.db).await?;
    let fleet = notify::people_with(&st.db, &u.tenant_id, "ops.fleet", "edit").await;
    notify::send(&st, &u.tenant_id, &fleet, &Note {
        kind: "vehicle.issue_comment", title: format!("New message on {reference}"), body: format!("{}: {}", u.name, msg.chars().take(140).collect::<String>()),
        link: Some(format!("/fleet/issues?open={id}")), dedupe: None,
    }).await;
    Ok(Json(json!({"ok": true})))
}

// ================================================================== Fleet Manager

async fn fleet_vehicle(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require_any(&[("ops.fleet", "view"), ("gar.vehicles", "view")])?;
    let g = crate::routes::garage::garage_of(&st, &u).await?;
    let mut v = one(crate::db::query("SELECT * FROM vehicles WHERE id = ? AND tenant_id = ? AND (? IS NULL OR EXISTS (SELECT 1 FROM garage_jobs j WHERE j.vehicle_id = vehicles.id AND j.garage_id = ?))")
        .bind(&id).bind(&u.tenant_id).bind(&g).bind(&g), &st.db).await?.ok_or(AppError::NotFound)?;
    v["service"] = service_of(&st.db, &v).await;
    v["expiries"] = expiries(&v);
    let fleet = u.perms.can("ops.fleet", "view");
    let drivers = if fleet { all(crate::db::query(
        "SELECT a.id, a.user_id, u.name, u.email, u.avatar, a.assigned_at, a.ended_at, a.note, b.name AS assigned_by_name
         FROM vehicle_assignments a JOIN users u ON u.id = a.user_id LEFT JOIN users b ON b.id = a.assigned_by
         WHERE a.vehicle_id = ? AND a.tenant_id = ? ORDER BY a.ended_at IS NOT NULL, a.assigned_at DESC"
    ).bind(&id).bind(&u.tenant_id), &st.db).await? } else { vec![] };
    let jobs = all(crate::db::query(
        "SELECT id, job_number, job_type, description, status, technician, opened_at, completed_at, mileage_at_service, work_summary, parts_replaced,
                recommendations, employee_visible, (parts_total + labour_total)/100.0::float8 AS cost, invoice_status
         FROM garage_jobs WHERE vehicle_id = ? AND tenant_id = ? ORDER BY opened_at DESC"
    ).bind(&id).bind(&u.tenant_id), &st.db).await?;
    let documents = if fleet { all(crate::db::query(
        "SELECT d.id, d.doc_type, d.title, d.mime, d.size, d.expires_on, d.employee_visible, d.created_at, u.name AS uploaded_by_name
         FROM vehicle_documents d LEFT JOIN users u ON u.id = d.uploaded_by WHERE d.vehicle_id = ? AND d.tenant_id = ? AND d.issue_id IS NULL ORDER BY d.created_at DESC"
    ).bind(&id).bind(&u.tenant_id), &st.db).await? } else { vec![] };
    let readings = if fleet { all(crate::db::query(
        "SELECT m.id, m.reading, m.previous, m.recorded_on, m.note, m.status, m.flag_reason, m.created_at, u.name AS driver
         FROM vehicle_mileage_logs m JOIN users u ON u.id = m.user_id WHERE m.vehicle_id = ? AND m.tenant_id = ? ORDER BY m.recorded_on DESC, m.created_at DESC LIMIT 60"
    ).bind(&id).bind(&u.tenant_id), &st.db).await? } else { vec![] };
    let issues = if fleet { all(crate::db::query(
        "SELECT i.id, i.reference, i.category, i.severity, i.title, i.status, i.safety_risk, i.created_at, u.name AS reporter
         FROM vehicle_issues i JOIN users u ON u.id = i.user_id WHERE i.vehicle_id = ? AND i.tenant_id = ? ORDER BY i.created_at DESC"
    ).bind(&id).bind(&u.tenant_id), &st.db).await? } else { vec![] };
    Ok(Json(json!({
        "vehicle": v, "drivers": drivers, "jobs": jobs, "documents": documents, "readings": readings, "issues": issues,
        "options": {"doc_types": DOC_TYPES, "statuses": ISSUE_STATUSES},
    })))
}

/// People who can be given a vehicle (active, not Garage accounts).
async fn drivers_pick(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "edit")?;
    let items = all(crate::db::query(
        "SELECT u.id, u.name, u.email, u.avatar, d.name AS department FROM users u LEFT JOIN departments d ON d.id = u.department_id
         WHERE u.tenant_id = ? AND u.status = 'active' AND u.role != 'garage' ORDER BY u.name"
    ).bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({"items": items})))
}

#[derive(Deserialize)]
struct VehicleEdit {
    make: Option<String>, model: Option<String>, year: Option<i64>, vtype: Option<String>, department: Option<String>,
    colour: Option<String>, vin: Option<String>, fuel_type: Option<String>, engine: Option<String>, status: Option<String>,
    mileage: Option<i64>, next_service: Option<String>,
    service_interval_km: Option<i64>, service_interval_months: Option<i64>, last_service_date: Option<String>, last_service_km: Option<i64>,
    insurance_expiry: Option<String>, licence_expiry: Option<String>, inspection_expiry: Option<String>, fleet_contact: Option<String>,
    show_history: Option<bool>, show_documents: Option<bool>, show_costs: Option<bool>,
    /// For the value estimate (Vehicle monitoring).
    purchase_price: Option<f64>, purchase_date: Option<String>,
}

fn opt(s: &Option<String>) -> Option<String> {
    s.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(String::from)
}

fn opt_date(s: &Option<String>, field: &str) -> AppResult<Option<String>> {
    match opt(s) {
        None => Ok(None),
        Some(d) => day(&d).map(|d| Some(d.to_string())).ok_or_else(|| bad(format!("{field}: enter a valid date."))),
    }
}

async fn update_vehicle(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<VehicleEdit>) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "edit")?;
    let cur = one(crate::db::query("SELECT registration, mileage FROM vehicles WHERE id = ? AND tenant_id = ?").bind(&id).bind(&u.tenant_id), &st.db).await?.ok_or(AppError::NotFound)?;
    if b.mileage.is_some_and(|m| !(0..=2_000_000).contains(&m)) { return Err(bad("Enter the mileage in kilometres.")); }
    if b.service_interval_km.is_some_and(|m| !(0..=200_000).contains(&m)) { return Err(bad("Service interval (km) looks wrong.")); }
    if b.service_interval_months.is_some_and(|m| !(0..=60).contains(&m)) { return Err(bad("Service interval (months) looks wrong.")); }
    if b.purchase_price.is_some_and(|p| !(0.0..=10_000_000.0).contains(&p)) { return Err(bad("The purchase price looks wrong.")); }
    if let Some(s) = opt(&b.status) {
        if !["Active", "In garage", "Off road", "Retired"].contains(&s.as_str()) { return Err(bad("Unknown vehicle status.")); }
    }
    crate::db::query(
        "UPDATE vehicles SET make = COALESCE(?, make), model = COALESCE(?, model), year = ?, vtype = COALESCE(?, vtype), department = ?,
           colour = ?, vin = ?, fuel_type = ?, engine = ?, status = COALESCE(?, status), mileage = COALESCE(?, mileage), next_service = ?,
           service_interval_km = ?, service_interval_months = ?, last_service_date = ?, last_service_km = ?,
           insurance_expiry = ?, licence_expiry = ?, inspection_expiry = ?, fleet_contact = ?,
           show_history = COALESCE(?, show_history), show_documents = COALESCE(?, show_documents), show_costs = COALESCE(?, show_costs),
           purchase_price = ?, purchase_date = ?
         WHERE id = ? AND tenant_id = ?")
        .bind(opt(&b.make)).bind(opt(&b.model)).bind(b.year).bind(opt(&b.vtype)).bind(opt(&b.department))
        .bind(opt(&b.colour)).bind(opt(&b.vin).map(|s| s.to_uppercase())).bind(opt(&b.fuel_type)).bind(opt(&b.engine)).bind(opt(&b.status)).bind(b.mileage)
        .bind(opt_date(&b.next_service, "Next service")?)
        .bind(b.service_interval_km.filter(|v| *v > 0)).bind(b.service_interval_months.filter(|v| *v > 0))
        .bind(opt_date(&b.last_service_date, "Last service")?).bind(b.last_service_km)
        .bind(opt_date(&b.insurance_expiry, "Insurance expiry")?).bind(opt_date(&b.licence_expiry, "Licence expiry")?).bind(opt_date(&b.inspection_expiry, "Inspection expiry")?)
        .bind(opt(&b.fleet_contact))
        .bind(b.show_history.map(|v| v as i64)).bind(b.show_documents.map(|v| v as i64)).bind(b.show_costs.map(|v| v as i64))
        .bind(b.purchase_price.filter(|p| *p > 0.0).map(to_cents)).bind(opt_date(&b.purchase_date, "Purchase date")?)
        .bind(&id).bind(&u.tenant_id)
        .execute(&st.db).await?;
    let reg = cur["registration"].as_str().unwrap_or_default();
    let changed_km = b.mileage.filter(|m| Some(*m) != cur["mileage"].as_i64()).map(|m| format!("mileage set to {m} km"));
    u.audit(&st, "vehicle.updated", Some(reg), changed_km.as_deref()).await;
    Ok(Json(json!({"ok": true})))
}

#[derive(Deserialize)]
struct AssignBody { user_id: Option<String>, note: Option<String> }

async fn assign_driver(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<AssignBody>) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "edit")?;
    let who = req_str(&b.user_id, "Driver")?;
    let reg: String = crate::db::query_scalar("SELECT registration FROM vehicles WHERE id = ? AND tenant_id = ?").bind(&id).bind(&u.tenant_id)
        .fetch_optional(&st.db).await?.ok_or(AppError::NotFound)?;
    let person: Option<(String, String)> = crate::db::query_as("SELECT name, role FROM users WHERE id = ? AND tenant_id = ? AND status = 'active'")
        .bind(&who).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let (name, role) = person.ok_or_else(|| bad("Choose an active person in your company."))?;
    if role == "garage" { return Err(bad("Garage accounts can't be assigned vehicles.")); }
    let open: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM vehicle_assignments WHERE vehicle_id = ? AND user_id = ? AND ended_at IS NULL")
        .bind(&id).bind(&who).fetch_one(&st.db).await?;
    if open > 0 { return Err(bad(format!("{name} already drives {reg}."))); }
    crate::db::query("INSERT INTO vehicle_assignments (id, tenant_id, vehicle_id, user_id, assigned_by, assigned_at, note) VALUES (?,?,?,?,?,?,?)")
        .bind(new_id()).bind(&u.tenant_id).bind(&id).bind(&who).bind(&u.id).bind(now()).bind(opt(&b.note)).execute(&st.db).await?;
    crate::routes::admin::bump_perm_version(&st, &u.tenant_id).await?;
    notify::send(&st, &u.tenant_id, &[who.clone()], &Note {
        kind: "vehicle.assigned", title: format!("Vehicle assigned: {reg}"),
        body: "You can now see it under My Vehicle: service status, documents, report issues and submit mileage.".into(),
        link: Some(format!("/my-vehicle?v={id}")), dedupe: None,
    }).await;
    u.audit(&st, "vehicle.assigned", Some(&reg), Some(&name)).await;
    Ok(Json(json!({"ok": true})))
}

async fn unassign_driver(State(st): State<AppState>, u: AuthUser, Path((id, who)): Path<(String, String)>) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "edit")?;
    let reg: String = crate::db::query_scalar("SELECT registration FROM vehicles WHERE id = ? AND tenant_id = ?").bind(&id).bind(&u.tenant_id)
        .fetch_optional(&st.db).await?.ok_or(AppError::NotFound)?;
    let r = crate::db::query("UPDATE vehicle_assignments SET ended_at = ?, ended_by = ? WHERE vehicle_id = ? AND user_id = ? AND tenant_id = ? AND ended_at IS NULL")
        .bind(now()).bind(&u.id).bind(&id).bind(&who).bind(&u.tenant_id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(AppError::NotFound); }
    crate::routes::admin::bump_perm_version(&st, &u.tenant_id).await?;
    notify::send(&st, &u.tenant_id, &[who.clone()], &Note {
        kind: "vehicle.unassigned", title: format!("Vehicle returned: {reg}"), body: "This vehicle is no longer assigned to you.".into(), link: Some("/my-vehicle".into()), dedupe: None,
    }).await;
    let name: Option<String> = crate::db::query_scalar("SELECT name FROM users WHERE id = ?").bind(&who).fetch_optional(&st.db).await?;
    u.audit(&st, "vehicle.unassigned", Some(&reg), name.as_deref()).await;
    Ok(Json(json!({"ok": true})))
}

async fn upload_document(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, mut mp: Multipart) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "edit")?;
    let reg: String = crate::db::query_scalar("SELECT registration FROM vehicles WHERE id = ? AND tenant_id = ?").bind(&id).bind(&u.tenant_id)
        .fetch_optional(&st.db).await?.ok_or(AppError::NotFound)?;
    let (mut doc_type, mut title, mut expires, mut visible, mut file): (Option<String>, Option<String>, Option<String>, bool, Option<(String, Vec<u8>)>) = (None, None, None, true, None);
    while let Some(field) = mp.next_field().await.map_err(|_| bad("Upload failed."))? {
        match field.name().unwrap_or_default() {
            "file" => {
                let name = field.file_name().unwrap_or("document").to_string();
                let data = field.bytes().await.map_err(|_| bad("Upload failed or file too large (max 10 MB)."))?;
                file = Some((name, data.to_vec()));
            }
            "doc_type" => doc_type = field.text().await.ok(),
            "title" => title = field.text().await.ok(),
            "expires_on" => expires = field.text().await.ok(),
            "employee_visible" => visible = field.text().await.map(|t| t == "true" || t == "1").unwrap_or(true),
            _ => {}
        }
    }
    let dt = req_str(&doc_type, "Document type")?;
    if !DOC_TYPES.contains(&dt.as_str()) { return Err(bad("Choose a document type.")); }
    let (name, data) = file.ok_or_else(|| bad("Choose a file."))?;
    let title = opt(&title).unwrap_or_else(|| name.clone());
    let expires = opt_date(&expires, "Expiry date")?;
    let (key, mime) = store_file(&st, &u.tenant_id, &data, false, &name).await?;
    let did = new_id();
    crate::db::query("INSERT INTO vehicle_documents (id, tenant_id, vehicle_id, doc_type, title, file_key, mime, size, expires_on, employee_visible, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(&did).bind(&u.tenant_id).bind(&id).bind(&dt).bind(&title).bind(&key).bind(mime).bind(data.len() as i64).bind(&expires).bind(visible as i64).bind(&u.id).bind(now())
        .execute(&st.db).await?;
    // The vehicle's own expiry date follows the newest document of that type.
    let col = match dt.as_str() { "Insurance" => Some("insurance_expiry"), "Licence" => Some("licence_expiry"), "Inspection" => Some("inspection_expiry"), _ => None };
    if let (Some(col), Some(e)) = (col, &expires) {
        crate::db::query(&format!("UPDATE vehicles SET {col} = ? WHERE id = ?")).bind(e).bind(&id).execute(&st.db).await?;
    }
    u.audit(&st, "vehicle.document_added", Some(&reg), Some(&format!("{dt}: {title}"))).await;
    Ok(Json(json!({"id": did})))
}

async fn delete_document(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "edit")?;
    let row: Option<(String, String, String)> = crate::db::query_as(
        "SELECT d.file_key, d.title, v.registration FROM vehicle_documents d JOIN vehicles v ON v.id = d.vehicle_id WHERE d.id = ? AND d.tenant_id = ? AND d.issue_id IS NULL")
        .bind(&id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let (key, title, reg) = row.ok_or(AppError::NotFound)?;
    crate::db::query("DELETE FROM vehicle_documents WHERE id = ?").bind(&id).execute(&st.db).await?;
    let _ = tokio::fs::remove_file(st.cfg.data_dir.join(key)).await;
    u.audit(&st, "vehicle.document_removed", Some(&reg), Some(&title)).await;
    Ok(Json(json!({"ok": true})))
}

#[derive(Deserialize)]
struct DocVisible { employee_visible: bool }

async fn document_visibility(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<DocVisible>) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "edit")?;
    let r = crate::db::query("UPDATE vehicle_documents SET employee_visible = ? WHERE id = ? AND tenant_id = ? AND issue_id IS NULL")
        .bind(b.employee_visible as i64).bind(&id).bind(&u.tenant_id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(AppError::NotFound); }
    Ok(Json(json!({"ok": true})))
}

async fn job_visibility(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<DocVisible>) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "edit")?;
    let r = crate::db::query("UPDATE garage_jobs SET employee_visible = ? WHERE id = ? AND tenant_id = ?")
        .bind(b.employee_visible as i64).bind(&id).bind(&u.tenant_id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(AppError::NotFound); }
    Ok(Json(json!({"ok": true})))
}

#[derive(Deserialize)]
struct IssueQ { status: Option<String> }

async fn fleet_issues(State(st): State<AppState>, u: AuthUser, Query(q): Query<IssueQ>) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "view")?;
    let open = q.status.as_deref() == Some("open");
    let items = all(crate::db::query(
        "SELECT i.id, i.reference, i.category, i.severity, i.title, i.status, i.safety_risk, i.drivable, i.created_at, i.updated_at,
                v.registration, v.make || ' ' || v.model AS vehicle, u.name AS reporter, u.avatar AS reporter_avatar,
                (SELECT COUNT(*) FROM vehicle_documents d WHERE d.issue_id = i.id) AS photos
         FROM vehicle_issues i JOIN vehicles v ON v.id = i.vehicle_id JOIN users u ON u.id = i.user_id
         WHERE i.tenant_id = ? AND (? = 0 OR i.status NOT IN ('Resolved','Closed','Rejected'))
         ORDER BY i.status IN ('Resolved','Closed','Rejected'), i.safety_risk DESC, i.created_at DESC"
    ).bind(&u.tenant_id).bind(open as i64), &st.db).await?;
    Ok(Json(json!({"items": items, "statuses": ISSUE_STATUSES})))
}

async fn fleet_issue(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "view")?;
    Ok(Json(issue_detail(&st, &u.tenant_id, &id, true).await?))
}

#[derive(Deserialize)]
struct IssueUpdate { status: Option<String>, message: Option<String>, internal: Option<bool>, create_job: Option<bool>, job_type: Option<String> }

async fn update_issue(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<IssueUpdate>) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "edit")?;
    let row: Option<(String, String, String, String, String, String, Option<String>)> = crate::db::query_as(
        "SELECT i.status, i.reference, i.user_id, i.vehicle_id, i.title, i.description, i.garage_job_id FROM vehicle_issues i WHERE i.id = ? AND i.tenant_id = ?")
        .bind(&id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let (old, reference, reporter, vehicle, title, description, job) = row.ok_or(AppError::NotFound)?;
    let status = opt(&b.status).filter(|s| *s != old);
    if let Some(s) = &status {
        if !ISSUE_STATUSES.contains(&s.as_str()) { return Err(bad("Unknown status.")); }
    }
    let msg = opt(&b.message);
    let internal = b.internal.unwrap_or(false);
    let want_job = b.create_job.unwrap_or(false) && job.is_none();
    if status.is_none() && msg.is_none() && !want_job { return Err(bad("Change the status or write a message.")); }
    if internal && status.is_some() { return Err(bad("Status changes are always shown to the driver. Send the internal note separately.")); }
    let mut job_number = None;
    if want_job {
        let jt = opt(&b.job_type).unwrap_or_else(|| "Repair".into());
        if !["Service", "Repair", "Inspection", "Accident"].contains(&jt.as_str()) { return Err(bad("Choose a job type.")); }
        let jid = new_id();
        let num = crate::routes::garage::next_job_number(&st, &u.tenant_id).await?;
        crate::db::query("INSERT INTO garage_jobs (id, tenant_id, job_number, vehicle_id, job_type, description, status, opened_at) VALUES (?,?,?,?,?,?, 'Open', ?)")
            .bind(&jid).bind(&u.tenant_id).bind(&num).bind(&vehicle).bind(&jt).bind(format!("{reference}: {title} — {description}")).bind(now())
            .execute(&st.db).await?;
        crate::db::query("UPDATE vehicle_issues SET garage_job_id = ? WHERE id = ?").bind(&jid).bind(&id).execute(&st.db).await?;
        u.audit(&st, "job.created", Some(&num), Some(&format!("from {reference}"))).await;
        crate::routes::garage::notify_garage(&st, &u.tenant_id, &jid, "garage.job", format!("New job {num}: {jt}"), format!("{reference}: {title}"), "/garage/jobs").await;
        job_number = Some(num);
    }
    let note = match (&msg, &job_number) {
        (Some(m), Some(n)) => Some(format!("{m}\n\nGarage job {n} opened.")),
        (None, Some(n)) => Some(format!("Garage job {n} opened.")),
        (m, None) => m.clone(),
    };
    crate::db::query("INSERT INTO vehicle_issue_updates (id, tenant_id, issue_id, author_id, author_name, status, message, internal, created_at) VALUES (?,?,?,?,?,?,?,?,?)")
        .bind(new_id()).bind(&u.tenant_id).bind(&id).bind(&u.id).bind(&u.name).bind(&status).bind(&note).bind(internal as i64).bind(now())
        .execute(&st.db).await?;
    crate::db::query("UPDATE vehicle_issues SET status = COALESCE(?, status), updated_at = ? WHERE id = ?").bind(&status).bind(now()).bind(&id).execute(&st.db).await?;
    if !internal {
        notify::send(&st, &u.tenant_id, &[reporter], &Note {
            kind: "vehicle.issue_update",
            title: match &status { Some(s) => format!("{reference} is now {s}"), None => format!("Reply on {reference}") },
            body: note.clone().unwrap_or_default().chars().take(160).collect(),
            link: Some(format!("/my-vehicle/issues/{id}")), dedupe: None,
        }).await;
    }
    u.audit(&st, "vehicle.issue_updated", Some(&reference), Some(&format!("{}{}", status.as_deref().unwrap_or("message"), if internal { " (internal)" } else { "" }))).await;
    Ok(Json(json!({"ok": true, "job_number": job_number})))
}

#[derive(Deserialize)]
struct MileageQ { status: Option<String> }

async fn fleet_mileage(State(st): State<AppState>, u: AuthUser, Query(q): Query<MileageQ>) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "view")?;
    let status = match q.status.as_deref() { Some("flagged") => "Flagged", Some("accepted") => "Accepted", Some("rejected") => "Rejected", _ => "%" };
    let items = all(crate::db::query(
        "SELECT m.id, m.reading, m.previous, m.reading - COALESCE(m.previous, m.reading) AS increase, m.recorded_on, m.note, m.status, m.flag_reason, m.created_at,
                m.reviewed_at, v.registration, v.make || ' ' || v.model AS vehicle, u.name AS driver, r.name AS reviewer
         FROM vehicle_mileage_logs m JOIN vehicles v ON v.id = m.vehicle_id JOIN users u ON u.id = m.user_id LEFT JOIN users r ON r.id = m.reviewed_by
         WHERE m.tenant_id = ? AND m.status ILIKE ? ORDER BY m.status != 'Flagged', m.created_at DESC LIMIT 500"
    ).bind(&u.tenant_id).bind(status), &st.db).await?;
    Ok(Json(json!({"items": items})))
}

#[derive(Deserialize)]
struct Review { accept: bool, note: Option<String> }

async fn review_mileage(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<Review>) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "edit")?;
    let row: Option<(String, String, i64, String)> = crate::db::query_as(
        "SELECT m.vehicle_id, m.user_id, m.reading, v.registration FROM vehicle_mileage_logs m JOIN vehicles v ON v.id = m.vehicle_id
         WHERE m.id = ? AND m.tenant_id = ? AND m.status = 'Flagged'")
        .bind(&id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let (vehicle, driver, reading, reg) = row.ok_or_else(|| bad("This reading was already reviewed."))?;
    let status = if b.accept { "Accepted" } else { "Rejected" };
    crate::db::query("UPDATE vehicle_mileage_logs SET status = ?, reviewed_by = ?, reviewed_at = ?, flag_reason = COALESCE(flag_reason, '') || CASE WHEN ? IS NULL THEN '' ELSE ' Review: ' || ? END WHERE id = ?")
        .bind(status).bind(&u.id).bind(now()).bind(opt(&b.note)).bind(opt(&b.note)).bind(&id).execute(&st.db).await?;
    if b.accept {
        crate::db::query("UPDATE vehicles SET mileage = GREATEST(COALESCE(mileage, 0), ?) WHERE id = ?").bind(reading).bind(&vehicle).execute(&st.db).await?;
    }
    notify::send(&st, &u.tenant_id, &[driver], &Note {
        kind: "vehicle.mileage_reviewed", title: format!("Mileage {} for {reg}", status.to_lowercase()),
        body: format!("Your reading of {reading} km was {}.{}", status.to_lowercase(), opt(&b.note).map(|n| format!(" {n}")).unwrap_or_default()),
        link: Some(format!("/my-vehicle?v={vehicle}")), dedupe: None,
    }).await;
    u.audit(&st, "vehicle.mileage_reviewed", Some(&reg), Some(&format!("{reading} km {status}"))).await;
    Ok(Json(json!({"ok": true})))
}

// ================================================================== reminders

/// Service-due and document-expiry reminders. Each reminder is sent once per person and due
/// point (notifications.dedupe_key), so running this often is harmless.
pub async fn send_reminders(db: &PgPool) -> usize {
    let mut sent = 0;
    let today = Utc::now().date_naive();
    let tenants: Vec<String> = crate::db::query_scalar("SELECT DISTINCT tenant_id FROM vehicle_assignments WHERE ended_at IS NULL").fetch_all(db).await.unwrap_or_default();
    for t in tenants {
        let fleet = notify::people_with(db, &t, "ops.fleet", "edit").await;
        let vehicles = all(crate::db::query(
            "SELECT v.*, (SELECT string_agg(a.user_id, ',') FROM vehicle_assignments a WHERE a.vehicle_id = v.id AND a.ended_at IS NULL) AS drivers
             FROM vehicles v WHERE v.tenant_id = ? AND EXISTS (SELECT 1 FROM vehicle_assignments a WHERE a.vehicle_id = v.id AND a.ended_at IS NULL)"
        ).bind(&t), db).await.unwrap_or_default();
        for v in vehicles {
            let id = v["id"].as_str().unwrap_or_default().to_string();
            let reg = v["registration"].as_str().unwrap_or_default().to_string();
            let drivers: Vec<String> = v["drivers"].as_str().unwrap_or_default().split(',').filter(|s| !s.is_empty()).map(String::from).collect();
            let s = service_of(db, &v).await;
            let status = s["status"].as_str().unwrap_or("Unknown");
            if matches!(status, "Due soon" | "Due" | "Overdue") {
                let point = format!("{}|{}", s["due_km"], s["due_date"]);
                let detail = match (s["km_left"].as_i64(), s["days_left"].as_i64()) {
                    (Some(k), _) if k < 0 => format!("{} km past the service mileage.", -k),
                    (_, Some(d)) if d < 0 => format!("{} day(s) past the service date.", -d),
                    (Some(k), Some(d)) => format!("{k} km or {d} day(s) left, whichever comes first."),
                    (Some(k), None) => format!("{k} km left."),
                    (None, Some(d)) => format!("{d} day(s) left."),
                    _ => String::new(),
                };
                sent += notify::send_db(db, &t, &drivers, &Note {
                    kind: "vehicle.service_due", title: format!("Service {}: {reg}", status.to_lowercase()), body: detail.clone(),
                    link: Some(format!("/my-vehicle?v={id}")), dedupe: Some(format!("svc:{id}:{status}:{point}")),
                }).await;
                if status == "Overdue" {
                    sent += notify::send_db(db, &t, &fleet, &Note {
                        kind: "vehicle.service_due", title: format!("Service overdue: {reg}"), body: detail,
                        link: Some(format!("/fleet/vehicles/{id}")), dedupe: Some(format!("svc:{id}:{status}:{point}")),
                    }).await;
                }
            }
            for (label, col) in [("Insurance", "insurance_expiry"), ("Vehicle licence", "licence_expiry"), ("Inspection", "inspection_expiry")] {
                let d = v[col].as_str();
                let Some(state) = expiry_status(today, d).filter(|s| *s != "Valid") else { continue };
                let mut to = drivers.clone();
                to.extend(fleet.iter().cloned());
                to.sort();
                to.dedup();
                sent += notify::send_db(db, &t, &to, &Note {
                    kind: "vehicle.document_expiry",
                    title: format!("{label} {}: {reg}", if state == "Expired" { "expired" } else { "expires soon" }),
                    body: format!("{label} {} {}.", if state == "Expired" { "expired on" } else { "expires on" }, d.and_then(day).map(|x| x.format("%-d %b %Y").to_string()).unwrap_or_default()),
                    link: Some(format!("/my-vehicle?v={id}")), dedupe: Some(format!("doc:{id}:{col}:{}:{state}", d.unwrap_or_default())),
                }).await;
            }
        }
    }
    sent
}

/// Runs the reminders shortly after start-up and then every six hours.
pub fn spawn_reminders(db: PgPool) {
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(30)).await;
        loop {
            let n = send_reminders(&db).await;
            if n > 0 { tracing::info!("vehicle reminders sent: {n}"); }
            tokio::time::sleep(std::time::Duration::from_secs(6 * 3600)).await;
        }
    });
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/my-vehicle", get(my_vehicles))
        .route("/api/my-vehicle/issues", get(my_issues))
        .route("/api/my-vehicle/issues/{id}", get(my_issue))
        .route("/api/my-vehicle/issues/{id}/photos", post(add_issue_photos))
        .route("/api/my-vehicle/issues/{id}/comments", post(comment_issue))
        .route("/api/my-vehicle/{id}", get(my_vehicle))
        .route("/api/my-vehicle/{id}/mileage", post(submit_mileage))
        .route("/api/my-vehicle/{id}/collected", post(collected))
        .route("/api/my-vehicle/{id}/fuel", get(my_fuel).post(add_fuel))
        .route("/api/my-vehicle/{id}/fuel/read", post(super::fuel_read::read_photos))
        .route("/api/fleet/fuel", get(fleet_fuel))
        .route("/api/my-vehicle/{id}/issues", post(report_issue))
        .route("/api/vehicle-files/{id}", get(vehicle_file))
        .route("/api/fleet/drivers", get(drivers_pick))
        .route("/api/fleet/vehicles/{id}", get(fleet_vehicle).put(update_vehicle))
        .route("/api/fleet/vehicles/{id}/drivers", post(assign_driver))
        .route("/api/fleet/vehicles/{id}/drivers/{user}", delete(unassign_driver))
        .route("/api/fleet/vehicles/{id}/documents", post(upload_document))
        .route("/api/fleet/documents/{id}", delete(delete_document).put(document_visibility))
        .route("/api/fleet/jobs/{id}/visibility", put(job_visibility))
        .route("/api/fleet/issues", get(fleet_issues))
        .route("/api/fleet/issues/{id}", get(fleet_issue).post(update_issue))
        .route("/api/fleet/mileage", get(fleet_mileage))
        .route("/api/fleet/mileage/{id}", post(review_mileage))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate { day(s).unwrap() }

    fn input<'a>(mileage: i64, last_km: i64, last_date: &'a str, rate: Option<f64>) -> ServiceInput<'a> {
        ServiceInput { today: d("2026-06-01"), mileage: Some(mileage), interval_km: Some(10_000), interval_months: Some(6),
            last_date: Some(last_date), last_km: Some(last_km), next_service: None, km_per_day: rate }
    }

    #[test]
    fn service_due_by_whichever_comes_first() {
        // Plenty of km and time left.
        let s = service_status(&input(52_000, 50_000, "2026-04-01", None));
        assert_eq!(s["status"], "Up to date");
        assert_eq!(s["due_km"], 60_000);
        assert_eq!(s["due_date"], "2026-10-01");
        assert_eq!(s["basis"], "date");
        // Mileage nearly reached while the date is far away → due soon by mileage.
        let s = service_status(&input(59_300, 50_000, "2026-04-01", Some(50.0)));
        assert_eq!(s["status"], "Due soon");
        assert_eq!(s["basis"], "mileage");
        assert_eq!(s["next_due_estimated"], true);
        assert_eq!(s["mileage_estimate_date"], "2026-06-15");
        // Date passed, mileage fine → overdue by date.
        let s = service_status(&input(52_000, 50_000, "2025-11-01", None));
        assert_eq!(s["status"], "Overdue");
        assert_eq!(s["basis"], "date");
        // Mileage passed → overdue by mileage.
        let s = service_status(&input(60_400, 50_000, "2026-04-01", None));
        assert_eq!(s["status"], "Overdue");
        assert_eq!(s["basis"], "mileage");
        // Nothing known.
        let s = service_status(&ServiceInput { today: d("2026-06-01"), mileage: None, interval_km: None, interval_months: None, last_date: None, last_km: None, next_service: None, km_per_day: None });
        assert_eq!(s["status"], "Unknown");
        // A hand-set next service date wins over the interval.
        let mut i = input(52_000, 50_000, "2026-04-01", None);
        i.next_service = Some("2026-06-05");
        assert_eq!(service_status(&i)["status"], "Due");
    }

    #[test]
    fn readings_never_go_down_and_jumps_are_flagged() {
        assert!(check_reading(60_000, Some(61_000), 3).is_err());
        assert_eq!(check_reading(61_000, Some(61_000), 3), Ok(None));
        assert_eq!(check_reading(61_500, Some(61_000), 3), Ok(None));
        assert!(check_reading(64_000, Some(61_000), 2).unwrap().is_some()); // 1,500 km a day
        assert!(check_reading(90_000, Some(61_000), 200).unwrap().is_some()); // jump > 20,000
        assert_eq!(check_reading(500, None, 0), Ok(None));
        assert!(check_reading(-1, None, 0).is_err());
    }

    #[test]
    fn expiry_states() {
        let t = d("2026-06-01");
        assert_eq!(expiry_status(t, Some("2026-05-31")), Some("Expired"));
        assert_eq!(expiry_status(t, Some("2026-06-20")), Some("Expires soon"));
        assert_eq!(expiry_status(t, Some("2026-09-01")), Some("Valid"));
        assert_eq!(expiry_status(t, None), None);
    }
}
