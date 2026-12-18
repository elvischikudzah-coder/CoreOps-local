//! Vantora' own MDM for company-owned Android phones (IT Asset Management).
//!
//! The Vantora app runs on each company phone as Android Device Owner. It enrolls with a code
//! from a QR, then checks in on a timer: it sends status (no location), receives commands
//! (lock, ring, lock-screen message, wipe) and learns whether it is in lost mode.
//!
//! Location is collected only while IT is tracking a phone that was reported lost:
//! report lost → IT presses "Start tracking" (with a reason) → the phone reports its position →
//! Found / Not recovered stops it. Locations sent at any other time are refused. Location
//! history is deleted after the retention period.
//!
//! Device secrets and enrollment codes are stored as SHA-256 hashes only.

use axum::{
    Json, Router,
    body::Body,
    extract::{Path, Query, State},
    http::{HeaderMap, header},
    response::Response,
    routing::{delete, get, post},
};
use chrono::{Duration, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::PgPool;

use crate::{
    auth::AuthUser,
    db::{all, one},
    error::{AppError, AppResult, bad},
    notify::{self, Note},
    realtime,
    state::AppState,
    util::*,
};

pub const ADMIN_COMPONENT: &str = "co.vantora.app/co.vantora.app.mdm.AdminReceiver";
const COMMANDS: &[&str] = &["lock", "ring", "message", "wipe", "sync"];
const MAX_POINTS: usize = 500;

fn apk_path() -> std::path::PathBuf {
    std::path::PathBuf::from(std::env::var("DEVICE_APK").unwrap_or_else(|_| "../mobile/dist/vantora.apk".into()))
}

/// RFC 4648 base64url without padding (what Android provisioning expects for checksums).
pub fn b64url(data: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        out.push(A[(n >> 18 & 63) as usize] as char);
        out.push(A[(n >> 12 & 63) as usize] as char);
        if c.len() > 1 { out.push(A[(n >> 6 & 63) as usize] as char); }
        if c.len() > 2 { out.push(A[(n & 63) as usize] as char); }
    }
    out
}

async fn event(db: &PgPool, tenant: &str, device: &str, ev: &str, actor: Option<&str>, detail: Option<&str>) {
    let _ = crate::db::query("INSERT INTO device_events (tenant_id, device_id, event, actor, detail, created_at) VALUES (?,?,?,?,?,?)")
        .bind(tenant).bind(device).bind(ev).bind(actor).bind(detail).bind(now()).execute(db).await;
}

struct Settings { checkin_minutes: i64, lost_interval_seconds: i64, retention_days: i64, lost_message: String, support_phone: Option<String>, block_factory_reset: bool, server_url: Option<String> }

async fn settings(db: &PgPool, tenant: &str) -> AppResult<Settings> {
    let r: Option<(i64, i64, i64, String, Option<String>, i64, Option<String>)> = crate::db::query_as(
        "SELECT checkin_minutes, lost_interval_seconds, retention_days, lost_message, support_phone, block_factory_reset, server_url FROM device_settings WHERE tenant_id = ?")
        .bind(tenant).fetch_optional(db).await?;
    let company: String = crate::db::query_scalar("SELECT name FROM tenants WHERE id = ?").bind(tenant).fetch_one(db).await?;
    let (c, l, r, m, p, b, s) = r.unwrap_or((15, 60, 30, "This phone belongs to {company} and has been reported lost. Please call IT support.".into(), None, 1, None));
    let mut msg = m.replace("{company}", &company);
    if let Some(ph) = &p { if !msg.contains(ph.as_str()) { msg = format!("{msg} {ph}"); } }
    Ok(Settings { checkin_minutes: c, lost_interval_seconds: l, retention_days: r, lost_message: msg, support_phone: p, block_factory_reset: b == 1, server_url: s })
}

async fn queue(db: &PgPool, tenant: &str, device: &str, kind: &str, payload: Option<Value>, by: &str) -> AppResult<String> {
    let id = new_id();
    crate::db::query("INSERT INTO device_commands (id, tenant_id, device_id, kind, payload, status, created_by, created_at) VALUES (?,?,?,?,?, 'Pending', ?, ?)")
        .bind(&id).bind(tenant).bind(device).bind(kind).bind(payload.map(|p| p.to_string())).bind(by).bind(now()).execute(db).await?;
    Ok(id)
}

// ================================================================== the phone's API

struct Phone { id: String, tenant: String, tracking: bool, lost: bool }

/// The phone authenticates with `Authorization: Bearer <device secret>`.
async fn phone(st: &AppState, h: &HeaderMap) -> AppResult<Phone> {
    let token = h.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer ")).ok_or_else(|| AppError::Unauthorized("This phone is not enrolled. Enroll it again.".into()))?;
    let r: Option<(String, String, i64, i64)> = crate::db::query_as(
        "SELECT id, tenant_id, tracking, lost FROM devices WHERE token_hash = ? AND state IN ('Enrolled','Needs verification')")
        .bind(sha256_hex(token.trim().as_bytes())).fetch_optional(&st.db).await?;
    let (id, tenant, tracking, lost) = r.ok_or_else(|| AppError::Unauthorized("This phone is not enrolled. Enroll it again.".into()))?;
    Ok(Phone { id, tenant, tracking: tracking == 1, lost: lost == 1 })
}

/// The app itself, for QR provisioning (Android downloads it during setup).
async fn app_apk() -> AppResult<Response> {
    let bytes = tokio::fs::read(apk_path()).await.map_err(|_| AppError::NotFound)?;
    Ok(Response::builder()
        .header(header::CONTENT_TYPE, "application/vnd.android.package-archive")
        .header(header::CONTENT_DISPOSITION, "attachment; filename=\"vantora.apk\"")
        .body(Body::from(bytes)).unwrap())
}

#[derive(Deserialize)]
struct EnrollBody {
    code: Option<String>, serial: Option<String>, imei: Option<String>, manufacturer: Option<String>, model: Option<String>,
    android_version: Option<String>, sdk_int: Option<i64>, app_version: Option<String>, device_owner: Option<bool>, method: Option<String>,
}

fn clean_id(s: &Option<String>) -> Option<String> {
    s.as_deref().map(str::trim).filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("unknown") && s.len() <= 64).map(String::from)
}

async fn enroll(State(st): State<AppState>, Json(b): Json<EnrollBody>) -> AppResult<Json<Value>> {
    let code = req_str(&b.code, "Enrollment code")?;
    let r: Option<(String, String)> = crate::db::query_as(
        "SELECT id, tenant_id FROM device_enrollment_codes WHERE code_hash = ? AND revoked_at IS NULL AND expires_at > ?")
        .bind(sha256_hex(code.as_bytes())).bind(now()).fetch_optional(&st.db).await?;
    let (code_id, t) = r.ok_or_else(|| bad("This enrollment code is not valid or has expired. Ask IT for a new QR code."))?;
    crate::db::query("UPDATE device_enrollment_codes SET uses = uses + 1 WHERE id = ?").bind(&code_id).execute(&st.db).await?;
    let method = if b.method.as_deref() == Some("QR") { "QR" } else { "Manual" };
    link_phone(&st, &t, &b, method, None).await
}

/// An open "Add phone" from the portal: who the phone is for, and the registered phone if IT picked one.
struct Invite { id: String, user: String, asset: Option<String> }

/// The phone's app, signed in as an employee, asks in the background whether IT added a phone for
/// them; if so it links itself (same as enrolling, but no code and no screen on the phone).
async fn link_from_app(State(st): State<AppState>, u: AuthUser, Json(b): Json<EnrollBody>) -> AppResult<Json<Value>> {
    let inv: Option<(String, Option<String>)> = crate::db::query_as(
        "SELECT id, asset_id FROM device_invites WHERE tenant_id = ? AND user_id = ? AND used_at IS NULL AND cancelled_at IS NULL ORDER BY created_at DESC LIMIT 1")
        .bind(&u.tenant_id).bind(&u.id).fetch_optional(&st.db).await?;
    let Some((id, asset)) = inv else { return Ok(Json(json!({"invited": false}))) };
    // The phone says which phone it is, and that can't be checked. So here a serial number or IMEI
    // only ever matches this person's own phone (or the one IT picked), never someone else's.
    let (serial, imei) = (clean_id(&b.serial), clean_id(&b.imei));
    let taken: i64 = crate::db::query_scalar(
        "SELECT (SELECT COUNT(*) FROM devices d LEFT JOIN it_assets a ON a.id = d.asset_id
                  WHERE d.tenant_id = ? AND d.state != 'Retired' AND ((? IS NOT NULL AND upper(d.serial) = upper(?)) OR (? IS NOT NULL AND d.imei = ?))
                    AND (a.id IS NULL OR a.assigned_to IS DISTINCT FROM ?) AND a.id IS DISTINCT FROM ?)
              + (SELECT COUNT(*) FROM it_assets a WHERE a.tenant_id = ? AND ? IS NOT NULL AND upper(a.serial) = upper(?)
                    AND a.assigned_to IS DISTINCT FROM ? AND a.id IS DISTINCT FROM ?)")
        .bind(&u.tenant_id).bind(&serial).bind(&serial).bind(&imei).bind(&imei).bind(&u.id).bind(&asset)
        .bind(&u.tenant_id).bind(&serial).bind(&serial).bind(&u.id).bind(&asset).fetch_one(&st.db).await?;
    if taken > 0 {
        // Cancelled, so it doesn't come back at every start of the app; IT decides what to do.
        crate::db::query("UPDATE device_invites SET cancelled_at = ? WHERE id = ?").bind(now()).bind(&id).execute(&st.db).await?;
        u.audit(&st, "device.link_refused", serial.as_deref(), Some("the phone reported another phone's serial number or IMEI")).await;
        let it = notify::people_with(&st.db, &u.tenant_id, "ops.devices", "manage").await;
        notify::send(&st, &u.tenant_id, &it, &Note {
            kind: "device.link_refused", title: format!("Phone not linked for {}", u.name),
            body: "It reported the serial number or IMEI of a phone that belongs to someone else or isn't assigned. Check the phone, then use Add phone again and pick the registered phone.".into(),
            link: Some("/it-assets/phones".into()), dedupe: None,
        }).await;
        return Ok(Json(json!({"invited": false})));
    }
    // Used up in one step, so one "Add phone" can't link two phones sent at the same moment.
    let claimed = crate::db::query("UPDATE device_invites SET used_at = ? WHERE id = ? AND used_at IS NULL AND cancelled_at IS NULL").bind(now()).bind(&id).execute(&st.db).await?.rows_affected();
    if claimed != 1 { return Ok(Json(json!({"invited": false}))); }
    let linked = link_phone(&st, &u.tenant_id, &b, "Invite", Some(Invite { id: id.clone(), user: u.id.clone(), asset })).await;
    if linked.is_err() {
        // Something went wrong on our side: the phone may try again.
        crate::db::query("UPDATE device_invites SET used_at = NULL WHERE id = ? AND device_id IS NULL").bind(&id).execute(&st.db).await?;
    }
    linked
}

async fn link_phone(st: &AppState, t: &str, b: &EnrollBody, method: &str, invite: Option<Invite>) -> AppResult<Json<Value>> {
    let t = t.to_string();
    let serial = clean_id(&b.serial);
    let imei = clean_id(&b.imei);
    let token = random_token();
    let hash = sha256_hex(token.as_bytes());
    let at = now();

    // 1. A phone we already know (same serial or IMEI) → re-enrollment, e.g. after a factory reset.
    let known: Option<(String, Option<String>, String)> = crate::db::query_as(
        "SELECT id, asset_id, state FROM devices WHERE tenant_id = ? AND state != 'Retired' AND ((? IS NOT NULL AND serial = ?) OR (? IS NOT NULL AND imei = ?)) LIMIT 1")
        .bind(&t).bind(&serial).bind(&serial).bind(&imei).bind(&imei).fetch_optional(&st.db).await?;
    let (device, matched_by, reset, mut state) = if let Some((id, asset, old_state)) = known {
        let open: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM device_enrollments WHERE device_id = ? AND ended_at IS NULL").bind(&id).fetch_one(&st.db).await?;
        let reset = open > 0 || old_state == "Wiped";
        crate::db::query("UPDATE device_enrollments SET ended_at = ? WHERE device_id = ? AND ended_at IS NULL").bind(&at).bind(&id).execute(&st.db).await?;
        let state = if asset.is_some() { "Enrolled" } else { "Needs verification" };
        crate::db::query("UPDATE devices SET token_hash = ?, state = ?, enrolled_at = ? WHERE id = ?").bind(&hash).bind(state).bind(&at).bind(&id).execute(&st.db).await?;
        (id, "known device", reset, state)
    } else {
        // 2. Match a registered phone in IT assets by serial number.
        let asset: Option<String> = match &serial {
            Some(s) => crate::db::query_scalar("SELECT a.id FROM it_assets a WHERE a.tenant_id = ? AND upper(a.serial) = upper(?) AND a.device_type IN ('Phone','Tablet')
                                           AND NOT EXISTS (SELECT 1 FROM devices d WHERE d.asset_id = a.id AND d.state != 'Retired')")
                .bind(&t).bind(s).fetch_optional(&st.db).await?,
            None => None,
        };
        let id = new_id();
        let state = if asset.is_some() { "Enrolled" } else { "Needs verification" };
        crate::db::query("INSERT INTO devices (id, tenant_id, asset_id, serial, imei, state, token_hash, enrolled_at, created_at) VALUES (?,?,?,?,?,?,?,?,?)")
            .bind(&id).bind(&t).bind(&asset).bind(&serial).bind(&imei).bind(state).bind(&hash).bind(&at).bind(&at).execute(&st.db).await?;
        (id, if asset.is_some() { "serial" } else { "none" }, false, state)
    };
    // Added by IT for an employee: the phone is theirs. Linked to the registered phone IT picked, or
    // to a new IT asset made from what the phone reports.
    if let Some(inv) = &invite {
        let current: Option<String> = crate::db::query_scalar("SELECT asset_id FROM devices WHERE id = ?").bind(&device).fetch_one(&st.db).await?;
        let free = |a: &String| { let (a, d) = (a.clone(), device.clone()); async move {
            crate::db::query_scalar::<_, i64>("SELECT COUNT(*) FROM devices WHERE asset_id = ? AND id <> ? AND state != 'Retired'").bind(&a).bind(&d).fetch_one(&st.db).await.map(|n| n == 0)
        } };
        let asset = match (current, &inv.asset) {
            (Some(a), _) => a,
            (None, Some(a)) if free(a).await? => a.clone(),
            _ => {
                let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM it_assets WHERE tenant_id = ?").bind(&t).fetch_one(&st.db).await?;
                let id = new_id();
                let make = b.manufacturer.clone().filter(|s| !s.trim().is_empty()).unwrap_or_else(|| "Phone".into());
                let model = b.model.clone().filter(|s| !s.trim().is_empty()).unwrap_or_else(|| "Unknown".into());
                let ser = serial.clone().unwrap_or_else(|| format!("Not readable {}", &device[..8.min(device.len())]));
                crate::db::query("INSERT INTO it_assets (id, tenant_id, asset_tag, device_type, make, model, serial, created_at) VALUES (?,?,?, 'Phone', ?,?,?,?)")
                    .bind(&id).bind(&t).bind(format!("AST-{:05}", n + 1)).bind(&make).bind(&model).bind(&ser).bind(&at).execute(&st.db).await
                    .map_err(|e| match AppError::from(e) { AppError::Conflict(_) => bad("This phone's serial number is already registered to another asset."), o => o })?;
                id
            }
        };
        crate::db::query("UPDATE devices SET asset_id = ?, state = 'Enrolled' WHERE id = ?").bind(&asset).bind(&device).execute(&st.db).await?;
        crate::db::query("UPDATE it_assets SET assigned_to = ?, status = 'Assigned' WHERE id = ?").bind(&inv.user).bind(&asset).execute(&st.db).await?;
        crate::db::query("UPDATE device_invites SET used_at = ?, device_id = ?, asset_id = ? WHERE id = ?").bind(&at).bind(&device).bind(&asset).bind(&inv.id).execute(&st.db).await?;
        state = "Enrolled";
    }
    crate::db::query("UPDATE devices SET serial = COALESCE(?, serial), imei = COALESCE(?, imei), manufacturer = ?, model = ?, android_version = ?, sdk_int = ?, app_version = ?,
                 device_owner = ?, last_seen_at = ? WHERE id = ?")
        .bind(&serial).bind(&imei).bind(&b.manufacturer).bind(&b.model).bind(&b.android_version).bind(b.sdk_int).bind(&b.app_version)
        .bind(b.device_owner.unwrap_or(false) as i64).bind(&at).bind(&device).execute(&st.db).await?;
    crate::db::query("INSERT INTO device_enrollments (id, tenant_id, device_id, method, serial, imei, matched_by, reset_detected, enrolled_at) VALUES (?,?,?,?,?,?,?,?,?)")
        .bind(new_id()).bind(&t).bind(&device).bind(method).bind(&serial).bind(&imei).bind(matched_by).bind(reset as i64).bind(&at).execute(&st.db).await?;
    let label = format!("{} {}", b.manufacturer.as_deref().unwrap_or(""), b.model.as_deref().unwrap_or("phone")).trim().to_string();
    let detail = format!("{label} · serial {} · {}{}", serial.as_deref().unwrap_or("unknown"), if method == "Invite" { "added by IT, linked from the app" } else { method },
        if b.device_owner == Some(true) { "" } else { " · not fully managed (no wipe)" });
    event(&st.db, &t, &device, if reset { "Re-enrolled — reset detected" } else { "Enrolled" }, None, Some(&detail)).await;
    crate::audit::log(&st.db, Some(&t), "device", Some(&device), None, if reset { "device.reenrolled" } else { "device.enrolled" }, Some(&device), Some(&detail)).await;
    if reset || state == "Needs verification" {
        let it = notify::people_with(&st.db, &t, "ops.devices", "manage").await;
        notify::send(&st, &t, &it, &Note {
            kind: "device.enrolled",
            title: if reset { format!("Phone re-enrolled after a reset: {label}") } else { format!("New phone to verify: {label}") },
            body: if state == "Needs verification" { "Its serial number doesn't match a registered phone. Link it to an IT asset.".into() } else { "The asset and assignment were kept.".into() },
            link: Some(format!("/it-assets/phones/{device}")), dedupe: None,
        }).await;
    }
    realtime::publish_company(&t, "devices");
    let s = settings(&st.db, &t).await?;
    let company: String = crate::db::query_scalar("SELECT name FROM tenants WHERE id = ?").bind(&t).fetch_one(&st.db).await?;
    Ok(Json(json!({"device_id": device, "token": token, "company": company, "state": state, "config": config(&s)})))
}

fn config(s: &Settings) -> Value {
    json!({"checkin_minutes": s.checkin_minutes, "lost_interval_seconds": s.lost_interval_seconds, "block_factory_reset": s.block_factory_reset,
           "lost_message": s.lost_message, "support_phone": s.support_phone})
}

#[derive(Deserialize)]
struct CheckinBody { battery: Option<i64>, charging: Option<bool>, network: Option<String>, app_version: Option<String>, android_version: Option<String>, device_owner: Option<bool>,
    can_lock: Option<bool>, can_locate: Option<bool> }

async fn checkin(State(st): State<AppState>, h: HeaderMap, Json(b): Json<CheckinBody>) -> AppResult<Json<Value>> {
    let p = phone(&st, &h).await?;
    crate::db::query("UPDATE devices SET last_seen_at = ?, battery = COALESCE(?, battery), charging = COALESCE(?, charging), network = COALESCE(?, network),
                 app_version = COALESCE(?, app_version), android_version = COALESCE(?, android_version), device_owner = COALESCE(?, device_owner),
                 can_lock = COALESCE(?, can_lock), can_locate = COALESCE(?, can_locate) WHERE id = ?")
        .bind(now()).bind(b.battery.filter(|b| (0..=100).contains(b))).bind(b.charging.map(|c| c as i64)).bind(b.network.as_deref().map(|n| n.chars().take(20).collect::<String>()))
        .bind(&b.app_version).bind(&b.android_version).bind(b.device_owner.map(|d| d as i64))
        .bind(b.can_lock.map(|d| d as i64)).bind(b.can_locate.map(|d| d as i64)).bind(&p.id).execute(&st.db).await?;
    let cmds = all(crate::db::query("SELECT id, kind, payload FROM device_commands WHERE device_id = ? AND status = 'Pending' ORDER BY created_at").bind(&p.id), &st.db).await?;
    if !cmds.is_empty() {
        crate::db::query("UPDATE device_commands SET status = 'Delivered', delivered_at = ? WHERE device_id = ? AND status = 'Pending'").bind(now()).bind(&p.id).execute(&st.db).await?;
    }
    if !cmds.is_empty() || p.lost { realtime::publish_company(&p.tenant, "devices"); }
    let s = settings(&st.db, &p.tenant).await?;
    let commands: Vec<Value> = cmds.into_iter().map(|c| json!({
        "id": c["id"], "kind": c["kind"], "payload": c["payload"].as_str().and_then(|p| serde_json::from_str::<Value>(p).ok()).unwrap_or(json!({}))
    })).collect();
    Ok(Json(json!({"lost": p.lost, "tracking": p.tracking, "commands": commands, "config": config(&s)})))
}

#[derive(Deserialize)]
struct Point { lat: f64, lng: f64, accuracy: Option<f64>, battery: Option<i64>, recorded_at: Option<String> }
#[derive(Deserialize)]
struct Points { points: Vec<Point> }

async fn locations(State(st): State<AppState>, h: HeaderMap, Json(b): Json<Points>) -> AppResult<Json<Value>> {
    let p = phone(&st, &h).await?;
    // Location is accepted only while IT is tracking this phone.
    if !p.tracking { return Ok(Json(json!({"accepted": 0, "tracking": false}))); }
    let report: Option<String> = crate::db::query_scalar("SELECT id FROM device_lost_reports WHERE device_id = ? AND status = 'Tracking' ORDER BY reported_at DESC LIMIT 1")
        .bind(&p.id).fetch_optional(&st.db).await?;
    let mut n = 0;
    let mut last: Option<&Point> = None;
    let recv = now();
    for pt in b.points.iter().take(MAX_POINTS) {
        if !(-90.0..=90.0).contains(&pt.lat) || !(-180.0..=180.0).contains(&pt.lng) || (pt.lat == 0.0 && pt.lng == 0.0) { continue; }
        let at = pt.recorded_at.clone().filter(|s| chrono::DateTime::parse_from_rfc3339(s).is_ok()).unwrap_or_else(|| recv.clone());
        crate::db::query("INSERT INTO device_locations (tenant_id, device_id, report_id, lat, lng, accuracy, battery, recorded_at, received_at) VALUES (?,?,?,?,?,?,?,?,?)")
            .bind(&p.tenant).bind(&p.id).bind(&report).bind(pt.lat).bind(pt.lng).bind(pt.accuracy).bind(pt.battery).bind(&at).bind(&recv).execute(&st.db).await?;
        if last.is_none_or(|l| l.recorded_at.as_deref().unwrap_or("") <= pt.recorded_at.as_deref().unwrap_or("")) { last = Some(pt); }
        n += 1;
    }
    if let Some(l) = last {
        let at = l.recorded_at.clone().unwrap_or_else(|| recv.clone());
        crate::db::query("UPDATE devices SET last_lat = ?, last_lng = ?, last_accuracy = ?, last_location_at = ?, last_seen_at = ?, battery = COALESCE(?, battery) WHERE id = ?")
            .bind(l.lat).bind(l.lng).bind(l.accuracy).bind(&at).bind(&recv).bind(l.battery).bind(&p.id).execute(&st.db).await?;
        realtime::publish_company(&p.tenant, "devices");
    }
    Ok(Json(json!({"accepted": n, "tracking": true})))
}

#[derive(Deserialize)]
struct CommandResult { ok: bool, result: Option<String> }

async fn command_result(State(st): State<AppState>, h: HeaderMap, Path(id): Path<String>, Json(b): Json<CommandResult>) -> AppResult<Json<Value>> {
    let p = phone(&st, &h).await?;
    let kind: Option<String> = crate::db::query_scalar("SELECT kind FROM device_commands WHERE id = ? AND device_id = ?").bind(&id).bind(&p.id).fetch_optional(&st.db).await?;
    let kind = kind.ok_or(AppError::NotFound)?;
    let status = if b.ok { "Done" } else { "Failed" };
    crate::db::query("UPDATE device_commands SET status = ?, result = ?, done_at = ? WHERE id = ?")
        .bind(status).bind(b.result.as_deref().map(|r| r.chars().take(500).collect::<String>())).bind(now()).bind(&id).execute(&st.db).await?;
    event(&st.db, &p.tenant, &p.id, &format!("Command {kind}: {}", status.to_lowercase()), None, b.result.as_deref()).await;
    if kind == "wipe" && b.ok {
        // The phone is erasing itself: it can't check in again with this secret.
        crate::db::query("UPDATE devices SET state = 'Wiped', token_hash = NULL, tracking = 0 WHERE id = ?").bind(&p.id).execute(&st.db).await?;
        crate::db::query("UPDATE device_enrollments SET ended_at = ? WHERE device_id = ? AND ended_at IS NULL").bind(now()).bind(&p.id).execute(&st.db).await?;
    }
    realtime::publish_company(&p.tenant, "devices");
    Ok(Json(json!({"ok": true})))
}

// ================================================================== IT: register and device page

const LIST_SQL: &str = "SELECT d.id, d.asset_id, d.serial, d.imei, d.manufacturer, d.model, d.android_version, d.app_version, d.device_owner, d.can_lock, d.can_locate, d.state, d.lost, d.tracking,
       d.battery, d.charging, d.network, d.last_seen_at, d.enrolled_at, a.asset_tag, a.assigned_to, u.name AS assigned_name, u.avatar AS assigned_avatar,
       dep.name AS department
  FROM devices d LEFT JOIN it_assets a ON a.id = d.asset_id LEFT JOIN users u ON u.id = a.assigned_to LEFT JOIN departments dep ON dep.id = u.department_id";

async fn list(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("ops.devices", "view")?;
    let items = all(crate::db::query(&format!("{LIST_SQL} WHERE d.tenant_id = ? AND d.state != 'Retired' ORDER BY d.lost DESC, d.state = 'Needs verification' DESC, a.asset_tag")).bind(&u.tenant_id), &st.db).await?;
    let s = settings(&st.db, &u.tenant_id).await?;
    let stale = (Utc::now() - Duration::minutes(s.checkin_minutes * 4)).to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let phones: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM it_assets WHERE tenant_id = ? AND device_type IN ('Phone','Tablet')").bind(&u.tenant_id).fetch_one(&st.db).await?;
    let managed = items.iter().filter(|d| d["state"] == "Enrolled").count();
    let offline = items.iter().filter(|d| d["state"] == "Enrolled" && d["last_seen_at"].as_str().is_none_or(|t| t < stale.as_str())).count();
    Ok(Json(json!({
        "items": items, "stale_before": stale,
        "cards": {"phones": phones, "managed": managed, "offline": offline,
                  "verify": items.iter().filter(|d| d["state"] == "Needs verification").count(), "lost": items.iter().filter(|d| d["lost"] == 1).count()},
    })))
}

async fn detail(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("ops.devices", "view")?;
    let d = one(crate::db::query(&format!("{LIST_SQL} WHERE d.id = ? AND d.tenant_id = ?")).bind(&id).bind(&u.tenant_id), &st.db).await?.ok_or(AppError::NotFound)?;
    let enrollments = all(crate::db::query("SELECT method, serial, imei, matched_by, reset_detected, enrolled_at, ended_at FROM device_enrollments WHERE device_id = ? ORDER BY enrolled_at DESC").bind(&id), &st.db).await?;
    let commands = all(crate::db::query("SELECT c.id, c.kind, c.payload, c.status, c.result, c.created_at, c.delivered_at, c.done_at, u.name AS by_name FROM device_commands c LEFT JOIN users u ON u.id = c.created_by
                                    WHERE c.device_id = ? ORDER BY c.created_at DESC LIMIT 30").bind(&id), &st.db).await?;
    let events = all(crate::db::query("SELECT event, actor, detail, created_at FROM device_events WHERE device_id = ? ORDER BY id DESC LIMIT 60").bind(&id), &st.db).await?;
    let report = one(crate::db::query("SELECT id, reference, status FROM device_lost_reports WHERE device_id = ? AND status IN ('Reported','Tracking') ORDER BY reported_at DESC LIMIT 1").bind(&id), &st.db).await?;
    // Unlinked phones: which registered phones could this be?
    let candidates = if d["asset_id"].is_null() {
        all(crate::db::query("SELECT a.id, a.asset_tag, a.make, a.model, a.serial, u.name AS assigned_name FROM it_assets a LEFT JOIN users u ON u.id = a.assigned_to
                         WHERE a.tenant_id = ? AND a.device_type IN ('Phone','Tablet') AND NOT EXISTS (SELECT 1 FROM devices x WHERE x.asset_id = a.id AND x.state != 'Retired') ORDER BY a.asset_tag").bind(&u.tenant_id), &st.db).await?
    } else { vec![] };
    let s = settings(&st.db, &u.tenant_id).await?;
    Ok(Json(json!({
        "device": d, "enrollments": enrollments, "commands": commands, "events": events, "lost_report": report, "candidates": candidates,
        "checkin_minutes": s.checkin_minutes,
        "can": {"manage": u.perms.can("ops.devices", "manage"), "track": u.perms.can("ops.devices_track", "manage"), "track_view": u.perms.can("ops.devices_track", "view"), "wipe": u.perms.can("ops.devices_wipe", "manage")},
    })))
}

#[derive(Deserialize)]
struct VerifyBody { asset_id: Option<String> }

async fn verify(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<VerifyBody>) -> AppResult<Json<Value>> {
    u.require("ops.devices", "manage")?;
    let asset = req_str(&b.asset_id, "IT asset")?;
    let tag: Option<String> = crate::db::query_scalar("SELECT asset_tag FROM it_assets a WHERE a.id = ? AND a.tenant_id = ? AND a.device_type IN ('Phone','Tablet')
                                                  AND NOT EXISTS (SELECT 1 FROM devices d WHERE d.asset_id = a.id AND d.state != 'Retired' AND d.id != ?)")
        .bind(&asset).bind(&u.tenant_id).bind(&id).fetch_optional(&st.db).await?;
    let tag = tag.ok_or_else(|| bad("Choose a registered phone that isn't linked to another device."))?;
    let r = crate::db::query("UPDATE devices SET asset_id = ?, state = CASE WHEN state = 'Needs verification' THEN 'Enrolled' ELSE state END WHERE id = ? AND tenant_id = ?")
        .bind(&asset).bind(&id).bind(&u.tenant_id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(AppError::NotFound); }
    event(&st.db, &u.tenant_id, &id, "Verified and linked", Some(&u.name), Some(&tag)).await;
    u.audit(&st, "device.verified", Some(&tag), Some(&id)).await;
    Ok(Json(json!({"ok": true})))
}

#[derive(Deserialize)]
struct CommandBody { kind: Option<String>, message: Option<String>, confirm: Option<String> }

async fn send_command(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<CommandBody>) -> AppResult<Json<Value>> {
    let kind = req_str(&b.kind, "Command")?;
    if !COMMANDS.contains(&kind.as_str()) { return Err(bad("Unknown command.")); }
    match kind.as_str() {
        "wipe" => u.require("ops.devices_wipe", "manage")?,
        "ring" | "message" => u.require("ops.devices_track", "manage")?,
        _ => u.require_any(&[("ops.devices", "manage"), ("ops.devices_track", "manage")])?,
    }
    let row: Option<(String, Option<String>, Option<String>, i64)> = crate::db::query_as(
        "SELECT d.state, a.asset_tag, d.serial, d.device_owner FROM devices d LEFT JOIN it_assets a ON a.id = d.asset_id WHERE d.id = ? AND d.tenant_id = ?")
        .bind(&id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let (state, tag, serial, owner) = row.ok_or(AppError::NotFound)?;
    // A phone that isn't fully managed (linked from the app, not set up from a wiped phone) may
    // hold the person's own data: it is never wiped, and Android allows no lock-screen message.
    if owner == 0 && kind == "wipe" { return Err(bad("This phone isn't fully managed, so Vantora can't wipe it. Use Retire to unlink it from the company.")); }
    if owner == 0 && kind == "message" { return Err(bad("This phone isn't fully managed, so Android doesn't allow a lock-screen message. Use Lock now or Ring.")); }
    if !["Enrolled", "Needs verification"].contains(&state.as_str()) { return Err(bad("This phone is not enrolled, so it can't receive commands.")); }
    let name = tag.clone().or(serial).unwrap_or_else(|| "this phone".into());
    let payload = match kind.as_str() {
        "wipe" => {
            if b.confirm.as_deref().map(str::trim) != Some(name.as_str()) { return Err(bad(format!("Type {name} to confirm the wipe."))); }
            Some(json!({"reason": "Wiped by IT"}))
        }
        "message" => {
            let m = req_str(&b.message, "Message")?;
            if m.chars().count() > 200 { return Err(bad("Keep the message under 200 characters.")); }
            Some(json!({"message": m}))
        }
        "lock" => opt_msg(&b.message).map(|m| json!({"message": m})),
        _ => None,
    };
    let cid = queue(&st.db, &u.tenant_id, &id, &kind, payload, &u.id).await?;
    event(&st.db, &u.tenant_id, &id, &format!("Command sent: {kind}"), Some(&u.name), None).await;
    u.audit(&st, &format!("device.command.{kind}"), Some(&name), None).await;
    Ok(Json(json!({"id": cid})))
}

fn opt_msg(m: &Option<String>) -> Option<String> {
    m.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(|s| s.chars().take(200).collect())
}

async fn cancel_command(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require_any(&[("ops.devices", "manage"), ("ops.devices_track", "manage")])?;
    let r = crate::db::query("UPDATE device_commands SET status = 'Cancelled', done_at = ? WHERE id = ? AND tenant_id = ? AND status = 'Pending'")
        .bind(now()).bind(&id).bind(&u.tenant_id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(bad("Only commands the phone hasn't picked up yet can be cancelled.")); }
    u.audit(&st, "device.command.cancelled", Some(&id), None).await;
    Ok(Json(json!({"ok": true})))
}

async fn retire(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("ops.devices", "manage")?;
    let r = crate::db::query("UPDATE devices SET state = 'Retired', token_hash = NULL, tracking = 0 WHERE id = ? AND tenant_id = ? AND lost = 0")
        .bind(&id).bind(&u.tenant_id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(bad("Close the lost report before retiring this phone.")); }
    crate::db::query("UPDATE device_enrollments SET ended_at = ? WHERE device_id = ? AND ended_at IS NULL").bind(now()).bind(&id).execute(&st.db).await?;
    event(&st.db, &u.tenant_id, &id, "Retired", Some(&u.name), None).await;
    u.audit(&st, "device.retired", Some(&id), None).await;
    Ok(Json(json!({"ok": true})))
}

// ------------------------------------------------------------------ enrollment codes and settings

async fn enrollment(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("ops.devices", "manage")?;
    let codes = all(crate::db::query("SELECT c.id, c.label, c.created_at, c.expires_at, c.revoked_at, c.uses, u.name AS created_by_name FROM device_enrollment_codes c
                                 LEFT JOIN users u ON u.id = c.created_by WHERE c.tenant_id = ? ORDER BY c.created_at DESC LIMIT 30").bind(&u.tenant_id), &st.db).await?;
    let s = settings(&st.db, &u.tenant_id).await?;
    let apk = tokio::fs::metadata(apk_path()).await.ok().map(|m| m.len());
    Ok(Json(json!({"codes": codes, "server_url": s.server_url, "app_available": apk.is_some(), "app_size": apk, "now": now()})))
}

#[derive(Deserialize)]
struct CodeBody { label: Option<String>, days: Option<i64>, server_url: Option<String> }

pub fn valid_server_url(s: &str) -> bool {
    (s.starts_with("https://") || s.starts_with("http://")) && s.len() <= 200 && !s.contains(char::is_whitespace) && !s.ends_with('/')
}

/// Android QR provisioning payload: Android downloads our app, checks it, makes it Device Owner
/// and hands it the server address and enrollment code.
pub fn provisioning_payload(server: &str, code: &str, apk_sha256_b64url: &str, sig_sha256_b64url: Option<&str>) -> Value {
    let mut p = json!({
        "android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME": ADMIN_COMPONENT,
        "android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION": format!("{server}/api/device/app.apk"),
        "android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_CHECKSUM": apk_sha256_b64url,
        "android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED": true,
        "android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE": {"server": server, "code": code},
    });
    if let Some(sig) = sig_sha256_b64url {
        p["android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM"] = json!(sig);
    }
    p
}

async fn create_code(State(st): State<AppState>, u: AuthUser, Json(b): Json<CodeBody>) -> AppResult<Json<Value>> {
    u.require("ops.devices", "manage")?;
    let days = b.days.unwrap_or(7);
    if !(1..=90).contains(&days) { return Err(bad("A code can be valid for 1 to 90 days.")); }
    let server = req_str(&b.server_url, "Server address")?.trim_end_matches('/').to_string();
    if !valid_server_url(&server) { return Err(bad("Enter the address phones use to reach Vantora, e.g. https://vantora.yourcompany.co.zw")); }
    let apk = tokio::fs::read(apk_path()).await.map_err(|_| bad("The Vantora app hasn't been built on this server yet (mobile/dist/vantora.apk). To manage a phone that already has the app, use Add phone."))?;
    let code = random_token();
    let id = new_id();
    crate::db::query("INSERT INTO device_enrollment_codes (id, tenant_id, code_hash, label, created_by, created_at, expires_at) VALUES (?,?,?,?,?,?,?)")
        .bind(&id).bind(&u.tenant_id).bind(sha256_hex(code.as_bytes())).bind(opt_msg(&b.label)).bind(&u.id).bind(now()).bind(in_future(Duration::days(days)))
        .execute(&st.db).await?;
    crate::db::query("INSERT INTO device_settings (tenant_id, server_url, updated_by, updated_at) VALUES (?,?,?,?)
                 ON CONFLICT (tenant_id) DO UPDATE SET server_url = excluded.server_url")
        .bind(&u.tenant_id).bind(&server).bind(&u.id).bind(now()).execute(&st.db).await?;
    // Signing certificate digest written by the build script (hex), if present.
    let sig = tokio::fs::read_to_string(apk_path().with_extension("sig")).await.ok()
        .and_then(|h| hex::decode(h.trim().replace(':', "")).ok()).map(|b| b64url(&b));
    let payload = provisioning_payload(&server, &code, &b64url(&Sha256::digest(&apk)), sig.as_deref());
    let qr = qrcode::QrCode::with_error_correction_level(payload.to_string().as_bytes(), qrcode::EcLevel::L)
        .map_err(|e| AppError::Internal(anyhow::anyhow!("qr: {e}")))?
        .render::<qrcode::render::svg::Color>().min_dimensions(320, 320).quiet_zone(true).build();
    u.audit(&st, "device.enrollment_code_created", opt_msg(&b.label).as_deref(), Some(&format!("{days} days"))).await;
    Ok(Json(json!({"id": id, "code": code, "server_url": server, "qr_svg": qr, "payload": payload, "expires_at": in_future(Duration::days(days))})))
}

// ------------------------------------------------------------------ add a phone (portal)

async fn invites(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("ops.devices", "manage")?;
    let items = all(crate::db::query(
        "SELECT i.id, i.user_id, us.name AS user_name, us.email AS user_email, i.asset_id, a.asset_tag, i.device_id, i.created_at, i.used_at, i.cancelled_at, c.name AS created_by_name
         FROM device_invites i JOIN users us ON us.id = i.user_id LEFT JOIN it_assets a ON a.id = i.asset_id LEFT JOIN users c ON c.id = i.created_by
         WHERE i.tenant_id = ? AND (i.used_at IS NULL AND i.cancelled_at IS NULL OR i.created_at > ?) ORDER BY i.created_at DESC LIMIT 100")
        .bind(&u.tenant_id).bind(in_future(Duration::days(-30))), &st.db).await?;
    let people = all(crate::db::query("SELECT id, name, email FROM users WHERE tenant_id = ? AND status = 'active' AND role <> 'garage' ORDER BY name").bind(&u.tenant_id), &st.db).await?;
    let phones = all(crate::db::query("SELECT a.id, a.asset_tag, a.make, a.model, a.serial, a.assigned_to FROM it_assets a WHERE a.tenant_id = ? AND a.device_type IN ('Phone','Tablet')
                                   AND NOT EXISTS (SELECT 1 FROM devices d WHERE d.asset_id = a.id AND d.state != 'Retired') ORDER BY a.asset_tag").bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({"items": items, "people": people, "phones": phones})))
}

#[derive(Deserialize)]
struct InviteBody { user_id: Option<String>, asset_id: Option<String> }

async fn add_invite(State(st): State<AppState>, u: AuthUser, Json(b): Json<InviteBody>) -> AppResult<Json<Value>> {
    u.require("ops.devices", "manage")?;
    let user = req_str(&b.user_id, "Employee")?;
    let name: Option<String> = crate::db::query_scalar("SELECT name FROM users WHERE id = ? AND tenant_id = ? AND status = 'active'").bind(&user).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let name = name.ok_or_else(|| bad("Choose an active employee."))?;
    let asset = b.asset_id.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(String::from);
    if let Some(a) = &asset {
        let ok: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM it_assets a WHERE a.id = ? AND a.tenant_id = ? AND a.device_type IN ('Phone','Tablet')
                                   AND NOT EXISTS (SELECT 1 FROM devices d WHERE d.asset_id = a.id AND d.state != 'Retired')").bind(a).bind(&u.tenant_id).fetch_one(&st.db).await?;
        if ok == 0 { return Err(bad("That phone is not free: choose another, or leave it empty to register the phone when it links.")); }
    }
    // One waiting phone per person: a new one replaces the old.
    crate::db::query("UPDATE device_invites SET cancelled_at = ? WHERE tenant_id = ? AND user_id = ? AND used_at IS NULL AND cancelled_at IS NULL")
        .bind(now()).bind(&u.tenant_id).bind(&user).execute(&st.db).await?;
    let id = new_id();
    crate::db::query("INSERT INTO device_invites (id, tenant_id, user_id, asset_id, created_by, created_at) VALUES (?,?,?,?,?,?)")
        .bind(&id).bind(&u.tenant_id).bind(&user).bind(&asset).bind(&u.id).bind(now()).execute(&st.db).await?;
    u.audit(&st, "device.invited", Some(&name), asset.as_deref()).await;
    realtime::publish_company(&u.tenant_id, "devices");
    Ok(Json(json!({"id": id})))
}

async fn cancel_invite(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("ops.devices", "manage")?;
    let n = crate::db::query("UPDATE device_invites SET cancelled_at = ? WHERE id = ? AND tenant_id = ? AND used_at IS NULL AND cancelled_at IS NULL")
        .bind(now()).bind(&id).bind(&u.tenant_id).execute(&st.db).await?.rows_affected();
    if n == 0 { return Err(AppError::NotFound); }
    u.audit(&st, "device.invite_cancelled", Some(&id), None).await;
    Ok(Json(json!({"ok": true})))
}

async fn revoke_code(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("ops.devices", "manage")?;
    let r = crate::db::query("UPDATE device_enrollment_codes SET revoked_at = ? WHERE id = ? AND tenant_id = ? AND revoked_at IS NULL").bind(now()).bind(&id).bind(&u.tenant_id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(AppError::NotFound); }
    u.audit(&st, "device.enrollment_code_revoked", Some(&id), None).await;
    Ok(Json(json!({"ok": true})))
}

async fn get_settings(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("ops.devices", "view")?;
    let raw = one(crate::db::query("SELECT checkin_minutes, lost_interval_seconds, retention_days, lost_message, support_phone, block_factory_reset, server_url FROM device_settings WHERE tenant_id = ?").bind(&u.tenant_id), &st.db).await?;
    Ok(Json(raw.unwrap_or_else(|| json!({"checkin_minutes": 15, "lost_interval_seconds": 60, "retention_days": 30,
        "lost_message": "This phone belongs to {company} and has been reported lost. Please call IT support.", "support_phone": null, "block_factory_reset": 1, "server_url": null}))))
}

#[derive(Deserialize)]
struct SettingsBody { checkin_minutes: Option<i64>, lost_interval_seconds: Option<i64>, retention_days: Option<i64>, lost_message: Option<String>, support_phone: Option<String>, block_factory_reset: Option<bool> }

async fn put_settings(State(st): State<AppState>, u: AuthUser, Json(b): Json<SettingsBody>) -> AppResult<Json<Value>> {
    u.require("ops.devices", "manage")?;
    let c = b.checkin_minutes.unwrap_or(15);
    let l = b.lost_interval_seconds.unwrap_or(60);
    let r = b.retention_days.unwrap_or(30);
    if !(15..=240).contains(&c) { return Err(bad("Check-in must be every 15 to 240 minutes (Android doesn't allow more often).")); }
    if !(30..=900).contains(&l) { return Err(bad("Lost-mode location interval must be 30 to 900 seconds.")); }
    if !(1..=365).contains(&r) { return Err(bad("Keep location history for 1 to 365 days.")); }
    let msg = req_str(&b.lost_message, "Lost-phone message")?;
    if msg.chars().count() > 200 { return Err(bad("Keep the lost-phone message under 200 characters.")); }
    crate::db::query("INSERT INTO device_settings (tenant_id, checkin_minutes, lost_interval_seconds, retention_days, lost_message, support_phone, block_factory_reset, updated_by, updated_at)
                 VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT (tenant_id) DO UPDATE SET checkin_minutes = excluded.checkin_minutes, lost_interval_seconds = excluded.lost_interval_seconds,
                 retention_days = excluded.retention_days, lost_message = excluded.lost_message, support_phone = excluded.support_phone,
                 block_factory_reset = excluded.block_factory_reset, updated_by = excluded.updated_by, updated_at = excluded.updated_at")
        .bind(&u.tenant_id).bind(c).bind(l).bind(r).bind(&msg).bind(opt_msg(&b.support_phone)).bind(b.block_factory_reset.unwrap_or(true) as i64).bind(&u.id).bind(now())
        .execute(&st.db).await?;
    u.audit(&st, "device.settings_updated", None, Some(&format!("check-in {c} min, lost every {l} s, keep {r} days"))).await;
    Ok(Json(json!({"ok": true})))
}

// ================================================================== lost phones

#[derive(Deserialize)]
struct LostBody { asset_id: Option<String>, lost_on: Option<String>, last_place: Option<String>, circumstances: Option<String> }

/// Employees report their own assigned phone; IT can report any company phone.
async fn report_lost(State(st): State<AppState>, u: AuthUser, Json(b): Json<LostBody>) -> AppResult<Json<Value>> {
    let asset = req_str(&b.asset_id, "Phone")?;
    let row: Option<(String, String, Option<String>, String)> = crate::db::query_as(
        "SELECT asset_tag, device_type, assigned_to, make || ' ' || model FROM it_assets WHERE id = ? AND tenant_id = ?")
        .bind(&asset).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let (tag, dtype, owner, label) = row.ok_or(AppError::NotFound)?;
    let it = u.perms.can("ops.devices", "manage") || u.perms.can("ops.devices_track", "manage");
    if !it && !(u.perms.can("emp.assets", "view") && owner.as_deref() == Some(u.id.as_str())) { return Err(AppError::NotFound); }
    if !["Phone", "Tablet"].contains(&dtype.as_str()) { return Err(bad("Only phones and tablets can be reported lost here. Tell IT about other devices.")); }
    let open: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM device_lost_reports WHERE asset_id = ? AND status IN ('Reported','Tracking')").bind(&asset).fetch_one(&st.db).await?;
    if open > 0 { return Err(bad("This phone is already reported lost.")); }
    let device: Option<String> = crate::db::query_scalar("SELECT id FROM devices WHERE asset_id = ? AND state IN ('Enrolled','Needs verification')").bind(&asset).fetch_optional(&st.db).await?;
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM device_lost_reports WHERE tenant_id = ?").bind(&u.tenant_id).fetch_one(&st.db).await?;
    let reference = format!("LOST-{:04}", n + 1);
    let id = new_id();
    crate::db::query("INSERT INTO device_lost_reports (id, tenant_id, reference, device_id, asset_id, reported_by, reported_at, lost_on, last_place, circumstances, status)
                 VALUES (?,?,?,?,?,?,?,?,?,?, 'Reported')")
        .bind(&id).bind(&u.tenant_id).bind(&reference).bind(&device).bind(&asset).bind(&u.id).bind(now())
        .bind(b.lost_on.as_deref().filter(|s| !s.is_empty())).bind(opt_msg(&b.last_place)).bind(b.circumstances.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(|s| s.chars().take(2000).collect::<String>()))
        .execute(&st.db).await?;
    crate::db::query("UPDATE it_assets SET status = 'Lost' WHERE id = ?").bind(&asset).execute(&st.db).await?;
    if let Some(d) = &device {
        crate::db::query("UPDATE devices SET lost = 1 WHERE id = ?").bind(d).execute(&st.db).await?;
        event(&st.db, &u.tenant_id, d, "Reported lost", Some(&u.name), Some(&reference)).await;
    }
    let trackers = notify::people_with(&st.db, &u.tenant_id, "ops.devices_track", "manage").await;
    notify::send(&st, &u.tenant_id, &trackers, &Note {
        kind: "device.lost", title: format!("Phone reported lost: {tag}"),
        body: format!("{} reported {label} lost.{}", u.name, if device.is_some() { " It is managed — you can start tracking." } else { " It is not enrolled, so it can't be tracked." }),
        link: Some(format!("/it-assets/lost/{id}")), dedupe: None,
    }).await;
    u.audit(&st, "device.reported_lost", Some(&tag), Some(&reference)).await;
    Ok(Json(json!({"id": id, "reference": reference, "managed": device.is_some()})))
}

#[derive(Deserialize)]
struct LostQ { status: Option<String> }

async fn lost_reports(State(st): State<AppState>, u: AuthUser, Query(q): Query<LostQ>) -> AppResult<Json<Value>> {
    u.require("ops.devices_track", "view")?;
    let open = q.status.as_deref() != Some("all");
    let items = all(crate::db::query(
        "SELECT r.id, r.reference, r.status, r.reported_at, r.lost_on, r.last_place, r.tracking_started_at, r.closed_at, r.outcome, r.device_id,
                a.asset_tag, a.make || ' ' || a.model AS phone, o.name AS assigned_name, rb.name AS reported_by_name,
                d.last_seen_at, d.last_location_at, d.battery
         FROM device_lost_reports r JOIN it_assets a ON a.id = r.asset_id LEFT JOIN users o ON o.id = a.assigned_to LEFT JOIN users rb ON rb.id = r.reported_by
         LEFT JOIN devices d ON d.id = r.device_id
         WHERE r.tenant_id = ? AND (? = 0 OR r.status IN ('Reported','Tracking')) ORDER BY r.status = 'Tracking' DESC, r.reported_at DESC"
    ).bind(&u.tenant_id).bind(open as i64), &st.db).await?;
    Ok(Json(json!({"items": items})))
}

async fn lost_report(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("ops.devices_track", "view")?;
    let r = one(crate::db::query(
        "SELECT r.*, a.asset_tag, a.make || ' ' || a.model AS phone, a.serial AS asset_serial, o.name AS assigned_name, o.email AS assigned_email,
                rb.name AS reported_by_name, ts.name AS tracking_started_by_name, cb.name AS closed_by_name,
                d.last_seen_at, d.last_lat, d.last_lng, d.last_accuracy, d.last_location_at, d.battery, d.charging, d.network, d.state AS device_state, d.tracking, d.device_owner
         FROM device_lost_reports r JOIN it_assets a ON a.id = r.asset_id LEFT JOIN users o ON o.id = a.assigned_to LEFT JOIN users rb ON rb.id = r.reported_by
         LEFT JOIN users ts ON ts.id = r.tracking_started_by LEFT JOIN users cb ON cb.id = r.closed_by LEFT JOIN devices d ON d.id = r.device_id
         WHERE r.id = ? AND r.tenant_id = ?"
    ).bind(&id).bind(&u.tenant_id), &st.db).await?.ok_or(AppError::NotFound)?;
    let trail = all(crate::db::query("SELECT lat, lng, accuracy, battery, recorded_at FROM device_locations WHERE report_id = ? ORDER BY recorded_at DESC LIMIT 1000").bind(&id), &st.db).await?;
    let commands = match r["device_id"].as_str() {
        Some(d) => all(crate::db::query("SELECT c.id, c.kind, c.status, c.result, c.created_at, c.done_at, u.name AS by_name FROM device_commands c LEFT JOIN users u ON u.id = c.created_by
                                    WHERE c.device_id = ? AND c.created_at >= ? ORDER BY c.created_at DESC").bind(d).bind(r["reported_at"].as_str().unwrap_or("")), &st.db).await?,
        None => vec![],
    };
    let s = settings(&st.db, &u.tenant_id).await?;
    Ok(Json(json!({"report": r, "trail": trail, "commands": commands, "lost_message": s.lost_message, "checkin_minutes": s.checkin_minutes,
                   "lost_interval_seconds": s.lost_interval_seconds, "retention_days": s.retention_days,
                   "can": {"track": u.perms.can("ops.devices_track", "manage"), "wipe": u.perms.can("ops.devices_wipe", "manage")}})))
}

#[derive(Deserialize)]
struct TrackBody { reason: Option<String>, lock: Option<bool> }

async fn start_tracking(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<TrackBody>) -> AppResult<Json<Value>> {
    u.require("ops.devices_track", "manage")?;
    let reason = req_str(&b.reason, "Reason")?;
    let row: Option<(String, Option<String>, String, Option<String>)> = crate::db::query_as(
        "SELECT r.reference, r.device_id, a.asset_tag, a.assigned_to FROM device_lost_reports r JOIN it_assets a ON a.id = r.asset_id
         WHERE r.id = ? AND r.tenant_id = ? AND r.status = 'Reported'")
        .bind(&id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let (reference, device, tag, owner) = row.ok_or_else(|| bad("Tracking can only start on a report that is open and not already being tracked."))?;
    let device = device.ok_or_else(|| bad("This phone isn't enrolled in Vantora, so it can't be tracked."))?;
    crate::db::query("UPDATE device_lost_reports SET status = 'Tracking', tracking_reason = ?, tracking_started_by = ?, tracking_started_at = ? WHERE id = ?")
        .bind(reason.chars().take(500).collect::<String>()).bind(&u.id).bind(now()).bind(&id).execute(&st.db).await?;
    crate::db::query("UPDATE devices SET tracking = 1, lost = 1 WHERE id = ?").bind(&device).execute(&st.db).await?;
    if b.lock.unwrap_or(true) {
        queue(&st.db, &u.tenant_id, &device, "lock", None, &u.id).await?;
    }
    event(&st.db, &u.tenant_id, &device, "Tracking started", Some(&u.name), Some(&reason)).await;
    // The person the phone is assigned to is told (tracking is never hidden).
    if let Some(o) = owner {
        notify::send(&st, &u.tenant_id, &[o], &Note {
            kind: "device.tracking", title: format!("IT is locating your lost phone ({tag})"),
            body: "Location is collected only until the phone is found or the report is closed.".into(), link: Some("/my-assets".into()), dedupe: None,
        }).await;
    }
    u.audit(&st, "device.tracking_started", Some(&tag), Some(&format!("{reference}: {reason}"))).await;
    Ok(Json(json!({"ok": true})))
}

#[derive(Deserialize)]
struct CloseBody { outcome: Option<String>, note: Option<String> }

async fn close_report(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<CloseBody>) -> AppResult<Json<Value>> {
    u.require("ops.devices_track", "manage")?;
    let outcome = req_str(&b.outcome, "Outcome")?;
    if !["Found", "Not recovered"].contains(&outcome.as_str()) { return Err(bad("Choose Found or Not recovered.")); }
    let row: Option<(String, Option<String>, String, String, Option<String>)> = crate::db::query_as(
        "SELECT r.reference, r.device_id, r.asset_id, a.asset_tag, a.assigned_to FROM device_lost_reports r JOIN it_assets a ON a.id = r.asset_id
         WHERE r.id = ? AND r.tenant_id = ? AND r.status IN ('Reported','Tracking')")
        .bind(&id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let (reference, device, asset, tag, owner) = row.ok_or_else(|| bad("This report is already closed."))?;
    crate::db::query("UPDATE device_lost_reports SET status = ?, closed_by = ?, closed_at = ?, outcome = ? WHERE id = ?")
        .bind(&outcome).bind(&u.id).bind(now()).bind(opt_msg(&b.note)).bind(&id).execute(&st.db).await?;
    let asset_status = if outcome == "Found" { if owner.is_some() { "Assigned" } else { "In stock" } } else { "Lost" };
    crate::db::query("UPDATE it_assets SET status = ? WHERE id = ?").bind(asset_status).bind(&asset).execute(&st.db).await?;
    if let Some(d) = &device {
        // The phone leaves lost mode at its next check-in and stops sending location.
        crate::db::query("UPDATE devices SET tracking = 0, lost = 0 WHERE id = ?").bind(d).execute(&st.db).await?;
        event(&st.db, &u.tenant_id, d, &format!("Lost report closed: {outcome}"), Some(&u.name), opt_msg(&b.note).as_deref()).await;
    }
    if let Some(o) = owner {
        notify::send(&st, &u.tenant_id, &[o], &Note {
            kind: "device.lost_closed", title: format!("Lost phone {tag}: {}", outcome.to_lowercase()),
            body: "Location tracking has stopped.".into(), link: Some("/my-assets".into()), dedupe: None,
        }).await;
    }
    u.audit(&st, "device.lost_closed", Some(&tag), Some(&format!("{reference}: {outcome}"))).await;
    Ok(Json(json!({"ok": true})))
}

// ================================================================== retention

/// Deletes location history older than each company's retention period, except for phones
/// still being tracked.
pub async fn purge_locations(db: &PgPool) -> u64 {
    crate::db::query(
        "DELETE FROM device_locations WHERE id IN (
           SELECT l.id FROM device_locations l JOIN devices d ON d.id = l.device_id LEFT JOIN device_settings s ON s.tenant_id = l.tenant_id
           WHERE d.tracking = 0 AND l.received_at < iso(now() - make_interval(days => COALESCE(s.retention_days, 30)::int)))")
        .execute(db).await.map(|r| r.rows_affected()).unwrap_or(0)
}

pub fn spawn_housekeeping(db: PgPool) {
    tokio::spawn(async move {
        loop {
            let n = purge_locations(&db).await;
            if n > 0 { tracing::info!("device location history purged: {n} points"); }
            // Last location on the device row follows the same rule.
            let _ = crate::db::query("UPDATE devices SET last_lat = NULL, last_lng = NULL, last_accuracy = NULL
                                 WHERE tracking = 0 AND last_lat IS NOT NULL AND NOT EXISTS (SELECT 1 FROM device_locations l WHERE l.device_id = devices.id)").execute(&db).await;
            tokio::time::sleep(std::time::Duration::from_secs(3600)).await;
        }
    });
}

pub fn routes() -> Router<AppState> {
    Router::new()
        // The phone
        .route("/api/device/app.apk", get(app_apk))
        .route("/api/device/enroll", post(enroll))
        .route("/api/device/link", post(link_from_app))
        .route("/api/devices/invites", get(invites).post(add_invite))
        .route("/api/devices/invites/{id}", delete(cancel_invite))
        .route("/api/device/checkin", post(checkin))
        .route("/api/device/locations", post(locations))
        .route("/api/device/commands/{id}", post(command_result))
        // IT
        .route("/api/devices", get(list))
        .route("/api/devices/enrollment", get(enrollment).post(create_code))
        .route("/api/devices/enrollment/{id}", delete(revoke_code))
        .route("/api/devices/settings", get(get_settings).put(put_settings))
        .route("/api/devices/lost", get(lost_reports).post(report_lost))
        .route("/api/devices/lost/{id}", get(lost_report))
        .route("/api/devices/lost/{id}/track", post(start_tracking))
        .route("/api/devices/lost/{id}/close", post(close_report))
        .route("/api/devices/commands/{id}", delete(cancel_command))
        .route("/api/devices/{id}", get(detail))
        .route("/api/devices/{id}/verify", post(verify))
        .route("/api/devices/{id}/commands", post(send_command))
        .route("/api/devices/{id}/retire", post(retire))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64url_matches_rfc4648() {
        assert_eq!(b64url(b""), "");
        assert_eq!(b64url(b"f"), "Zg");
        assert_eq!(b64url(b"fo"), "Zm8");
        assert_eq!(b64url(b"foo"), "Zm9v");
        assert_eq!(b64url(&[0xfb, 0xff]), "-_8");
    }

    #[test]
    fn qr_payload_has_what_android_needs() {
        let p = provisioning_payload("https://ops.example.co.zw", "abc", "SUM", None);
        assert_eq!(p["android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME"], ADMIN_COMPONENT);
        assert_eq!(p["android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION"], "https://ops.example.co.zw/api/device/app.apk");
        assert_eq!(p["android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE"]["code"], "abc");
        assert!(p.get("android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM").is_none());
        assert!(valid_server_url("http://10.0.2.2:8080") && !valid_server_url("ops.example") && !valid_server_url("https://x/"));
    }
}
