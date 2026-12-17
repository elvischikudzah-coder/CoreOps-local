//! Employee portal: expenses, receipts, requests, petty cash, meals, my assets, home.
//! Employees only ever see their own records.

pub mod hub;

use axum::{
    Json, Router,
    body::Body,
    extract::{Multipart, Path, Query, State},
    http::header,
    response::Response,
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    auth::AuthUser,
    db::{all, one},
    notify::{self, Note},
    error::{AppError, AppResult, bad},
    state::AppState,
    util::*,
};

pub const EXPENSE_COLS: &str = "e.id, e.reference, e.merchant, e.expense_date, e.category, e.amount/100.0::float8 AS amount, e.currency,
    e.tax/100.0::float8 AS tax, e.description, e.status, e.processing, e.exception_reason, e.receipt_id, e.decision_note,
    e.decided_at, e.created_at, e.updated_at, u.name AS employee, d.name AS department,
    (SELECT name FROM users WHERE id = e.decided_by) AS decided_by";
pub const EXPENSE_FROM: &str = "FROM expenses e JOIN users u ON u.id = e.user_id LEFT JOIN departments d ON d.id = u.department_id";

pub fn status_filter(s: &str) -> &'static str {
    match s {
        "pending" => "e.status IN ('Submitted','Pending approval')",
        "approved" => "e.status IN ('Auto-approved','Approved','Paid')",
        "rejected" => "e.status = 'Rejected'",
        "draft" => "e.status = 'Draft'",
        _ => "1=1",
    }
}

pub async fn add_event(st: &AppState, tenant: &str, etype: &str, eid: &str, event: &str, actor: &str, comment: Option<&str>) -> AppResult<()> {
    crate::db::query("INSERT INTO entity_events (tenant_id, entity_type, entity_id, event, actor_name, comment, created_at) VALUES (?,?,?,?,?,?,?)")
        .bind(tenant).bind(etype).bind(eid).bind(event).bind(actor).bind(comment).bind(now())
        .execute(&st.db).await?;
    Ok(())
}

async fn next_ref(st: &AppState, tenant: &str, table: &str, prefix: &str) -> AppResult<String> {
    let n: i64 = crate::db::query_scalar(&format!("SELECT COUNT(*) FROM {table} WHERE tenant_id = ?"))
        .bind(tenant).fetch_one(&st.db).await?;
    Ok(format!("{prefix}-{:05}", n + 1001))
}

/// Next petty-cash reference (PC-01234).
pub async fn next_request_ref(st: &AppState, tenant: &str) -> AppResult<String> {
    next_ref(st, tenant, "requests", "PC").await
}

// ------------------------------------------------------------------ home

async fn home(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    let t = &u.tenant_id;
    let month = &today()[..7];
    let can_exp = u.perms.can("emp.expenses", "view");
    let can_req = u.perms.can("emp.requests", "view");
    let mut cards = json!({});
    let mut by_month = vec![];
    let mut by_cat = vec![];
    if can_exp {
        let c = one(crate::db::query(
            "SELECT COALESCE(SUM(status IN ('Submitted','Pending approval')),0) AS pending,
                    COALESCE(SUM(CASE WHEN status IN ('Approved','Auto-approved','Paid') AND substr(expense_date,1,7)=? THEN amount END),0)/100.0::float8 AS approved_month,
                    COALESCE(SUM(CASE WHEN status IN ('Approved','Auto-approved') THEN amount END),0)/100.0::float8 AS awaiting
             FROM expenses WHERE tenant_id = ? AND user_id = ?").bind(month).bind(t).bind(&u.id), &st.db).await?.unwrap_or_default();
        cards["pending"] = c["pending"].clone();
        cards["approved_month"] = c["approved_month"].clone();
        cards["awaiting"] = c["awaiting"].clone();
        by_month = all(crate::db::query("SELECT substr(expense_date,1,7) AS name, SUM(amount)/100.0::float8 AS value FROM expenses WHERE tenant_id = ? AND user_id = ? AND status != 'Draft' GROUP BY 1 ORDER BY 1 DESC LIMIT 6").bind(t).bind(&u.id), &st.db).await?;
        by_month.reverse();
        by_cat = all(crate::db::query("SELECT category AS name, SUM(amount)/100.0::float8 AS value FROM expenses WHERE tenant_id = ? AND user_id = ? AND status != 'Draft' GROUP BY 1 ORDER BY 2 DESC").bind(t).bind(&u.id), &st.db).await?;
    }
    if can_req {
        let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM requests WHERE tenant_id = ? AND user_id = ? AND status IN ('Submitted','Pending approval')")
            .bind(t).bind(&u.id).fetch_one(&st.db).await?;
        cards["open_requests"] = json!(n);
    }
    let recent = all(crate::db::query(
        "SELECT * FROM (
           SELECT 'Receipt' AS type, id, reference, merchant AS description, amount/100.0::float8 AS amount, currency, status, updated_at AS date FROM expenses WHERE tenant_id = ?1 AND user_id = ?2 AND ?3
           UNION ALL
           SELECT CASE kind WHEN 'petty_cash' THEN 'Petty cash' ELSE 'Request' END, id, reference, title, amount/100.0::float8, currency, status, updated_at FROM requests WHERE tenant_id = ?1 AND user_id = ?2 AND ?4
         ) ORDER BY date DESC LIMIT 10").bind(t).bind(&u.id).bind(can_exp).bind(can_req), &st.db).await?;
    Ok(Json(json!({"cards": cards, "by_month": by_month, "by_category": by_cat, "recent": recent})))
}

// ------------------------------------------------------------------ expenses

#[derive(Deserialize)]
struct ListQ { status: Option<String>, q: Option<String> }

async fn my_expenses(State(st): State<AppState>, u: AuthUser, Query(q): Query<ListQ>) -> AppResult<Json<Value>> {
    u.require("emp.expenses", "view")?;
    let like = format!("%{}%", q.q.unwrap_or_default());
    let sf = status_filter(q.status.as_deref().unwrap_or("all"));
    let items = all(crate::db::query(&format!(
        "SELECT {EXPENSE_COLS} {EXPENSE_FROM} WHERE e.tenant_id = ? AND e.user_id = ? AND {sf}
         AND (e.merchant ILIKE ? OR e.reference ILIKE ? OR e.category ILIKE ?) ORDER BY e.created_at DESC LIMIT 500"
    )).bind(&u.tenant_id).bind(&u.id).bind(&like).bind(&like).bind(&like), &st.db).await?;
    Ok(Json(json!({"items": items})))
}

async fn my_expense_summary(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("emp.expenses", "view")?;
    let t = &u.tenant_id;
    let cards = all(crate::db::query(
        "SELECT CASE WHEN status IN ('Submitted','Pending approval') THEN 'Pending' WHEN status IN ('Approved','Auto-approved','Paid') THEN 'Approved' ELSE status END AS name,
                COUNT(*) AS count, SUM(amount)/100.0::float8 AS amount FROM expenses WHERE tenant_id = ? AND user_id = ? GROUP BY 1").bind(t).bind(&u.id), &st.db).await?;
    let mut by_month = all(crate::db::query("SELECT substr(expense_date,1,7) AS name, SUM(amount)/100.0::float8 AS value FROM expenses WHERE tenant_id = ? AND user_id = ? AND status != 'Draft' GROUP BY 1 ORDER BY 1 DESC LIMIT 6").bind(t).bind(&u.id), &st.db).await?;
    by_month.reverse();
    let by_cat = all(crate::db::query("SELECT category AS name, SUM(amount)/100.0::float8 AS value FROM expenses WHERE tenant_id = ? AND user_id = ? AND status != 'Draft' GROUP BY 1 ORDER BY 2 DESC").bind(t).bind(&u.id), &st.db).await?;
    Ok(Json(json!({"cards": cards, "by_month": by_month, "by_category": by_cat})))
}

async fn get_expense(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    // Owner, or Finance with expense/exception access.
    let finance = u.perms.can("fin.expenses", "view") || u.perms.can("fin.exceptions", "view");
    if !u.perms.can("emp.expenses", "view") && !finance {
        return Err(AppError::Forbidden);
    }
    let e = one(crate::db::query(&format!("SELECT {EXPENSE_COLS}, e.user_id {EXPENSE_FROM} WHERE e.id = ? AND e.tenant_id = ? AND (e.user_id = ? OR ? OR EXISTS (SELECT 1 FROM receipts rx WHERE rx.id = e.receipt_id AND rx.uploaded_by = ?))"))
        .bind(&id).bind(&u.tenant_id).bind(&u.id).bind(finance).bind(&u.id), &st.db).await?.ok_or(AppError::NotFound)?;
    let events = all(crate::db::query("SELECT event, actor_name, comment, created_at FROM entity_events WHERE tenant_id = ? AND entity_type = 'expense' AND entity_id = ? ORDER BY id")
        .bind(&u.tenant_id).bind(&id), &st.db).await?;
    let mut receipt = match e["receipt_id"].as_str() {
        Some(r) => one(crate::db::query("SELECT r.id, r.original_name, r.mime, r.size, r.status, r.duplicate_reason, r.created_at, (r.enhanced_key IS NOT NULL) AS has_enhanced,
                 o.id AS ocr_id, o.crop_key IS NOT NULL AS has_crop,
                 (SELECT name FROM users WHERE id = r.uploaded_by) AS uploaded_by_name
             FROM receipts r LEFT JOIN ocr_documents d ON d.source_receipt_id = r.id LEFT JOIN ocr_receipts o ON o.document_id = d.id AND o.seq = 1
             WHERE r.id = ? AND r.tenant_id = ? LIMIT 1").bind(r).bind(&u.tenant_id), &st.db).await?,
        None => None,
    };
    if let Some(r) = receipt.as_mut() { hub::add_changes(&st, &u.tenant_id, std::slice::from_mut(r), "ocr_id").await?; }
    Ok(Json(json!({"expense": e, "events": events, "receipt": receipt})))
}

#[derive(Deserialize)]
pub struct ExpenseBody {
    merchant: Option<String>,
    expense_date: Option<String>,
    category: Option<String>,
    amount: Option<f64>,
    currency: Option<String>,
    tax: Option<f64>,
    description: Option<String>,
    receipt_id: Option<String>,
    submit: Option<bool>,
}

pub struct PolicyResult { pub auto: bool, pub reason: Option<String>, pub message: String }

/// What happens to a claim when it is submitted. The money was already given to the person, so
/// there are no limits: a claim with its receipt is approved automatically (Finance then confirms
/// it). A missing receipt or a possible duplicate goes to Finance first. `owner` is the person
/// whose claim it is; `u` may act for them.
pub async fn check_policy(st: &AppState, u: &AuthUser, owner: &str, amount: i64, merchant: &str, date: &str, has_receipt: bool, exclude: Option<&str>) -> AppResult<PolicyResult> {
    let dup: i64 = crate::db::query_scalar(
        "SELECT COUNT(*) FROM expenses WHERE tenant_id = ? AND user_id = ? AND lower(merchant) = lower(?) AND expense_date = ? AND amount = ? AND status NOT IN ('Draft','Cancelled','Rejected') AND id != ?",
    ).bind(&u.tenant_id).bind(owner).bind(merchant).bind(date).bind(amount).bind(exclude.unwrap_or("")).fetch_one(&st.db).await?;
    // The claim's receipt itself is flagged (the same slip was uploaded before, by anyone): Finance looks first.
    let flagged: i64 = match exclude {
        Some(eid) => crate::db::query_scalar("SELECT COUNT(*) FROM expenses e JOIN receipts r ON r.id = e.receipt_id WHERE e.id = ? AND r.status = 'Flagged'")
            .bind(eid).fetch_one(&st.db).await?,
        None => 0,
    };
    let dup = dup + flagged;
    let reason = if dup > 0 { Some("Possible duplicate") } else if !has_receipt { Some("Missing receipt") } else { None };
    Ok(match reason {
        Some(r) => PolicyResult { auto: false, reason: Some(r.into()), message: format!("Needs Finance review: {r}.") },
        None => PolicyResult { auto: true, reason: None, message: "Approved automatically. Finance will confirm it.".into() },
    })
}

async fn policy_check(State(st): State<AppState>, u: AuthUser, Json(b): Json<ExpenseBody>) -> AppResult<Json<Value>> {
    u.require("emp.expenses", "create")?;
    let amt = to_cents(b.amount.unwrap_or(0.0));
    let r = check_policy(&st, &u, &u.id, amt, b.merchant.as_deref().unwrap_or(""), b.expense_date.as_deref().unwrap_or(""), b.receipt_id.is_some(), None).await?;
    Ok(Json(json!({"auto": r.auto, "reason": r.reason, "message": r.message})))
}

async fn validate_receipt(st: &AppState, u: &AuthUser, rid: &Option<String>) -> AppResult<Option<String>> {
    match rid.as_ref().filter(|s| !s.is_empty()) {
        None => Ok(None),
        Some(r) => {
            let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM receipts WHERE id = ? AND tenant_id = ? AND user_id = ?")
                .bind(r).bind(&u.tenant_id).bind(&u.id).fetch_one(&st.db).await?;
            if n == 0 { Err(bad("Unknown receipt.")) } else { Ok(Some(r.clone())) }
        }
    }
}

#[derive(Deserialize)]
struct AttachBody { receipt_id: Option<String> }

/// Attach (or replace) the receipt of one of my expenses that isn't approved or paid yet.
/// A "Missing receipt" check is cleared once evidence is attached.
async fn attach_receipt(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<AttachBody>) -> AppResult<Json<Value>> {
    u.require("emp.expenses", "create")?;
    let receipt = validate_receipt(&st, &u, &b.receipt_id).await?.ok_or_else(|| bad("Choose a receipt to attach."))?;
    let used: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM expenses WHERE receipt_id = ? AND id <> ?").bind(&receipt).bind(&id).fetch_one(&st.db).await?;
    if used > 0 { return Err(bad("That receipt is already attached to another claim.")); }
    let row: Option<(String, Option<String>, Option<String>)> = crate::db::query_as(
        "SELECT reference, receipt_id, exception_reason FROM expenses WHERE id = ? AND tenant_id = ? AND user_id = ? AND status IN ('Draft','Pending approval','Submitted','Rejected')")
        .bind(&id).bind(&u.tenant_id).bind(&u.id).fetch_optional(&st.db).await?;
    let Some((reference, old, reason)) = row else { return Err(bad("You can attach a receipt only to your own claims that aren't approved or paid yet.")) };
    let clear = reason.as_deref() == Some("Missing receipt");
    crate::db::query(&format!("UPDATE expenses SET receipt_id = ?, updated_at = ?{} WHERE id = ?", if clear { ", exception_reason = NULL" } else { "" }))
        .bind(&receipt).bind(now()).bind(&id).execute(&st.db).await?;
    crate::db::query("UPDATE receipts SET status = 'Linked' WHERE id = ?").bind(&receipt).execute(&st.db).await?;
    if let Some(o) = old.filter(|o| o != &receipt) {
        crate::db::query("UPDATE receipts SET status = 'Uploaded' WHERE id = ? AND status = 'Linked'").bind(o).execute(&st.db).await?;
    }
    add_event(&st, &u.tenant_id, "expense", &id, "Receipt attached", &u.name, None).await?;
    u.audit(&st, "expense.receipt_attached", Some(&reference), None).await;
    Ok(Json(json!({"ok": true, "receipt_id": receipt})))
}

async fn finalize_submission(st: &AppState, u: &AuthUser, owner: &str, id: &str, amount: i64, merchant: &str, date: &str, has_receipt: bool) -> AppResult<String> {
    let p = check_policy(st, u, owner, amount, merchant, date, has_receipt, Some(id)).await?;
    let (status, processing) = if p.auto { ("Auto-approved", "Auto") } else { ("Pending approval", "Manual") };
    crate::db::query("UPDATE expenses SET status = ?, processing = ?, exception_reason = ?, updated_at = ? WHERE id = ? AND tenant_id = ?")
        .bind(status).bind(processing).bind(&p.reason).bind(now()).bind(id).bind(&u.tenant_id).execute(&st.db).await?;
    add_event(st, &u.tenant_id, "expense", id, "Submitted", &u.name, None).await?;
    if p.auto {
        add_event(st, &u.tenant_id, "expense", id, "Approved automatically", "Vantora", None).await?;
    } else if let Some(r) = &p.reason {
        add_event(st, &u.tenant_id, "expense", id, "Sent to Finance exceptions", "Vantora", Some(r)).await?;
    } else {
        add_event(st, &u.tenant_id, "expense", id, "Waiting for Finance approval", "Vantora", None).await?;
    }
    Ok(p.message)
}

/// Puts something Finance has to pay on Payments: a petty cash float or a garage's invoice.
/// (Expense claims are not paid here: the employee has already paid, and the receipt lives in
/// Finance → Receipts.) Calling it again while the payment waits only updates the amount.
pub async fn schedule_payment(st: &AppState, tenant: &str, source: &str, id: &str) -> AppResult<()> {
    let (payee, amount, currency): (String, i64, String) = match source {
        "petty_cash" => crate::db::query_as("SELECT u.name, r.amount, r.currency FROM requests r JOIN users u ON u.id = r.user_id WHERE r.id = ? AND r.tenant_id = ?"),
        "garage_invoice" => crate::db::query_as("SELECT COALESCE(g.name, 'Garage') || ' · ' || j.job_number, j.parts_total + j.labour_total, t.currency FROM garage_jobs j JOIN tenants t ON t.id = j.tenant_id LEFT JOIN garage_partners g ON g.id = j.garage_id WHERE j.id = ? AND j.tenant_id = ?"),
        _ => return Err(bad("Only petty cash and garage invoices are paid from Payments.")),
    }.bind(id).bind(tenant).fetch_one(&st.db).await?;
    let waiting = crate::db::query("UPDATE payments SET payee = ?, amount = ?, currency = ? WHERE tenant_id = ? AND source_type = ? AND source_id = ? AND status = 'Scheduled'")
        .bind(&payee).bind(amount).bind(&currency).bind(tenant).bind(source).bind(id).execute(&st.db).await?.rows_affected();
    if waiting == 0 {
        crate::db::query("INSERT INTO payments (id, tenant_id, source_type, source_id, payee, amount, currency, status, created_at) VALUES (?,?,?,?,?,?,?, 'Scheduled', ?)")
            .bind(new_id()).bind(tenant).bind(source).bind(id).bind(payee).bind(amount).bind(currency).bind(now())
            .execute(&st.db).await?;
    }
    crate::infra::outbox::enqueue(&st.db, "live.company", json!({"tenant": tenant, "area": "payments"})).await;
    Ok(())
}

pub(crate) const CATEGORIES: &[&str] = &["Travel", "Fuel", "Meals", "Accommodation", "Office supplies", "Transport", "Communication", "Repairs", "Other"];
pub(crate) const CURRENCIES: &[&str] = &["USD", "ZWG", "ZAR"];

async fn create_expense(State(st): State<AppState>, u: AuthUser, Json(b): Json<ExpenseBody>) -> AppResult<Json<Value>> {
    u.require("emp.expenses", "create")?;
    let merchant = req_str(&b.merchant, "Merchant")?;
    let date = req_str(&b.expense_date, "Date")?;
    if chrono::NaiveDate::parse_from_str(&date, "%Y-%m-%d").is_err() { return Err(bad("Enter a valid date.")); }
    let category = req_str(&b.category, "Category")?;
    if !CATEGORIES.contains(&category.as_str()) && !custom_categories(&st, &u.tenant_id).await?.contains(&category) { return Err(bad("Choose a category.")); }
    let currency = b.currency.clone().unwrap_or_else(|| "USD".into());
    if !CURRENCIES.contains(&currency.as_str()) { return Err(bad("Choose a currency.")); }
    let amount = to_cents(b.amount.unwrap_or(0.0));
    if amount <= 0 { return Err(bad("Amount must be more than zero.")); }
    let receipt = validate_receipt(&st, &u, &b.receipt_id).await?;
    let submit = b.submit.unwrap_or(true);
    if submit { u.require("emp.expenses", "submit")?; }
    let id = new_id();
    let reference = next_ref(&st, &u.tenant_id, "expenses", "EXP").await?;
    crate::db::query(
        "INSERT INTO expenses (id, tenant_id, user_id, reference, merchant, expense_date, category, amount, currency, tax, description, status, receipt_id, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?, 'Draft', ?, ?, ?)",
    ).bind(&id).bind(&u.tenant_id).bind(&u.id).bind(&reference).bind(&merchant).bind(&date).bind(&category)
     .bind(amount).bind(&currency).bind(b.tax.map(to_cents)).bind(b.description.unwrap_or_default())
     .bind(&receipt).bind(now()).bind(now()).execute(&st.db).await?;
    if let Some(r) = &receipt {
        crate::db::query("UPDATE receipts SET status = 'Linked' WHERE id = ?").bind(r).execute(&st.db).await?;
    }
    let message = if submit {
        finalize_submission(&st, &u, &u.id, &id, amount, &merchant, &date, receipt.is_some()).await?
    } else {
        add_event(&st, &u.tenant_id, "expense", &id, "Draft saved", &u.name, None).await?;
        "Draft saved.".into()
    };
    u.audit(&st, if submit { "expense.submitted" } else { "expense.draft_saved" }, Some(&reference), None).await;
    Ok(Json(json!({"id": id, "reference": reference, "message": message})))
}

async fn submit_draft(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("emp.expenses", "submit")?;
    let row: Option<(i64, String, String, Option<String>, String)> = crate::db::query_as(
        "SELECT amount, merchant, expense_date, receipt_id, reference FROM expenses WHERE id = ? AND tenant_id = ? AND user_id = ? AND status = 'Draft'",
    ).bind(&id).bind(&u.tenant_id).bind(&u.id).fetch_optional(&st.db).await?;
    let Some((amount, merchant, date, receipt, reference)) = row else { return Err(AppError::NotFound) };
    let message = finalize_submission(&st, &u, &u.id, &id, amount, &merchant, &date, receipt.is_some()).await?;
    u.audit(&st, "expense.submitted", Some(&reference), None).await;
    Ok(Json(json!({"message": message})))
}

async fn withdraw_expense(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("emp.expenses", "view")?;
    let r = crate::db::query("UPDATE expenses SET status = 'Cancelled', updated_at = ? WHERE id = ? AND tenant_id = ? AND user_id = ? AND status IN ('Draft','Submitted','Pending approval')")
        .bind(now()).bind(&id).bind(&u.tenant_id).bind(&u.id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(bad("Only drafts and pending claims can be withdrawn.")); }
    add_event(&st, &u.tenant_id, "expense", &id, "Withdrawn", &u.name, None).await?;
    Ok(Json(json!({"ok": true})))
}

// ------------------------------------------------------------------ receipts

async fn upload_receipt(State(st): State<AppState>, u: AuthUser, headers: axum::http::HeaderMap, mut mp: Multipart) -> AppResult<Json<Value>> {
    u.require("emp.receipts", "create")?;
    let mut out = vec![];
    // Files, plus an optional "reading" field from the Vantora app (what the phone read).
    let mut files: Vec<(String, axum::body::Bytes)> = vec![];
    let mut reading: Option<String> = None;
    // The Vantora app also sends its OpenCV-enhanced copy of a single photo ("enhanced"). It is
    // kept next to the original, which is never changed.
    let mut enhanced: Option<axum::body::Bytes> = None;
    // "for": the colleague whose receipts these are, when they aren't mine.
    let mut colleague: Option<String> = None;
    while let Some(field) = mp.next_field().await.map_err(|_| bad("Upload failed."))? {
        if field.name() == Some("reading") {
            reading = field.text().await.ok().and_then(|t| crate::routes::receipts::phone::PhoneReading::parse(&t).map(|_| t));
            continue;
        }
        if field.name() == Some("for") {
            colleague = field.text().await.ok().map(|t| t.trim().to_string()).filter(|t| !t.is_empty() && *t != u.id);
            continue;
        }
        if field.name() == Some("enhanced") {
            enhanced = field.bytes().await.ok().filter(|b| b.len() <= 10 * 1024 * 1024 && matches!(sniff(b), Some(("image/jpeg", _)) | Some(("image/png", _))));
            continue;
        }
        let name = field.file_name().unwrap_or("receipt").to_string();
        let data = field.bytes().await.map_err(|_| bad("Upload failed or file too large (max 10 MB)."))?;
        files.push((name, data));
    }
    if let Some(c) = &colleague {
        let ok: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM users WHERE id = ? AND tenant_id = ? AND status = 'active' AND guest_expires_at IS NULL").bind(c).bind(&u.tenant_id).fetch_one(&st.db).await?;
        if ok == 0 { return Err(bad("Choose an active colleague from your company.")); }
    }
    let owner = colleague.clone().unwrap_or_else(|| u.id.clone());
    let single = files.len() == 1;
    // A reading comes from a Vantora app: the phone, or the Windows app (which says so).
    let source = match client_of(&headers) { "web" if reading.is_some() => "mobile", c => c };
    for (name, data) in files {
        let (id, status, dup) = store_receipt(&st, &u, &owner, &name, &data, reading.clone(), source).await?;
        if let (true, Some(e)) = (single, &enhanced) {
            let ekey = format!("receipts/{}/{}-enhanced.{}", u.tenant_id, id, sniff(e).map(|x| x.1).unwrap_or("jpg"));
            if st.files.put(&ekey, e.clone()).await.is_ok() {
                crate::db::query("UPDATE receipts SET enhanced_key = ? WHERE id = ?").bind(&ekey).bind(&id).execute(&st.db).await?;
            }
        }
        out.push(json!({"id": id, "name": name, "status": status, "possible_duplicate": dup}));
    }
    if out.is_empty() { return Err(bad("Choose at least one file.")); }
    if let Some(c) = colleague {
        let n = out.len();
        notify::send(&st, &u.tenant_id, &[c], &Note {
            kind: "receipt.added", title: format!("{} added {} for you", u.name, if n == 1 { "a receipt".into() } else { format!("{n} receipts") }),
            body: "It counts as your petty cash spending. Tell Finance if it isn't yours.".into(), link: Some("/ocr/receipts".into()), dedupe: None,
        }).await;
    }
    Ok(Json(json!({"items": out})))
}

/// "mobile" when the request came from the Vantora phone app (it says so; older versions are known by
/// their HTTP client), "desktop" from the Windows app, else "web".
pub(crate) fn client_of(h: &axum::http::HeaderMap) -> &'static str {
    let get = |k: &str| h.get(k).and_then(|v| v.to_str().ok()).unwrap_or("");
    if get("x-vantora-client").eq_ignore_ascii_case("mobile") || get("user-agent").starts_with("Dart/") { "mobile" }
    else if get("user-agent").contains("VantoraDesktop/") { "desktop" } else { "web" }
}

/// Keeps one receipt file for `owner` (the signed-in person, or a colleague they add it for) and reads it in the background (it then shows
/// in their Receipts and, once claimed, to Finance). The original is never changed.
/// Returns (receipt id, status, looks like a duplicate). Used by receipt uploads and fuel fill-ups.
/// `source`: where it was uploaded from ("web", "mobile" or "desktop").
pub(crate) async fn store_receipt(st: &AppState, u: &AuthUser, owner: &str, name: &str, data: &[u8], reading: Option<String>, source: &str) -> AppResult<(String, &'static str, bool)> {
    let (mime, ext) = sniff(data).ok_or_else(|| bad(format!("{name}: only JPEG, PNG or PDF files are accepted.")))?;
    if data.len() > 10 * 1024 * 1024 { return Err(bad(format!("{name} is larger than 10 MB."))); }
    let hash = sha256_hex(data);
    // The same file uploaded before (by anyone in the company): flagged, pointing at the first one.
    let first: Option<String> = crate::db::query_scalar("SELECT id FROM receipts WHERE tenant_id = ? AND sha256 = ? ORDER BY created_at, id LIMIT 1")
        .bind(&u.tenant_id).bind(&hash).fetch_optional(&st.db).await?;
    let dup = i64::from(first.is_some());
    let id = new_id();
    let key = format!("receipts/{}/{}.{}", u.tenant_id, id, ext);
    st.files.put(&key, data.to_vec()).await?;
    let status = if dup > 0 { "Flagged" } else { "Needs your review" };
    crate::db::query("INSERT INTO receipts (id, tenant_id, user_id, file_key, original_name, mime, size, sha256, status, created_at, device_reading, source, uploaded_by, duplicate_of, duplicate_reason) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(&id).bind(&u.tenant_id).bind(owner).bind(&key).bind(name).bind(mime).bind(data.len() as i64).bind(&hash).bind(status).bind(now()).bind(&reading).bind(source).bind((owner != u.id).then_some(&u.id))
        .bind(&first).bind(first.as_ref().map(|_| "Same file uploaded before"))
        .execute(&st.db).await?;
    u.audit(st, "receipt.uploaded", Some(&id), Some(name)).await;
    crate::routes::receipts::ocr::queue_claim_receipt(st, &id).await;
    Ok((id, status, dup > 0))
}

fn sniff(d: &[u8]) -> Option<(&'static str, &'static str)> {
    if d.starts_with(&[0xFF, 0xD8, 0xFF]) { Some(("image/jpeg", "jpg")) }
    else if d.starts_with(&[0x89, b'P', b'N', b'G']) { Some(("image/png", "png")) }
    else if d.starts_with(b"%PDF") { Some(("application/pdf", "pdf")) }
    else { None }
}

/// Reads an uploaded receipt with the local OCR (Tesseract) so New expense can fill in the form.
/// The employee checks and corrects the values before saving; nothing is stored here.
async fn read_receipt(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("emp.receipts", "create")?;
    let row: Option<(String, String)> = crate::db::query_as("SELECT file_key, mime FROM receipts WHERE id = ? AND tenant_id = ? AND (user_id = ? OR uploaded_by = ?)")
        .bind(&id).bind(&u.tenant_id).bind(&u.id).bind(&u.id).fetch_optional(&st.db).await?;
    let Some((key, mime)) = row else { return Err(AppError::NotFound) };
    // Already read in the background since upload: wait for it (briefly) and use it, instead of
    // reading the file a second time.
    for _ in 0..240 {
        let s: Option<String> = crate::db::query_scalar("SELECT status FROM ocr_documents WHERE source_receipt_id = ?").bind(&id).fetch_optional(&st.db).await?;
        match s.as_deref() {
            Some("Queued" | "Processing") => tokio::time::sleep(std::time::Duration::from_millis(500)).await,
            Some("Done") => {
                let receipts = all(crate::db::query(
                    "SELECT o.page, o.shop_name, o.receipt_date AS date, o.receipt_time AS time, o.currency, o.total/100.0::float8 AS total, NULL AS tax,
                            o.amount_tendered/100.0::float8 AS amount_tendered, o.change_given/100.0::float8 AS change_given, o.change_calculated = 1 AS change_calculated,
                            o.payment_method, o.receipt_number, o.confidence, o.notes, o.category
                     FROM ocr_receipts o JOIN ocr_documents d ON d.id = o.document_id WHERE d.source_receipt_id = ? ORDER BY o.seq")
                    .bind(&id), &st.db).await?;
                if !receipts.is_empty() { return Ok(Json(json!({"configured": true, "receipts": receipts}))); }
                break;
            }
            _ => break,
        }
    }
    let Some(result) = crate::routes::receipts::ocr::read_stored_now(&st, &key, &mime, &id).await else {
        return Ok(Json(json!({"configured": false, "receipts": []})));
    };
    let list = result.map_err(bad)?;
    let receipts: Vec<Value> = list.iter().map(|r| json!({
        "page": r.page, "shop_name": r.shop, "date": r.date, "time": r.time, "currency": r.currency,
        "total": r.total, "tax": r.tax, "amount_tendered": r.tendered, "change_given": r.change, "change_calculated": r.change_calculated,
        "payment_method": r.payment, "receipt_number": r.number, "confidence": r.confidence, "notes": r.notes.join(" "), "category": r.category,
    })).collect();
    u.audit(&st, "receipt.read", Some(&id), Some(&format!("{} receipt(s) found", receipts.len()))).await;
    Ok(Json(json!({"configured": true, "receipts": receipts})))
}

#[derive(Deserialize)]
struct FileQ { version: Option<String> }

/// The uploaded file, or (?version=enhanced) the app's enhanced copy when there is one.
async fn receipt_file(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Query(q): Query<FileQ>) -> AppResult<Response> {
    let finance = u.perms.can("fin.receipts", "view") || u.perms.can("fin.exceptions", "view") || u.perms.can("fin.expenses", "view");
    let row: Option<(String, String, Option<String>)> = crate::db::query_as("SELECT file_key, mime, enhanced_key FROM receipts WHERE id = ? AND tenant_id = ? AND (user_id = ? OR uploaded_by = ? OR ?)")
        .bind(&id).bind(&u.tenant_id).bind(&u.id).bind(&u.id).bind(finance).fetch_optional(&st.db).await?;
    let Some((key, mime, enhanced)) = row else { return Err(AppError::NotFound) };
    let (key, mime) = match (q.version.as_deref(), enhanced) {
        (Some("enhanced"), Some(e)) => { let m = if e.ends_with(".png") { "image/png" } else { "image/jpeg" }; (e, m.to_string()) }
        (Some("enhanced"), None) => return Err(AppError::NotFound),
        _ => (key, mime),
    };
    let bytes = st.files.get(&key).await?;
    Ok(Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, "private, no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(Body::from(bytes))
        .unwrap())
}

// ------------------------------------------------------------------ requests & petty cash

#[derive(Deserialize)]
struct ReqQ { kind: Option<String> }

fn kind_feature(kind: &str) -> &'static str {
    if kind == "petty_cash" { "emp.petty_cash" } else { "emp.requests" }
}

async fn my_requests(State(st): State<AppState>, u: AuthUser, Query(q): Query<ReqQ>) -> AppResult<Json<Value>> {
    let kind = q.kind.unwrap_or_else(|| "general".into());
    u.require(kind_feature(&kind), "view")?;
    let items = all(crate::db::query(
        "SELECT r.id, r.reference, r.req_type, r.title, r.description, r.needed_by, r.amount/100.0::float8 AS amount, r.currency, r.status, r.created_at, r.updated_at,
           ap.name AS approver, r.batch_ref,
           (SELECT event FROM entity_events WHERE entity_type='request' AND entity_id = r.id ORDER BY id DESC LIMIT 1) AS latest
         FROM requests r LEFT JOIN users ap ON ap.id = r.approver_id WHERE r.tenant_id = ? AND r.user_id = ? AND r.kind = ? ORDER BY r.created_at DESC"
    ).bind(&u.tenant_id).bind(&u.id).bind(&kind), &st.db).await?;
    let mut by_month = all(crate::db::query("SELECT substr(created_at,1,7) AS name, COUNT(*) AS value FROM requests WHERE tenant_id = ? AND user_id = ? AND kind = ? GROUP BY 1 ORDER BY 1 DESC LIMIT 6")
        .bind(&u.tenant_id).bind(&u.id).bind(&kind), &st.db).await?;
    by_month.reverse();
    Ok(Json(json!({"items": items, "by_month": by_month})))
}

#[derive(Deserialize)]
struct RequestBody {
    kind: Option<String>,
    req_type: Option<String>,
    title: Option<String>,
    description: Option<String>,
    needed_by: Option<String>,
    amount: Option<f64>,
    currency: Option<String>,
    submit: Option<bool>,
    /// Petty cash: the person who approves before Finance.
    approver_id: Option<String>,
}

async fn create_request(State(st): State<AppState>, u: AuthUser, Json(b): Json<RequestBody>) -> AppResult<Json<Value>> {
    let kind = b.kind.clone().unwrap_or_else(|| "general".into());
    if kind != "general" && kind != "petty_cash" { return Err(bad("Unknown request kind.")); }
    u.require(kind_feature(&kind), "create")?;
    let title = req_str(&b.title, if kind == "petty_cash" { "Purpose" } else { "Title" })?;
    let req_type = if kind == "petty_cash" { "Petty cash".to_string() } else { req_str(&b.req_type, "Type")? };
    let amount = b.amount.map(to_cents);
    if kind == "petty_cash" && amount.unwrap_or(0) <= 0 { return Err(bad("Enter the amount you need.")); }
    let currency = b.currency.clone().unwrap_or_else(|| "USD".into());
    if !CURRENCIES.contains(&currency.as_str()) { return Err(bad("Choose a currency.")); }
    let submit = b.submit.unwrap_or(true);
    // Petty cash goes to an approver the requester chooses first, then to Finance.
    let approver: Option<(String, String)> = match b.approver_id.as_deref().filter(|s| !s.is_empty()) {
        Some(aid) if kind == "petty_cash" => {
            if aid == u.id { return Err(bad("Choose someone else to approve your request.")); }
            let a: Option<(String, String)> = crate::db::query_as("SELECT id, name FROM users WHERE id = ? AND tenant_id = ? AND status = 'active' AND guest_expires_at IS NULL")
                .bind(aid).bind(&u.tenant_id).fetch_optional(&st.db).await?;
            Some(a.ok_or_else(|| bad("Choose an approver from the list."))?)
        }
        _ => None,
    };
    if kind == "petty_cash" && submit && approver.is_none() { return Err(bad("Choose who approves this request.")); }
    let status = if !submit { "Draft" } else if approver.is_some() { "Awaiting approver" } else { "Pending approval" };
    let id = new_id();
    let reference = next_ref(&st, &u.tenant_id, "requests", if kind == "petty_cash" { "PC" } else { "REQ" }).await?;
    crate::db::query("INSERT INTO requests (id, tenant_id, user_id, reference, kind, req_type, title, description, needed_by, amount, currency, status, created_at, updated_at, approver_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(&id).bind(&u.tenant_id).bind(&u.id).bind(&reference).bind(&kind).bind(&req_type).bind(&title)
        .bind(b.description.unwrap_or_default()).bind(b.needed_by.filter(|s| !s.is_empty())).bind(amount).bind(&currency).bind(status).bind(now()).bind(now())
        .bind(approver.as_ref().map(|a| a.0.clone()))
        .execute(&st.db).await?;
    add_event(&st, &u.tenant_id, "request", &id, if submit { "Submitted" } else { "Draft saved" }, &u.name, None).await?;
    if submit {
        match &approver {
            Some((aid, aname)) => {
                add_event(&st, &u.tenant_id, "request", &id, &format!("Waiting for {aname} to approve"), "Vantora", None).await?;
                notify::send(&st, &u.tenant_id, &[aid.clone()], &Note {
                    kind: "petty_cash.approve",
                    title: format!("{} asks you to approve petty cash", u.name),
                    body: format!("{reference} · {} {:.2} · {title}", currency, amount.unwrap_or(0) as f64 / 100.0),
                    link: Some(format!("/petty-cash/approvals?open={id}")), dedupe: None,
                }).await;
            }
            None => add_event(&st, &u.tenant_id, "request", &id, "Waiting for Finance approval", "Vantora", None).await?,
        }
    }
    u.audit(&st, "request.created", Some(&reference), Some(&kind)).await;
    Ok(Json(json!({"id": id, "reference": reference})))
}

async fn get_request(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    let finance = u.perms.can("fin.petty_cash", "view") || u.perms.can("fin.exceptions", "view");
    let r = one(crate::db::query(
        "SELECT r.id, r.reference, r.kind, r.req_type, r.title, r.description, r.needed_by, r.amount/100.0::float8 AS amount, r.currency, r.status, r.created_at, r.updated_at, u.name AS employee, r.user_id,
                r.approver_id, ap.name AS approver, r.approver_decided_at, d.name AS department, r.batch_ref
         FROM requests r JOIN users u ON u.id = r.user_id LEFT JOIN users ap ON ap.id = r.approver_id LEFT JOIN departments d ON d.id = r.department_id
         WHERE r.id = ? AND r.tenant_id = ? AND (r.user_id = ? OR r.approver_id = ? OR ?)"
    ).bind(&id).bind(&u.tenant_id).bind(&u.id).bind(&u.id).bind(finance), &st.db).await?.ok_or(AppError::NotFound)?;
    let kind = r["kind"].as_str().unwrap_or("general");
    if r["user_id"].as_str() == Some(&u.id) && !finance { u.require(kind_feature(kind), "view")?; }
    let events = all(crate::db::query("SELECT event, actor_name, comment, created_at FROM entity_events WHERE tenant_id = ? AND entity_type = 'request' AND entity_id = ? ORDER BY id")
        .bind(&u.tenant_id).bind(&id), &st.db).await?;
    Ok(Json(json!({"request": r, "events": events})))
}

async fn cancel_request(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    let r = crate::db::query("UPDATE requests SET status = 'Cancelled', updated_at = ? WHERE id = ? AND tenant_id = ? AND user_id = ? AND status IN ('Draft','Awaiting approver','Pending approval')")
        .bind(now()).bind(&id).bind(&u.tenant_id).bind(&u.id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(bad("Only drafts and pending requests can be cancelled.")); }
    add_event(&st, &u.tenant_id, "request", &id, "Cancelled", &u.name, None).await?;
    Ok(Json(json!({"ok": true})))
}


// ------------------------------------------------------------------ petty cash approvers

/// People who can approve a petty-cash request (anyone active in the company except the requester
/// and guests). The requester's department head is suggested.
async fn approvers(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("emp.petty_cash", "create")?;
    let items = all(crate::db::query(
        "SELECT u.id, u.name, u.job_title, d.name AS department, EXISTS (SELECT 1 FROM departments hd WHERE hd.head_user_id = u.id) AS is_head
         FROM users u LEFT JOIN departments d ON d.id = u.department_id
         WHERE u.tenant_id = ? AND u.status = 'active' AND u.guest_expires_at IS NULL AND u.id <> ? ORDER BY is_head DESC, u.name"
    ).bind(&u.tenant_id).bind(&u.id), &st.db).await?;
    let suggested: Option<String> = crate::db::query_scalar(
        "SELECT d.head_user_id FROM users me JOIN departments d ON d.id = me.department_id WHERE me.id = ? AND d.head_user_id IS NOT NULL AND d.head_user_id <> me.id"
    ).bind(&u.id).fetch_optional(&st.db).await?.flatten();
    Ok(Json(json!({"items": items, "suggested": suggested})))
}

/// Petty-cash requests waiting for me (as the chosen approver), and those I decided recently.
async fn to_approve(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    let items = all(crate::db::query(
        "SELECT r.id, r.reference, r.title, r.description, r.amount/100.0::float8 AS amount, r.currency, r.needed_by, r.status, r.created_at, r.approver_decided_at,
                u.name AS employee, u.avatar, u.id AS user_id, d.name AS department
         FROM requests r JOIN users u ON u.id = r.user_id LEFT JOIN departments d ON d.id = u.department_id
         WHERE r.tenant_id = ? AND r.approver_id = ? AND r.kind = 'petty_cash' AND r.status <> 'Draft' ORDER BY (r.status = 'Awaiting approver') DESC, r.created_at DESC LIMIT 200"
    ).bind(&u.tenant_id).bind(&u.id), &st.db).await?;
    Ok(Json(json!({"items": items})))
}

#[derive(Deserialize)]
struct ApproverDecision { decision: String, note: Option<String> }

/// The chosen approver approves (it moves on to Finance) or rejects (with a reason).
async fn approver_decision(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<ApproverDecision>) -> AppResult<Json<Value>> {
    let row: Option<(String, String, String)> = crate::db::query_as(
        "SELECT user_id, reference, title FROM requests WHERE id = ? AND tenant_id = ? AND approver_id = ? AND status = 'Awaiting approver'"
    ).bind(&id).bind(&u.tenant_id).bind(&u.id).fetch_optional(&st.db).await?;
    let Some((owner, reference, title)) = row else { return Err(AppError::NotFound) };
    let note = b.note.filter(|s| !s.trim().is_empty());
    let (status, event) = match b.decision.as_str() {
        "approve" => ("Pending approval", format!("Approved by {}", u.name)),
        "reject" => { if note.is_none() { return Err(bad("A reason is required to reject.")); } ("Rejected", format!("Rejected by {}", u.name)) }
        _ => return Err(bad("Unknown decision.")),
    };
    crate::db::query("UPDATE requests SET status = ?, approver_decided_at = ?, updated_at = ? WHERE id = ?").bind(status).bind(now()).bind(now()).bind(&id).execute(&st.db).await?;
    add_event(&st, &u.tenant_id, "request", &id, &event, &u.name, note.as_deref()).await?;
    if status == "Pending approval" {
        add_event(&st, &u.tenant_id, "request", &id, "Waiting for Finance approval", "Vantora", None).await?;
        let finance = notify::people_with(&st.db, &u.tenant_id, "fin.petty_cash", "approve").await;
        notify::send(&st, &u.tenant_id, &finance, &Note {
            kind: "petty_cash.finance", title: format!("Petty cash {reference} needs final approval"),
            body: format!("{title} · approved by {}", u.name), link: Some(format!("/finance/petty-cash?open={id}")), dedupe: None,
        }).await;
    }
    notify::send(&st, &u.tenant_id, &[owner], &Note {
        kind: "petty_cash.status",
        title: if status == "Rejected" { format!("{} rejected {reference}", u.name) } else { format!("{} approved {reference}", u.name) },
        body: if status == "Rejected" { note.clone().unwrap_or_default() } else { "It has gone to Finance for final approval.".into() },
        link: Some(format!("/petty-cash/mine?open={id}")), dedupe: None,
    }).await;
    u.audit(&st, &format!("request.approver_{}", b.decision), Some(&reference), note.as_deref()).await;
    Ok(Json(json!({"ok": true})))
}

// ------------------------------------------------------------------ meals & assets (own data)

#[derive(Deserialize)]
struct MonthQ { month: Option<String> }

async fn my_meals(State(st): State<AppState>, u: AuthUser, Query(q): Query<MonthQ>) -> AppResult<Json<Value>> {
    u.require("emp.meals", "view")?;
    let month = q.month.unwrap_or_else(|| today()[..7].to_string());
    let days: Vec<String> = crate::db::query_scalar("SELECT meal_date FROM meal_entries WHERE tenant_id = ? AND user_id = ? AND substr(meal_date,1,7) = ? ORDER BY meal_date")
        .bind(&u.tenant_id).bind(&u.id).bind(&month).fetch_all(&st.db).await?;
    let by_month = all(crate::db::query("SELECT substr(meal_date,1,7) AS name, COUNT(*) AS value FROM meal_entries WHERE tenant_id = ? AND user_id = ? GROUP BY 1 ORDER BY 1 DESC LIMIT 6")
        .bind(&u.tenant_id).bind(&u.id), &st.db).await?;
    // One "meal receipt" per day: the marking, plus the order behind it (dish, who ordered, when served).
    let items = all(crate::db::query(
        "SELECT e.meal_date, e.created_at AS marked_at, mk.name AS marked_by_name,
                o.id AS order_id, o.created_at AS ordered_at, o.status, o.note, o.served_at,
                ob.name AS ordered_by_name, (o.ordered_by <> e.user_id) AS ordered_for_me,
                sv.name AS served_by_name, d.name AS dish, d.description AS dish_description,
                COALESCE(mt.name, 'Lunch') AS meal_type, mt.starts_at, mt.ends_at, dep.name AS department
         FROM meal_entries e
         LEFT JOIN users mk ON mk.id = e.marked_by
         LEFT JOIN meal_orders o ON o.id = (SELECT o2.id FROM meal_orders o2 WHERE o2.tenant_id = e.tenant_id AND o2.for_user_id = e.user_id
                                            AND o2.order_date = e.meal_date AND o2.status IN ('Ordered','Served') ORDER BY o2.created_at DESC LIMIT 1)
         LEFT JOIN users ob ON ob.id = o.ordered_by
         LEFT JOIN users sv ON sv.id = o.served_by
         LEFT JOIN kitchen_dishes d ON d.id = o.dish_id
         LEFT JOIN kitchen_meal_types mt ON mt.id = o.meal_type_id
         LEFT JOIN departments dep ON dep.id = o.department_id
         WHERE e.tenant_id = ? AND e.user_id = ? AND substr(e.meal_date,1,7) = ? ORDER BY e.meal_date DESC")
        .bind(&u.tenant_id).bind(&u.id).bind(&month), &st.db).await?;
    let person = one(crate::db::query("SELECT u.name, u.employee_number, d.name AS department, t.name AS company FROM users u
            LEFT JOIN departments d ON d.id = u.department_id JOIN tenants t ON t.id = u.tenant_id WHERE u.id = ? AND u.tenant_id = ?")
        .bind(&u.id).bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({"month": month, "days": days, "by_month": by_month, "items": items, "person": person})))
}

async fn my_assets(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("emp.assets", "view")?;
    let items = all(crate::db::query("SELECT a.id, a.asset_tag, a.device_type, a.make, a.model, a.serial, a.status, a.purchase_date, a.warranty_end,
            EXISTS (SELECT 1 FROM devices d WHERE d.asset_id = a.id AND d.state = 'Enrolled') AS managed,
            (SELECT r.reference || '|' || r.status FROM device_lost_reports r WHERE r.asset_id = a.id AND r.status IN ('Reported','Tracking') ORDER BY r.reported_at DESC LIMIT 1) AS lost_report
         FROM it_assets a WHERE a.tenant_id = ? AND a.assigned_to = ?")
        .bind(&u.tenant_id).bind(&u.id), &st.db).await?;
    Ok(Json(json!({"items": items})))
}

async fn profile(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    let p = one(crate::db::query("SELECT u.name, u.email, u.employee_number, u.job_title, u.role, u.last_login, d.name AS department FROM users u LEFT JOIN departments d ON d.id = u.department_id WHERE u.id = ? AND u.tenant_id = ?")
        .bind(&u.id).bind(&u.tenant_id), &st.db).await?;
    let sessions: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM sessions WHERE user_id = ? AND expires_at > ?").bind(&u.id).bind(now()).fetch_one(&st.db).await?;
    Ok(Json(json!({"profile": p, "active_sessions": sessions})))
}

/// The company's own expense categories (added by people when none of the standard ones fit).
pub async fn custom_categories(st: &AppState, tenant: &str) -> AppResult<Vec<String>> {
    Ok(crate::db::query_scalar("SELECT name FROM expense_categories WHERE tenant_id = ? ORDER BY name").bind(tenant).fetch_all(&st.db).await?)
}

async fn options(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    // Standard categories, then the company's own ("Other" stays last).
    let mut cats: Vec<String> = CATEGORIES.iter().filter(|c| **c != "Other").map(|c| c.to_string()).collect();
    cats.extend(custom_categories(&st, &u.tenant_id).await?);
    cats.push("Other".into());
    Ok(Json(json!({"categories": cats, "currencies": CURRENCIES, "request_types": ["Purchase", "Travel", "Vehicle service", "Other"]})))
}

#[derive(Deserialize)]
struct CategoryBody { name: Option<String> }

/// Add a category for the whole company (anyone who can claim expenses or scan receipts).
async fn add_category(State(st): State<AppState>, u: AuthUser, Json(b): Json<CategoryBody>) -> AppResult<Json<Value>> {
    u.require_any(&[("emp.expenses", "create"), ("emp.ocr", "create"), ("fin.ocr", "approve")])?;
    let raw = req_str(&b.name, "Category")?;
    let name: String = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.chars().count() > 40 { return Err(bad("Keep the category under 40 characters.")); }
    // Same name as an existing one (any capitalisation): use that one.
    let existing = CATEGORIES.iter().map(|c| c.to_string()).chain(custom_categories(&st, &u.tenant_id).await?).find(|c| c.eq_ignore_ascii_case(&name));
    if let Some(e) = existing { return Ok(Json(json!({"name": e, "added": false}))); }
    let mut chars = name.chars();
    let name = chars.next().map(|f| f.to_uppercase().collect::<String>() + chars.as_str()).unwrap_or_default();
    crate::db::query("INSERT INTO expense_categories (tenant_id, name, created_by, created_at) VALUES (?,?,?,?)").bind(&u.tenant_id).bind(&name).bind(&u.id).bind(now()).execute(&st.db).await?;
    u.audit(&st, "category.added", Some(&name), None).await;
    Ok(Json(json!({"name": name, "added": true})))
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/home", get(home))
        .route("/api/options", get(options))
        .route("/api/categories", post(add_category))
        .route("/api/profile", get(profile))
        .route("/api/expenses", get(my_expenses).post(create_expense))
        .route("/api/expenses/summary", get(my_expense_summary))
        .route("/api/expenses/policy-check", post(policy_check))
        .route("/api/expenses/{id}", get(get_expense))
        .route("/api/expenses/{id}/submit", post(submit_draft))
        .route("/api/expenses/{id}/withdraw", post(withdraw_expense))
        .route("/api/expenses/{id}/receipt", post(attach_receipt))
        .route("/api/receipts", get(hub::my_receipts).post(upload_receipt))
        .route("/api/receipts/colleagues", get(hub::colleagues))
        .route("/api/receipts/{id}", axum::routing::delete(hub::delete))
        .route("/api/receipts/{id}/review", post(hub::review))
        .route("/api/receipts/{id}/file", get(receipt_file))
        .route("/api/receipts/{id}/read", post(read_receipt))
        .route("/api/requests", get(my_requests).post(create_request))
        .route("/api/requests/{id}", get(get_request))
        .route("/api/requests/{id}/cancel", post(cancel_request))
        .route("/api/requests/approvers", get(approvers))
        .route("/api/requests/to-approve", get(to_approve))
        .route("/api/requests/{id}/approver-decision", post(approver_decision))
        .route("/api/meals/mine", get(my_meals))
        .route("/api/my-assets", get(my_assets))
}
