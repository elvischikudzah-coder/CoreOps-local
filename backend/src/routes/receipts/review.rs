//! Finance receipt review: per-person queues of scanned receipts, reviewed one at a time
//! (uploaded file, processed cut-out and extracted values side by side → approve / reject).
//!
//! Only one finance person reviews a person's receipts at a time. Each person whose receipts
//! are reviewed has a review task (`ocr_review_tasks`): its owner is whoever was assigned to it
//! by a colleague, or whoever opened the review first. While the review screen is open it sends
//! a heartbeat; anyone else opening that person sees "X is reviewing now" and gets a read-only view.

use axum::{
    Json, Router,
    body::Body,
    extract::{Path, State},
    http::header,
    response::Response,
    routing::{get, post},
};
use chrono::{Duration, SecondsFormat, Utc};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    auth::AuthUser,
    db::{all, one},
    error::{AppError, AppResult, bad},
    perms,
    routes::receipts::ocr::RECEIPT_COLS,
    state::AppState,
    util::*,
};

/// A reviewer counts as "reviewing now" for this long after their last heartbeat.
const ACTIVE_SECS: i64 = 120;

fn active_cutoff() -> String {
    (Utc::now() - Duration::seconds(ACTIVE_SECS)).to_rfc3339_opts(SecondsFormat::Secs, true)
}

fn is_active(last: Option<&str>) -> bool {
    last.map(|t| t > active_cutoff().as_str()).unwrap_or(false)
}

/// The review task for one person, as the browser sees it.
async fn task_json(st: &AppState, u: &AuthUser, subject: &str) -> AppResult<Value> {
    let t = one(crate::db::query(
        "SELECT t.reviewer_id, rv.name AS reviewer_name, t.assigned_at, t.last_active_at, ab.name AS assigned_by_name, t.assigned_by
         FROM ocr_review_tasks t LEFT JOIN users rv ON rv.id = t.reviewer_id LEFT JOIN users ab ON ab.id = t.assigned_by
         WHERE t.tenant_id = ? AND t.subject_user_id = ?",
    ).bind(&u.tenant_id).bind(subject), &st.db).await?;
    let Some(mut t) = t else { return Ok(json!({"reviewer_id": null, "mine": false, "active": false})) };
    let active = is_active(t["last_active_at"].as_str());
    let mine = t["reviewer_id"].as_str() == Some(u.id.as_str());
    t["active"] = json!(active);
    t["mine"] = json!(mine);
    Ok(t)
}

/// Finance people who may review receipts (for "Assign to").
async fn reviewers(st: &AppState, tenant: &str) -> AppResult<Vec<Value>> {
    let rows: Vec<(String, String, String, String)> = crate::db::query_as(
        "SELECT id, name, email, role FROM users WHERE tenant_id = ? AND status = 'active' ORDER BY name",
    ).bind(tenant).fetch_all(&st.db).await?;
    let mut out = vec![];
    for (id, name, email, role) in rows {
        let p = perms::effective(&st.db, tenant, &id, &role).await?;
        if p.can("fin.ocr", "approve") { out.push(json!({"id": id, "name": name, "email": email})); }
    }
    Ok(out)
}

/// Someone may review their own receipts only when nobody else in the company can review
/// receipts (a one-person finance team); otherwise a colleague has to.
async fn may_review_own(st: &AppState, u: &AuthUser) -> AppResult<bool> {
    Ok(!reviewers(st, &u.tenant_id).await?.iter().any(|r| r["id"].as_str() != Some(u.id.as_str())))
}

async fn subject_exists(st: &AppState, u: &AuthUser, id: &str) -> AppResult<()> {
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM users WHERE id = ? AND tenant_id = ?").bind(id).bind(&u.tenant_id).fetch_one(&st.db).await?;
    if n == 0 { return Err(AppError::NotFound); }
    Ok(())
}

// ------------------------------------------------------------------ people

async fn people(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("fin.ocr", "approve")?;
    let mut items = all(crate::db::query(
        "SELECT u.id, u.name, u.email, d.name AS department, u.avatar, EXISTS (SELECT 1 FROM departments hd WHERE hd.head_user_id = u.id) AS is_head,
                COUNT(r.id) AS receipts,
                SUM(r.status IN ('Extracted', 'Confirmed')) AS pending,
                SUM(r.status = 'Approved') AS approved,
                SUM(r.status = 'Rejected') AS rejected,
                SUM(r.confidence = 'high') AS high, SUM(r.confidence = 'medium') AS medium, SUM(r.confidence = 'low') AS low,
                MAX(r.created_at) AS last_upload,
                t.reviewer_id, rv.name AS reviewer_name, t.assigned_at, t.last_active_at, ab.name AS assigned_by_name
         FROM ocr_receipts r
         JOIN users u ON u.id = r.user_id
         LEFT JOIN departments d ON d.id = u.department_id
         LEFT JOIN ocr_review_tasks t ON t.tenant_id = r.tenant_id AND t.subject_user_id = u.id
         LEFT JOIN users rv ON rv.id = t.reviewer_id
         LEFT JOIN users ab ON ab.id = t.assigned_by
         WHERE r.tenant_id = ?
         GROUP BY u.id, d.name, t.reviewer_id, rv.name, t.assigned_at, t.last_active_at, ab.name
         ORDER BY pending DESC, u.name",
    ).bind(&u.tenant_id), &st.db).await?;
    for p in items.iter_mut() {
        let active = is_active(p["last_active_at"].as_str());
        p["active"] = json!(active);
        p["mine"] = json!(p["reviewer_id"].as_str() == Some(u.id.as_str()));
    }
    Ok(Json(json!({"items": items, "me": u.id, "reviewers": reviewers(&st, &u.tenant_id).await?})))
}

/// Finance people who may look at everyone's receipts (reviewing them needs fin.ocr approve).
fn sees_receipts(u: &AuthUser) -> AppResult<()> {
    u.require_any(&[("fin.ocr", "view"), ("fin.ocr", "approve"), ("fin.expenses", "view")])
}

const RECEIPT_SELECT: &str = "SELECT {RECEIPT_COLS}, r.created_at, d.original_name AS document, d.mime, d.pages, rb.name AS reviewed_by_name,
                d.source_receipt_id, e.reference AS claim_ref, e.merchant AS claim_merchant, e.amount/100.0::float8 AS claim_amount,
                e.currency AS claim_currency, e.expense_date AS claim_date, e.status AS claim_status,
                COALESCE(r.status = 'Approved' OR e.status IN ('Approved','Paid') OR (e.status = 'Auto-approved' AND e.decided_by IS NOT NULL), FALSE) AS locked
         FROM ocr_receipts r JOIN ocr_documents d ON d.id = r.document_id LEFT JOIN users rb ON rb.id = r.reviewed_by
         LEFT JOIN expenses e ON e.receipt_id = d.source_receipt_id AND d.source_receipt_id IS NOT NULL";

async fn person(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    sees_receipts(&u)?;
    let p = one(crate::db::query(
        "SELECT u.id, u.name, u.email, u.job_title, d.name AS department, COALESCE(u.department_id, 'none') AS department_id, u.avatar, EXISTS (SELECT 1 FROM departments hd WHERE hd.head_user_id = u.id) AS is_head FROM users u LEFT JOIN departments d ON d.id = u.department_id
         WHERE u.id = ? AND u.tenant_id = ?",
    ).bind(&id).bind(&u.tenant_id), &st.db).await?.ok_or(AppError::NotFound)?;
    let mut receipts = all(crate::db::query(&format!("{} WHERE r.tenant_id = ? AND r.user_id = ? ORDER BY d.created_at DESC, r.seq", RECEIPT_SELECT.replace("{RECEIPT_COLS}", RECEIPT_COLS)))
        .bind(&u.tenant_id).bind(&id), &st.db).await?;
    crate::routes::employee::hub::add_changes(&st, &u.tenant_id, &mut receipts, "id").await?;
    // Files with no receipt read from them (still being read, unreadable, or not a receipt):
    // Finance can open them and type the values in.
    let files = all(crate::db::query(
        "SELECT d.id, d.original_name, d.mime, d.status, d.error, d.pages, d.created_at, d.source_receipt_id, e.reference AS claim_ref,
                e.merchant AS claim_merchant, e.amount/100.0::float8 AS claim_amount, e.currency AS claim_currency, e.expense_date AS claim_date
         FROM ocr_documents d LEFT JOIN expenses e ON e.receipt_id = d.source_receipt_id AND d.source_receipt_id IS NOT NULL
         WHERE d.tenant_id = ? AND d.user_id = ? AND NOT EXISTS (SELECT 1 FROM ocr_receipts r WHERE r.document_id = d.id)
         ORDER BY d.created_at DESC",
    ).bind(&u.tenant_id).bind(&id), &st.db).await?;
    Ok(Json(json!({
        "person": p,
        "receipts": receipts,
        "files": files,
        "can_review": u.perms.can("fin.ocr", "approve"),
        "may_review_own": u.perms.can("fin.ocr", "approve") && may_review_own(&st, &u).await?,
        "task": task_json(&st, &u, &id).await?,
        "reviewers": reviewers(&st, &u.tenant_id).await?,
        "me": u.id,
    })))
}

// ------------------------------------------------------------------ task: start, heartbeat, leave, assign

#[derive(Deserialize, Default)]
struct StartBody { take_over: Option<bool> }

/// Opens the review of one person's receipts. Takes the task when it is free (or already ours);
/// refuses when someone else is reviewing right now; when it is assigned to someone else who is
/// not active, it can be taken over only on purpose (`take_over`).
async fn start(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, body: Option<Json<StartBody>>) -> AppResult<Json<Value>> {
    u.require("fin.ocr", "approve")?;
    subject_exists(&st, &u, &id).await?;
    let take_over = body.map(|b| b.0.take_over.unwrap_or(false)).unwrap_or(false);
    let t = task_json(&st, &u, &id).await?;
    let holder = t["reviewer_id"].as_str().map(String::from);
    if let Some(h) = &holder {
        if h != &u.id {
            let name = t["reviewer_name"].as_str().unwrap_or("Someone");
            if t["active"].as_bool() == Some(true) {
                return Err(AppError::Conflict(format!("{name} is reviewing these receipts right now. You can look, but not approve, until they finish.")));
            }
            if !take_over {
                return Err(AppError::Conflict(format!("This review is assigned to {name}. Take it over only if you agreed this with them.")));
            }
        }
    }
    let n = now();
    crate::db::query(
        "INSERT INTO ocr_review_tasks (tenant_id, subject_user_id, reviewer_id, assigned_by, assigned_at, last_active_at) VALUES (?,?,?,?,?,?)
         ON CONFLICT (tenant_id, subject_user_id) DO UPDATE SET
           reviewer_id = excluded.reviewer_id,
           assigned_by = CASE WHEN ocr_review_tasks.reviewer_id = excluded.reviewer_id THEN ocr_review_tasks.assigned_by ELSE excluded.assigned_by END,
           assigned_at = CASE WHEN ocr_review_tasks.reviewer_id = excluded.reviewer_id THEN ocr_review_tasks.assigned_at ELSE excluded.assigned_at END,
           last_active_at = excluded.last_active_at",
    ).bind(&u.tenant_id).bind(&id).bind(&u.id).bind(&u.id).bind(&n).bind(&n).execute(&st.db).await?;
    if holder.as_deref() != Some(u.id.as_str()) {
        u.audit(&st, if holder.is_some() { "ocr.review_taken_over" } else { "ocr.review_started" }, Some(&id), None).await;
    }
    Ok(Json(json!({"task": task_json(&st, &u, &id).await?})))
}

/// Keeps "reviewing now" alive while the review screen is open. Returns the task, so a
/// screen whose task was taken over or reassigned turns read-only.
async fn heartbeat(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("fin.ocr", "approve")?;
    crate::db::query("UPDATE ocr_review_tasks SET last_active_at = ? WHERE tenant_id = ? AND subject_user_id = ? AND reviewer_id = ?")
        .bind(now()).bind(&u.tenant_id).bind(&id).bind(&u.id).execute(&st.db).await?;
    Ok(Json(json!({"task": task_json(&st, &u, &id).await?})))
}

/// Closing the review screen: still assigned, but no longer "reviewing now".
async fn leave(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("fin.ocr", "approve")?;
    crate::db::query("UPDATE ocr_review_tasks SET last_active_at = NULL WHERE tenant_id = ? AND subject_user_id = ? AND reviewer_id = ?")
        .bind(&u.tenant_id).bind(&id).bind(&u.id).execute(&st.db).await?;
    Ok(Json(json!({"ok": true})))
}

#[derive(Deserialize)]
struct AssignBody { reviewer_id: Option<String> }

/// Gives the review of one person's receipts to a finance colleague (or back to nobody).
async fn assign(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<AssignBody>) -> AppResult<Json<Value>> {
    u.require("fin.ocr", "approve")?;
    subject_exists(&st, &u, &id).await?;
    let t = task_json(&st, &u, &id).await?;
    if t["active"].as_bool() == Some(true) && t["mine"].as_bool() != Some(true) {
        let name = t["reviewer_name"].as_str().unwrap_or("Someone");
        return Err(AppError::Conflict(format!("{name} is reviewing these receipts right now. Ask them before reassigning.")));
    }
    let to = b.reviewer_id.filter(|r| !r.is_empty());
    let mut to_name: Option<String> = None;
    if let Some(r) = &to {
        let list = reviewers(&st, &u.tenant_id).await?;
        let found = list.iter().find(|x| x["id"].as_str() == Some(r.as_str())).ok_or_else(|| bad("That person can't review receipts. Give them OCR review access first."))?;
        to_name = found["name"].as_str().map(String::from);
    }
    crate::db::query(
        "INSERT INTO ocr_review_tasks (tenant_id, subject_user_id, reviewer_id, assigned_by, assigned_at, last_active_at) VALUES (?,?,?,?,?,NULL)
         ON CONFLICT (tenant_id, subject_user_id) DO UPDATE SET reviewer_id = excluded.reviewer_id, assigned_by = excluded.assigned_by,
           assigned_at = excluded.assigned_at, last_active_at = NULL",
    ).bind(&u.tenant_id).bind(&id).bind(&to).bind(&u.id).bind(now()).execute(&st.db).await?;
    u.audit(&st, "ocr.review_assigned", Some(&id), Some(to_name.as_deref().unwrap_or("nobody"))).await;
    Ok(Json(json!({"task": task_json(&st, &u, &id).await?})))
}

// ------------------------------------------------------------------ decisions

#[derive(Deserialize)]
struct Decision {
    action: String, // approve | reject | reopen
    note: Option<String>,
    // Corrected values (manual processing); all optional.
    shop_name: Option<String>,
    receipt_date: Option<String>,
    receipt_time: Option<String>,
    currency: Option<String>,
    total: Option<f64>,
    amount_tendered: Option<f64>,
    change_given: Option<f64>,
    payment_method: Option<String>,
    receipt_number: Option<String>,
    category: Option<String>,
    #[serde(default)]
    edited: bool,
}

fn clean(s: &Option<String>) -> Option<String> {
    s.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(String::from)
}

async fn decide(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<Decision>) -> AppResult<Json<Value>> {
    u.require("fin.ocr", "approve")?;
    let owner: Option<String> = crate::db::query_scalar("SELECT user_id FROM ocr_receipts WHERE id = ? AND tenant_id = ?")
        .bind(&id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let owner = owner.ok_or(AppError::NotFound)?;
    let added: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM ocr_receipts r JOIN ocr_documents d ON d.id = r.document_id JOIN receipts x ON x.id = d.source_receipt_id WHERE r.id = ? AND x.uploaded_by = ?")
        .bind(&id).bind(&u.id).fetch_one(&st.db).await?;
    // My own, or one I added for a colleague.
    let own = owner == u.id || added > 0;
    if own && !may_review_own(&st, &u).await? { return Err(bad("You can't approve your own receipts. Another finance person has to review them.")); }
    // Only the person holding this review may decide.
    let t = task_json(&st, &u, &owner).await?;
    if t["mine"].as_bool() != Some(true) {
        let who = t["reviewer_name"].as_str().map(|n| format!("{n} is")).unwrap_or_else(|| "Nobody is".into());
        return Err(AppError::Conflict(format!("{who} assigned to this review. Start the review before approving.")));
    }
    let current: String = crate::db::query_scalar("SELECT status FROM ocr_receipts WHERE id = ?").bind(&id).fetch_one(&st.db).await?;
    let saving = b.action == "save";
    // Approved is final. A claim Finance already decided fixes its receipt too: it can still be
    // approved as it is, but not changed. (An automatic approval can be corrected until Finance
    // has confirmed it.)
    if current == "Approved" { return Err(AppError::Conflict("This receipt has been approved, so it can't be changed.".into())); }
    let claim: Option<(String, String, String, Option<String>)> = crate::db::query_as(
        "SELECT e.id, e.status, e.user_id, e.decided_by FROM ocr_receipts r JOIN ocr_documents d ON d.id = r.document_id JOIN expenses e ON e.receipt_id = d.source_receipt_id WHERE r.id = ?")
        .bind(&id).fetch_optional(&st.db).await?;
    let decided = claim.as_ref().is_some_and(|c| matches!(c.1.as_str(), "Approved" | "Paid") || (c.1 == "Auto-approved" && c.3.is_some()));
    if decided && (b.edited || b.action == "reject") { return Err(AppError::Conflict("The claim for this receipt has been approved, so the receipt can't be changed.".into())); }
    if saving && current == "Rejected" { return Err(bad("Move the receipt back to waiting before changing it.")); }
    if saving && !b.edited { return Ok(Json(json!({"receipt": receipt_json(&st, &id).await?}))); }
    let status = match b.action.as_str() { "approve" => "Approved", "reject" => "Rejected", "reopen" | "save" => "Extracted", _ => return Err(bad("Unknown action.")) };
    let note = clean(&b.note);
    if status == "Rejected" && note.is_none() { return Err(bad("Say why the receipt is rejected, so the person can fix it.")); }

    let mut tx = st.db.begin().await?;
    if b.edited || status == "Approved" {
        // Audit trail per field: Finance's corrections, or verification on approval.
        let cur: Option<(Option<String>, Option<String>, Option<String>, Option<String>, Option<i64>, Option<String>)> = if b.edited { None } else {
            crate::db::query_as("SELECT shop_name, receipt_date, receipt_time, currency, total, receipt_number FROM ocr_receipts WHERE id = ?").bind(&id).fetch_optional(&mut *tx).await?
        };
        let vals: Vec<(&str, Option<String>)> = match cur {
            Some(c) => vec![("shop", c.0), ("date", c.1), ("time", c.2), ("currency", c.3), ("total", c.4.map(|v| format!("{:.2}", v as f64 / 100.0))), ("number", c.5)],
            None => vec![("shop", clean(&b.shop_name)), ("date", clean(&b.receipt_date)), ("time", clean(&b.receipt_time)), ("currency", clean(&b.currency).map(|c| c.to_uppercase())),
                         ("total", b.total.map(|t| format!("{t:.2}"))), ("number", clean(&b.receipt_number))],
        };
        super::fields::record_review(&mut tx, &id, &u.id, &vals, status == "Approved", &now()).await?;
    }
    if b.edited {
        let date = clean(&b.receipt_date);
        if let Some(d) = &date { if chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").is_err() { return Err(bad("Use the date format YYYY-MM-DD.")); } }
        let time = clean(&b.receipt_time);
        if let Some(x) = &time { if chrono::NaiveTime::parse_from_str(x, "%H:%M").is_err() { return Err(bad("Use the time format HH:MM (24-hour).")); } }
        for v in [b.total, b.amount_tendered, b.change_given].into_iter().flatten() {
            if !(0.0..=100_000_000.0).contains(&v) { return Err(bad("Amounts must be positive.")); }
        }
        if status == "Approved" && b.total.is_none() { return Err(bad("Enter the total before approving.")); }
        crate::db::query("UPDATE ocr_receipts SET shop_name=?, receipt_date=?, receipt_time=?, currency=?, total=?, amount_tendered=?, change_given=?, change_calculated=0,
                     payment_method=?, receipt_number=?, category=? WHERE id=?")
            .bind(clean(&b.shop_name)).bind(date).bind(time).bind(clean(&b.currency).map(|c| c.to_uppercase()))
            .bind(b.total.map(to_cents)).bind(b.amount_tendered.map(to_cents)).bind(b.change_given.map(to_cents))
            .bind(clean(&b.payment_method)).bind(clean(&b.receipt_number)).bind(clean(&b.category)).bind(&id)
            .execute(&mut *tx).await?;
    } else if status == "Approved" {
        let total: Option<i64> = crate::db::query_scalar("SELECT total FROM ocr_receipts WHERE id = ?").bind(&id).fetch_one(&mut *tx).await?;
        if total.is_none() { return Err(bad("This receipt has no total yet. Type it in, then approve.")); }
    }
    if saving {
        // Corrections only: the receipt keeps waiting for a decision.
        crate::db::query("UPDATE ocr_receipts SET updated_at = ? WHERE id = ?").bind(now()).bind(&id).execute(&mut *tx).await?;
    } else {
        let reviewed = (status != "Extracted").then(now);
        crate::db::query("UPDATE ocr_receipts SET status = ?, reviewed_by = ?, reviewed_at = ?, review_note = ?, updated_at = ? WHERE id = ?")
            .bind(status).bind(reviewed.as_ref().map(|_| u.id.clone())).bind(&reviewed).bind(&note).bind(now()).bind(&id)
            .execute(&mut *tx).await?;
        // The claim was approved automatically: this is the Finance person who checked it.
        if let Some((claim, ..)) = claim.as_ref().filter(|c| status == "Approved" && c.1 == "Auto-approved" && c.3.is_none() && !own) {
            crate::db::query("UPDATE expenses SET decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ? AND decided_by IS NULL")
                .bind(&u.id).bind(now()).bind(now()).bind(claim).execute(&mut *tx).await?;
            crate::db::query("INSERT INTO entity_events (tenant_id, entity_type, entity_id, event, actor_name, comment, created_at) VALUES (?,?,?,?,?,NULL,?)")
                .bind(&u.tenant_id).bind("expense").bind(claim).bind("Receipt approved by Finance").bind(&u.name).bind(now()).execute(&mut *tx).await?;
        }
    }
    crate::db::query("UPDATE ocr_review_tasks SET last_active_at = ? WHERE tenant_id = ? AND subject_user_id = ? AND reviewer_id = ?")
        .bind(now()).bind(&u.tenant_id).bind(&owner).bind(&u.id).execute(&mut *tx).await?;
    tx.commit().await?;
    let action = if own && !saving { format!("ocr.receipt_{}_own", b.action) } else { format!("ocr.receipt_{}", b.action) };
    u.audit(&st, &action, Some(&id), note.as_deref()).await;
    Ok(Json(json!({"receipt": receipt_json(&st, &id).await?})))
}

async fn receipt_json(st: &AppState, id: &str) -> AppResult<Value> {
    Ok(one(crate::db::query(&format!("{} WHERE r.id = ?", RECEIPT_SELECT.replace("{RECEIPT_COLS}", RECEIPT_COLS))).bind(id), &st.db).await?.unwrap_or(Value::Null))
}

/// Manual processing: a file the scanner found no receipt in gets an empty receipt that
/// Finance fills in by hand (then approves or rejects as usual).
async fn manual(State(st): State<AppState>, u: AuthUser, Path(doc): Path<String>) -> AppResult<Json<Value>> {
    u.require("fin.ocr", "approve")?;
    let row: Option<(String, String)> = crate::db::query_as("SELECT user_id, status FROM ocr_documents WHERE id = ? AND tenant_id = ?")
        .bind(&doc).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let (owner, status) = row.ok_or(AppError::NotFound)?;
    if owner == u.id && !may_review_own(&st, &u).await? { return Err(bad("You can't review your own receipts.")); }
    if status == "Queued" || status == "Processing" { return Err(AppError::Conflict("The scanner is still reading this file. Try again in a moment.".into())); }
    let t = task_json(&st, &u, &owner).await?;
    if t["mine"].as_bool() != Some(true) { return Err(AppError::Conflict("Start the review of this person's receipts first.".into())); }
    let existing: Option<String> = crate::db::query_scalar("SELECT id FROM ocr_receipts WHERE document_id = ? ORDER BY seq LIMIT 1").bind(&doc).fetch_optional(&st.db).await?;
    let id = match existing {
        Some(id) => id,
        None => {
            let id = new_id();
            crate::db::query("INSERT INTO ocr_receipts (id, document_id, tenant_id, user_id, seq, page, notes, items, status, created_at, updated_at)
                         VALUES (?,?,?,?,1,1,'No receipt could be read from this file — type the values in from the image.','[]','Extracted',?,?)")
                .bind(&id).bind(&doc).bind(&u.tenant_id).bind(&owner).bind(now()).bind(now()).execute(&st.db).await?;
            crate::db::query("UPDATE ocr_documents SET receipt_count = 1 WHERE id = ?").bind(&doc).execute(&st.db).await?;
            u.audit(&st, "ocr.receipt_manual", Some(&id), None).await;
            id
        }
    };
    Ok(Json(json!({"receipt": receipt_json(&st, &id).await?})))
}

// ------------------------------------------------------------------ images

fn image_response(bytes: Vec<u8>, mime: &str) -> Response {
    Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, "private, max-age=300")
        .header("X-Content-Type-Options", "nosniff")
        .body(Body::from(bytes))
        .unwrap()
}

/// The receipt as cut out of the page that was read ("processed receipt").
async fn crop(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Response> {
    u.require_any(&[("emp.ocr", "view"), ("fin.ocr", "view"), ("fin.expenses", "view")])?;
    let finance = u.perms.can("fin.ocr", "view") || u.perms.can("fin.expenses", "view");
    let key: Option<Option<String>> = crate::db::query_scalar("SELECT crop_key FROM ocr_receipts WHERE id = ? AND tenant_id = ? AND (user_id = ? OR ? OR EXISTS (
           SELECT 1 FROM ocr_documents d JOIN receipts x ON x.id = d.source_receipt_id WHERE d.id = document_id AND x.uploaded_by = ?))")
        .bind(&id).bind(&u.tenant_id).bind(&u.id).bind(finance).bind(&u.id).fetch_optional(&st.db).await?;
    let key = key.flatten().ok_or(AppError::NotFound)?;
    let bytes = st.files.get(&key).await?;
    Ok(image_response(bytes, "image/png"))
}

/// One page of the uploaded file as an image: the photo itself, or a PDF page preview.
async fn page(State(st): State<AppState>, u: AuthUser, Path((id, n)): Path<(String, u32)>) -> AppResult<Response> {
    u.require_any(&[("emp.ocr", "view"), ("fin.ocr", "view"), ("fin.expenses", "view")])?;
    let finance = u.perms.can("fin.ocr", "view") || u.perms.can("fin.expenses", "view");
    let row: Option<(String, String)> = crate::db::query_as("SELECT file_key, mime FROM ocr_documents WHERE id = ? AND tenant_id = ? AND (user_id = ? OR ?)")
        .bind(&id).bind(&u.tenant_id).bind(&u.id).bind(finance).fetch_optional(&st.db).await?;
    let (key, mime) = row.ok_or(AppError::NotFound)?;
    if mime != "application/pdf" {
        if n != 1 { return Err(AppError::NotFound); }
        let bytes = st.files.get(&key).await?;
        return Ok(image_response(bytes, &mime));
    }
    let bytes = st.files.get(&format!("ocr/{}/{}/p{n}.jpg", u.tenant_id, id)).await?;
    Ok(image_response(bytes, "image/jpeg"))
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/ocr/review/people", get(people))
        .route("/api/ocr/review/people/{id}", get(person))
        .route("/api/ocr/review/people/{id}/start", post(start))
        .route("/api/ocr/review/people/{id}/heartbeat", post(heartbeat))
        .route("/api/ocr/review/people/{id}/leave", post(leave))
        .route("/api/ocr/review/people/{id}/assign", post(assign))
        .route("/api/ocr/review/receipts/{id}", post(decide))
        .route("/api/ocr/review/documents/{id}/manual", post(manual))
        .route("/api/ocr/receipts/{id}/crop", get(crop))
        .route("/api/ocr/documents/{id}/pages/{n}", get(page))
}
