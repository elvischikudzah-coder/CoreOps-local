//! Optional modules (enabled per company by the Super Admin) and the Garage portal.

/// My Vehicle (drivers) and the Fleet Manager tools behind it.
pub mod vehicles;
/// Kitchen module: Kitchen portal (dashboard, staff and roles, settings).
pub mod kitchen;
/// CoreOps' own MDM: managed phones, enrollment, lost-phone tracking.
pub mod devices;
/// Food orders (for yourself, colleagues in your department, guests).
pub mod orders;

use axum::{
    Json, Router,
    body::Body,
    extract::{Path, Query, State},
    http::header,
    response::Response,
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    auth::AuthUser,
    db::{all, one},
    error::{AppError, AppResult, bad},
    state::AppState,
    util::*,
};

// ================================================================== Compliance

/// Lite Branch template (DESIGN.md 11.4). 21 Yes/No/N/A items in categories.
pub const TEMPLATE: &[(&str, &[(&str, &str)])] = &[
    ("Signage", &[("directional_sign", "Directional sign"), ("roof_sign", "Roof sign available"), ("rate_board", "Rate board")]),
    ("Power", &[("electricity", "Electricity"), ("solar", "Solar system")]),
    ("Security", &[("cameras", "Cameras installed in safe room and teller area"), ("alarm", "Alarm powered and working"), ("panic", "Panic system alarm"), ("guard", "Security guard")]),
    ("Safe and cash handling", &[("safe_compartments", "Safe available with compartments"), ("safe_bolted", "Safe bolted"), ("safe_room", "Safe room secure"), ("cash_boxes", "Cash boxes"), ("note_detector", "Working note detector")]),
    ("Equipment and furniture", &[("devices", "Devices"), ("teller_chairs", "Teller chairs"), ("stationery", "Stationery")]),
    ("Compliance", &[("compliance_pack", "Compliance pack")]),
    ("Training", &[("aml", "AML training done"), ("cft", "CFT training done"), ("cpf", "CPF training done")]),
];

const PROVINCES: &[&str] = &["Harare", "Bulawayo", "Manicaland", "Mashonaland Central", "Mashonaland East", "Mashonaland West", "Masvingo", "Matabeleland North", "Matabeleland South", "Midlands"];
const LOC_TYPES: &[&str] = &["Branch", "Booth", "Lite Branch"];

async fn template(u: AuthUser) -> AppResult<Json<Value>> {
    u.require_any(&[("ops.map", "view"), ("ops.loc_add", "create"), ("ops.loc_edit", "edit"), ("ops.inspections", "view")])?;
    Ok(Json(json!({
        "categories": TEMPLATE.iter().map(|(c, items)| json!({"name": c, "items": items.iter().map(|(k, l)| json!({"key": k, "label": l})).collect::<Vec<_>>()})).collect::<Vec<_>>(),
        "provinces": PROVINCES, "types": LOC_TYPES,
    })))
}

/// Score = Yes / (Yes + No). N/A excluded.
fn score(answers: &serde_json::Map<String, Value>) -> AppResult<(Option<i64>, i64, i64, i64)> {
    let (mut y, mut n, mut na) = (0, 0, 0);
    for (_, items) in TEMPLATE {
        for (k, l) in *items {
            match answers.get(*k).and_then(|v| v.get("answer")).and_then(|v| v.as_str()) {
                Some("Yes") => y += 1,
                Some("No") => n += 1,
                Some("N/A") => na += 1,
                _ => return Err(bad(format!("Answer every checklist item. Missing: {l}."))),
            }
        }
    }
    let s = if y + n == 0 { None } else { Some(((y as f64 / (y + n) as f64) * 100.0).round() as i64) };
    Ok((s, y, n, na))
}

#[derive(Deserialize)]
struct LocQ { province: Option<String>, r#type: Option<String>, partner: Option<String>, manager: Option<String>, q: Option<String> }

async fn locations(State(st): State<AppState>, u: AuthUser, Query(q): Query<LocQ>) -> AppResult<Json<Value>> {
    u.require_any(&[("ops.map", "view"), ("ops.loc_edit", "edit"), ("ops.loc_edit", "manage")])?;
    let like = format!("%{}%", q.q.unwrap_or_default());
    let items = all(sqlx::query(
        "SELECT l.id, l.name, l.loc_type, l.province, l.partner_status, l.partner_name, l.lat, l.lng, l.position_method, l.gps_verified, l.score, l.updated_at, l.address,
           (SELECT GROUP_CONCAT(u.name, ', ') FROM location_managers lm JOIN users u ON u.id = lm.user_id WHERE lm.location_id = l.id) AS managers,
           (SELECT name FROM tellers WHERE location_id = l.id AND is_head = 1) AS head_teller,
           (SELECT COUNT(*) FROM tellers WHERE location_id = l.id) AS tellers,
           (SELECT MAX(created_at) FROM inspections WHERE location_id = l.id) AS last_inspection,
           EXISTS(SELECT 1 FROM location_managers WHERE location_id = l.id AND user_id = ?) AS is_manager
         FROM locations l WHERE l.tenant_id = ? AND (? IS NULL OR l.province = ?) AND (? IS NULL OR l.loc_type = ?)
           AND (? IS NULL OR l.partner_status = ?) AND (? IS NULL OR EXISTS(SELECT 1 FROM location_managers WHERE location_id = l.id AND user_id = ?))
           AND l.name LIKE ? ORDER BY l.name"
    ).bind(&u.id).bind(&u.tenant_id).bind(&q.province).bind(&q.province).bind(&q.r#type).bind(&q.r#type)
     .bind(&q.partner).bind(&q.partner).bind(&q.manager).bind(&q.manager).bind(&like), &st.db).await?;
    let mut trend = all(sqlx::query("SELECT substr(created_at,1,7) AS name, ROUND(AVG(score)) AS value FROM inspections WHERE tenant_id = ? GROUP BY 1 ORDER BY 1 DESC LIMIT 6").bind(&u.tenant_id), &st.db).await?;
    trend.reverse();
    let by_province = all(sqlx::query("SELECT province AS name, COUNT(*) AS value FROM locations WHERE tenant_id = ? GROUP BY 1 ORDER BY 2 DESC").bind(&u.tenant_id), &st.db).await?;
    let managers = all(sqlx::query("SELECT DISTINCT u.id, u.name FROM location_managers lm JOIN users u ON u.id = lm.user_id WHERE lm.tenant_id = ? ORDER BY u.name").bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({"items": items, "trend": trend, "by_province": by_province, "managers": managers, "provinces": PROVINCES, "types": LOC_TYPES})))
}

async fn location(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require_any(&[("ops.map", "view"), ("ops.loc_edit", "edit"), ("ops.loc_edit", "manage")])?;
    let l = one(sqlx::query("SELECT l.*, (SELECT name FROM users WHERE id = l.created_by) AS created_by_name FROM locations l WHERE l.id = ? AND l.tenant_id = ?").bind(&id).bind(&u.tenant_id), &st.db).await?.ok_or(AppError::NotFound)?;
    let managers = all(sqlx::query("SELECT u.id, u.name, lm.is_primary FROM location_managers lm JOIN users u ON u.id = lm.user_id WHERE lm.location_id = ? ORDER BY lm.is_primary DESC, u.name").bind(&id), &st.db).await?;
    let tellers = all(sqlx::query("SELECT id, name, is_head FROM tellers WHERE location_id = ? ORDER BY position").bind(&id), &st.db).await?;
    let inspections = all(sqlx::query("SELECT i.id, i.score, i.yes_count, i.no_count, i.na_count, i.answers, i.created_at, u.name AS submitted_by FROM inspections i JOIN users u ON u.id = i.submitted_by WHERE i.location_id = ? ORDER BY i.created_at DESC").bind(&id), &st.db).await?;
    let can_edit = u.perms.can("ops.loc_edit", "manage") || (u.perms.can("ops.loc_edit", "edit") && managers.iter().any(|m| m["id"].as_str() == Some(&u.id)));
    Ok(Json(json!({"location": l, "managers": managers, "tellers": tellers, "inspections": inspections, "can_edit": can_edit})))
}

async fn candidate_managers(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require_any(&[("ops.loc_add", "create"), ("ops.loc_edit", "edit"), ("ops.loc_edit", "manage")])?;
    // People who hold a location module through a group or a per-person allow.
    let items = all(sqlx::query(
        "SELECT DISTINCT u.id, u.name FROM users u
         WHERE u.tenant_id = ? AND u.status != 'suspended' AND (
           EXISTS(SELECT 1 FROM group_members gm JOIN group_permissions gp ON gp.group_id = gm.group_id
                  WHERE gm.user_id = u.id AND gp.feature IN ('ops.compliance','ops.map','ops.loc_add','ops.loc_edit'))
           OR EXISTS(SELECT 1 FROM user_overrides o WHERE o.user_id = u.id AND o.effect = 'allow'
                  AND o.feature IN ('ops.map','ops.loc_add','ops.loc_edit')))
         ORDER BY u.name"
    ).bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({"items": items})))
}

#[derive(Deserialize)]
struct Teller { name: String, is_head: Option<bool> }

#[derive(Deserialize)]
struct LocationBody {
    name: Option<String>,
    loc_type: Option<String>,
    province: Option<String>,
    partner_status: Option<String>,
    partner_name: Option<String>,
    lat: Option<f64>,
    lng: Option<f64>,
    position_method: Option<String>,
    manager_ids: Option<Vec<String>>,
    tellers: Option<Vec<Teller>>,
    answers: Option<serde_json::Map<String, Value>>,
}

async fn save_location(st: &AppState, u: &AuthUser, id: &str, b: &LocationBody, create: bool) -> AppResult<()> {
    let name = req_str(&b.name, "Name")?;
    let lt = req_str(&b.loc_type, "Type")?;
    if !LOC_TYPES.contains(&lt.as_str()) { return Err(bad("Choose Branch, Booth or Lite Branch.")); }
    let province = req_str(&b.province, "Province")?;
    if !PROVINCES.contains(&province.as_str()) { return Err(bad("Choose a province.")); }
    let partner = req_str(&b.partner_status, "Partner status")?;
    if partner != "Third-Party Partner" && partner != "Stand-alone" { return Err(bad("Choose a partner status.")); }
    if partner == "Third-Party Partner" && b.partner_name.as_deref().unwrap_or("").trim().is_empty() {
        return Err(bad("Enter the partner name."));
    }
    let (lat, lng) = (b.lat.ok_or_else(|| bad("Set the position."))?, b.lng.ok_or_else(|| bad("Set the position."))?);
    if !(-90.0..=90.0).contains(&lat) || !(-180.0..=180.0).contains(&lng) { return Err(bad("Coordinates are out of range.")); }
    let method = b.position_method.clone().unwrap_or_else(|| "Map pin".into());
    if !["Map pin", "Typed coordinates", "Device GPS", "Address lookup"].contains(&method.as_str()) { return Err(bad("Unknown position method.")); }
    let gps = (method == "Device GPS") as i64;
    let tellers = b.tellers.as_deref().unwrap_or(&[]);
    let tellers: Vec<(&str, bool)> = tellers.iter().map(|t| (t.name.trim(), t.is_head.unwrap_or(false))).filter(|(n, _)| !n.is_empty()).collect();
    if !tellers.is_empty() && tellers.iter().filter(|t| t.1).count() != 1 {
        return Err(bad("Choose one head teller."));
    }
    let mut managers = b.manager_ids.clone().unwrap_or_default();
    if create && !managers.contains(&u.id) { managers.insert(0, u.id.clone()); }
    if managers.is_empty() { return Err(bad("Assign at least one Provincial Manager.")); }

    let mut tx = st.db.begin().await?;
    if create {
        sqlx::query("INSERT INTO locations (id, tenant_id, name, loc_type, province, partner_status, partner_name, lat, lng, position_method, gps_verified, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
            .bind(id).bind(&u.tenant_id).bind(&name).bind(&lt).bind(&province).bind(&partner).bind(b.partner_name.as_deref().filter(|s| !s.is_empty()))
            .bind(lat).bind(lng).bind(&method).bind(gps).bind(&u.id).bind(now()).bind(now()).execute(&mut *tx).await?;
    } else {
        sqlx::query("UPDATE locations SET name=?, loc_type=?, province=?, partner_status=?, partner_name=?, lat=?, lng=?, position_method=?, gps_verified=?, updated_at=? WHERE id=? AND tenant_id=?")
            .bind(&name).bind(&lt).bind(&province).bind(&partner).bind(b.partner_name.as_deref().filter(|s| !s.is_empty()))
            .bind(lat).bind(lng).bind(&method).bind(gps).bind(now()).bind(id).bind(&u.tenant_id).execute(&mut *tx).await?;
    }
    sqlx::query("DELETE FROM location_managers WHERE location_id = ?").bind(id).execute(&mut *tx).await?;
    for (i, m) in managers.iter().enumerate() {
        let ok: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users WHERE id = ? AND tenant_id = ?").bind(m).bind(&u.tenant_id).fetch_one(&mut *tx).await?;
        if ok == 0 { return Err(bad("Unknown manager.")); }
        sqlx::query("INSERT INTO location_managers (location_id, user_id, tenant_id, is_primary) VALUES (?,?,?,?)").bind(id).bind(m).bind(&u.tenant_id).bind((i == 0) as i64).execute(&mut *tx).await?;
    }
    sqlx::query("DELETE FROM tellers WHERE location_id = ?").bind(id).execute(&mut *tx).await?;
    for (i, (n, h)) in tellers.iter().enumerate() {
        sqlx::query("INSERT INTO tellers (id, location_id, tenant_id, name, is_head, position) VALUES (?,?,?,?,?,?)")
            .bind(new_id()).bind(id).bind(&u.tenant_id).bind(*n).bind(*h as i64).bind(i as i64).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    Ok(())
}

async fn record_inspection(st: &AppState, u: &AuthUser, loc: &str, answers: &serde_json::Map<String, Value>) -> AppResult<Option<i64>> {
    let (s, y, n, na) = score(answers)?;
    sqlx::query("INSERT INTO inspections (id, tenant_id, location_id, submitted_by, score, yes_count, no_count, na_count, answers, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .bind(new_id()).bind(&u.tenant_id).bind(loc).bind(&u.id).bind(s).bind(y).bind(n).bind(na).bind(Value::Object(answers.clone()).to_string()).bind(now())
        .execute(&st.db).await?;
    sqlx::query("UPDATE locations SET score = ?, updated_at = ? WHERE id = ?").bind(s).bind(now()).bind(loc).execute(&st.db).await?;
    Ok(s)
}

async fn create_location(State(st): State<AppState>, u: AuthUser, Json(b): Json<LocationBody>) -> AppResult<Json<Value>> {
    u.require("ops.loc_add", "create")?;
    let answers = b.answers.clone().ok_or_else(|| bad("Complete the checklist."))?;
    score(&answers)?;
    let id = new_id();
    save_location(&st, &u, &id, &b, true).await?;
    let s = record_inspection(&st, &u, &id, &answers).await?;
    u.audit(&st, "location.created", b.name.as_deref(), None).await;
    Ok(Json(json!({"id": id, "score": s})))
}

// ------------------------------------------------------------------ bulk import
// Adds many locations at once (e.g. a company's published branch list). They are added WITHOUT an
// inspection: the score stays empty ("No inspection") until someone inspects them. Positions come
// from the address ("Address lookup", not GPS-verified). The importer is the Provincial Manager.
// A location with the same name within ~200 m of an existing one is skipped, so it can be re-run.

#[derive(Deserialize)]
struct ImportRow {
    name: Option<String>, loc_type: Option<String>, province: Option<String>, partner_status: Option<String>,
    partner_name: Option<String>, lat: Option<f64>, lng: Option<f64>, address: Option<String>,
}
#[derive(Deserialize)]
struct ImportBody { items: Vec<ImportRow> }

async fn import_locations(State(st): State<AppState>, u: AuthUser, Json(b): Json<ImportBody>) -> AppResult<Json<Value>> {
    u.require("ops.loc_add", "create")?;
    if b.items.is_empty() { return Err(bad("Nothing to import.")); }
    if b.items.len() > 2000 { return Err(bad("Import at most 2,000 locations at a time.")); }
    let (mut added, mut skipped) = (0, 0);
    let mut problems: Vec<String> = vec![];
    let mut tx = st.db.begin().await?;
    for (i, r) in b.items.iter().enumerate() {
        let row = i + 1;
        let name = r.name.as_deref().unwrap_or("").trim().to_string();
        let lt = r.loc_type.as_deref().unwrap_or("").trim().to_string();
        let province = r.province.as_deref().unwrap_or("").trim().to_string();
        let partner_name = r.partner_name.as_deref().map(str::trim).filter(|s| !s.is_empty());
        let partner = r.partner_status.clone().unwrap_or_else(|| if partner_name.is_some() { "Third-Party Partner".into() } else { "Stand-alone".into() });
        let problem = if name.is_empty() || name.len() > 120 { Some("name is missing or too long") }
            else if !LOC_TYPES.contains(&lt.as_str()) { Some("type must be Branch, Booth or Lite Branch") }
            else if !PROVINCES.contains(&province.as_str()) { Some("unknown province") }
            else if partner != "Stand-alone" && partner != "Third-Party Partner" { Some("unknown partner status") }
            else if partner == "Third-Party Partner" && partner_name.is_none() { Some("partner name missing") }
            else { match (r.lat, r.lng) {
                (Some(la), Some(ln)) if (-22.6..=-15.4).contains(&la) && (25.0..=33.2).contains(&ln) => None,
                _ => Some("position missing or outside Zimbabwe"),
            } };
        if let Some(p) = problem { if problems.len() < 50 { problems.push(format!("Row {row} ({name}): {p}")); } continue; }
        let (lat, lng) = (r.lat.unwrap(), r.lng.unwrap());
        let dup: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM locations WHERE tenant_id = ? AND lower(name) = lower(?) AND abs(lat - ?) < 0.002 AND abs(lng - ?) < 0.002")
            .bind(&u.tenant_id).bind(&name).bind(lat).bind(lng).fetch_one(&mut *tx).await?;
        if dup > 0 { skipped += 1; continue; }
        let id = new_id();
        let address = r.address.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(|s| s.chars().take(300).collect::<String>());
        sqlx::query("INSERT INTO locations (id, tenant_id, name, loc_type, province, partner_status, partner_name, lat, lng, position_method, gps_verified, created_by, created_at, updated_at, address) VALUES (?,?,?,?,?,?,?,?,?,?,0,?,?,?,?)")
            .bind(&id).bind(&u.tenant_id).bind(&name).bind(&lt).bind(&province).bind(&partner).bind(partner_name)
            .bind(lat).bind(lng).bind("Address lookup").bind(&u.id).bind(now()).bind(now()).bind(&address).execute(&mut *tx).await?;
        sqlx::query("INSERT INTO location_managers (location_id, user_id, tenant_id, is_primary) VALUES (?,?,?,1)").bind(&id).bind(&u.id).bind(&u.tenant_id).execute(&mut *tx).await?;
        added += 1;
    }
    tx.commit().await?;
    u.audit(&st, "location.imported", None, Some(&format!("{added} added, {skipped} already there, {} not added", b.items.len() - added - skipped))).await;
    Ok(Json(json!({"added": added, "skipped": skipped, "problems": problems, "rejected": b.items.len() - added - skipped})))
}

async fn can_edit_location(st: &AppState, u: &AuthUser, id: &str) -> AppResult<()> {
    let exists: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM locations WHERE id = ? AND tenant_id = ?").bind(id).bind(&u.tenant_id).fetch_one(&st.db).await?;
    if exists == 0 { return Err(AppError::NotFound); }
    if u.perms.can("ops.loc_edit", "manage") { return Ok(()); }
    u.require("ops.loc_edit", "edit")?;
    let m: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM location_managers WHERE location_id = ? AND user_id = ?").bind(id).bind(&u.id).fetch_one(&st.db).await?;
    if m == 0 { return Err(bad("Only the assigned Provincial Managers can edit this location.")); }
    Ok(())
}

async fn update_location(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<LocationBody>) -> AppResult<Json<Value>> {
    can_edit_location(&st, &u, &id).await?;
    save_location(&st, &u, &id, &b, false).await?;
    let s = match &b.answers { Some(a) => record_inspection(&st, &u, &id, a).await?, None => None };
    u.audit(&st, "location.updated", b.name.as_deref(), None).await;
    Ok(Json(json!({"ok": true, "score": s})))
}

async fn inspections(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("ops.inspections", "view")?;
    let items = all(sqlx::query("SELECT i.id, i.score, i.yes_count, i.no_count, i.na_count, i.created_at, l.name AS location, l.id AS location_id, l.loc_type, u.name AS submitted_by FROM inspections i JOIN locations l ON l.id = i.location_id JOIN users u ON u.id = i.submitted_by WHERE i.tenant_id = ? ORDER BY i.created_at DESC LIMIT 500").bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({"items": items})))
}

// ================================================================== Kitchen

#[derive(Deserialize)]
struct DateQ { date: Option<String>, month: Option<String>, from: Option<String>, to: Option<String> }

async fn kitchen_daily(State(st): State<AppState>, u: AuthUser, Query(q): Query<DateQ>) -> AppResult<Json<Value>> {
    u.require("ops.kitchen", "view")?;
    let date = q.date.unwrap_or_else(today);
    let items = all(sqlx::query(
        "SELECT u.id, u.name, u.employee_number, IFNULL(d.name,'') AS department, m.created_at AS marked_at, (SELECT name FROM users WHERE id = m.marked_by) AS marked_by, m.user_id IS NOT NULL AS ate
         FROM users u LEFT JOIN departments d ON d.id = u.department_id LEFT JOIN meal_entries m ON m.user_id = u.id AND m.meal_date = ? AND m.tenant_id = u.tenant_id
         WHERE u.tenant_id = ? AND u.role != 'garage' AND u.status != 'suspended' ORDER BY u.name"
    ).bind(&date).bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({"date": date, "items": items})))
}

#[derive(Deserialize)]
struct MarkBody { user_id: String, date: String, ate: bool }

async fn kitchen_mark(State(st): State<AppState>, u: AuthUser, Json(b): Json<MarkBody>) -> AppResult<Json<Value>> {
    u.require("ops.kitchen", "create")?;
    if chrono::NaiveDate::parse_from_str(&b.date, "%Y-%m-%d").is_err() { return Err(bad("Invalid date.")); }
    if b.date > today() { return Err(bad("You cannot mark future dates.")); }
    if b.date < today() { u.require("ops.kitchen", "manage")?; }
    let ok: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users WHERE id = ? AND tenant_id = ?").bind(&b.user_id).bind(&u.tenant_id).fetch_one(&st.db).await?;
    if ok == 0 { return Err(AppError::NotFound); }
    if b.ate {
        sqlx::query("INSERT OR IGNORE INTO meal_entries (tenant_id, user_id, meal_date, marked_by, created_at) VALUES (?,?,?,?,?)")
            .bind(&u.tenant_id).bind(&b.user_id).bind(&b.date).bind(&u.id).bind(now()).execute(&st.db).await?;
    } else {
        sqlx::query("DELETE FROM meal_entries WHERE tenant_id = ? AND user_id = ? AND meal_date = ?").bind(&u.tenant_id).bind(&b.user_id).bind(&b.date).execute(&st.db).await?;
    }
    if b.date < today() { u.audit(&st, "meal.past_date_changed", Some(&b.user_id), Some(&b.date)).await; }
    Ok(Json(json!({"ok": true})))
}

async fn month_grid(st: &AppState, tenant: &str, from: &str, to: &str) -> AppResult<(Vec<String>, Vec<(String, String, String, Vec<bool>)>)> {
    let f = chrono::NaiveDate::parse_from_str(from, "%Y-%m-%d").map_err(|_| bad("Invalid start date."))?;
    let t = chrono::NaiveDate::parse_from_str(to, "%Y-%m-%d").map_err(|_| bad("Invalid end date."))?;
    if t < f || (t - f).num_days() > 366 { return Err(bad("Choose a period of up to one year.")); }
    let days: Vec<String> = f.iter_days().take_while(|d| *d <= t).map(|d| d.format("%Y-%m-%d").to_string()).collect();
    let users: Vec<(String, String, Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT u.id, u.name, u.employee_number, d.name FROM users u LEFT JOIN departments d ON d.id = u.department_id WHERE u.tenant_id = ? AND u.role != 'garage' ORDER BY u.name",
    ).bind(tenant).fetch_all(&st.db).await?;
    let entries: Vec<(String, String)> = sqlx::query_as("SELECT user_id, meal_date FROM meal_entries WHERE tenant_id = ? AND meal_date BETWEEN ? AND ?")
        .bind(tenant).bind(from).bind(to).fetch_all(&st.db).await?;
    let set: std::collections::HashSet<(String, String)> = entries.into_iter().collect();
    let rows = users.into_iter().map(|(id, n, num, dept)| {
        let marks = days.iter().map(|d| set.contains(&(id.clone(), d.clone()))).collect();
        (n, num.unwrap_or_default(), dept.unwrap_or_default(), marks)
    }).collect();
    Ok((days, rows))
}

fn month_range(month: &str) -> AppResult<(String, String)> {
    let f = chrono::NaiveDate::parse_from_str(&format!("{month}-01"), "%Y-%m-%d").map_err(|_| bad("Invalid month."))?;
    let next = if f.format("%m").to_string() == "12" { chrono::NaiveDate::from_ymd_opt(f.format("%Y").to_string().parse::<i32>().unwrap() + 1, 1, 1) } else { f.checked_add_months(chrono::Months::new(1)) };
    let last = next.unwrap().pred_opt().unwrap();
    Ok((f.format("%Y-%m-%d").to_string(), last.format("%Y-%m-%d").to_string()))
}

async fn kitchen_summary(State(st): State<AppState>, u: AuthUser, Query(q): Query<DateQ>) -> AppResult<Json<Value>> {
    u.require("ops.kitchen", "view")?;
    let month = q.month.unwrap_or_else(|| today()[..7].to_string());
    let (from, to) = month_range(&month)?;
    let (days, rows) = month_grid(&st, &u.tenant_id, &from, &to).await?;
    let per_day: Vec<i64> = (0..days.len()).map(|i| rows.iter().filter(|r| r.3[i]).count() as i64).collect();
    let today_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM meal_entries WHERE tenant_id = ? AND meal_date = ?").bind(&u.tenant_id).bind(today()).fetch_one(&st.db).await?;
    let by_dept = all(sqlx::query("SELECT IFNULL(d.name,'Unassigned') AS name, COUNT(*) AS value FROM meal_entries m JOIN users u ON u.id = m.user_id LEFT JOIN departments d ON d.id = u.department_id WHERE m.tenant_id = ? AND m.meal_date BETWEEN ? AND ? GROUP BY 1").bind(&u.tenant_id).bind(&from).bind(&to), &st.db).await?;
    Ok(Json(json!({
        "month": month, "days": days, "per_day": per_day, "today": today_count, "by_department": by_dept,
        "rows": rows.into_iter().map(|(n, num, dept, m)| { let total = m.iter().filter(|x| **x).count(); json!({"name": n, "employee_number": num, "department": dept, "marks": m, "total": total}) }).collect::<Vec<_>>(),
    })))
}

async fn kitchen_export(State(st): State<AppState>, u: AuthUser, Query(q): Query<DateQ>) -> AppResult<Response> {
    u.require("ops.kitchen", "view")?;
    let (from, to) = match (q.from, q.to) {
        (Some(f), Some(t)) => (f, t),
        _ => month_range(&q.month.unwrap_or_else(|| today()[..7].to_string()))?,
    };
    let (days, rows) = month_grid(&st, &u.tenant_id, &from, &to).await?;
    let mut wb = rust_xlsxwriter::Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Meals").map_err(anyhow::Error::from)?;
    let bold = rust_xlsxwriter::Format::new().set_bold();
    let e = |r: Result<&mut rust_xlsxwriter::Worksheet, rust_xlsxwriter::XlsxError>| r.map(|_| ()).map_err(anyhow::Error::from);
    e(ws.write_with_format(0, 0, "Employee number", &bold))?;
    e(ws.write_with_format(0, 1, "Name", &bold))?;
    e(ws.write_with_format(0, 2, "Department", &bold))?;
    for (i, d) in days.iter().enumerate() { e(ws.write_with_format(0, (i + 3) as u16, d.as_str(), &bold))?; }
    let tc = (days.len() + 3) as u16;
    e(ws.write_with_format(0, tc, "Total", &bold))?;
    for (r, (n, num, dept, marks)) in rows.iter().enumerate() {
        let rr = (r + 1) as u32;
        e(ws.write(rr, 0, num.as_str()))?;
        e(ws.write(rr, 1, n.as_str()))?;
        e(ws.write(rr, 2, dept.as_str()))?;
        for (i, m) in marks.iter().enumerate() { if *m { e(ws.write(rr, (i + 3) as u16, 1))?; } }
        let fc = rust_xlsxwriter::utility::column_number_to_name(3);
        let lc = rust_xlsxwriter::utility::column_number_to_name(tc - 1);
        e(ws.write_formula(rr, tc, format!("=SUM({fc}{}:{lc}{})", rr + 1, rr + 1).as_str()))?;
    }
    let tr = (rows.len() + 1) as u32;
    e(ws.write_with_format(tr, 1, "Total per day", &bold))?;
    for i in 0..=days.len() {
        let col = (i + 3) as u16;
        let cn = rust_xlsxwriter::utility::column_number_to_name(col);
        e(ws.write_formula(tr, col, format!("=SUM({cn}2:{cn}{})", tr).as_str()))?;
    }
    ws.set_freeze_panes(1, 3).map_err(anyhow::Error::from)?;
    let buf = wb.save_to_buffer().map_err(anyhow::Error::from)?;
    u.audit(&st, "kitchen.exported", None, Some(&format!("{from}..{to}"))).await;
    Ok(Response::builder()
        .header(header::CONTENT_TYPE, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        .header(header::CONTENT_DISPOSITION, format!("attachment; filename=\"meals_{from}_{to}.xlsx\""))
        .body(Body::from(buf)).unwrap())
}

// ================================================================== Fleet

async fn vehicles(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require_any(&[("ops.fleet", "view"), ("gar.vehicles", "view"), ("gar.jobs", "view")])?;
    let rows = all(sqlx::query(
        "SELECT v.*, (SELECT MAX(completed_at) FROM garage_jobs WHERE vehicle_id = v.id) AS last_service,
           (SELECT COUNT(*) FROM garage_jobs WHERE vehicle_id = v.id AND status != 'Completed') AS open_jobs,
           (SELECT IFNULL(SUM(parts_total + labour_total),0)/100.0 FROM garage_jobs WHERE vehicle_id = v.id) AS service_cost,
           (SELECT GROUP_CONCAT(u.name, ', ') FROM vehicle_assignments a JOIN users u ON u.id = a.user_id WHERE a.vehicle_id = v.id AND a.ended_at IS NULL) AS drivers,
           (SELECT COUNT(*) FROM vehicle_issues i WHERE i.vehicle_id = v.id AND i.status NOT IN ('Resolved','Closed','Rejected')) AS open_issues
         FROM vehicles v WHERE v.tenant_id = ? ORDER BY v.registration"
    ).bind(&u.tenant_id), &st.db).await?;
    let today = chrono::Utc::now().date_naive();
    let mut items = Vec::with_capacity(rows.len());
    for mut v in rows {
        let s = vehicles::service_status(&vehicles::ServiceInput {
            today, mileage: v["mileage"].as_i64(), interval_km: v["service_interval_km"].as_i64(), interval_months: v["service_interval_months"].as_i64(),
            last_date: v["last_service_date"].as_str(), last_km: v["last_service_km"].as_i64(), next_service: v["next_service"].as_str(), km_per_day: None,
        });
        v["service_status"] = s["status"].clone();
        v["service_due"] = s["next_due"].clone();
        items.push(v);
    }
    Ok(Json(json!({"items": items})))
}

#[derive(Deserialize)]
struct VehicleBody { registration: Option<String>, make: Option<String>, model: Option<String>, year: Option<i64>, vtype: Option<String>, department: Option<String>, mileage: Option<i64>, next_service: Option<String> }

async fn create_vehicle(State(st): State<AppState>, u: AuthUser, Json(b): Json<VehicleBody>) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "create")?;
    let reg = req_str(&b.registration, "Registration")?.to_uppercase();
    let id = new_id();
    sqlx::query("INSERT INTO vehicles (id, tenant_id, registration, make, model, year, vtype, department, mileage, next_service, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .bind(&id).bind(&u.tenant_id).bind(&reg).bind(req_str(&b.make, "Make")?).bind(req_str(&b.model, "Model")?).bind(b.year)
        .bind(b.vtype.unwrap_or_else(|| "Car".into())).bind(b.department).bind(b.mileage).bind(b.next_service.filter(|s| !s.is_empty())).bind(now())
        .execute(&st.db).await?;
    u.audit(&st, "vehicle.created", Some(&reg), None).await;
    Ok(Json(json!({"id": id})))
}

// ================================================================== Garage jobs

#[derive(Deserialize)]
struct JobQ { status: Option<String> }

async fn jobs(State(st): State<AppState>, u: AuthUser, Query(q): Query<JobQ>) -> AppResult<Json<Value>> {
    u.require_any(&[("gar.jobs", "view"), ("ops.fleet", "view"), ("gar.invoices", "view")])?;
    let status = match q.status.as_deref() { Some("open") => "Open", Some("in-progress") => "In progress", Some("completed") => "Completed", Some("waiting") => "Waiting for parts", _ => "%" };
    let items = all(sqlx::query(
        "SELECT j.id, j.job_number, j.job_type, j.description, j.status, j.technician, j.parts_total/100.0 AS parts, j.labour_total/100.0 AS labour,
                (j.parts_total + j.labour_total)/100.0 AS total, j.invoice_status, j.opened_at, j.due_at, j.completed_at,
                j.mileage_at_service, j.work_summary, j.parts_replaced, j.recommendations,
                v.registration, v.make || ' ' || v.model AS vehicle, v.mileage
         FROM garage_jobs j JOIN vehicles v ON v.id = j.vehicle_id WHERE j.tenant_id = ? AND j.status LIKE ? ORDER BY j.opened_at DESC"
    ).bind(&u.tenant_id).bind(status), &st.db).await?;
    let by_status = all(sqlx::query("SELECT status AS name, COUNT(*) AS value FROM garage_jobs WHERE tenant_id = ? GROUP BY 1").bind(&u.tenant_id), &st.db).await?;
    let mut over_time = all(sqlx::query("SELECT substr(opened_at,1,7) AS name, COUNT(*) AS value FROM garage_jobs WHERE tenant_id = ? GROUP BY 1 ORDER BY 1 DESC LIMIT 6").bind(&u.tenant_id), &st.db).await?;
    over_time.reverse();
    Ok(Json(json!({"items": items, "by_status": by_status, "over_time": over_time})))
}

#[derive(Deserialize)]
struct JobBody { vehicle_id: Option<String>, job_type: Option<String>, description: Option<String>, due_at: Option<String>, technician: Option<String> }

async fn create_job(State(st): State<AppState>, u: AuthUser, Json(b): Json<JobBody>) -> AppResult<Json<Value>> {
    u.require("gar.jobs", "create")?;
    let vid = req_str(&b.vehicle_id, "Vehicle")?;
    let ok: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM vehicles WHERE id = ? AND tenant_id = ?").bind(&vid).bind(&u.tenant_id).fetch_one(&st.db).await?;
    if ok == 0 { return Err(bad("Unknown vehicle.")); }
    let jt = req_str(&b.job_type, "Job type")?;
    if !["Service", "Repair", "Inspection", "Accident"].contains(&jt.as_str()) { return Err(bad("Choose a job type.")); }
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM garage_jobs WHERE tenant_id = ?").bind(&u.tenant_id).fetch_one(&st.db).await?;
    let id = new_id();
    let num = format!("JOB-{:04}", n + 101);
    sqlx::query("INSERT INTO garage_jobs (id, tenant_id, job_number, vehicle_id, job_type, description, status, technician, opened_at, due_at) VALUES (?,?,?,?,?,?, 'Open', ?, ?, ?)")
        .bind(&id).bind(&u.tenant_id).bind(&num).bind(&vid).bind(&jt).bind(req_str(&b.description, "Reported issue")?)
        .bind(b.technician.filter(|s| !s.is_empty())).bind(now()).bind(b.due_at.filter(|s| !s.is_empty())).execute(&st.db).await?;
    u.audit(&st, "job.created", Some(&num), None).await;
    Ok(Json(json!({"id": id, "job_number": num})))
}

#[derive(Deserialize)]
struct JobUpdate {
    status: Option<String>, parts: Option<f64>, labour: Option<f64>, technician: Option<String>,
    mileage_at_service: Option<i64>, work_summary: Option<String>, parts_replaced: Option<String>, recommendations: Option<String>,
}

async fn update_job(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<JobUpdate>) -> AppResult<Json<Value>> {
    u.require("gar.jobs", "edit")?;
    let status = req_str(&b.status, "Status")?;
    if !["Open", "In progress", "Waiting for parts", "Completed"].contains(&status.as_str()) { return Err(bad("Unknown status.")); }
    let r = sqlx::query(
        "UPDATE garage_jobs SET status = ?, parts_total = COALESCE(?, parts_total), labour_total = COALESCE(?, labour_total), technician = COALESCE(?, technician),
         completed_at = CASE WHEN ? = 'Completed' THEN COALESCE(completed_at, ?) ELSE NULL END,
         invoice_status = CASE WHEN ? = 'Completed' THEN COALESCE(invoice_status, 'Draft') ELSE invoice_status END
         WHERE id = ? AND tenant_id = ? AND IFNULL(invoice_status,'Draft') = 'Draft'")
        .bind(&status).bind(b.parts.map(to_cents)).bind(b.labour.map(to_cents)).bind(b.technician.filter(|s| !s.is_empty()))
        .bind(&status).bind(now()).bind(&status).bind(&id).bind(&u.tenant_id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(bad("This job cannot be changed after its invoice is submitted.")); }
    // Service record for the driver (My Vehicle): mileage at service, work done, recommendations.
    if b.mileage_at_service.is_some_and(|m| !(0..=2_000_000).contains(&m)) { return Err(bad("Enter the mileage in kilometres.")); }
    let txt = |s: &Option<String>| s.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(String::from);
    sqlx::query("UPDATE garage_jobs SET mileage_at_service = COALESCE(?, mileage_at_service), work_summary = COALESCE(?, work_summary),
                 parts_replaced = COALESCE(?, parts_replaced), recommendations = COALESCE(?, recommendations) WHERE id = ? AND tenant_id = ?")
        .bind(b.mileage_at_service).bind(txt(&b.work_summary)).bind(txt(&b.parts_replaced)).bind(txt(&b.recommendations)).bind(&id).bind(&u.tenant_id)
        .execute(&st.db).await?;
    if status == "Completed" {
        // A completed service restarts the service intervals; a hand-set next date is cleared.
        sqlx::query("UPDATE vehicles SET mileage = MAX(IFNULL(mileage, 0), IFNULL(j.mileage_at_service, 0)),
                       last_service_date = CASE WHEN j.job_type = 'Service' THEN substr(j.completed_at, 1, 10) ELSE last_service_date END,
                       last_service_km = CASE WHEN j.job_type = 'Service' THEN COALESCE(j.mileage_at_service, vehicles.mileage) ELSE last_service_km END,
                       next_service = CASE WHEN j.job_type = 'Service' THEN NULL ELSE next_service END
                     FROM (SELECT vehicle_id, job_type, completed_at, mileage_at_service FROM garage_jobs WHERE id = ?) AS j WHERE vehicles.id = j.vehicle_id")
            .bind(&id).execute(&st.db).await?;
    }
    u.audit(&st, "job.updated", Some(&id), Some(&status)).await;
    Ok(Json(json!({"ok": true})))
}

async fn submit_invoice(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("gar.invoices", "submit")?;
    let r = sqlx::query("UPDATE garage_jobs SET invoice_status = 'Submitted' WHERE id = ? AND tenant_id = ? AND status = 'Completed' AND invoice_status IN ('Draft','Disputed') AND parts_total + labour_total > 0")
        .bind(&id).bind(&u.tenant_id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(bad("Complete the job and add parts or labour before submitting the invoice.")); }
    u.audit(&st, "garage_invoice.submitted", Some(&id), None).await;
    Ok(Json(json!({"ok": true})))
}

// ================================================================== IT assets

async fn assets(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("ops.it_assets", "view")?;
    let items = all(sqlx::query(
        "SELECT a.id, a.asset_tag, a.device_type, a.make, a.model, a.serial, a.status, a.purchase_date, a.cost/100.0 AS cost, a.currency, a.warranty_end, a.assigned_to, u.name AS assigned_name
         FROM it_assets a LEFT JOIN users u ON u.id = a.assigned_to WHERE a.tenant_id = ? ORDER BY a.asset_tag"
    ).bind(&u.tenant_id), &st.db).await?;
    let by_type = all(sqlx::query("SELECT device_type AS name, COUNT(*) AS value FROM it_assets WHERE tenant_id = ? GROUP BY 1").bind(&u.tenant_id), &st.db).await?;
    let by_status = all(sqlx::query("SELECT status AS name, COUNT(*) AS value FROM it_assets WHERE tenant_id = ? GROUP BY 1").bind(&u.tenant_id), &st.db).await?;
    let people = all(sqlx::query("SELECT id, name FROM users WHERE tenant_id = ? AND status != 'suspended' ORDER BY name").bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({"items": items, "by_type": by_type, "by_status": by_status, "people": people})))
}

#[derive(Deserialize)]
struct AssetBody { device_type: Option<String>, make: Option<String>, model: Option<String>, serial: Option<String>, purchase_date: Option<String>, cost: Option<f64>, currency: Option<String>, warranty_end: Option<String> }

async fn create_asset(State(st): State<AppState>, u: AuthUser, Json(b): Json<AssetBody>) -> AppResult<Json<Value>> {
    u.require("ops.it_assets", "create")?;
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM it_assets WHERE tenant_id = ?").bind(&u.tenant_id).fetch_one(&st.db).await?;
    let tag = format!("AST-{:05}", n + 1);
    let id = new_id();
    sqlx::query("INSERT INTO it_assets (id, tenant_id, asset_tag, device_type, make, model, serial, purchase_date, cost, currency, warranty_end, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(&id).bind(&u.tenant_id).bind(&tag).bind(req_str(&b.device_type, "Device type")?).bind(req_str(&b.make, "Make")?).bind(req_str(&b.model, "Model")?)
        .bind(req_str(&b.serial, "Serial number")?).bind(b.purchase_date.filter(|s| !s.is_empty())).bind(b.cost.map(to_cents)).bind(b.currency.unwrap_or_else(|| "USD".into()))
        .bind(b.warranty_end.filter(|s| !s.is_empty())).bind(now()).execute(&st.db).await
        .map_err(|e| match AppError::from(e) { AppError::Conflict(_) => bad("This serial number is already registered."), o => o })?;
    u.audit(&st, "asset.created", Some(&tag), None).await;
    Ok(Json(json!({"id": id, "asset_tag": tag})))
}

#[derive(Deserialize)]
struct AssignBody { user_id: Option<String> }

async fn assign_asset(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<AssignBody>) -> AppResult<Json<Value>> {
    u.require("ops.it_assets", "edit")?;
    let uid = b.user_id.filter(|s| !s.is_empty());
    if let Some(x) = &uid {
        let ok: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users WHERE id = ? AND tenant_id = ?").bind(x).bind(&u.tenant_id).fetch_one(&st.db).await?;
        if ok == 0 { return Err(bad("Unknown person.")); }
    }
    let status = if uid.is_some() { "Assigned" } else { "In stock" };
    let r = sqlx::query("UPDATE it_assets SET assigned_to = ?, status = ? WHERE id = ? AND tenant_id = ?").bind(&uid).bind(status).bind(&id).bind(&u.tenant_id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(AppError::NotFound); }
    u.audit(&st, if uid.is_some() { "asset.assigned" } else { "asset.returned" }, Some(&id), uid.as_deref()).await;
    Ok(Json(json!({"ok": true})))
}

// ================================================================== Demographic heat map

/// Province: (name, population 2022 census, area km², centroid lat, centroid lng).
/// Source: ZimStat 2022 Population and Housing Census, provincial totals (rounded figures;
/// verify against the latest ZimStat release before using them for decisions).
const PROVINCE_STATS: &[(&str, i64, i64, f64, f64)] = &[
    ("Harare", 2_427_209, 872, -17.83, 31.05),
    ("Bulawayo", 665_952, 479, -20.15, 28.58),
    ("Manicaland", 2_037_703, 36_459, -19.05, 32.35),
    ("Mashonaland Central", 1_384_891, 28_347, -16.80, 31.35),
    ("Mashonaland East", 1_731_173, 32_230, -18.15, 31.95),
    ("Mashonaland West", 1_893_584, 57_441, -17.30, 29.55),
    ("Masvingo", 1_638_528, 56_566, -20.65, 31.00),
    ("Matabeleland North", 827_645, 75_025, -18.60, 27.40),
    ("Matabeleland South", 760_345, 54_172, -21.15, 29.25),
    ("Midlands", 1_811_905, 49_166, -19.30, 29.80),
];

/// Towns: (name, province, lat, lng, approximate urban population).
const TOWNS: &[(&str, &str, f64, f64, i64)] = &[
    ("Harare", "Harare", -17.8292, 31.0522, 1_490_000),
    ("Chitungwiza", "Harare", -18.0127, 31.0756, 371_000),
    ("Epworth", "Harare", -17.8900, 31.1475, 225_000),
    ("Bulawayo", "Bulawayo", -20.1500, 28.5833, 666_000),
    ("Mutare", "Manicaland", -18.9707, 32.6709, 225_000),
    ("Gweru", "Midlands", -19.4500, 29.8167, 158_000),
    ("Kwekwe", "Midlands", -18.9281, 29.8149, 119_000),
    ("Kadoma", "Mashonaland West", -18.3333, 29.9153, 117_000),
    ("Masvingo", "Masvingo", -20.0637, 30.8277, 90_000),
    ("Chinhoyi", "Mashonaland West", -17.3667, 30.2000, 91_000),
    ("Ruwa", "Mashonaland East", -17.8897, 31.2447, 85_000),
    ("Norton", "Mashonaland West", -17.8833, 30.7000, 80_000),
    ("Marondera", "Mashonaland East", -18.1853, 31.5519, 72_000),
    ("Chegutu", "Mashonaland West", -18.1302, 30.1407, 55_000),
    ("Bindura", "Mashonaland Central", -17.3019, 31.3306, 50_000),
    ("Zvishavane", "Midlands", -20.3267, 30.0665, 50_000),
    ("Beitbridge", "Matabeleland South", -22.2167, 30.0000, 50_000),
    ("Redcliff", "Midlands", -19.0333, 29.7833, 40_000),
    ("Victoria Falls", "Matabeleland North", -17.9318, 25.8307, 35_000),
    ("Hwange", "Matabeleland North", -18.3646, 26.4981, 33_000),
    ("Rusape", "Manicaland", -18.5278, 32.1283, 30_000),
    ("Chiredzi", "Masvingo", -21.0500, 31.6667, 30_000),
    ("Karoi", "Mashonaland West", -16.8099, 29.6925, 30_000),
    ("Gokwe", "Midlands", -18.2048, 28.9349, 30_000),
    ("Kariba", "Mashonaland West", -16.5167, 28.8000, 27_000),
    ("Chipinge", "Manicaland", -20.1883, 32.6236, 25_000),
    ("Gwanda", "Matabeleland South", -20.9333, 29.0000, 22_000),
    ("Shurugwi", "Midlands", -19.6700, 30.0000, 21_000),
    ("Triangle", "Masvingo", -21.0333, 31.4500, 20_000),
    ("Plumtree", "Matabeleland South", -20.4833, 27.8167, 15_000),
    ("Mutoko", "Mashonaland East", -17.3970, 32.2268, 13_000),
    ("Murehwa", "Mashonaland East", -17.6431, 31.7843, 12_000),
    ("Nyanga", "Manicaland", -18.2167, 32.7500, 10_000),
    ("Mvurwi", "Mashonaland Central", -17.0333, 30.8500, 10_000),
    ("Shamva", "Mashonaland Central", -17.3100, 31.5700, 10_000),
    ("Lupane", "Matabeleland North", -18.9315, 27.8070, 8_000),
];

async fn heatmap(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("ops.heatmap", "view")?;
    let locations = all(sqlx::query(
        "SELECT l.id, l.name, l.loc_type, l.province, l.lat, l.lng, l.score,
           (SELECT COUNT(*) FROM inspections i WHERE i.location_id = l.id) AS inspections,
           (SELECT COUNT(*) FROM tellers t WHERE t.location_id = l.id) AS tellers
         FROM locations l WHERE l.tenant_id = ? ORDER BY l.name",
    ).bind(&u.tenant_id), &st.db).await?;
    let agg: Vec<(String, i64, Option<f64>, i64)> = sqlx::query_as(
        "SELECT province, COUNT(*), AVG(score), SUM(CASE WHEN score IS NOT NULL AND score < 50 THEN 1 ELSE 0 END) FROM locations WHERE tenant_id = ? GROUP BY province",
    ).bind(&u.tenant_id).fetch_all(&st.db).await?;
    let provinces: Vec<Value> = PROVINCE_STATS.iter().map(|(name, pop, area, lat, lng)| {
        let a = agg.iter().find(|r| r.0 == *name);
        let count = a.map(|r| r.1).unwrap_or(0);
        let urban: i64 = TOWNS.iter().filter(|t| t.1 == *name).map(|t| t.4).sum();
        json!({
            "name": name, "population": pop, "area_km2": area, "lat": lat, "lng": lng,
            "density": (*pop as f64 / *area as f64).round(),
            "rural_population": (pop - urban).max(0),
            "locations": count,
            "people_per_location": if count > 0 { Some(pop / count) } else { None },
            "avg_score": a.and_then(|r| r.2).map(|s| s.round()),
            "non_compliant": a.map(|r| r.3).unwrap_or(0),
        })
    }).collect();
    let towns: Vec<Value> = TOWNS.iter().map(|(n, p, lat, lng, pop)| json!({"name": n, "province": p, "lat": lat, "lng": lng, "population": pop})).collect();
    Ok(Json(json!({
        "locations": locations, "provinces": provinces, "towns": towns,
        "total_population": PROVINCE_STATS.iter().map(|p| p.1).sum::<i64>(),
        "sources": {
            "population": "ZimStat 2022 Population and Housing Census (provincial totals)",
            "towns": "Approximate urban populations, 2022",
        },
    })))
}

/// Maps are MapLibre + OpenStreetMap data (OpenFreeMap). Street view uses Mapillary when the
/// company has a client token (made for browsers; given only to signed-in users of the company).
async fn maps_config(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    let tok: Option<String> = sqlx::query_scalar("SELECT street_view_token FROM tenants WHERE id = ?")
        .bind(&u.tenant_id).fetch_one(&st.db).await?;
    let tok = tok.filter(|t| !t.is_empty()).or_else(|| std::env::var("MAPILLARY_TOKEN").ok().filter(|t| !t.trim().is_empty()));
    Ok(Json(json!({"provider": "openfreemap", "street_view": tok.is_some(), "street_view_token": tok})))
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/compliance/template", get(template))
        .route("/api/compliance/locations", get(locations).post(create_location))
        .route("/api/compliance/locations/import", post(import_locations))
        .route("/api/compliance/locations/{id}", get(location).put(update_location))
        .route("/api/compliance/managers", get(candidate_managers))
        .route("/api/compliance/inspections", get(inspections))
        .route("/api/heatmap", get(heatmap))
        .route("/api/config/maps", get(maps_config))
        .route("/api/kitchen/daily", get(kitchen_daily))
        .route("/api/kitchen/mark", post(kitchen_mark))
        .route("/api/kitchen/summary", get(kitchen_summary))
        .route("/api/kitchen/export.xlsx", get(kitchen_export))
        .route("/api/fleet/vehicles", get(vehicles).post(create_vehicle))
        .route("/api/garage/jobs", get(jobs).post(create_job))
        .route("/api/garage/jobs/{id}", post(update_job))
        .route("/api/garage/jobs/{id}/invoice", post(submit_invoice))
        .route("/api/it-assets", get(assets).post(create_asset))
        .merge(vehicles::routes())
        .merge(kitchen::routes())
        .merge(devices::routes())
        .merge(orders::routes())
        .route("/api/it-assets/{id}/assign", post(assign_asset))
}
