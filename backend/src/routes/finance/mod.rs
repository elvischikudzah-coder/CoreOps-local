//! Finance portal. Exception-first: only what needs a human reaches these screens.

pub mod department_dashboard;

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
    notify::{self, Note},
    routes::employee::{EXPENSE_COLS, EXPENSE_FROM, add_event, schedule_payment, status_filter},
    state::AppState,
    util::*,
};

async fn dashboard(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("fin.dashboard", "view")?;
    let t = &u.tenant_id;
    let month = &today()[..7];
    let cards = one(crate::db::query(
        "SELECT COALESCE(SUM(CASE WHEN status NOT IN ('Draft','Cancelled','Rejected') AND substr(expense_date,1,7)=? THEN amount END),0)/100.0::float8 AS spend_month,
                COALESCE(SUM(status='Pending approval' AND exception_reason IS NOT NULL),0) AS open_exceptions,
                COALESCE(SUM(status='Pending approval'),0) AS pending,
                COALESCE(ROUND(100.0::float8 * SUM(processing='Auto' AND status NOT IN ('Draft','Cancelled')) / NULLIF(SUM(status NOT IN ('Draft','Cancelled')),0)),0) AS auto_rate
         FROM expenses WHERE tenant_id = ?").bind(month).bind(t), &st.db).await?.unwrap_or_default();
    let awaiting: f64 = crate::db::query_scalar("SELECT COALESCE(SUM(amount),0)/100.0::float8 FROM payments WHERE tenant_id = ? AND status = 'Scheduled'").bind(t).fetch_one(&st.db).await?;
    let mut over_time = all(crate::db::query("SELECT substr(expense_date,1,7) AS name, SUM(amount)/100.0::float8 AS value FROM expenses WHERE tenant_id = ? AND status NOT IN ('Draft','Cancelled','Rejected') GROUP BY 1 ORDER BY 1 DESC LIMIT 6").bind(t), &st.db).await?;
    over_time.reverse();
    let by_dept = all(crate::db::query("SELECT COALESCE(d.name,'Unassigned') AS name, SUM(e.amount)/100.0::float8 AS value FROM expenses e JOIN users u ON u.id = e.user_id LEFT JOIN departments d ON d.id = u.department_id WHERE e.tenant_id = ? AND e.status NOT IN ('Draft','Cancelled','Rejected') GROUP BY 1 ORDER BY 2 DESC").bind(t), &st.db).await?;
    let auto_manual = all(crate::db::query("SELECT processing AS name, COUNT(*) AS value FROM expenses WHERE tenant_id = ? AND status NOT IN ('Draft','Cancelled') GROUP BY 1").bind(t), &st.db).await?;
    let ex_types = all(crate::db::query("SELECT exception_reason AS name, COUNT(*) AS value FROM expenses WHERE tenant_id = ? AND exception_reason IS NOT NULL GROUP BY 1 ORDER BY 2 DESC").bind(t), &st.db).await?;
    let top = all(crate::db::query(&format!("SELECT {EXPENSE_COLS} {EXPENSE_FROM} WHERE e.tenant_id = ? AND e.status = 'Pending approval' ORDER BY e.exception_reason IS NULL, e.created_at LIMIT 8")).bind(t), &st.db).await?;
    let payments = all(crate::db::query("SELECT p.id, p.source_type, p.source_id, p.payee, p.amount/100.0::float8 AS amount, p.currency, p.status, p.reference, p.paid_at, p.created_at,
           CAST(floor(EXTRACT(EPOCH FROM now() - p.created_at::timestamptz) / 86400) AS BIGINT) AS age_days,
           COALESCE((SELECT reference FROM expenses WHERE id = p.source_id), (SELECT reference FROM requests WHERE id = p.source_id), (SELECT job_number FROM garage_jobs WHERE id = p.source_id)) AS source_ref
         FROM payments p WHERE p.tenant_id = ? ORDER BY p.created_at DESC LIMIT 8").bind(t), &st.db).await?;
    Ok(Json(json!({"cards": cards, "awaiting_payment": awaiting, "over_time": over_time, "by_department": by_dept, "auto_manual": auto_manual, "exception_types": ex_types, "top_exceptions": top, "recent_payments": payments})))
}

#[derive(Deserialize)]
struct ExQ { state: Option<String>, status: Option<String>, q: Option<String> }

async fn exceptions(State(st): State<AppState>, u: AuthUser, Query(q): Query<ExQ>) -> AppResult<Json<Value>> {
    u.require("fin.exceptions", "view")?;
    let resolved = q.state.as_deref() == Some("resolved");
    let filter = if resolved {
        "e.exception_reason IS NOT NULL AND e.status IN ('Approved','Rejected','Paid')"
    } else {
        "e.status = 'Pending approval'"
    };
    let items = all(crate::db::query(&format!(
        "SELECT {EXPENSE_COLS}, CAST(floor(EXTRACT(EPOCH FROM now() - e.created_at::timestamptz) / 86400) AS BIGINT) AS age_days {EXPENSE_FROM}
         WHERE e.tenant_id = ? AND {filter} ORDER BY e.exception_reason IS NULL, e.created_at LIMIT 500")).bind(&u.tenant_id), &st.db).await?;
    let by_type = all(crate::db::query("SELECT COALESCE(exception_reason,'Approval above auto limit') AS name, COUNT(*) AS value FROM expenses WHERE tenant_id = ? AND status = 'Pending approval' GROUP BY 1").bind(&u.tenant_id), &st.db).await?;
    let week: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM expenses WHERE tenant_id = ? AND exception_reason IS NOT NULL AND decided_at > iso(now() - interval '7 days')")
        .bind(&u.tenant_id).fetch_one(&st.db).await?;
    let requests = all(crate::db::query(
        "SELECT r.id, r.reference, r.kind, r.req_type, r.title, r.amount/100.0::float8 AS amount, r.currency, r.status, r.created_at, u.name AS employee
         FROM requests r JOIN users u ON u.id = r.user_id WHERE r.tenant_id = ? AND r.kind = 'general' AND r.status = 'Pending approval' ORDER BY r.created_at")
        .bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({"items": items, "by_type": by_type, "resolved_week": week, "requests": requests})))
}

#[derive(Deserialize)]
struct Decision { decision: String, note: Option<String> }

async fn decide_expense(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<Decision>) -> AppResult<Json<Value>> {
    u.require_any(&[("fin.exceptions", "approve"), ("fin.expenses", "approve")])?;
    // Waiting claims can be approved or rejected. An automatically approved claim can still be
    // rejected (for example, it turns out to be a duplicate).
    let row: Option<(String, String, Option<String>, String)> = crate::db::query_as("SELECT user_id, reference, exception_reason, status FROM expenses WHERE id = ? AND tenant_id = ? AND status IN ('Pending approval','Auto-approved')")
        .bind(&id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let Some((owner, reference, reason, was)) = row else { return Err(AppError::NotFound) };
    if was != "Pending approval" && b.decision != "reject" { return Err(bad("This claim was approved automatically. You can confirm it or reject it.")); }
    if owner == u.id { return Err(bad("You cannot approve or reject your own claim.")); }
    if added_by(&st, &id, &u.id).await? { return Err(bad("You added this receipt for a colleague, so another Finance person has to decide.")); }
    let note = b.note.clone().filter(|s| !s.trim().is_empty());
    let (status, label) = match b.decision.as_str() {
        "approve" => {
            if reason.is_some() && note.is_none() { return Err(bad("Add a note to approve an exception.")); }
            ("Approved", "Approved by Finance")
        }
        "reject" => {
            if note.is_none() { return Err(bad("A reason is required to reject.")); }
            ("Rejected", "Rejected by Finance")
        }
        _ => return Err(bad("Unknown decision.")),
    };
    // One transaction (all or nothing): the decision, the claim's timeline, the
    // employee's notification and — through the transactional outbox — the live updates. Guarded
    // by the status, so two people deciding at the same moment can't both win.
    let mut tx = st.db.begin().await?;
    let changed = crate::db::query("UPDATE expenses SET status = ?, decided_by = ?, decided_at = ?, decision_note = ?, updated_at = ? WHERE id = ? AND tenant_id = ? AND status = ?")
        .bind(status).bind(&u.id).bind(now()).bind(&note).bind(now()).bind(&id).bind(&u.tenant_id).bind(&was).execute(&mut *tx).await?.rows_affected();
    if changed == 0 { return Err(AppError::Conflict("Someone else has just decided this claim.".into())); }
    crate::db::query("INSERT INTO entity_events (tenant_id, entity_type, entity_id, event, actor_name, comment, created_at) VALUES (?,?,?,?,?,?,?)")
        .bind(&u.tenant_id).bind("expense").bind(&id).bind(label).bind(&u.name).bind(&note).bind(now()).execute(&mut *tx).await?;
    // The person whose claim it is sees the decision in their bell.
    crate::db::query("INSERT INTO notifications (id, tenant_id, user_id, kind, title, body, link, created_at) VALUES (?,?,?,?,?,?,?,?)")
        .bind(new_id()).bind(&u.tenant_id).bind(&owner).bind(if status == "Approved" { "expense.approved" } else { "expense.rejected" })
        .bind(format!("Claim {reference} {}", if status == "Approved" { "approved" } else { "rejected" }))
        .bind(note.clone().unwrap_or_else(|| label.to_string())).bind(format!("/ocr/receipts")).bind(now())
        .execute(&mut *tx).await?;
    for area in ["notifications", "expenses"] {
        crate::infra::outbox::enqueue_tx(&mut tx, "live.company", json!({"tenant": u.tenant_id, "area": area})).await?;
    }
    tx.commit().await?;
    u.audit(&st, &format!("expense.{}", b.decision), Some(&reference), note.as_deref()).await;
    Ok(Json(json!({"ok": true})))
}

/// Did this person add the claim's receipt for a colleague? Then someone else has to approve it.
async fn added_by(st: &AppState, expense: &str, user: &str) -> AppResult<bool> {
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM expenses e JOIN receipts r ON r.id = e.receipt_id WHERE e.id = ? AND r.uploaded_by = ?")
        .bind(expense).bind(user).fetch_one(&st.db).await?;
    Ok(n > 0)
}

/// An automatically approved claim that a Finance person has looked at: their name is recorded as
/// the one who confirmed it. The claim stays Auto-approved; nothing is signed in anyone's name
/// unless they did it themselves.
async fn confirm_expense(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require_any(&[("fin.exceptions", "approve"), ("fin.expenses", "approve")])?;
    let row: Option<(String, String)> = crate::db::query_as("SELECT user_id, reference FROM expenses WHERE id = ? AND tenant_id = ? AND status = 'Auto-approved'")
        .bind(&id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let Some((owner, reference)) = row else { return Err(AppError::NotFound) };
    if owner == u.id { return Err(bad("You cannot confirm your own claim.")); }
    if added_by(&st, &id, &u.id).await? { return Err(bad("You added this receipt for a colleague, so another Finance person has to confirm it.")); }
    let mut tx = st.db.begin().await?;
    let changed = crate::db::query("UPDATE expenses SET decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ? AND status = 'Auto-approved' AND decided_by IS NULL")
        .bind(&u.id).bind(now()).bind(now()).bind(&id).bind(&u.tenant_id).execute(&mut *tx).await?.rows_affected();
    if changed == 0 { return Err(AppError::Conflict("Finance has already confirmed this claim.".into())); }
    crate::db::query("INSERT INTO entity_events (tenant_id, entity_type, entity_id, event, actor_name, comment, created_at) VALUES (?,?,?,?,?,NULL,?)")
        .bind(&u.tenant_id).bind("expense").bind(&id).bind("Confirmed by Finance").bind(&u.name).bind(now()).execute(&mut *tx).await?;
    crate::infra::outbox::enqueue_tx(&mut tx, "live.company", json!({"tenant": u.tenant_id, "area": "expenses"})).await?;
    tx.commit().await?;
    u.audit(&st, "expense.confirmed", Some(&reference), None).await;
    Ok(Json(json!({"ok": true})))
}

async fn decide_request(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<Decision>) -> AppResult<Json<Value>> {
    let row: Option<(String, String, String)> = crate::db::query_as("SELECT user_id, kind, reference FROM requests WHERE id = ? AND tenant_id = ? AND status = 'Pending approval'")
        .bind(&id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let Some((owner, kind, reference)) = row else { return Err(AppError::NotFound) };
    if kind == "petty_cash" { u.require("fin.petty_cash", "approve")?; } else { u.require("fin.exceptions", "approve")?; }
    if owner == u.id { return Err(bad("You cannot decide your own request.")); }
    let note = b.note.clone().filter(|s| !s.trim().is_empty());
    let status = match b.decision.as_str() {
        "approve" => "Approved",
        "reject" => { if note.is_none() { return Err(bad("A reason is required to reject.")); } "Rejected" }
        _ => return Err(bad("Unknown decision.")),
    };
    crate::db::query("UPDATE requests SET status = ?, updated_at = ? WHERE id = ? AND tenant_id = ?").bind(status).bind(now()).bind(&id).bind(&u.tenant_id).execute(&st.db).await?;
    add_event(&st, &u.tenant_id, "request", &id, &format!("{status} by Finance"), &u.name, note.as_deref()).await?;
    if status == "Approved" && kind == "petty_cash" {
        schedule_payment(&st, &u.tenant_id, "petty_cash", &id).await?;
        add_event(&st, &u.tenant_id, "request", &id, "Float issue scheduled", "Vantora", None).await?;
    }
    notify::send(&st, &u.tenant_id, &[owner.clone()], &Note {
        kind: "request.status", title: format!("{reference} {} by Finance", status.to_lowercase()),
        body: note.clone().unwrap_or_default(), link: Some(if kind == "petty_cash" { format!("/petty-cash/mine?open={id}") } else { format!("/requests/mine?open={id}") }), dedupe: None,
    }).await;
    u.audit(&st, &format!("request.{}", b.decision), Some(&reference), note.as_deref()).await;
    Ok(Json(json!({"ok": true})))
}

async fn all_expenses(State(st): State<AppState>, u: AuthUser, Query(q): Query<ExQ>) -> AppResult<Json<Value>> {
    u.require("fin.expenses", "view")?;
    let like = format!("%{}%", q.q.unwrap_or_default());
    let sf = status_filter(q.status.as_deref().unwrap_or("all"));
    let items = all(crate::db::query(&format!(
        "SELECT {EXPENSE_COLS} {EXPENSE_FROM} WHERE e.tenant_id = ? AND e.status != 'Draft' AND {sf}
         AND (e.merchant ILIKE ? OR e.reference ILIKE ? OR u.name ILIKE ?) ORDER BY e.created_at DESC LIMIT 1000"
    )).bind(&u.tenant_id).bind(&like).bind(&like).bind(&like), &st.db).await?;
    let t = &u.tenant_id;
    let cards = all(crate::db::query("SELECT status AS name, COUNT(*) AS count, SUM(amount)/100.0::float8 AS amount FROM expenses WHERE tenant_id = ? AND status != 'Draft' GROUP BY 1").bind(t), &st.db).await?;
    let mut by_month = all(crate::db::query("SELECT substr(expense_date,1,7) AS name, SUM(amount)/100.0::float8 AS value FROM expenses WHERE tenant_id = ? AND status NOT IN ('Draft','Cancelled','Rejected') GROUP BY 1 ORDER BY 1 DESC LIMIT 6").bind(t), &st.db).await?;
    by_month.reverse();
    let by_cat = all(crate::db::query("SELECT category AS name, SUM(amount)/100.0::float8 AS value FROM expenses WHERE tenant_id = ? AND status NOT IN ('Draft','Cancelled','Rejected') GROUP BY 1 ORDER BY 2 DESC").bind(t), &st.db).await?;
    // Approved automatically, and no Finance person has put their name to it yet.
    let unconfirmed: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM expenses WHERE tenant_id = ? AND status = 'Auto-approved' AND decided_by IS NULL").bind(t).fetch_one(&st.db).await?;
    Ok(Json(json!({"items": items, "cards": cards, "by_month": by_month, "by_category": by_cat, "unconfirmed": unconfirmed})))
}

async fn by_department(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("fin.expenses", "view")?;
    let items = all(crate::db::query(
        "SELECT COALESCE(d.id,'none') AS department_id, COALESCE(d.name,'Unassigned') AS department, COUNT(DISTINCT e.user_id) AS employees, COUNT(*) AS claims,
                SUM(e.amount)/100.0::float8 AS total, ROUND(SUM(e.amount)/100.0::float8 / COUNT(DISTINCT e.user_id), 2) AS avg_per_employee,
                (SELECT category FROM expenses e2 JOIN users u2 ON u2.id = e2.user_id WHERE e2.tenant_id = e.tenant_id AND COALESCE(u2.department_id,'') = COALESCE(u.department_id,'') GROUP BY category ORDER BY SUM(amount) DESC LIMIT 1) AS top_category
         FROM expenses e JOIN users u ON u.id = e.user_id LEFT JOIN departments d ON d.id = u.department_id
         WHERE e.tenant_id = ? AND e.status NOT IN ('Draft','Cancelled','Rejected') GROUP BY u.department_id, d.id, d.name, e.tenant_id ORDER BY total DESC"
    ).bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({"items": items})))
}

/// Every employee (with or without claims), their claim totals and their receipts.
const PEOPLE_SQL: &str = "SELECT u.id, u.name AS employee, u.email, u.job_title, u.avatar, EXISTS (SELECT 1 FROM departments hd WHERE hd.head_user_id = u.id) AS is_head, COALESCE(d.id,'none') AS department_id, COALESCE(d.name,'Unassigned') AS department,
        (SELECT COUNT(*) FROM expenses e WHERE e.user_id = u.id AND e.status NOT IN ('Draft','Cancelled')) AS claims,
        COALESCE((SELECT SUM(e.amount) FROM expenses e WHERE e.user_id = u.id AND e.status NOT IN ('Draft','Cancelled','Rejected')), 0)/100.0::float8 AS total,
        COALESCE((SELECT ROUND(AVG(e.amount)/100.0::float8, 2) FROM expenses e WHERE e.user_id = u.id AND e.status NOT IN ('Draft','Cancelled')), 0) AS average,
        COALESCE((SELECT ROUND(100.0::float8 * SUM(e.status='Rejected') / COUNT(*)) FROM expenses e WHERE e.user_id = u.id AND e.status NOT IN ('Draft','Cancelled')), 0) AS rejected_pct,
        (SELECT MAX(e.expense_date) FROM expenses e WHERE e.user_id = u.id AND e.status NOT IN ('Draft','Cancelled')) AS last_claim,
        (SELECT COUNT(*) FROM ocr_receipts r WHERE r.user_id = u.id) AS receipts,
        (SELECT COUNT(*) FROM ocr_receipts r WHERE r.user_id = u.id AND r.status IN ('Extracted','Confirmed')) AS waiting,
        (SELECT COUNT(*) FROM ocr_documents od WHERE od.user_id = u.id AND NOT EXISTS (SELECT 1 FROM ocr_receipts r WHERE r.document_id = od.id)) AS unread_files
     FROM users u LEFT JOIN departments d ON d.id = u.department_id
     WHERE u.tenant_id = ? AND u.status != 'invited'";

async fn by_employee(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("fin.expenses", "view")?;
    let items = all(crate::db::query(&format!("{PEOPLE_SQL} ORDER BY total DESC, u.name")).bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({"items": items})))
}

/// One department: its people (everyone in it, with their claims and receipts).
async fn department(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("fin.expenses", "view")?;
    let dept = if id == "none" {
        json!({"id": "none", "name": "Unassigned"})
    } else {
        one(crate::db::query("SELECT id, name FROM departments WHERE id = ? AND tenant_id = ?").bind(&id).bind(&u.tenant_id), &st.db).await?.ok_or(AppError::NotFound)?
    };
    let items = all(crate::db::query(&format!("{PEOPLE_SQL} AND COALESCE(u.department_id,'none') = ? ORDER BY u.name")).bind(&u.tenant_id).bind(&id), &st.db).await?;
    Ok(Json(json!({"department": dept, "items": items})))
}

async fn receipts(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("fin.receipts", "view")?;
    use crate::routes::employee::hub::{HUB_SELECT, decorate};
    // Finance also sees which receipt a possible duplicate matches (employees don't).
    let sql = format!("SELECT h.*, u.name AS employee, u.employee_number, u.avatar, dp.name AS department, x.duplicate_of, x.duplicate_reason
                       FROM ({HUB_SELECT} WHERE r.tenant_id = ?) h JOIN receipts x ON x.id = h.id
                       JOIN users u ON u.id = h.user_id LEFT JOIN departments dp ON dp.id = u.department_id ORDER BY h.created_at DESC LIMIT 2000");
    let mut items = decorate(all(crate::db::query(&sql).bind(&u.tenant_id), &st.db).await?, st.cfg.ocr.is_some());
    crate::routes::employee::hub::add_changes(&st, &u.tenant_id, &mut items, "ocr_id").await?;
    let by_status = all(crate::db::query("SELECT status AS name, COUNT(*) AS value FROM receipts WHERE tenant_id = ? GROUP BY 1").bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({"items": items, "by_status": by_status})))
}

/// One receipt as Finance compares it: who uploaded it, when, what was read and claimed.
async fn receipt_card(st: &AppState, tenant: &str, id: &str) -> AppResult<Option<Value>> {
    use crate::routes::employee::hub::HUB_SELECT;
    Ok(one(crate::db::query(&format!(
        "SELECT h.*, u.name AS employee, dp.name AS department FROM ({HUB_SELECT} WHERE r.tenant_id = ? AND r.id = ?) h
         JOIN users u ON u.id = h.user_id LEFT JOIN departments dp ON dp.id = u.department_id")).bind(tenant).bind(id), &st.db).await?)
}

/// A possible duplicate and the receipt it matches, for comparing side by side (Finance only).
async fn receipt_duplicate(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("fin.receipts", "view")?;
    let row: Option<(Option<String>, Option<String>)> = crate::db::query_as("SELECT duplicate_of, duplicate_reason FROM receipts WHERE id = ? AND tenant_id = ?")
        .bind(&id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let (Some(of), reason) = row.ok_or(AppError::NotFound)? else { return Err(bad("This receipt isn’t flagged as a duplicate.")) };
    let receipt = receipt_card(&st, &u.tenant_id, &id).await?.ok_or(AppError::NotFound)?;
    let original = receipt_card(&st, &u.tenant_id, &of).await?;
    Ok(Json(json!({"reason": reason, "receipt": receipt, "original": original})))
}

#[derive(Deserialize)]
struct ClearDup { note: Option<String> }

/// Finance checked a flagged receipt and it isn't a duplicate: the flag goes and isn't set again.
async fn receipt_not_duplicate(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<ClearDup>) -> AppResult<Json<Value>> {
    u.require("fin.receipts", "verify")?;
    let (status, of, expense): (String, Option<String>, Option<String>) = crate::db::query_as(
        "SELECT r.status, r.duplicate_of, (SELECT e.id FROM expenses e WHERE e.receipt_id = r.id LIMIT 1) FROM receipts r WHERE r.id = ? AND r.tenant_id = ?")
        .bind(&id).bind(&u.tenant_id).fetch_optional(&st.db).await?.ok_or(AppError::NotFound)?;
    if status != "Flagged" { return Err(bad("This receipt isn’t flagged as a duplicate.")); }
    crate::db::query("UPDATE receipts SET status = CASE WHEN ? THEN 'Linked' ELSE 'Needs your review' END, duplicate_of = NULL, duplicate_reason = NULL,
                        duplicate_cleared_by = ?, duplicate_cleared_at = ? WHERE id = ?")
        .bind(expense.is_some()).bind(&u.id).bind(now()).bind(&id).execute(&st.db).await?;
    let note = b.note.as_deref().map(str::trim).filter(|n| !n.is_empty()).map(String::from);
    u.audit(&st, "receipt.duplicate_cleared", Some(&id), Some(&format!("was matched to {}{}", of.unwrap_or_default(), note.map(|n| format!(" · {n}")).unwrap_or_default()))).await;
    crate::realtime::publish_company(&u.tenant_id, "ocr");
    Ok(Json(json!({"ok": true})))
}

/// One claim as Finance compares it, with its receipt when it has one.
async fn claim_card(st: &AppState, tenant: &str, id: &str) -> AppResult<Option<Value>> {
    Ok(one(crate::db::query(
        "SELECT r.id, r.original_name, r.mime, (r.enhanced_key IS NOT NULL) AS has_enhanced, o.id AS ocr_id, o.crop_key IS NOT NULL AS has_crop,
                e.id AS expense_id, e.reference AS expense, e.status AS expense_status, e.merchant, e.expense_date, e.amount/100.0::float8 AS amount,
                e.currency, e.created_at, u.name AS employee, dp.name AS department
         FROM expenses e JOIN users u ON u.id = e.user_id LEFT JOIN departments dp ON dp.id = u.department_id
         LEFT JOIN receipts r ON r.id = e.receipt_id LEFT JOIN ocr_documents d ON d.source_receipt_id = r.id LEFT JOIN ocr_receipts o ON o.document_id = d.id AND o.seq = 1
         WHERE e.id = ? AND e.tenant_id = ? LIMIT 1").bind(id).bind(tenant), &st.db).await?)
}

/// A claim flagged "Possible duplicate" beside the earlier claim it matches (same person, shop,
/// date and amount), for comparing side by side (Finance only).
async fn claim_duplicate(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require_any(&[("fin.exceptions", "view"), ("fin.expenses", "view")])?;
    let row: Option<(Option<String>, String, String, String, i64)> = crate::db::query_as(
        "SELECT exception_reason, user_id, merchant, expense_date, amount FROM expenses WHERE id = ? AND tenant_id = ?")
        .bind(&id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let (reason, user, merchant, day, amount) = row.ok_or(AppError::NotFound)?;
    if reason.as_deref() != Some("Possible duplicate") { return Err(bad("This claim isn’t flagged as a duplicate.")); }
    let earlier: Option<String> = crate::db::query_scalar(
        "SELECT id FROM expenses WHERE tenant_id = ? AND user_id = ? AND lower(merchant) = lower(?) AND expense_date = ? AND amount = ?
           AND status NOT IN ('Draft','Cancelled','Rejected') AND id <> ? ORDER BY created_at, id LIMIT 1")
        .bind(&u.tenant_id).bind(&user).bind(&merchant).bind(&day).bind(amount).bind(&id).fetch_optional(&st.db).await?;
    let receipt = claim_card(&st, &u.tenant_id, &id).await?;
    let original = match earlier { Some(e) => claim_card(&st, &u.tenant_id, &e).await?, None => None };
    Ok(Json(json!({"reason": "Same person, shop, date and amount as another claim", "receipt": receipt, "original": original})))
}

/// Finance checked a claim flagged as a duplicate and it isn't one: the flag goes (it is then
/// decided like any other claim).
async fn claim_not_duplicate(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(_b): Json<ClearDup>) -> AppResult<Json<Value>> {
    u.require_any(&[("fin.exceptions", "approve"), ("fin.expenses", "approve")])?;
    let n = crate::db::query("UPDATE expenses SET exception_reason = NULL, updated_at = ? WHERE id = ? AND tenant_id = ? AND exception_reason = 'Possible duplicate'")
        .bind(now()).bind(&id).bind(&u.tenant_id).execute(&st.db).await?.rows_affected();
    if n == 0 { return Err(bad("This claim isn’t flagged as a duplicate.")); }
    let _ = crate::routes::employee::add_event(&st, &u.tenant_id, "expense", &id, "Not a duplicate: flag removed by Finance", &u.name, None).await;
    u.audit(&st, "expense.duplicate_cleared", Some(&id), None).await;
    Ok(Json(json!({"ok": true})))
}

#[derive(Deserialize)]
struct PayQ { status: Option<String> }

async fn payments(State(st): State<AppState>, u: AuthUser, Query(q): Query<PayQ>) -> AppResult<Json<Value>> {
    u.require("fin.payments", "view")?;
    let status = match q.status.as_deref() { Some("paid") => "Paid", Some("pending") => "Scheduled", _ => "%" };
    let items = all(crate::db::query(
        "SELECT p.id, p.source_type, p.source_id, p.payee, p.amount/100.0::float8 AS amount, p.currency, p.status, p.reference, p.paid_at, p.created_at,
           CAST(floor(EXTRACT(EPOCH FROM now() - p.created_at::timestamptz) / 86400) AS BIGINT) AS age_days,
           COALESCE((SELECT reference FROM expenses WHERE id = p.source_id), (SELECT reference FROM requests WHERE id = p.source_id), (SELECT job_number FROM garage_jobs WHERE id = p.source_id)) AS source_ref
         FROM payments p WHERE p.tenant_id = ? AND p.status ILIKE ? ORDER BY p.created_at DESC"
    ).bind(&u.tenant_id).bind(status), &st.db).await?;
    let cards = one(crate::db::query("SELECT COALESCE(SUM(CASE WHEN status='Scheduled' THEN amount END),0)/100.0::float8 AS due, COALESCE(SUM(CASE WHEN status='Paid' AND substr(paid_at,1,7)=substr(?,1,7) THEN amount END),0)/100.0::float8 AS paid_month, COALESCE(SUM(status='Failed'),0) AS failed, COALESCE(SUM(status='Scheduled'),0) AS scheduled_count FROM payments WHERE tenant_id = ?")
        .bind(today()).bind(&u.tenant_id), &st.db).await?;
    let mut over_time = all(crate::db::query("SELECT substr(created_at,1,7) AS name, SUM(CASE WHEN status='Paid' THEN amount END)/100.0::float8 AS paid, SUM(CASE WHEN status='Scheduled' THEN amount END)/100.0::float8 AS pending FROM payments WHERE tenant_id = ? GROUP BY 1 ORDER BY 1 DESC LIMIT 6").bind(&u.tenant_id), &st.db).await?;
    over_time.reverse();
    Ok(Json(json!({"items": items, "cards": cards, "over_time": over_time})))
}

#[derive(Deserialize)]
struct PayBody { reference: Option<String> }

async fn mark_paid(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<PayBody>) -> AppResult<Json<Value>> {
    u.require("fin.payments", "manage")?;
    let row: Option<(String, String)> = crate::db::query_as("SELECT source_type, source_id FROM payments WHERE id = ? AND tenant_id = ? AND status = 'Scheduled'")
        .bind(&id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let Some((stype, sid)) = row else { return Err(AppError::NotFound) };
    let reference = b.reference.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| format!("PAY-{}", &id[..8].to_uppercase()));
    crate::db::query("UPDATE payments SET status = 'Paid', paid_at = ?, reference = ? WHERE id = ?").bind(now()).bind(&reference).bind(&id).execute(&st.db).await?;
    match stype.as_str() {
        "expense" => {
            crate::db::query("UPDATE expenses SET status = 'Paid', updated_at = ? WHERE id = ? AND tenant_id = ?").bind(now()).bind(&sid).bind(&u.tenant_id).execute(&st.db).await?;
            add_event(&st, &u.tenant_id, "expense", &sid, "Paid", &u.name, Some(&reference)).await?;
        }
        "petty_cash" => {
            crate::db::query("UPDATE requests SET status = 'Fulfilled', updated_at = ? WHERE id = ? AND tenant_id = ?").bind(now()).bind(&sid).bind(&u.tenant_id).execute(&st.db).await?;
            add_event(&st, &u.tenant_id, "request", &sid, "Float issued", &u.name, Some(&reference)).await?;
        }
        _ => {
            crate::db::query("UPDATE garage_jobs SET invoice_status = 'Paid' WHERE id = ? AND tenant_id = ?").bind(&sid).bind(&u.tenant_id).execute(&st.db).await?;
            crate::routes::garage::notify_garage(&st, &u.tenant_id, &sid, "garage.invoice", format!("Invoice paid ({reference})"), "Finance marked it paid.".into(), "/garage/invoices").await;
        }
    }
    u.audit(&st, "payment.paid", Some(&reference), None).await;
    Ok(Json(json!({"ok": true})))
}

async fn cancel_garage_payment(st: &AppState, tenant: &str, job: &str) -> AppResult<()> {
    crate::db::query("UPDATE payments SET status = 'Cancelled' WHERE tenant_id = ? AND source_type = 'garage_invoice' AND source_id = ? AND status = 'Scheduled'")
        .bind(tenant).bind(job).execute(&st.db).await?;
    crate::infra::outbox::enqueue(&st.db, "live.company", json!({"tenant": tenant, "area": "payments"})).await;
    Ok(())
}

#[derive(Deserialize)]
struct DisputeBody { note: Option<String> }

/// Finance won't pay a garage's invoice as sent (wrong amount, work not done…): it comes off
/// Payments and goes back to the garage, which corrects it and sends it again.
async fn dispute_payment(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<DisputeBody>) -> AppResult<Json<Value>> {
    u.require("fin.payments", "manage")?;
    let note = b.note.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).ok_or_else(|| bad("Say what is wrong so the garage can correct it."))?;
    let row: Option<(String, String)> = crate::db::query_as("SELECT source_type, source_id FROM payments WHERE id = ? AND tenant_id = ? AND status = 'Scheduled'")
        .bind(&id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let Some((stype, job)) = row else { return Err(AppError::NotFound) };
    if stype != "garage_invoice" { return Err(bad("Only a garage's invoice can be disputed.")); }
    crate::db::query("UPDATE payments SET status = 'Cancelled' WHERE id = ?").bind(&id).execute(&st.db).await?;
    crate::db::query("UPDATE garage_jobs SET invoice_status = 'Disputed' WHERE id = ? AND tenant_id = ?").bind(&job).bind(&u.tenant_id).execute(&st.db).await?;
    let num: String = crate::db::query_scalar("SELECT job_number FROM garage_jobs WHERE id = ?").bind(&job).fetch_one(&st.db).await?;
    crate::routes::garage::notify_garage(&st, &u.tenant_id, &job, "garage.invoice", format!("Invoice {num} disputed by Finance"), note.clone(), "/garage/invoices").await;
    crate::infra::outbox::enqueue(&st.db, "live.company", json!({"tenant": u.tenant_id, "area": "payments"})).await;
    u.audit(&st, "payment.disputed", Some(&num), Some(&note)).await;
    Ok(Json(json!({"ok": true})))
}

async fn petty_cash(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("fin.petty_cash", "view")?;
    let items = all(crate::db::query(
        "SELECT r.id, r.reference, r.title, r.amount/100.0::float8 AS amount, r.currency, r.needed_by, r.status, r.created_at, u.name AS employee,
                ap.name AS approver, r.batch_ref, d.name AS department
         FROM requests r JOIN users u ON u.id = r.user_id LEFT JOIN users ap ON ap.id = r.approver_id LEFT JOIN departments d ON d.id = r.department_id
         WHERE r.tenant_id = ? AND r.kind = 'petty_cash' AND r.status != 'Draft' ORDER BY r.created_at DESC"
    ).bind(&u.tenant_id), &st.db).await?;
    let by_emp = all(crate::db::query("SELECT u.name AS name, SUM(r.amount)/100.0::float8 AS value FROM requests r JOIN users u ON u.id = r.user_id WHERE r.tenant_id = ? AND r.kind='petty_cash' AND r.status IN ('Approved','Fulfilled') GROUP BY 1 ORDER BY 2 DESC LIMIT 10").bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({"items": items, "by_custodian": by_emp})))
}


// ------------------------------------------------------------------ petty cash issued to a department

/// Departments and their people, for issuing a float.
async fn petty_departments(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("fin.petty_cash", "approve")?;
    let deps: Vec<(String, String, Option<String>)> = crate::db::query_as("SELECT id, name, head_user_id FROM departments WHERE tenant_id = ? ORDER BY name")
        .bind(&u.tenant_id).fetch_all(&st.db).await?;
    let mut out = Vec::new();
    for (id, name, head) in deps {
        let people = all(crate::db::query("SELECT id, name, job_title, avatar FROM users WHERE tenant_id = ? AND department_id = ? AND status = 'active' AND guest_expires_at IS NULL ORDER BY name")
            .bind(&u.tenant_id).bind(&id), &st.db).await?;
        out.push(json!({"id": id, "name": name, "head_user_id": head, "people": people}));
    }
    Ok(Json(json!({"items": out})))
}

#[derive(Deserialize)]
struct Allocation { user_id: String, amount: f64 }

#[derive(Deserialize)]
struct IssueBody {
    department_id: String,
    purpose: Option<String>,
    currency: Option<String>,
    amount: f64,
    /// "department": one float held by a custodian for the whole department; "split": per person.
    mode: String,
    custodian_id: Option<String>,
    allocations: Option<Vec<Allocation>>,
}

/// Finance issues petty cash to a department: either the whole amount to a custodian, or split
/// between people (amounts must add up to the total). Each float is approved and queued for payment.
async fn issue_to_department(State(st): State<AppState>, u: AuthUser, Json(b): Json<IssueBody>) -> AppResult<Json<Value>> {
    u.require("fin.petty_cash", "approve")?;
    let t = u.tenant_id.clone();
    let dept: Option<String> = crate::db::query_scalar("SELECT name FROM departments WHERE id = ? AND tenant_id = ?").bind(&b.department_id).bind(&t).fetch_optional(&st.db).await?;
    let Some(dept) = dept else { return Err(bad("Choose a department.")) };
    let purpose = req_str(&b.purpose, "Purpose")?;
    let currency = b.currency.clone().unwrap_or_else(|| "USD".into());
    if !["USD", "ZWG", "ZAR"].contains(&currency.as_str()) { return Err(bad("Choose a currency.")); }
    let total = (b.amount * 100.0).round() as i64;
    if total <= 0 { return Err(bad("Enter the amount to give.")); }
    let members: Vec<String> = crate::db::query_scalar("SELECT id FROM users WHERE tenant_id = ? AND department_id = ? AND status = 'active' AND guest_expires_at IS NULL")
        .bind(&t).bind(&b.department_id).fetch_all(&st.db).await?;
    let plan: Vec<(String, i64)> = match b.mode.as_str() {
        "department" => {
            let c = b.custodian_id.clone().filter(|s| !s.is_empty()).ok_or_else(|| bad("Choose who holds the department's float."))?;
            if !members.contains(&c) { return Err(bad("The custodian must be in the department.")); }
            vec![(c, total)]
        }
        "split" => {
            let al: Vec<(String, i64)> = b.allocations.unwrap_or_default().into_iter().map(|a| (a.user_id, (a.amount * 100.0).round() as i64)).filter(|a| a.1 > 0).collect();
            if al.is_empty() { return Err(bad("Give an amount to at least one person.")); }
            if al.iter().any(|a| !members.contains(&a.0)) { return Err(bad("Everyone must be in the department.")); }
            let mut seen = std::collections::HashSet::new();
            if !al.iter().all(|a| seen.insert(a.0.clone())) { return Err(bad("Each person can appear once.")); }
            let sum: i64 = al.iter().map(|a| a.1).sum();
            if sum != total { return Err(bad(format!("The amounts add up to {:.2}, not {:.2}.", sum as f64 / 100.0, total as f64 / 100.0))); }
            al
        }
        _ => return Err(bad("Choose how to give the money.")),
    };
    let batch = format!("DF-{}", &new_id()[..6].to_uppercase());
    let mut refs = Vec::new();
    for (uid, cents) in &plan {
        let id = new_id();
        let reference = crate::routes::employee::next_request_ref(&st, &t).await?;
        let title = if b.mode == "department" { format!("{purpose} ({dept} float)") } else { purpose.clone() };
        crate::db::query("INSERT INTO requests (id, tenant_id, user_id, reference, kind, req_type, title, description, amount, currency, status, created_at, updated_at, department_id, batch_ref)
                     VALUES (?,?,?,?, 'petty_cash', ?, ?, ?, ?, ?, 'Approved', ?, ?, ?, ?)")
            .bind(&id).bind(&t).bind(uid).bind(&reference).bind(if b.mode == "department" { "Department float" } else { "Department float (split)" })
            .bind(&title).bind(format!("Issued by Finance to {dept}. Batch {batch}.")).bind(cents).bind(&currency).bind(now()).bind(now()).bind(&b.department_id).bind(&batch)
            .execute(&st.db).await?;
        add_event(&st, &t, "request", &id, &format!("Issued by Finance to {dept}"), &u.name, None).await?;
        schedule_payment(&st, &t, "petty_cash", &id).await?;
        add_event(&st, &t, "request", &id, "Float issue scheduled", "Vantora", None).await?;
        notify::send(&st, &t, &[uid.clone()], &Note {
            kind: "petty_cash.issued", title: format!("Petty cash: {currency} {:.2} for {purpose}", *cents as f64 / 100.0),
            body: if b.mode == "department" { format!("You hold {dept}'s float.") } else { format!("Your share of {dept}'s petty cash.") },
            link: Some(format!("/petty-cash/mine?open={id}")), dedupe: None,
        }).await;
        refs.push(reference);
    }
    u.audit(&st, "petty_cash.issued_department", Some(&batch), Some(&format!("{dept} · {} · {}", b.mode, refs.join(",")))).await;
    Ok(Json(json!({"batch": batch, "references": refs})))
}

async fn garage_invoices(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("fin.garage_invoices", "view")?;
    let items = all(crate::db::query(
        "SELECT j.id, j.job_number, j.job_type, j.description, j.parts_total/100.0::float8 AS parts, j.labour_total/100.0::float8 AS labour, (j.parts_total + j.labour_total)/100.0::float8 AS total,
                j.invoice_status, j.completed_at, v.registration, v.make || ' ' || v.model AS vehicle
         FROM garage_jobs j JOIN vehicles v ON v.id = j.vehicle_id WHERE j.tenant_id = ? AND j.invoice_status IN ('Submitted','Approved','Paid','Disputed') ORDER BY j.completed_at DESC"
    ).bind(&u.tenant_id), &st.db).await?;
    let by_vehicle = all(crate::db::query("SELECT v.registration AS name, SUM(j.parts_total + j.labour_total)/100.0::float8 AS value FROM garage_jobs j JOIN vehicles v ON v.id = j.vehicle_id WHERE j.tenant_id = ? AND j.invoice_status IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 10").bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({"items": items, "by_vehicle": by_vehicle})))
}

async fn decide_invoice(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<Decision>) -> AppResult<Json<Value>> {
    u.require("fin.garage_invoices", "approve")?;
    let status = match b.decision.as_str() { "approve" => "Approved", "dispute" => "Disputed", _ => return Err(bad("Unknown decision.")) };
    let r = crate::db::query("UPDATE garage_jobs SET invoice_status = ? WHERE id = ? AND tenant_id = ? AND invoice_status = 'Submitted'")
        .bind(status).bind(&id).bind(&u.tenant_id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(AppError::NotFound); }
    // The payment was queued when the garage sent the invoice; approving keeps it (or queues it,
    // for invoices sent before that), disputing takes it off Payments.
    if status == "Approved" { schedule_payment(&st, &u.tenant_id, "garage_invoice", &id).await?; }
    else { cancel_garage_payment(&st, &u.tenant_id, &id).await?; }
    u.audit(&st, &format!("garage_invoice.{}", b.decision), Some(&id), b.note.as_deref()).await;
    let num: String = crate::db::query_scalar("SELECT job_number FROM garage_jobs WHERE id = ?").bind(&id).fetch_one(&st.db).await?;
    crate::routes::garage::notify_garage(&st, &u.tenant_id, &id, "garage.invoice",
        if status == "Approved" { format!("Invoice {num} approved") } else { format!("Invoice {num} disputed by Finance") },
        b.note.clone().filter(|s| !s.trim().is_empty()).unwrap_or_else(|| if status == "Approved" { "Finance approved it.".into() } else { "Check it and submit it again.".into() }),
        "/garage/invoices").await;
    Ok(Json(json!({"ok": true})))
}

async fn stats(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("fin.stats", "view")?;
    let t = &u.tenant_id;
    let cards = one(crate::db::query("SELECT COALESCE(SUM(amount),0)/100.0::float8 AS total, COALESCE(ROUND(AVG(amount)/100.0::float8,2),0) AS average, COALESCE(ROUND(100.0::float8*SUM(processing='Auto')/COUNT(*)),0) AS auto_pct, COUNT(*) AS claims FROM expenses WHERE tenant_id = ? AND status NOT IN ('Draft','Cancelled','Rejected')").bind(t), &st.db).await?;
    let mut monthly = all(crate::db::query("SELECT substr(expense_date,1,7) AS month, COUNT(*) AS claims, SUM(amount)/100.0::float8 AS total, ROUND(AVG(amount)/100.0::float8,2) AS average FROM expenses WHERE tenant_id = ? AND status NOT IN ('Draft','Cancelled','Rejected') GROUP BY 1 ORDER BY 1 DESC LIMIT 12").bind(t), &st.db).await?;
    monthly.reverse();
    let by_status = all(crate::db::query("SELECT status AS name, COUNT(*) AS value FROM expenses WHERE tenant_id = ? AND status != 'Draft' GROUP BY 1").bind(t), &st.db).await?;
    let by_cat = all(crate::db::query("SELECT category, COUNT(*) AS count, SUM(amount)/100.0::float8 AS total, ROUND(100.0::float8*SUM(amount)/(SELECT SUM(amount) FROM expenses WHERE tenant_id = ?1 AND status NOT IN ('Draft','Cancelled','Rejected')),1) AS share FROM expenses WHERE tenant_id = ?1 AND status NOT IN ('Draft','Cancelled','Rejected') GROUP BY 1 ORDER BY 3 DESC").bind(t), &st.db).await?;
    Ok(Json(json!({"cards": cards, "monthly": monthly, "by_status": by_status, "by_category": by_cat})))
}

#[derive(Deserialize)]
struct RangeQ { from: Option<String>, to: Option<String> }

async fn export_expenses(State(st): State<AppState>, u: AuthUser, Query(q): Query<RangeQ>) -> AppResult<Response> {
    u.require("fin.reports", "view")?;
    let from = q.from.unwrap_or_else(|| "0000-01-01".into());
    let to = q.to.unwrap_or_else(|| "9999-12-31".into());
    let rows = all(crate::db::query(&format!("SELECT {EXPENSE_COLS} {EXPENSE_FROM} WHERE e.tenant_id = ? AND e.status != 'Draft' AND e.expense_date BETWEEN ? AND ? ORDER BY e.expense_date"))
        .bind(&u.tenant_id).bind(&from).bind(&to), &st.db).await?;
    let mut wb = rust_xlsxwriter::Workbook::new();
    let ws = wb.add_worksheet();
    let bold = rust_xlsxwriter::Format::new().set_bold();
    let money = rust_xlsxwriter::Format::new().set_num_format("#,##0.00");
    let cols = ["reference", "expense_date", "employee", "department", "merchant", "category", "amount", "currency", "status", "processing", "exception_reason"];
    let heads = ["Reference", "Date", "Employee", "Department", "Merchant", "Category", "Amount", "Currency", "Status", "Processing", "Exception"];
    for (i, h) in heads.iter().enumerate() {
        ws.write_with_format(0, i as u16, *h, &bold).map_err(anyhow::Error::from)?;
    }
    for (r, row) in rows.iter().enumerate() {
        for (c, k) in cols.iter().enumerate() {
            let v = &row[*k];
            let (rr, cc) = ((r + 1) as u32, c as u16);
            if let Some(n) = v.as_f64() { ws.write_with_format(rr, cc, n, &money).map_err(anyhow::Error::from)?; }
            else { ws.write(rr, cc, v.as_str().unwrap_or("")).map_err(anyhow::Error::from)?; }
        }
    }
    ws.autofit();
    let buf = wb.save_to_buffer().map_err(anyhow::Error::from)?;
    u.audit(&st, "report.exported", Some("expenses.xlsx"), Some(&format!("{from}..{to}"))).await;
    Ok(Response::builder()
        .header(header::CONTENT_TYPE, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        .header(header::CONTENT_DISPOSITION, format!("attachment; filename=\"expenses_{from}_{to}.xlsx\""))
        .body(Body::from(buf)).unwrap())
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/finance/dashboard", get(dashboard))
        .route("/api/finance/exceptions", get(exceptions))
        .route("/api/finance/expenses", get(all_expenses))
        .route("/api/finance/expenses/{id}/decision", post(decide_expense))
        .route("/api/finance/expenses/{id}/confirm", post(confirm_expense))
        .route("/api/finance/requests/{id}/decision", post(decide_request))
        .route("/api/finance/by-department", get(by_department))
        .route("/api/finance/by-employee", get(by_employee))
        .route("/api/finance/departments/{id}", get(department))
        .route("/api/finance/receipts", get(receipts))
        .route("/api/finance/receipts/{id}/duplicate", get(receipt_duplicate))
        .route("/api/finance/receipts/{id}/not-duplicate", post(receipt_not_duplicate))
        .route("/api/finance/expenses/{id}/duplicate", get(claim_duplicate))
        .route("/api/finance/expenses/{id}/not-duplicate", post(claim_not_duplicate))
        .route("/api/finance/payments", get(payments))
        .route("/api/finance/payments/{id}/pay", post(mark_paid))
        .route("/api/finance/payments/{id}/dispute", post(dispute_payment))
        .route("/api/finance/petty-cash", get(petty_cash))
        .route("/api/finance/petty-cash/departments", get(petty_departments))
        .route("/api/finance/petty-cash/issue", post(issue_to_department))
        .route("/api/finance/garage-invoices", get(garage_invoices))
        .route("/api/finance/garage-invoices/{id}/decision", post(decide_invoice))
        .route("/api/finance/stats", get(stats))
        .route("/api/finance/reports/expenses.xlsx", get(export_expenses))
}
