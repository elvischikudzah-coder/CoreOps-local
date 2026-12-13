//! Record a service (Garage portal): the garage types the number plate. A vehicle already on
//! record shows its details and recent history, and the garage only adds the work done; a new
//! one is registered with its make and model first. Parts added or replaced are listed one by
//! one (they feed the predictions in Vehicle monitoring). Ticking "Ready for collection" tells
//! the driver on their phone (and the bell, and by email).

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    routing::{get, post},
};
use chrono::{NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{Value, json};

use super::{PLATE_SQL, garage_of, jobs::after_completed, next_job_number, own_job, plate_key, tidy_plate};
use crate::{
    auth::AuthUser,
    db::{all, one},
    error::{AppError, AppResult, bad},
    mail,
    notify::{self, Note},
    routes::operations::insights::{PARTS, classify},
    state::AppState,
    util::*,
};

const JOB_TYPES: &[&str] = &["Service", "Repair", "Inspection", "Accident"];
const ACTIONS: &[&str] = &["Replaced", "Added", "Repaired"];
const VTYPES: &[&str] = &["Car", "Pickup", "Truck", "Van", "Motorbike"];

/// Part categories and actions for the form.
async fn catalog(u: AuthUser) -> AppResult<Json<Value>> {
    u.require("gar.jobs", "view")?;
    Ok(Json(json!({
        "parts": PARTS.iter().map(|(c, ..)| *c).collect::<Vec<_>>(), "actions": ACTIONS, "job_types": JOB_TYPES, "vehicle_types": VTYPES,
    })))
}

#[derive(Deserialize)]
struct Lookup { plate: Option<String> }

/// Finds a vehicle by number plate (spaces and dashes don't matter).
async fn lookup(State(st): State<AppState>, u: AuthUser, Query(q): Query<Lookup>) -> AppResult<Json<Value>> {
    u.require("gar.jobs", "view")?;
    let plate = q.plate.as_deref().map(tidy_plate).unwrap_or_default();
    if plate_key(&plate).len() < 2 { return Err(bad("Enter the number plate.")); }
    let v = one(crate::db::query(&format!(
        "SELECT id, registration, make, model, year, vtype, colour, fuel_type, engine, vin, mileage, service_interval_km, last_service_km, last_service_date, status
         FROM vehicles WHERE tenant_id = ? AND {PLATE_SQL} = ?")).bind(&u.tenant_id).bind(plate_key(&plate)), &st.db).await?;
    let Some(mut v) = v else { return Ok(Json(json!({"found": false, "registration": plate}))) };
    let id = v["id"].as_str().unwrap_or_default().to_string();
    if let (Some(l), Some(i)) = (v["last_service_km"].as_i64(), v["service_interval_km"].as_i64()) { v["next_service_km"] = json!(l + i); }
    // Recent work on the vehicle (any garage): what was done and the parts fitted; no costs.
    let history = all(crate::db::query(
        "SELECT j.job_number, j.job_type, j.status, COALESCE(j.completed_at, j.opened_at) AS at, j.mileage_at_service, COALESCE(j.work_summary, j.description) AS work,
                j.recommendations, g.name AS garage,
                (SELECT string_agg(p.part, ', ') FROM garage_job_parts p WHERE p.job_id = j.id) AS parts
         FROM garage_jobs j LEFT JOIN garage_partners g ON g.id = j.garage_id WHERE j.vehicle_id = ? ORDER BY at DESC LIMIT 8").bind(&id), &st.db).await?;
    let max_km: Option<i64> = crate::db::query_scalar("SELECT MAX(mileage_at_service) FROM garage_jobs WHERE vehicle_id = ?").bind(&id).fetch_one(&st.db).await?;
    v["last_recorded_km"] = json!([v["mileage"].as_i64(), max_km].into_iter().flatten().max());
    Ok(Json(json!({"found": true, "vehicle": v, "history": history})))
}

#[derive(Deserialize)]
struct PartIn {
    part: Option<String>, category: Option<String>, action: Option<String>, part_number: Option<String>, quantity: Option<f64>, unit_cost: Option<f64>,
}

#[derive(Deserialize)]
struct ServiceIn {
    registration: Option<String>,
    // A new vehicle
    make: Option<String>, model: Option<String>, year: Option<i64>, vtype: Option<String>, colour: Option<String>, fuel_type: Option<String>,
    // The work
    job_type: Option<String>, serviced_on: Option<String>, mileage_at_service: Option<i64>, work_summary: Option<String>,
    parts: Option<Vec<PartIn>>, labour: Option<f64>, recommendations: Option<String>, technician: Option<String>,
    next_service_km: Option<i64>, ready_for_collection: Option<bool>,
}

fn txt(s: &Option<String>) -> Option<String> {
    s.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(String::from)
}

async fn record(State(st): State<AppState>, u: AuthUser, Json(b): Json<ServiceIn>) -> AppResult<Json<Value>> {
    u.require("gar.jobs", "create")?;
    let t = u.tenant_id.clone();
    let garage = garage_of(&st, &u).await?;
    let plate = tidy_plate(&req_str(&b.registration, "Number plate")?);
    if plate_key(&plate).len() < 2 || plate.len() > 16 { return Err(bad("Enter a valid number plate.")); }
    let jt = b.job_type.clone().unwrap_or_else(|| "Service".into());
    if !JOB_TYPES.contains(&jt.as_str()) { return Err(bad("Choose what kind of work this was.")); }
    let km = b.mileage_at_service.ok_or_else(|| bad("Enter the odometer reading (km)."))?;
    if !(0..=2_000_000).contains(&km) { return Err(bad("Enter the odometer reading in kilometres.")); }
    let work = txt(&b.work_summary).ok_or_else(|| bad("Describe the work done."))?;
    let today = Utc::now().date_naive();
    let on = match txt(&b.serviced_on) {
        None => today,
        Some(d) => NaiveDate::parse_from_str(&d, "%Y-%m-%d").map_err(|_| bad("Service date: enter a valid date."))?,
    };
    if on > today { return Err(bad("The service date can't be in the future.")); }
    if (today - on).num_days() > 365 { return Err(bad("The service date is more than a year ago.")); }
    let at = if on == today { now() } else { format!("{on}T12:00:00Z") };
    // Parts
    let mut lines = vec![];
    for p in b.parts.unwrap_or_default() {
        let Some(name) = txt(&p.part) else { continue };
        let action = p.action.clone().unwrap_or_else(|| "Replaced".into());
        if !ACTIONS.contains(&action.as_str()) { return Err(bad(format!("{name}: choose replaced, added or repaired."))); }
        let qty = p.quantity.unwrap_or(1.0);
        if !(0.0..=1000.0).contains(&qty) || qty == 0.0 { return Err(bad(format!("{name}: enter the quantity."))); }
        let cost = p.unit_cost.unwrap_or(0.0);
        if !(0.0..=1_000_000.0).contains(&cost) { return Err(bad(format!("{name}: the price looks wrong."))); }
        let cat = p.category.as_deref().and_then(|c| PARTS.iter().find(|(x, ..)| *x == c).map(|(x, ..)| *x)).unwrap_or_else(|| classify(&name));
        lines.push((name, cat, action, txt(&p.part_number), qty, to_cents(cost)));
    }
    if lines.len() > 60 { return Err(bad("List at most 60 parts.")); }
    let labour = b.labour.unwrap_or(0.0);
    if !(0.0..=1_000_000.0).contains(&labour) { return Err(bad("The labour amount looks wrong.")); }
    let parts_total: i64 = lines.iter().map(|l| (l.4 * l.5 as f64).round() as i64).sum();
    // An outside garage is paid for its work: the record carries the amount, which goes straight
    // to Finance → Payments. (The company's own workshop has nothing to invoice.)
    let invoiced = garage.is_some();
    if invoiced && parts_total + to_cents(labour) <= 0 { return Err(bad("Enter the amount: the parts' prices or the labour.")); }

    // The vehicle: found by plate, or registered now.
    let found: Option<(String, Option<i64>)> = crate::db::query_as(&format!("SELECT id, mileage FROM vehicles WHERE tenant_id = ? AND {PLATE_SQL} = ?"))
        .bind(&t).bind(plate_key(&plate)).fetch_optional(&st.db).await?;
    let mut tx = st.db.begin().await?;
    let (vid, created) = match found {
        Some((id, _)) => {
            let max_km: Option<i64> = crate::db::query_scalar("SELECT MAX(mileage_at_service) FROM garage_jobs WHERE vehicle_id = ? AND completed_at <= ?").bind(&id).bind(&at).fetch_one(&mut *tx).await?;
            if let Some(m) = max_km.filter(|m| km < *m) {
                return Err(bad(format!("The odometer reading is lower than at an earlier service ({} km). Check the reading.", thousands(m))));
            }
            (id, false)
        }
        None => {
            let make = txt(&b.make).ok_or_else(|| bad("New vehicle: enter the make (e.g. Toyota)."))?;
            let model = txt(&b.model).ok_or_else(|| bad("New vehicle: enter the model (e.g. Hilux)."))?;
            let vtype = b.vtype.clone().filter(|v| VTYPES.contains(&v.as_str())).unwrap_or_else(|| "Car".into());
            if b.year.is_some_and(|y| !(1950..=2100).contains(&y)) { return Err(bad("New vehicle: the year looks wrong.")); }
            let id = new_id();
            crate::db::query("INSERT INTO vehicles (id, tenant_id, registration, make, model, year, vtype, colour, fuel_type, mileage, service_interval_km, service_interval_months, created_at)
                         VALUES (?,?,?,?,?,?,?,?,?,?, 10000, 12, ?)")
                .bind(&id).bind(&t).bind(&plate).bind(&make).bind(&model).bind(b.year).bind(&vtype).bind(txt(&b.colour)).bind(txt(&b.fuel_type)).bind(km).bind(now())
                .execute(&mut *tx).await?;
            (id, true)
        }
    };
    let job = new_id();
    let num = next_job_number(&st, &t).await?;
    let parts_txt = lines.iter().map(|l| if l.2 == "Replaced" { l.0.clone() } else { format!("{} ({})", l.0, l.2.to_lowercase()) }).collect::<Vec<_>>().join(", ");
    let ready = b.ready_for_collection.unwrap_or(false);
    crate::db::query("INSERT INTO garage_jobs (id, tenant_id, job_number, vehicle_id, job_type, description, status, technician, parts_total, labour_total, invoice_status,
                 opened_at, completed_at, mileage_at_service, work_summary, parts_replaced, recommendations, garage_id, created_by, ready_for_collection, ready_at)
                 VALUES (?,?,?,?,?,?, 'Completed', ?,?,?,?, ?,?,?,?,?,?,?,?,?,?)")
        .bind(&job).bind(&t).bind(&num).bind(&vid).bind(&jt).bind(work.chars().take(200).collect::<String>())
        .bind(txt(&b.technician).unwrap_or_else(|| u.name.clone())).bind(parts_total).bind(to_cents(labour)).bind(if invoiced { "Submitted" } else { "Draft" })
        .bind(&at).bind(&at).bind(km).bind(&work).bind((!parts_txt.is_empty()).then_some(&parts_txt)).bind(txt(&b.recommendations))
        .bind(&garage).bind(&u.id).bind(ready as i64).bind(ready.then(now))
        .execute(&mut *tx).await?;
    for (name, cat, action, pn, qty, cost) in &lines {
        crate::db::query("INSERT INTO garage_job_parts (id, tenant_id, job_id, vehicle_id, part, category, action, part_number, quantity, unit_cost, mileage, fitted_on, created_at)
                     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
            .bind(new_id()).bind(&t).bind(&job).bind(&vid).bind(name).bind(cat).bind(action).bind(pn).bind(qty).bind(cost).bind(km).bind(on.to_string()).bind(now())
            .execute(&mut *tx).await?;
    }
    tx.commit().await?;
    if let Err(e) = after_completed(&st, &job, if jt == "Service" { b.next_service_km } else { None }).await {
        // Keep the record; the next-service mistake is reported so it can be corrected.
        crate::db::query("UPDATE garage_jobs SET next_service_km = NULL WHERE id = ?").bind(&job).execute(&st.db).await?;
        return Err(e);
    }
    let gname = garage_name(&st, garage.as_deref()).await;
    // The Fleet Managers hear about new vehicles and every service recorded.
    let fleet = notify::people_with(&st.db, &t, "ops.fleet", "edit").await;
    notify::send(&st, &t, &fleet, &Note {
        kind: "garage.service", title: if created { format!("New vehicle {plate} added by {gname}") } else { format!("{jt} recorded for {plate}") },
        body: format!("{gname} at {} km: {}", thousands(km), work.chars().take(140).collect::<String>()),
        link: Some(format!("/monitor/{vid}")), dedupe: None,
    }).await;
    if invoiced { super::jobs::send_to_finance(&st, &t, &job).await?; }
    let notified = if ready { notify_ready(&st, &t, &job).await } else { 0 };
    u.audit(&st, "garage.service_recorded", Some(&num), Some(&format!("{plate} · {jt} · {km} km{}", if created { " · new vehicle" } else { "" }))).await;
    Ok(Json(json!({"id": job, "job_number": num, "vehicle_id": vid, "created_vehicle": created, "notified": notified})))
}

async fn garage_name(st: &AppState, g: Option<&str>) -> String {
    match g {
        Some(g) => crate::db::query_scalar("SELECT name FROM garage_partners WHERE id = ?").bind(g).fetch_optional(&st.db).await.ok().flatten().unwrap_or_else(|| "The garage".into()),
        None => "The garage".into(),
    }
}

/// Tells the vehicle's drivers (or the Fleet Managers, if nobody drives it) that it can be
/// collected: notification (bell and phone) and email. Sent once per job.
pub(super) async fn notify_ready(st: &AppState, tenant: &str, job: &str) -> usize {
    let row: Option<(String, String, String, String, Option<String>, Option<String>, Option<String>)> = crate::db::query_as(
        "SELECT j.vehicle_id, v.registration, v.make || ' ' || v.model, j.job_type, g.name, g.address, g.phone
         FROM garage_jobs j JOIN vehicles v ON v.id = j.vehicle_id LEFT JOIN garage_partners g ON g.id = j.garage_id WHERE j.id = ?")
        .bind(job).fetch_optional(&st.db).await.ok().flatten();
    let Some((vid, reg, model, jt, gname, addr, phone)) = row else { return 0 };
    let gname = gname.unwrap_or_else(|| "The garage".into());
    let drivers: Vec<(String, String, String)> = crate::db::query_as(
        "SELECT u.id, u.email, u.name FROM vehicle_assignments a JOIN users u ON u.id = a.user_id WHERE a.vehicle_id = ? AND a.ended_at IS NULL AND u.status = 'active'")
        .bind(&vid).fetch_all(&st.db).await.unwrap_or_default();
    let where_ = [addr.map(|a| format!("Collect it at {a}.")), phone.map(|p| format!("Call {p} before you go."))].into_iter().flatten().collect::<Vec<_>>().join(" ");
    let body = format!("{gname} has finished the {} on your {model}. {where_}", jt.to_lowercase()).trim().to_string();
    if drivers.is_empty() {
        let fleet = notify::people_with(&st.db, tenant, "ops.fleet", "edit").await;
        return notify::send_db(&st.db, tenant, &fleet, &Note {
            kind: "vehicle.ready", title: format!("{reg} is ready for collection (no driver assigned)"), body,
            link: Some(format!("/fleet/vehicles/{vid}")), dedupe: Some(format!("ready:{job}")),
        }).await;
    }
    let ids: Vec<String> = drivers.iter().map(|d| d.0.clone()).collect();
    let sent = notify::send_db(&st.db, tenant, &ids, &Note {
        kind: "vehicle.ready", title: format!("Your vehicle {reg} is ready for collection"), body: body.clone(),
        link: Some(format!("/my-vehicle?v={vid}")), dedupe: Some(format!("ready:{job}")),
    }).await;
    if sent > 0 {
        let link = format!("{}/my-vehicle?v={vid}", st.cfg.app_url.trim_end_matches('/'));
        for (_, email, name) in &drivers {
            mail::send(st, email, &format!("{reg} is ready for collection"), &format!("Hello {name},\n\n{body}\n"), Some(&link)).await;
        }
    }
    sent
}

#[derive(Deserialize)]
struct ReadyIn { ready: Option<bool> }

/// "Ready for collection" on an existing job (Jobs page): ticking it tells the driver.
async fn set_ready(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<ReadyIn>) -> AppResult<Json<Value>> {
    u.require("gar.jobs", "edit")?;
    own_job(&st, &u, &id).await?;
    let ready = b.ready.unwrap_or(true);
    let was: i64 = crate::db::query_scalar("SELECT ready_for_collection FROM garage_jobs WHERE id = ?").bind(&id).fetch_one(&st.db).await?;
    crate::db::query("UPDATE garage_jobs SET ready_for_collection = ?, ready_at = CASE WHEN ? = 1 THEN COALESCE(ready_at, ?) ELSE NULL END WHERE id = ?")
        .bind(ready as i64).bind(ready as i64).bind(now()).bind(&id).execute(&st.db).await?;
    let notified = if ready && was == 0 { notify_ready(&st, &u.tenant_id, &id).await } else { 0 };
    u.audit(&st, if ready { "garage.ready_for_collection" } else { "garage.not_ready" }, Some(&id), None).await;
    Ok(Json(json!({"ok": true, "notified": notified})))
}

/// Vehicles a garage has worked on (company staff: every vehicle), with their last visit.
async fn my_vehicles(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("gar.vehicles", "view")?;
    let g = garage_of(&st, &u).await?;
    let items = all(crate::db::query(
        "SELECT v.id, v.registration, v.make, v.model, v.year, v.vtype, v.mileage, v.service_interval_km, v.last_service_km, v.last_service_date,
                v.last_service_km + v.service_interval_km AS next_service_km,
                (SELECT MAX(COALESCE(completed_at, opened_at)) FROM garage_jobs j WHERE j.vehicle_id = v.id AND (? IS NULL OR j.garage_id = ?)) AS last_visit,
                (SELECT COUNT(*) FROM garage_jobs j WHERE j.vehicle_id = v.id AND (? IS NULL OR j.garage_id = ?)) AS visits
         FROM vehicles v WHERE v.tenant_id = ?
           AND (? IS NULL OR EXISTS (SELECT 1 FROM garage_jobs j WHERE j.vehicle_id = v.id AND j.garage_id = ?))
         ORDER BY last_visit DESC")
        .bind(&g).bind(&g).bind(&g).bind(&g).bind(&u.tenant_id).bind(&g).bind(&g), &st.db).await?;
    Ok(Json(json!({"items": items})))
}

/// A vehicle's work history as the garage sees it (no costs from other garages).
async fn vehicle_history(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("gar.vehicles", "view")?;
    let v = one(crate::db::query("SELECT id, registration FROM vehicles WHERE id = ? AND tenant_id = ?").bind(&id).bind(&u.tenant_id), &st.db).await?.ok_or(AppError::NotFound)?;
    lookup(State(st), u, Query(Lookup { plate: v["registration"].as_str().map(String::from) })).await
}

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/garage/catalog", get(catalog))
        .route("/api/garage/lookup", get(lookup))
        .route("/api/garage/services", post(record))
        .route("/api/garage/jobs/{id}/ready", post(set_ready))
        .route("/api/garage/vehicles", get(my_vehicles))
        .route("/api/garage/vehicles/{id}", get(vehicle_history))
}
