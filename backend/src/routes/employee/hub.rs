//! Receipt hub: every receipt a person uploaded, read in the background, sorted into
//!   reading → needs your review → checked (gallery).
//! A receipt the OCR read cleanly (one receipt, shop/date/total/currency found, high confidence,
//! no engine conflict, not a duplicate) gets its draft expense filled in automatically, but it is
//! only "reviewed" (green tick) once a person confirms it. Anything unclear is flagged with reasons. Either way they can open it later,
//! see it, and edit the details until the claim is submitted.

use axum::{Json, extract::{Path, State}};
use serde::Deserialize;
use serde_json::{Value, json};

use super::{CATEGORIES, CURRENCIES, add_event, custom_categories, finalize_submission, next_ref, req_str};
use crate::{
    auth::AuthUser,
    db::all,
    error::{AppError, AppResult, bad},
    state::AppState,
    util::*,
};

/// Receipts with their linked expense and the background reading (first receipt in the file).
pub const HUB_SELECT: &str =
    "SELECT r.id, r.user_id, r.original_name, r.mime, r.size, r.status, r.created_at, r.reviewed_at, r.reviewed_by, r.source,
            (r.enhanced_key IS NOT NULL) AS has_enhanced,
            e.id AS expense_id, e.reference AS expense, e.status AS expense_status, e.merchant, e.expense_date, e.category,
            e.amount/100.0::float8 AS amount, e.currency, e.tax/100.0::float8 AS tax, e.description,
            d.id AS doc_id, d.status AS ocr_status, d.error AS ocr_error, d.receipt_count,
            o.id AS ocr_id, o.shop_name AS read_shop, o.receipt_date AS read_date, o.total/100.0::float8 AS read_total, o.currency AS read_currency,
            o.category AS read_category, o.confidence AS read_confidence, o.fields AS read_fields, o.crop_key IS NOT NULL AS has_crop
     FROM receipts r
     LEFT JOIN expenses e ON e.receipt_id = r.id
     LEFT JOIN ocr_documents d ON d.source_receipt_id = r.id
     LEFT JOIN ocr_receipts o ON o.document_id = d.id AND o.seq = 1";

const LABEL: &[(&str, &str)] = &[("shop", "shop"), ("date", "date"), ("total", "total"), ("currency", "currency")];

/// Why a receipt needs a person to look at it (empty = read cleanly).
pub fn reasons(r: &Value, ocr_on: bool) -> Vec<String> {
    let mut out = vec![];
    let s = |k: &str| r[k].as_str().filter(|v| !v.trim().is_empty());
    if r["status"] == "Flagged" { out.push("Possible duplicate".into()); }
    match s("ocr_status") {
        None if !ocr_on => out.push("Not read automatically on this server".into()),
        None => out.push("Waiting to be read".into()),
        Some("Failed") => out.push(s("ocr_error").map(|e| format!("Couldn’t be read — {e}")).unwrap_or("Couldn’t be read".into())),
        _ => {}
    }
    if s("ocr_status") == Some("Done") {
        if r["receipt_count"].as_i64().unwrap_or(0) > 1 { out.push(format!("{} receipts in one file", r["receipt_count"])); }
        if s("read_shop").is_none() { out.push("No shop name found".into()); }
        if s("read_date").is_none() { out.push("No date found".into()); }
        if r["read_total"].as_f64().unwrap_or(0.0) <= 0.0 { out.push("No total found".into()); }
        if !s("read_currency").map(|c| CURRENCIES.contains(&c)).unwrap_or(false) { out.push("No currency found".into()); }
        if s("read_confidence").is_some_and(|c| c != "high") { out.push("Not sure of the values".into()); }
        if let Some(f) = s("read_fields").and_then(|f| serde_json::from_str::<Value>(f).ok()) {
            for (k, name) in LABEL {
                if f[*k]["status"] == "conflict" { out.push(format!("Two readings of the {name} disagree")); }
            }
        }
    }
    out
}

/// "reading" | "review" | "done" for one row, plus the reasons.
pub fn stage(r: &Value, ocr_on: bool) -> (&'static str, Vec<String>) {
    let submitted = r["expense_status"].as_str().is_some_and(|s| s != "Draft");
    if !r["reviewed_at"].is_null() || submitted { return ("done", vec![]); }
    if matches!(r["ocr_status"].as_str(), Some("Queued" | "Processing")) { return ("reading", vec![]); }
    ("review", reasons(r, ocr_on))
}

pub fn decorate(mut rows: Vec<Value>, ocr_on: bool) -> Vec<Value> {
    for r in rows.iter_mut() {
        let (st, why) = stage(r, ocr_on);
        r["stage"] = json!(st);
        if st == "reading" {
            // Progress bar: waiting in line, or how far the read has got.
            let (pct, step) = r["doc_id"].as_str().and_then(crate::routes::receipts::ocr::progress_of)
                .unwrap_or((0, if r["ocr_status"] == "Queued" { "Waiting in line".into() } else { "Starting".into() }));
            r["progress"] = json!({"percent": pct, "step": step});
        }
        r["reasons"] = json!(why);
        // Filled in by Vantora (read cleanly) but not yet confirmed by a person: no green tick.
        r["auto_checked"] = json!(r["reviewed_by"] == "auto" && r["reviewed_at"].is_null());
        if let Some(o) = r.as_object_mut() { o.remove("read_fields"); }
    }
    rows
}

pub async fn my_receipts(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("emp.receipts", "view")?;
    let rows = all(crate::db::query(&format!("{HUB_SELECT} WHERE r.tenant_id = ? AND r.user_id = ? ORDER BY r.created_at DESC"))
        .bind(&u.tenant_id).bind(&u.id), &st.db).await?;
    let items = decorate(rows, st.cfg.ocr.is_some());
    let count = |s: &str| items.iter().filter(|r| r["stage"] == s).count();
    Ok(Json(json!({"counts": {"reading": count("reading"), "review": count("review"), "done": count("done")}, "items": items})))
}

/// Once a receipt is read: another receipt in the company with the same shop, date and total
/// (a second photo of the same slip) flags it as a possible duplicate, pointing at the earlier
/// one. Not when Finance already cleared it, or it's flagged already.
pub async fn flag_if_duplicate(st: &AppState, rid: &str) {
    let earlier: Option<String> = crate::db::query_scalar(
        "WITH mine AS (
           SELECT r.tenant_id, r.created_at, lower(trim(o.shop_name)) AS shop, o.receipt_date AS day, o.total
           FROM receipts r JOIN ocr_documents d ON d.source_receipt_id = r.id JOIN ocr_receipts o ON o.document_id = d.id AND o.seq = 1
           WHERE r.id = ? AND r.status <> 'Flagged' AND r.duplicate_cleared_at IS NULL
             AND o.shop_name IS NOT NULL AND trim(o.shop_name) <> '' AND o.receipt_date IS NOT NULL AND o.total IS NOT NULL)
         SELECT x.id FROM mine
         JOIN receipts x ON x.tenant_id = mine.tenant_id AND x.id <> ?
         JOIN ocr_documents xd ON xd.source_receipt_id = x.id
         JOIN ocr_receipts xo ON xo.document_id = xd.id AND xo.seq = 1
         WHERE lower(trim(xo.shop_name)) = mine.shop AND xo.receipt_date = mine.day AND xo.total = mine.total
           AND (x.created_at, x.id) < (mine.created_at, ?)
         ORDER BY x.created_at, x.id LIMIT 1")
        .bind(rid).bind(rid).bind(rid).fetch_optional(&st.db).await.ok().flatten();
    if let Some(e) = earlier {
        let _ = crate::db::query("UPDATE receipts SET status = 'Flagged', duplicate_of = ?, duplicate_reason = 'Same shop, date and total as another receipt' WHERE id = ? AND status <> 'Flagged'")
            .bind(&e).bind(rid).execute(&st.db).await;
    }
}

/// After the background read of an uploaded receipt: if it read cleanly, fill in a draft expense
/// and mark the receipt checked. Called by the OCR runner; never fails loudly.
pub async fn auto_review(st: &AppState, doc_id: &str) {
    let Ok(Some(rid)) = crate::db::query_scalar::<_, Option<String>>("SELECT source_receipt_id FROM ocr_documents WHERE id = ?")
        .bind(doc_id).fetch_optional(&st.db).await.map(|o| o.flatten()) else { return };
    flag_if_duplicate(st, &rid).await;
    let Ok(rows) = all(crate::db::query(&format!("{HUB_SELECT} WHERE r.id = ?")).bind(&rid), &st.db).await else { return };
    let Some(r) = rows.into_iter().next() else { return };
    if !r["reviewed_at"].is_null() || !r["expense_id"].is_null() || !reasons(&r, true).is_empty() { return; }
    let tenant: String = match crate::db::query_scalar("SELECT tenant_id FROM receipts WHERE id = ?").bind(&rid).fetch_one(&st.db).await { Ok(t) => t, Err(_) => return };
    let user = r["user_id"].as_str().unwrap_or_default().to_string();
    let can: i64 = crate::db::query_scalar(
        "SELECT COUNT(*) FROM group_members ug JOIN group_permissions gp ON gp.group_id = ug.group_id
         WHERE ug.user_id = ? AND gp.feature = 'emp.expenses' AND gp.action = 'create'")
        .bind(&user).fetch_one(&st.db).await.unwrap_or(1);
    let mut category = r["read_category"].as_str().unwrap_or("Other").to_string();
    if !CATEGORIES.contains(&category.as_str()) && !custom_categories(st, &tenant).await.unwrap_or_default().contains(&category) { category = "Other".into(); }
    let (shop, date, cur) = (r["read_shop"].as_str().unwrap_or(""), r["read_date"].as_str().unwrap_or(""), r["read_currency"].as_str().unwrap_or("USD"));
    let total = (r["read_total"].as_f64().unwrap_or(0.0) * 100.0).round() as i64;
    let mut tx = match st.db.begin().await { Ok(t) => t, Err(_) => return };
    if can > 0 {
        let Ok(reference) = next_ref(st, &tenant, "expenses", "EXP").await else { return };
        let id = new_id();
        let ok = crate::db::query(
            "INSERT INTO expenses (id, tenant_id, user_id, reference, merchant, expense_date, category, amount, currency, tax, description, status, receipt_id, created_at, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,NULL,'', 'Draft', ?, ?, ?)")
            .bind(&id).bind(&tenant).bind(&user).bind(&reference).bind(shop).bind(date).bind(&category).bind(total).bind(cur)
            .bind(&rid).bind(now()).bind(now()).execute(&mut *tx).await.is_ok();
        if !ok { return; }
        let _ = tx.commit().await;
        let _ = add_event(st, &tenant, "expense", &id, "Draft filled in from the receipt", "Vantora", None).await;
    } else {
        let _ = tx.commit().await;
    }
    let _ = crate::db::query("UPDATE receipts SET reviewed_by = 'auto', status = CASE WHEN ? THEN 'Linked' ELSE status END WHERE id = ?")
        .bind(can > 0).bind(&rid).execute(&st.db).await;
    crate::realtime::publish_company(&tenant, "ocr");
}

#[derive(Deserialize)]
pub struct ReviewBody {
    merchant: Option<String>,
    expense_date: Option<String>,
    category: Option<String>,
    amount: Option<f64>,
    currency: Option<String>,
    tax: Option<f64>,
    description: Option<String>,
    submit: Option<bool>,
}

/// The person checked (or edited) a receipt: save the details on its draft expense (created if
/// needed), mark it reviewed, and optionally submit the claim. Corrections to what the OCR read
/// go to the field history (audit trail).
pub async fn review(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<ReviewBody>) -> AppResult<Json<Value>> {
    u.require("emp.receipts", "create")?;
    u.require("emp.expenses", "create")?;
    let rows = all(crate::db::query(&format!("{HUB_SELECT} WHERE r.id = ? AND r.tenant_id = ? AND r.user_id = ?")).bind(&id).bind(&u.tenant_id).bind(&u.id), &st.db).await?;
    let r = rows.into_iter().next().ok_or(AppError::NotFound)?;
    let merchant = req_str(&b.merchant, "Shop")?;
    let date = req_str(&b.expense_date, "Date")?;
    if chrono::NaiveDate::parse_from_str(&date, "%Y-%m-%d").is_err() { return Err(bad("Enter a valid date.")); }
    let category = req_str(&b.category, "Category")?;
    if !CATEGORIES.contains(&category.as_str()) && !custom_categories(&st, &u.tenant_id).await?.contains(&category) { return Err(bad("Choose a category.")); }
    let currency = b.currency.clone().unwrap_or_else(|| "USD".into());
    if !CURRENCIES.contains(&currency.as_str()) { return Err(bad("Choose a currency.")); }
    let amount = to_cents(b.amount.unwrap_or(0.0));
    if amount <= 0 { return Err(bad("Amount must be more than zero.")); }
    let tax = b.tax.filter(|t| *t > 0.0).map(to_cents);
    let description = b.description.clone().unwrap_or_default();

    let expense_id = match r["expense_id"].as_str() {
        Some(eid) => {
            if r["expense_status"] != "Draft" {
                return Err(bad(format!("The claim {} was already submitted ({}). Withdraw it first to change it.", r["expense"].as_str().unwrap_or(""), r["expense_status"].as_str().unwrap_or(""))));
            }
            crate::db::query("UPDATE expenses SET merchant = ?, expense_date = ?, category = ?, amount = ?, currency = ?, tax = ?, description = ?, updated_at = ? WHERE id = ? AND user_id = ?")
                .bind(&merchant).bind(&date).bind(&category).bind(amount).bind(&currency).bind(tax).bind(&description).bind(now()).bind(eid).bind(&u.id)
                .execute(&st.db).await?;
            add_event(&st, &u.tenant_id, "expense", eid, "Details checked", &u.name, None).await?;
            eid.to_string()
        }
        None => {
            let eid = new_id();
            let reference = next_ref(&st, &u.tenant_id, "expenses", "EXP").await?;
            crate::db::query(
                "INSERT INTO expenses (id, tenant_id, user_id, reference, merchant, expense_date, category, amount, currency, tax, description, status, receipt_id, created_at, updated_at)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?, 'Draft', ?, ?, ?)")
                .bind(&eid).bind(&u.tenant_id).bind(&u.id).bind(&reference).bind(&merchant).bind(&date).bind(&category)
                .bind(amount).bind(&currency).bind(tax).bind(&description).bind(&id).bind(now()).bind(now()).execute(&st.db).await?;
            add_event(&st, &u.tenant_id, "expense", &eid, "Draft saved from the receipt", &u.name, None).await?;
            eid
        }
    };
    crate::db::query("UPDATE receipts SET reviewed_at = ?, reviewed_by = ?, status = CASE WHEN status = 'Flagged' THEN status ELSE 'Linked' END WHERE id = ?")
        .bind(now()).bind(&u.id).bind(&id).execute(&st.db).await?;
    // Audit trail of what the person changed versus what was read.
    if let Some(oid) = r["ocr_id"].as_str() {
        let mut c = st.db.acquire().await?;
        let new = [("shop", Some(merchant.clone())), ("date", Some(date.clone())), ("currency", Some(currency.clone())), ("total", Some(format!("{:.2}", amount as f64 / 100.0)))];
        let _ = crate::routes::receipts::fields::record_review(&mut c, oid, &u.id, &new, true, &now()).await;
    }
    let message = if b.submit.unwrap_or(false) {
        u.require("emp.expenses", "submit")?;
        finalize_submission(&st, &u, &expense_id, amount, &merchant, &date, true).await?
    } else {
        "Saved. The draft claim is ready to submit.".into()
    };
    u.audit(&st, "receipt.reviewed", Some(&id), None).await;
    crate::realtime::publish_company(&u.tenant_id, "ocr");
    Ok(Json(json!({"ok": true, "expense_id": expense_id, "message": message})))
}

/// DELETE /api/receipts/{id}: removes one of my receipts, with its draft claim and readings.
/// Not once its claim has been submitted (Finance relies on it) — withdraw the claim first.
pub async fn delete(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("emp.receipts", "create")?;
    let row: Option<(String, Option<String>, Option<String>, Option<String>)> = crate::db::query_as(
        "SELECT r.file_key, r.enhanced_key,
                (SELECT e.reference FROM expenses e WHERE e.receipt_id = r.id AND e.status != 'Draft' LIMIT 1),
                (SELECT e.status FROM expenses e WHERE e.receipt_id = r.id AND e.status != 'Draft' LIMIT 1)
         FROM receipts r WHERE r.id = ? AND r.tenant_id = ? AND r.user_id = ?")
        .bind(&id).bind(&u.tenant_id).bind(&u.id).fetch_optional(&st.db).await?;
    let (key, enhanced, claim, status) = row.ok_or(AppError::NotFound)?;
    if let (Some(claim), Some(status)) = (claim, status) {
        return Err(AppError::Conflict(format!("This receipt is on claim {claim}, which was already submitted ({status}). Withdraw the claim first.")));
    }
    let docs: Vec<(String, String)> = crate::db::query_as("SELECT id, file_key FROM ocr_documents WHERE source_receipt_id = ?").bind(&id).fetch_all(&st.db).await?;
    let mut tx = st.db.begin().await?;
    crate::db::query("DELETE FROM entity_events WHERE entity_type = 'expense' AND entity_id IN (SELECT id FROM expenses WHERE receipt_id = ? AND status = 'Draft')").bind(&id).execute(&mut *tx).await?;
    crate::db::query("DELETE FROM expenses WHERE receipt_id = ? AND status = 'Draft'").bind(&id).execute(&mut *tx).await?;
    crate::db::query("DELETE FROM ocr_documents WHERE source_receipt_id = ?").bind(&id).execute(&mut *tx).await?;
    // A fuel fill-up keeps its record; it just no longer has the receipt attached.
    crate::db::query("UPDATE vehicle_fuel_logs SET receipt_id = NULL WHERE receipt_id = ?").bind(&id).execute(&mut *tx).await?;
    crate::db::query("DELETE FROM receipts WHERE id = ?").bind(&id).execute(&mut *tx).await?;
    tx.commit().await?;
    for k in std::iter::once(key).chain(enhanced) { let _ = st.files.delete(&k).await; }
    for (doc, k) in docs {
        let _ = st.files.delete(&k).await;
        let _ = st.files.delete_all(&format!("ocr/{}/{}", u.tenant_id, doc)).await;
    }
    u.audit(&st, "receipt.deleted", Some(&id), None).await;
    Ok(Json(json!({"ok": true})))
}
