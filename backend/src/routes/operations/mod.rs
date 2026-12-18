//! Operations: booths and branches (compliance), fleet and maps.
//! Kitchen, IT and Garage have their own folders (routes/kitchen, routes/it, routes/garage).

/// My Vehicle (drivers) and the Fleet Manager tools behind it.
pub mod vehicles;
/// Reading the fuel form's photos (odometer number, fuel receipt).
mod fuel_read;
mod import_file;
mod odometer;
pub mod province;
pub mod maptiles;
/// Vehicle monitoring: service schedule, fuel per month, value and problem predictions.
pub mod insights;

use axum::{
    Json, Router,
    extract::{Path, Query, State},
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
    let items = all(crate::db::query(
        "SELECT l.id, l.name, l.loc_type, l.province, l.partner_status, l.partner_name, l.lat, l.lng, l.position_method, l.gps_verified, l.score, l.updated_at, l.address,
           (SELECT string_agg(u.name, ', ') FROM location_managers lm JOIN users u ON u.id = lm.user_id WHERE lm.location_id = l.id) AS managers,
           (SELECT name FROM tellers WHERE location_id = l.id AND is_head = 1) AS head_teller,
           (SELECT COUNT(*) FROM tellers WHERE location_id = l.id) AS tellers,
           (SELECT MAX(created_at) FROM inspections WHERE location_id = l.id) AS last_inspection,
           EXISTS(SELECT 1 FROM location_managers WHERE location_id = l.id AND user_id = ?) AS is_manager
         FROM locations l WHERE l.tenant_id = ? AND l.removed_at IS NULL AND (? IS NULL OR l.province = ?) AND (? IS NULL OR l.loc_type = ?)
           AND (? IS NULL OR l.partner_status = ?) AND (? IS NULL OR EXISTS(SELECT 1 FROM location_managers WHERE location_id = l.id AND user_id = ?))
           AND l.name ILIKE ? ORDER BY l.name"
    ).bind(&u.id).bind(&u.tenant_id).bind(&q.province).bind(&q.province).bind(&q.r#type).bind(&q.r#type)
     .bind(&q.partner).bind(&q.partner).bind(&q.manager).bind(&q.manager).bind(&like), &st.db).await?;
    let mut trend = all(crate::db::query("SELECT substr(created_at,1,7) AS name, ROUND(AVG(score)) AS value FROM inspections WHERE tenant_id = ? GROUP BY 1 ORDER BY 1 DESC LIMIT 6").bind(&u.tenant_id), &st.db).await?;
    trend.reverse();
    let by_province = all(crate::db::query("SELECT province AS name, COUNT(*) AS value FROM locations WHERE tenant_id = ? AND removed_at IS NULL GROUP BY 1 ORDER BY 2 DESC").bind(&u.tenant_id), &st.db).await?;
    let managers = all(crate::db::query("SELECT DISTINCT u.id, u.name FROM location_managers lm JOIN users u ON u.id = lm.user_id WHERE lm.tenant_id = ? ORDER BY u.name").bind(&u.tenant_id), &st.db).await?;
    let can_remove_any = can_remove_any_location(&st, &u).await?;
    let can_remove_own = can_remove_any || u.perms.can("ops.loc_edit", "edit");
    Ok(Json(json!({"items": items, "trend": trend, "by_province": by_province, "managers": managers, "provinces": PROVINCES, "types": LOC_TYPES, "can_remove_any": can_remove_any, "can_remove_own": can_remove_own})))
}

async fn location(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require_any(&[("ops.map", "view"), ("ops.loc_edit", "edit"), ("ops.loc_edit", "manage")])?;
    let l = one(crate::db::query("SELECT l.*, (SELECT name FROM users WHERE id = l.created_by) AS created_by_name FROM locations l WHERE l.id = ? AND l.tenant_id = ? AND l.removed_at IS NULL").bind(&id).bind(&u.tenant_id), &st.db).await?.ok_or(AppError::NotFound)?;
    let managers = all(crate::db::query("SELECT u.id, u.name, lm.is_primary FROM location_managers lm JOIN users u ON u.id = lm.user_id WHERE lm.location_id = ? ORDER BY lm.is_primary DESC, u.name").bind(&id), &st.db).await?;
    let tellers = all(crate::db::query("SELECT id, name, is_head FROM tellers WHERE location_id = ? ORDER BY position").bind(&id), &st.db).await?;
    let inspections = all(crate::db::query("SELECT i.id, i.score, i.yes_count, i.no_count, i.na_count, i.answers, i.created_at, u.name AS submitted_by FROM inspections i JOIN users u ON u.id = i.submitted_by WHERE i.location_id = ? ORDER BY i.created_at DESC").bind(&id), &st.db).await?;
    let can_edit = u.perms.can("ops.loc_edit", "manage") || (u.perms.can("ops.loc_edit", "edit") && managers.iter().any(|m| m["id"].as_str() == Some(&u.id)));
    Ok(Json(json!({"location": l, "managers": managers, "tellers": tellers, "inspections": inspections, "can_edit": can_edit, "can_remove": can_edit || can_remove_any_location(&st, &u).await?})))
}

async fn candidate_managers(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require_any(&[("ops.loc_add", "create"), ("ops.loc_edit", "edit"), ("ops.loc_edit", "manage")])?;
    // People who hold a location module through a group or a per-person allow.
    let items = all(crate::db::query(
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
    let (lat, lng) = (b.lat.ok_or_else(|| bad("Set the position."))?, b.lng.ok_or_else(|| bad("Set the position."))?);
    if !(-90.0..=90.0).contains(&lat) || !(-180.0..=180.0).contains(&lng) { return Err(bad("Coordinates are out of range.")); }
    // The position gives the province; a person can still choose another one near a border.
    let found = province::of(lat, lng).ok_or_else(|| bad("This position is outside Zimbabwe. Check the coordinates."))?;
    let province = b.province.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or(found).to_string();
    if !PROVINCES.contains(&province.as_str()) { return Err(bad("Choose a province.")); }
    let partner = req_str(&b.partner_status, "Partner status")?;
    if partner != "Third-Party Partner" && partner != "Stand-alone" { return Err(bad("Choose a partner status.")); }
    if partner == "Third-Party Partner" && b.partner_name.as_deref().unwrap_or("").trim().is_empty() {
        return Err(bad("Enter the partner name."));
    }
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
        crate::db::query("INSERT INTO locations (id, tenant_id, name, loc_type, province, partner_status, partner_name, lat, lng, position_method, gps_verified, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
            .bind(id).bind(&u.tenant_id).bind(&name).bind(&lt).bind(&province).bind(&partner).bind(b.partner_name.as_deref().filter(|s| !s.is_empty()))
            .bind(lat).bind(lng).bind(&method).bind(gps).bind(&u.id).bind(now()).bind(now()).execute(&mut *tx).await?;
    } else {
        crate::db::query("UPDATE locations SET name=?, loc_type=?, province=?, partner_status=?, partner_name=?, lat=?, lng=?, position_method=?, gps_verified=?, updated_at=? WHERE id=? AND tenant_id=?")
            .bind(&name).bind(&lt).bind(&province).bind(&partner).bind(b.partner_name.as_deref().filter(|s| !s.is_empty()))
            .bind(lat).bind(lng).bind(&method).bind(gps).bind(now()).bind(id).bind(&u.tenant_id).execute(&mut *tx).await?;
    }
    crate::db::query("DELETE FROM location_managers WHERE location_id = ?").bind(id).execute(&mut *tx).await?;
    for (i, m) in managers.iter().enumerate() {
        let ok: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM users WHERE id = ? AND tenant_id = ?").bind(m).bind(&u.tenant_id).fetch_one(&mut *tx).await?;
        if ok == 0 { return Err(bad("Unknown manager.")); }
        crate::db::query("INSERT INTO location_managers (location_id, user_id, tenant_id, is_primary) VALUES (?,?,?,?)").bind(id).bind(m).bind(&u.tenant_id).bind((i == 0) as i64).execute(&mut *tx).await?;
    }
    crate::db::query("DELETE FROM tellers WHERE location_id = ?").bind(id).execute(&mut *tx).await?;
    for (i, (n, h)) in tellers.iter().enumerate() {
        crate::db::query("INSERT INTO tellers (id, location_id, tenant_id, name, is_head, position) VALUES (?,?,?,?,?,?)")
            .bind(new_id()).bind(id).bind(&u.tenant_id).bind(*n).bind(*h as i64).bind(i as i64).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    Ok(())
}

async fn record_inspection(st: &AppState, u: &AuthUser, loc: &str, answers: &serde_json::Map<String, Value>) -> AppResult<Option<i64>> {
    let (s, y, n, na) = score(answers)?;
    crate::db::query("INSERT INTO inspections (id, tenant_id, location_id, submitted_by, score, yes_count, no_count, na_count, answers, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .bind(new_id()).bind(&u.tenant_id).bind(loc).bind(&u.id).bind(s).bind(y).bind(n).bind(na).bind(Value::Object(answers.clone()).to_string()).bind(now())
        .execute(&st.db).await?;
    crate::db::query("UPDATE locations SET score = ?, updated_at = ? WHERE id = ?").bind(s).bind(now()).bind(loc).execute(&st.db).await?;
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
        let found = r.lat.zip(r.lng).and_then(|(la, ln)| province::of(la, ln));
        // Left empty: the position decides.
        let province = r.province.as_deref().map(str::trim).filter(|s| !s.is_empty()).or(found).unwrap_or("").to_string();
        let partner_name = r.partner_name.as_deref().map(str::trim).filter(|s| !s.is_empty());
        let partner = r.partner_status.clone().unwrap_or_else(|| if partner_name.is_some() { "Third-Party Partner".into() } else { "Stand-alone".into() });
        let problem = if name.is_empty() || name.len() > 120 { Some("name is missing or too long") }
            else if !LOC_TYPES.contains(&lt.as_str()) { Some("type must be Branch, Booth or Lite Branch") }
            else if partner != "Stand-alone" && partner != "Third-Party Partner" { Some("unknown partner status") }
            else if partner == "Third-Party Partner" && partner_name.is_none() { Some("partner name missing") }
            else if r.lat.is_none() || r.lng.is_none() { Some("position missing") }
            else if found.is_none() { Some("position is outside Zimbabwe") }
            else if !PROVINCES.contains(&province.as_str()) { Some("unknown province") }
            else { None };
        if let Some(p) = problem { if problems.len() < 50 { problems.push(format!("Row {row} ({name}): {p}")); } continue; }
        let (lat, lng) = (r.lat.unwrap(), r.lng.unwrap());
        let dup: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM locations WHERE tenant_id = ? AND removed_at IS NULL AND lower(name) = lower(?) AND abs(lat - ?) < 0.002 AND abs(lng - ?) < 0.002")
            .bind(&u.tenant_id).bind(&name).bind(lat).bind(lng).fetch_one(&mut *tx).await?;
        if dup > 0 { skipped += 1; continue; }
        let id = new_id();
        let address = r.address.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(|s| s.chars().take(300).collect::<String>());
        crate::db::query("INSERT INTO locations (id, tenant_id, name, loc_type, province, partner_status, partner_name, lat, lng, position_method, gps_verified, created_by, created_at, updated_at, address) VALUES (?,?,?,?,?,?,?,?,?,?,0,?,?,?,?)")
            .bind(&id).bind(&u.tenant_id).bind(&name).bind(&lt).bind(&province).bind(&partner).bind(partner_name)
            .bind(lat).bind(lng).bind("Address lookup").bind(&u.id).bind(now()).bind(now()).bind(&address).execute(&mut *tx).await?;
        crate::db::query("INSERT INTO location_managers (location_id, user_id, tenant_id, is_primary) VALUES (?,?,?,1)").bind(&id).bind(&u.id).bind(&u.tenant_id).execute(&mut *tx).await?;
        added += 1;
    }
    tx.commit().await?;
    u.audit(&st, "location.imported", None, Some(&format!("{added} added, {skipped} already there, {} not added", b.items.len() - added - skipped))).await;
    Ok(Json(json!({"added": added, "skipped": skipped, "problems": problems, "rejected": b.items.len() - added - skipped})))
}

async fn can_edit_location(st: &AppState, u: &AuthUser, id: &str) -> AppResult<()> {
    let exists: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM locations WHERE id = ? AND tenant_id = ? AND removed_at IS NULL").bind(id).bind(&u.tenant_id).fetch_one(&st.db).await?;
    if exists == 0 { return Err(AppError::NotFound); }
    if u.perms.can("ops.loc_edit", "manage") { return Ok(()); }
    u.require("ops.loc_edit", "edit")?;
    let m: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM location_managers WHERE location_id = ? AND user_id = ?").bind(id).bind(&u.id).fetch_one(&st.db).await?;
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

#[derive(Deserialize)]
struct InspectionBody { answers: serde_json::Map<String, Value> }

/// POST /api/compliance/locations/{id}/inspections: a new inspection of a location (the mobile
/// app's "New inspection"), without re-sending the location's details, managers and tellers.
async fn add_inspection(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<InspectionBody>) -> AppResult<Json<Value>> {
    can_edit_location(&st, &u, &id).await?;
    let s = record_inspection(&st, &u, &id, &b.answers).await?;
    u.audit(&st, "location.inspected", Some(&id), s.map(|s| format!("{s}%")).as_deref()).await;
    Ok(Json(json!({"ok": true, "score": s})))
}

#[derive(Deserialize)]
struct RemoveBody { ids: Vec<String>, reason: Option<String> }

/// Who may take any location off the map: the Company Admin, heads of department, people the
/// Company Admin gave "Remove locations", and people with full manage rights on locations.
pub(crate) async fn can_remove_any_location(st: &AppState, u: &AuthUser) -> AppResult<bool> {
    if u.perms.can("adm.locations", "manage") || u.perms.can("ops.loc_remove", "manage") || u.perms.can("ops.loc_edit", "manage") { return Ok(true); }
    let heads: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM departments WHERE tenant_id = ? AND head_user_id = ?").bind(&u.tenant_id).bind(&u.id).fetch_one(&st.db).await?;
    Ok(heads > 0)
}

/// Remove locations from the map. Provincial Managers can remove the locations they are assigned
/// to; the people in `can_remove_any_location` can remove any. Removal is soft: the record and its
/// inspection history stay (for the audit), but it no longer appears anywhere.
async fn remove_locations(State(st): State<AppState>, u: AuthUser, Json(b): Json<RemoveBody>) -> AppResult<Json<Value>> {
    let any = can_remove_any_location(&st, &u).await?;
    if !any { u.require("ops.loc_edit", "edit")?; }
    if b.ids.is_empty() { return Err(bad("Choose at least one location.")); }
    if b.ids.len() > 1000 { return Err(bad("Remove at most 1,000 locations at a time.")); }
    let reason = b.reason.filter(|r| !r.trim().is_empty());
    let mut removed = Vec::new();
    let mut refused = 0;
    for id in &b.ids {
        if !any && can_edit_location(&st, &u, id).await.is_err() { refused += 1; continue; }
        let name: Option<String> = crate::db::query_scalar("UPDATE locations SET removed_at = ?, removed_by = ?, removed_reason = ? WHERE id = ? AND tenant_id = ? AND removed_at IS NULL RETURNING name")
            .bind(now()).bind(&u.id).bind(&reason).bind(id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
        if let Some(n) = name { removed.push(n); }
    }
    if removed.is_empty() { return Err(if any { AppError::NotFound } else { bad("You can only remove locations you are assigned to as a Provincial Manager.") }); }
    u.audit(&st, "location.removed", Some(&removed.join(", ").chars().take(400).collect::<String>()), Some(&format!("{} removed{}", removed.len(), reason.as_deref().map(|r| format!(" · {r}")).unwrap_or_default()))).await;
    Ok(Json(json!({"removed": removed.len(), "refused": refused})))
}

/// Company Admin → Locations: every location on the map, to take wrong or closed ones off.
async fn admin_locations(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("adm.locations", "view")?;
    let items = all(crate::db::query(
        "SELECT l.id, l.name, l.loc_type, l.province, l.partner_status, l.address, l.score, l.created_at,
           (SELECT string_agg(u.name, ', ') FROM location_managers lm JOIN users u ON u.id = lm.user_id WHERE lm.location_id = l.id) AS managers,
           (SELECT MAX(created_at) FROM inspections WHERE location_id = l.id) AS last_inspection
         FROM locations l WHERE l.tenant_id = ? AND l.removed_at IS NULL ORDER BY l.province, l.name"
    ).bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({"items": items, "can_remove": u.perms.can("adm.locations", "manage")})))
}

async fn inspections(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("ops.inspections", "view")?;
    let items = all(crate::db::query("SELECT i.id, i.score, i.yes_count, i.no_count, i.na_count, i.created_at, l.name AS location, l.id AS location_id, l.loc_type, u.name AS submitted_by FROM inspections i JOIN locations l ON l.id = i.location_id JOIN users u ON u.id = i.submitted_by WHERE i.tenant_id = ? AND l.removed_at IS NULL ORDER BY i.created_at DESC LIMIT 500").bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({"items": items})))
}

// ================================================================== Fleet

async fn vehicles(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require_any(&[("ops.fleet", "view"), ("gar.vehicles", "view"), ("gar.jobs", "view")])?;
    // An outside garage sees only the vehicles it has worked on.
    let g = crate::routes::garage::garage_of(&st, &u).await?;
    let rows = all(crate::db::query(
        "SELECT v.*, (SELECT MAX(completed_at) FROM garage_jobs WHERE vehicle_id = v.id) AS last_service,
           (SELECT COUNT(*) FROM garage_jobs WHERE vehicle_id = v.id AND status != 'Completed') AS open_jobs,
           (SELECT COALESCE(SUM(parts_total + labour_total),0)/100.0::float8 FROM garage_jobs WHERE vehicle_id = v.id) AS service_cost,
           (SELECT string_agg(u.name, ', ') FROM vehicle_assignments a JOIN users u ON u.id = a.user_id WHERE a.vehicle_id = v.id AND a.ended_at IS NULL) AS drivers,
           (SELECT COUNT(*) FROM vehicle_issues i WHERE i.vehicle_id = v.id AND i.status NOT IN ('Resolved','Closed','Rejected')) AS open_issues
         FROM vehicles v WHERE v.tenant_id = ?
           AND (? IS NULL OR EXISTS (SELECT 1 FROM garage_jobs j WHERE j.vehicle_id = v.id AND j.garage_id = ?)) ORDER BY v.registration"
    ).bind(&u.tenant_id).bind(&g).bind(&g), &st.db).await?;
    let today = chrono::Utc::now().date_naive();
    let mut items = Vec::with_capacity(rows.len());
    for mut v in rows {
        let s = vehicles::service_status(&vehicles::ServiceInput {
            today, mileage: v["mileage"].as_i64(), interval_km: v["service_interval_km"].as_i64(), interval_months: v["service_interval_months"].as_i64(),
            last_date: v["last_service_date"].as_str(), last_km: v["last_service_km"].as_i64(), next_service: v["next_service"].as_str(), km_per_day: None,
        });
        v["service_status"] = s["status"].clone();
        v["service_due"] = s["next_due"].clone();
        v["km_left"] = s["km_left"].clone();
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
    crate::db::query("INSERT INTO vehicles (id, tenant_id, registration, make, model, year, vtype, department, mileage, next_service, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .bind(&id).bind(&u.tenant_id).bind(&reg).bind(req_str(&b.make, "Make")?).bind(req_str(&b.model, "Model")?).bind(b.year)
        .bind(b.vtype.unwrap_or_else(|| "Car".into())).bind(b.department).bind(b.mileage).bind(b.next_service.filter(|s| !s.is_empty())).bind(now())
        .execute(&st.db).await?;
    u.audit(&st, "vehicle.created", Some(&reg), None).await;
    Ok(Json(json!({"id": id})))
}

/// Maps are MapLibre + OpenStreetMap data (OpenFreeMap). Street view uses Mapillary when the
/// company has a client token (made for browsers; given only to signed-in users of the company).
async fn maps_config(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    let tok: Option<String> = crate::db::query_scalar("SELECT street_view_token FROM tenants WHERE id = ?")
        .bind(&u.tenant_id).fetch_one(&st.db).await?;
    let tok = tok.map(|t| crate::infra::crypt::open_text(&t)).filter(|t| !t.is_empty()).or_else(|| std::env::var("MAPILLARY_TOKEN").ok().filter(|t| !t.trim().is_empty()));
    Ok(Json(json!({"provider": "openfreemap", "street_view": tok.is_some(), "street_view_token": tok})))
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/compliance/template", get(template))
        .route("/api/compliance/locations", get(locations).post(create_location))
        .route("/api/compliance/locations/import", post(import_locations))
        .route("/api/compliance/locations/read-file", post(import_file::read_file))
        .route("/api/compliance/locations/template.xlsx", get(import_file::template))
        .route("/api/compliance/locations/remove", post(remove_locations))
        .route("/api/admin/locations", get(admin_locations))
        .route("/api/compliance/locations/{id}", get(location).put(update_location))
        .route("/api/compliance/locations/{id}/inspections", post(add_inspection))
        .route("/api/compliance/managers", get(candidate_managers))
        .route("/api/compliance/inspections", get(inspections))
        .route("/api/config/maps", get(maps_config))
        .route("/api/fleet/vehicles", get(vehicles).post(create_vehicle))
        .merge(vehicles::routes())
        .merge(insights::routes())
}
