//! Receipt scanner (OCR), powered by Tesseract on this PC.
//!
//! Employees upload photos or PDFs; a file can hold many receipts (a multi-page PDF, or
//! several receipts scanned on one page). Pipeline, per document:
//!   1. PDF pages → 300 dpi greyscale PNGs with Poppler's `pdftoppm` (images are used as-is).
//!   2. Tesseract reads each page as TSV: every word with its position and confidence.
//!   3. Words → lines → receipts: lines are grouped into columns (receipts side by side),
//!      and a column is cut where the vertical gap is much larger than a line (receipts stacked).
//!      A receipt that has no total and runs into the next block/page is joined back up.
//!   4. Rules tuned for Zimbabwean till slips pull out shop name, date, time, total,
//!      amount tendered and change (plus payment method, receipt number and line items).
//! Nothing leaves the PC. Processing runs in the background; the browser polls until Done.

use std::{
    path::{Path as FsPath, PathBuf},
    process::Stdio,
    sync::OnceLock,
};

use axum::{
    Json, Router,
    body::Body,
    extract::{Multipart, Path, Query, State},
    http::header,
    response::Response,
    routing::{get, post, put},
};
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::sync::Semaphore;

use super::fields::{self, Pass, PageEvidence};
use super::reader::{Line, Receipt, merge_passes, parse_tsv, receipts_from_pages};
use super::worker;
use crate::{
    auth::AuthUser,
    db::{all, one},
    error::{AppError, AppResult, bad},
    state::{AppState, OcrTools},
    util::*,
};

const MAX_BYTES: usize = 20 * 1024 * 1024;
const MAX_PAGES: usize = 60;
/// Tesseract is CPU-heavy: its own bulkhead, so reading receipts never starves anything else.
fn slots() -> &'static Semaphore { crate::infra::resilience::bulkhead("ocr") }

// ------------------------------------------------------------------ tool discovery

fn version_of(exe: &FsPath, arg: &str) -> Option<String> {
    let out = std::process::Command::new(exe).arg(arg).stdin(Stdio::null()).output().ok()?;
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    let first = text.lines().find(|l| !l.trim().is_empty())?.trim().to_string();
    Some(first)
}

/// Finds Tesseract (and Poppler's pdftoppm) on this PC. Override with TESSERACT_PATH / PDFTOPPM_PATH.
pub fn detect_tools() -> Option<OcrTools> {
    let env_path = |k: &str| std::env::var(k).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).map(PathBuf::from);
    let mut tess_candidates: Vec<PathBuf> = env_path("TESSERACT_PATH").into_iter().collect();
    tess_candidates.push(PathBuf::from(r"C:\Program Files\Tesseract-OCR\tesseract.exe"));
    tess_candidates.push(PathBuf::from(r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe"));
    tess_candidates.push(PathBuf::from("tesseract"));
    let (tesseract, version) = tess_candidates.into_iter().find_map(|p| {
        let v = version_of(&p, "--version")?;
        v.to_lowercase().starts_with("tesseract").then_some((p, v))
    })?;

    let mut pdf_candidates: Vec<PathBuf> = env_path("PDFTOPPM_PATH").into_iter().collect();
    // winget installs Poppler as a portable zip under %LOCALAPPDATA%\Microsoft\WinGet\Packages.
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        let pkgs = PathBuf::from(local).join(r"Microsoft\WinGet\Packages");
        if let Ok(rd) = std::fs::read_dir(&pkgs) {
            for e in rd.flatten().filter(|e| e.file_name().to_string_lossy().starts_with("oschwartz10612.Poppler")) {
                if let Ok(inner) = std::fs::read_dir(e.path()) {
                    for i in inner.flatten() {
                        pdf_candidates.push(i.path().join(r"Library\bin\pdftoppm.exe"));
                    }
                }
            }
        }
    }
    pdf_candidates.push(PathBuf::from("pdftoppm"));
    let pdftoppm = pdf_candidates.into_iter().find(|p| version_of(p, "-v").map(|v| v.to_lowercase().contains("pdftoppm")).unwrap_or(false));
    Some(OcrTools { tesseract, pdftoppm, version })
}

// ------------------------------------------------------------------ HTTP

fn sniff(d: &[u8]) -> Option<(&'static str, &'static str)> {
    if d.starts_with(&[0xFF, 0xD8, 0xFF]) { Some(("image/jpeg", "jpg")) }
    else if d.starts_with(&[0x89, b'P', b'N', b'G']) { Some(("image/png", "png")) }
    else if d.len() > 12 && &d[0..4] == b"RIFF" && &d[8..12] == b"WEBP" { Some(("image/webp", "webp")) }
    else if d.starts_with(b"II*\0") || d.starts_with(b"MM\0*") { Some(("image/tiff", "tif")) }
    else if d.starts_with(b"%PDF") { Some(("application/pdf", "pdf")) }
    else { None }
}

/// Finance (fin.ocr) sees every document in the company; everyone else sees their own.
fn sees_all(u: &AuthUser, scope: Option<&str>) -> bool {
    scope == Some("all") && u.perms.can("fin.ocr", "view")
}

fn require_any_ocr(u: &AuthUser) -> AppResult<()> {
    u.require_any(&[("emp.ocr", "view"), ("fin.ocr", "view")])
}

async fn status(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    require_any_ocr(&u)?;
    let t = st.cfg.ocr.as_ref();
    Ok(Json(json!({
        "configured": t.is_some(), "engine": t.map(|t| t.version.clone()), "pdf": t.map(|t| t.pdftoppm.is_some()).unwrap_or(false),
        "max_mb": MAX_BYTES / 1024 / 1024,
    })))
}

async fn upload(State(st): State<AppState>, u: AuthUser, mut mp: Multipart) -> AppResult<Json<Value>> {
    u.require("emp.ocr", "create")?;
    let Some(tools) = st.cfg.ocr.clone() else {
        return Err(bad("The receipt scanner is not set up yet: Tesseract was not found on this PC. Ask your administrator to install it (see README) and restart Vantora."));
    };
    let mut out = vec![];
    while let Some(field) = mp.next_field().await.map_err(|_| bad("Upload failed or the files are too large."))? {
        let name = field.file_name().unwrap_or("document").to_string();
        let data = field.bytes().await.map_err(|_| bad("Upload failed or the files are too large."))?;
        if data.is_empty() { continue; }
        let (mime, ext) = sniff(&data).ok_or_else(|| bad(format!("{name}: only JPEG, PNG, WebP, TIFF or PDF files can be scanned.")))?;
        if mime == "application/pdf" && tools.pdftoppm.is_none() {
            return Err(bad(format!("{name}: PDF scanning needs Poppler (pdftoppm), which is not installed. Upload photos instead, or install Poppler.")));
        }
        if data.len() > MAX_BYTES { return Err(bad(format!("{name} is larger than {} MB. Split the PDF and try again.", MAX_BYTES / 1024 / 1024))); }
        let hash = sha256_hex(&data);
        let existing: Option<String> = crate::db::query_scalar("SELECT id FROM ocr_documents WHERE tenant_id = ? AND sha256 = ? AND status != 'Failed' ORDER BY created_at LIMIT 1")
            .bind(&u.tenant_id).bind(&hash).fetch_optional(&st.db).await?;
        if let Some(prev) = existing {
            out.push(json!({"id": prev, "name": name, "duplicate": true}));
            continue;
        }
        let id = new_id();
        let key = format!("ocr/{}/{}.{}", u.tenant_id, id, ext);
        st.files.put(&key, data.clone()).await?;
        crate::db::query("INSERT INTO ocr_documents (id, tenant_id, user_id, file_key, original_name, mime, size, sha256, status, created_at) VALUES (?,?,?,?,?,?,?,?, 'Queued', ?)")
            .bind(&id).bind(&u.tenant_id).bind(&u.id).bind(&key).bind(&name).bind(mime).bind(data.len() as i64).bind(&hash).bind(now())
            .execute(&st.db).await?;
        u.audit(&st, "ocr.uploaded", Some(&id), Some(&name)).await;
        spawn(st.clone(), id.clone());
        out.push(json!({"id": id, "name": name, "duplicate": false}));
    }
    if out.is_empty() { return Err(bad("Choose at least one file.")); }
    Ok(Json(json!({"items": out})))
}

#[derive(Deserialize)]
struct ScopeQ { scope: Option<String> }

async fn documents(State(st): State<AppState>, u: AuthUser, Query(q): Query<ScopeQ>) -> AppResult<Json<Value>> {
    require_any_ocr(&u)?;
    let everyone = sees_all(&u, q.scope.as_deref());
    let items = all(crate::db::query(
        "SELECT d.id, d.original_name, d.mime, d.size, d.status, d.pages, d.receipt_count, d.error, d.created_at, d.processed_at, u.name AS uploaded_by,
           (SELECT SUM(total)/100.0::float8 FROM ocr_receipts r WHERE r.document_id = d.id) AS total_sum,
           (SELECT COUNT(*) FROM ocr_receipts r WHERE r.document_id = d.id AND r.status = 'Confirmed') AS confirmed
         FROM ocr_documents d JOIN users u ON u.id = d.user_id
         WHERE d.tenant_id = ? AND (? OR d.user_id = ?) AND d.source_receipt_id IS NULL ORDER BY d.created_at DESC LIMIT 300",
    ).bind(&u.tenant_id).bind(everyone).bind(&u.id), &st.db).await?;
    Ok(Json(json!({"items": items})))
}

pub const RECEIPT_COLS: &str = "r.id, r.document_id, r.seq, r.page, r.shop_name, r.receipt_date, r.receipt_time, r.currency,
    r.total/100.0 AS total, r.amount_tendered/100.0 AS amount_tendered, r.change_given/100.0 AS change_given, r.change_calculated,
    r.payment_method, r.receipt_number, r.confidence, r.notes, r.items, r.raw_text, r.status, r.updated_at,
    r.crop_key IS NOT NULL AS has_crop, r.region, r.reviewed_at, r.review_note, r.category, r.fields";

async fn document(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    require_any_ocr(&u)?;
    let finance = u.perms.can("fin.ocr", "view");
    let d = one(crate::db::query(
        "SELECT d.*, u.name AS uploaded_by FROM ocr_documents d JOIN users u ON u.id = d.user_id WHERE d.id = ? AND d.tenant_id = ? AND (d.user_id = ? OR ?)",
    ).bind(&id).bind(&u.tenant_id).bind(&u.id).bind(finance), &st.db).await?.ok_or(AppError::NotFound)?;
    let receipts = all(crate::db::query(&format!("SELECT {RECEIPT_COLS} FROM ocr_receipts r WHERE r.document_id = ? ORDER BY r.seq")).bind(&id), &st.db).await?;
    Ok(Json(json!({"document": d, "receipts": receipts, "can_edit": d["user_id"].as_str() == Some(&u.id) && u.perms.can("emp.ocr", "create")})))
}

async fn document_file(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Response> {
    u.require_any(&[("emp.ocr", "view"), ("fin.ocr", "view"), ("fin.expenses", "view")])?;
    let finance = u.perms.can("fin.ocr", "view") || u.perms.can("fin.expenses", "view");
    let row: Option<(String, String)> = crate::db::query_as("SELECT file_key, mime FROM ocr_documents WHERE id = ? AND tenant_id = ? AND (user_id = ? OR ?)")
        .bind(&id).bind(&u.tenant_id).bind(&u.id).bind(finance).fetch_optional(&st.db).await?;
    let Some((key, mime)) = row else { return Err(AppError::NotFound) };
    let bytes = st.files.get(&key).await?;
    Ok(Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, "private, no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(Body::from(bytes))
        .unwrap())
}

async fn own_document(st: &AppState, u: &AuthUser, id: &str) -> AppResult<()> {
    u.require("emp.ocr", "create")?;
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM ocr_documents WHERE id = ? AND tenant_id = ? AND user_id = ?")
        .bind(id).bind(&u.tenant_id).bind(&u.id).fetch_one(&st.db).await?;
    if n == 0 { Err(AppError::NotFound) } else { Ok(()) }
}

/// Reading a file again or deleting it would throw away Finance's decisions on its receipts.
async fn not_reviewed(st: &AppState, id: &str, what: &str) -> AppResult<()> {
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM ocr_receipts WHERE document_id = ? AND (status IN ('Approved', 'Rejected') OR EXISTS (
           SELECT 1 FROM ocr_documents d JOIN expenses e ON e.receipt_id = d.source_receipt_id WHERE d.id = document_id AND e.status IN ('Approved','Auto-approved','Paid')))")
        .bind(id).fetch_one(&st.db).await?;
    if n > 0 {
        return Err(AppError::Conflict(format!("Finance has already reviewed {n} receipt{} from this file, so it can't be {what}.", if n == 1 { "" } else { "s" })));
    }
    Ok(())
}

async fn retry(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    own_document(&st, &u, &id).await?;
    if st.cfg.ocr.is_none() { return Err(bad("The receipt scanner is not set up (Tesseract was not found).")); }
    let status: String = crate::db::query_scalar("SELECT status FROM ocr_documents WHERE id = ?").bind(&id).fetch_one(&st.db).await?;
    if status == "Queued" || status == "Processing" { return Err(AppError::Conflict("This file is being read right now.".into())); }
    not_reviewed(&st, &id, "read again").await?;
    crate::db::query("DELETE FROM ocr_receipts WHERE document_id = ?").bind(&id).execute(&st.db).await?;
    crate::db::query("UPDATE ocr_documents SET status = 'Queued', error = NULL, receipt_count = 0 WHERE id = ?").bind(&id).execute(&st.db).await?;
    spawn(st.clone(), id);
    Ok(Json(json!({"ok": true})))
}

async fn delete_document(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    own_document(&st, &u, &id).await?;
    not_reviewed(&st, &id, "deleted").await?;
    let (key, source): (String, Option<String>) = crate::db::query_as("SELECT file_key, source_receipt_id FROM ocr_documents WHERE id = ?").bind(&id).fetch_one(&st.db).await?;
    if source.is_some() { return Err(bad("This file is a receipt attached to an expense claim. Remove it from the claim instead.")); }
    crate::db::query("DELETE FROM ocr_documents WHERE id = ?").bind(&id).execute(&st.db).await?;
    let _ = st.files.delete(&key).await;
    let _ = st.files.delete_all(&format!("ocr/{}/{}", u.tenant_id, id)).await;
    u.audit(&st, "ocr.deleted", Some(&id), None).await;
    Ok(Json(json!({"ok": true})))
}

async fn receipts(State(st): State<AppState>, u: AuthUser, Query(q): Query<ScopeQ>) -> AppResult<Json<Value>> {
    require_any_ocr(&u)?;
    let everyone = sees_all(&u, q.scope.as_deref());
    let items = all(crate::db::query(&format!(
        "SELECT {RECEIPT_COLS}, d.original_name AS document, u.name AS uploaded_by FROM ocr_receipts r
         JOIN ocr_documents d ON d.id = r.document_id JOIN users u ON u.id = r.user_id
         WHERE r.tenant_id = ? AND (? OR r.user_id = ?) ORDER BY r.receipt_date DESC, r.receipt_time DESC LIMIT 2000"
    )).bind(&u.tenant_id).bind(everyone).bind(&u.id), &st.db).await?;
    Ok(Json(json!({"items": items})))
}

#[derive(Deserialize)]
struct EditReceipt {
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
    confirm: Option<bool>,
}

fn clean(s: &Option<String>) -> Option<String> {
    s.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(String::from)
}

async fn edit_receipt(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<EditReceipt>) -> AppResult<Json<Value>> {
    u.require("emp.ocr", "create")?;
    let cur: Option<String> = crate::db::query_scalar("SELECT status FROM ocr_receipts WHERE id = ? AND tenant_id = ? AND user_id = ?")
        .bind(&id).bind(&u.tenant_id).bind(&u.id).fetch_optional(&st.db).await?;
    let cur = cur.ok_or(AppError::NotFound)?;
    if cur == "Approved" || cur == "Rejected" { return Err(AppError::Conflict(format!("Finance has {} this receipt, so it can't be changed.", cur.to_lowercase()))); }
    let claim: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM ocr_receipts r JOIN ocr_documents d ON d.id = r.document_id JOIN expenses e ON e.receipt_id = d.source_receipt_id
        WHERE r.id = ? AND e.status IN ('Approved','Auto-approved','Paid')").bind(&id).fetch_one(&st.db).await?;
    if claim > 0 { return Err(AppError::Conflict("This receipt has been approved, so it can't be changed.".into())); }
    let date = clean(&b.receipt_date);
    if let Some(d) = &date { if chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").is_err() { return Err(bad("Use the date format YYYY-MM-DD.")); } }
    let time = clean(&b.receipt_time);
    if let Some(t) = &time { if chrono::NaiveTime::parse_from_str(t, "%H:%M").is_err() { return Err(bad("Use the time format HH:MM (24-hour).")); } }
    for v in [b.total, b.amount_tendered, b.change_given].into_iter().flatten() {
        if !(0.0..=100_000_000.0).contains(&v) { return Err(bad("Amounts must be positive.")); }
    }
    let status = if b.confirm.unwrap_or(false) { "Confirmed" } else { "Extracted" };
    let mut c = st.db.acquire().await?;
    fields::record_review(&mut c, &id, &u.id, &[
        ("shop", clean(&b.shop_name)), ("date", date.clone()), ("time", time.clone()), ("currency", clean(&b.currency).map(|c| c.to_uppercase())),
        ("total", b.total.map(|t| format!("{t:.2}"))), ("number", clean(&b.receipt_number)),
    ], b.confirm.unwrap_or(false), &now()).await?;
    drop(c);
    crate::db::query("UPDATE ocr_receipts SET shop_name=?, receipt_date=?, receipt_time=?, currency=?, total=?, amount_tendered=?, change_given=?, change_calculated=0,
                 payment_method=?, receipt_number=?, category=?, status=?, updated_at=? WHERE id=?")
        .bind(clean(&b.shop_name)).bind(date).bind(time).bind(clean(&b.currency).map(|c| c.to_uppercase()))
        .bind(b.total.map(to_cents)).bind(b.amount_tendered.map(to_cents)).bind(b.change_given.map(to_cents))
        .bind(clean(&b.payment_method)).bind(clean(&b.receipt_number)).bind(clean(&b.category)).bind(status).bind(now()).bind(&id)
        .execute(&st.db).await?;
    u.audit(&st, "ocr.receipt_edited", Some(&id), Some(status)).await;
    Ok(Json(json!({"ok": true})))
}

/// Who verified or corrected each field of a receipt, and when (the owner and Finance).
async fn field_history(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    require_any_ocr(&u)?;
    let owner: Option<String> = crate::db::query_scalar("SELECT user_id FROM ocr_receipts WHERE id = ? AND tenant_id = ?").bind(&id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let owner = owner.ok_or(AppError::NotFound)?;
    if owner != u.id && !sees_all(&u, Some("all")) { return Err(AppError::NotFound); }
    let items = crate::db::all(crate::db::query("SELECT h.field, h.old_value, h.new_value, h.action, h.engine, h.confidence, h.created_at, u.name AS by_name
        FROM ocr_field_history h LEFT JOIN users u ON u.id = h.user_id WHERE h.receipt_id = ? AND h.tenant_id = ? ORDER BY h.created_at DESC").bind(&id).bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({"items": items})))
}

async fn export(State(st): State<AppState>, u: AuthUser, Query(q): Query<ScopeQ>) -> AppResult<Response> {
    require_any_ocr(&u)?;
    let everyone = sees_all(&u, q.scope.as_deref());
    type Row = (String, i64, Option<i64>, Option<String>, Option<String>, Option<String>, Option<String>, Option<i64>, Option<i64>, Option<i64>, i64, Option<String>, Option<String>, Option<String>, String, String);
    let rows: Vec<Row> = crate::db::query_as(
        "SELECT d.original_name, r.seq, r.page, r.shop_name, r.receipt_date, r.receipt_time, r.currency, r.total, r.amount_tendered, r.change_given, r.change_calculated,
                r.payment_method, r.receipt_number, r.confidence, r.status, u.name
         FROM ocr_receipts r JOIN ocr_documents d ON d.id = r.document_id JOIN users u ON u.id = r.user_id
         WHERE r.tenant_id = ? AND (? OR r.user_id = ?) ORDER BY d.created_at, r.seq",
    ).bind(&u.tenant_id).bind(everyone).bind(&u.id).fetch_all(&st.db).await?;
    let mut wb = rust_xlsxwriter::Workbook::new();
    let ws = wb.add_worksheet();
    let e = |r: Result<&mut rust_xlsxwriter::Worksheet, rust_xlsxwriter::XlsxError>| r.map(|_| ()).map_err(anyhow::Error::from);
    ws.set_name("Receipts").map_err(anyhow::Error::from)?;
    let bold = rust_xlsxwriter::Format::new().set_bold();
    let money = rust_xlsxwriter::Format::new().set_num_format("#,##0.00");
    let heads = ["Document", "#", "Page", "Shop", "Date", "Time", "Currency", "Total", "Tendered", "Change", "Change source", "Payment", "Receipt no.", "Confidence", "Status", "Uploaded by"];
    for (i, h) in heads.iter().enumerate() { e(ws.write_with_format(0, i as u16, *h, &bold))?; }
    for (i, r) in rows.iter().enumerate() {
        let n = (i + 1) as u32;
        e(ws.write(n, 0, r.0.as_str()))?;
        e(ws.write(n, 1, r.1 as f64))?;
        if let Some(p) = r.2 { e(ws.write(n, 2, p as f64))?; }
        for (c, v) in [(3u16, &r.3), (4, &r.4), (5, &r.5), (6, &r.6)] { if let Some(s) = v { e(ws.write(n, c, s.as_str()))?; } }
        for (c, v) in [(7u16, r.7), (8, r.8), (9, r.9)] { if let Some(x) = v { e(ws.write_with_format(n, c, from_cents(x), &money))?; } }
        if r.9.is_some() { e(ws.write(n, 10, if r.10 == 1 { "Calculated" } else { "Printed" }))?; }
        for (c, v) in [(11u16, &r.11), (12, &r.12), (13, &r.13)] { if let Some(s) = v { e(ws.write(n, c, s.as_str()))?; } }
        e(ws.write(n, 14, r.14.as_str()))?;
        e(ws.write(n, 15, r.15.as_str()))?;
    }
    ws.set_freeze_panes(1, 0).map_err(anyhow::Error::from)?;
    ws.autofit();
    let buf = wb.save_to_buffer().map_err(anyhow::Error::from)?;
    Ok(Response::builder()
        .header(header::CONTENT_TYPE, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        .header(header::CONTENT_DISPOSITION, format!("attachment; filename=\"ocr-receipts-{}.xlsx\"", today()))
        .body(Body::from(buf))
        .unwrap())
}

// ------------------------------------------------------------------ background processing

/// Re-queue documents left Queued/Processing by a previous run.
/// Sends a receipt attached to an expense claim through the scanner (in the background), so
/// Finance can compare it with the claim. The scan uses the receipt's own stored file.
pub async fn queue_claim_receipt(st: &AppState, receipt_id: &str) {
    let Some(tools) = st.cfg.ocr.as_ref() else { return };
    let row: Option<(String, String, String, String, String, i64, String)> = crate::db::query_as(
        "SELECT tenant_id, user_id, file_key, original_name, mime, size, sha256 FROM receipts r
         WHERE r.id = ? AND NOT EXISTS (SELECT 1 FROM ocr_documents d WHERE d.source_receipt_id = r.id)",
    ).bind(receipt_id).fetch_optional(&st.db).await.ok().flatten();
    let Some((tenant, user, key, name, mime, size, sha)) = row else { return };
    if mime == "application/pdf" && tools.pdftoppm.is_none() { return; }
    if !st.files.exists(&key).await { return; }
    let id = new_id();
    let ok = crate::db::query("INSERT INTO ocr_documents (id, tenant_id, user_id, file_key, original_name, mime, size, sha256, status, created_at, source_receipt_id)
                          SELECT ?,?,?,?,?,?,?,?, 'Queued', created_at, id FROM receipts WHERE id = ?")
        .bind(&id).bind(&tenant).bind(&user).bind(&key).bind(&name).bind(&mime).bind(size).bind(&sha).bind(receipt_id)
        .execute(&st.db).await.is_ok();
    if ok { spawn(st.clone(), id); }
}

/// Claim receipts uploaded before the scanner read them (runs at start; only the missing ones).
pub async fn backfill_claim_receipts(st: &AppState) {
    if st.cfg.ocr.is_none() { return; }
    let ids: Vec<String> = crate::db::query_scalar("SELECT id FROM receipts r WHERE NOT EXISTS (SELECT 1 FROM ocr_documents d WHERE d.source_receipt_id = r.id) ORDER BY created_at")
        .fetch_all(&st.db).await.unwrap_or_default();
    if !ids.is_empty() { tracing::info!("Receipt scanner: reading {} claim receipt(s) for Finance review", ids.len()); }
    for id in ids { queue_claim_receipt(st, &id).await; }
}

pub async fn resume(st: &AppState) {
    if st.cfg.ocr.is_none() { return; }
    let ids: Vec<String> = crate::db::query_scalar("SELECT id FROM ocr_documents WHERE status IN ('Queued','Processing')")
        .fetch_all(&st.db).await.unwrap_or_default();
    for id in ids { spawn(st.clone(), id); }
}

/// Documents being read right now: a document is never read twice at the same time
/// (two runs would overwrite each other's receipts and cut-outs).
fn in_flight() -> &'static std::sync::Mutex<std::collections::HashSet<String>> {
    static S: OnceLock<std::sync::Mutex<std::collections::HashSet<String>>> = OnceLock::new();
    S.get_or_init(Default::default)
}

/// A document is read at most this many times.
const MAX_READS: i64 = 2;

fn spawn(st: AppState, id: String) {
    if !in_flight().lock().map(|mut s| s.insert(id.clone())).unwrap_or(false) { return; }
    tokio::spawn(async move {
        struct Done(String);
        impl Drop for Done { fn drop(&mut self) { if let Ok(mut s) = in_flight().lock() { s.remove(&self.0); } } }
        let _done = Done(id.clone());
        let _permit = slots().acquire().await;
        // Never read a document more than twice (the first read and one retry, restarts included).
        let tries: i64 = crate::db::query_scalar("SELECT attempts FROM ocr_documents WHERE id = ?").bind(&id).fetch_optional(&st.db).await.ok().flatten().unwrap_or(0);
        if tries >= MAX_READS {
            let _ = crate::db::query("UPDATE ocr_documents SET status = 'Failed', error = ?, processed_at = ? WHERE id = ? AND status IN ('Queued','Processing')")
                .bind("This receipt was already read twice. Fill in the details by hand.").bind(now()).bind(&id).execute(&st.db).await;
            return;
        }
        let _ = crate::db::query("UPDATE ocr_documents SET status = 'Processing', attempts = attempts + 1 WHERE id = ?").bind(&id).execute(&st.db).await;
        // Live updates: the uploader's screen (and Finance's) shows "Reading…", then the receipts.
        let tenant: Option<String> = crate::db::query_scalar("SELECT tenant_id FROM ocr_documents WHERE id = ?").bind(&id).fetch_optional(&st.db).await.ok().flatten();
        if let Some(t) = &tenant { crate::realtime::publish_company(t, "ocr"); }
        let result = process(&st, &id).await;
        if let Ok(mut m) = progress_map().lock() { m.remove(&id); }
        let (status, error) = match &result {
            Ok(_) => ("Done", None),
            Err(e) => { tracing::warn!("OCR {id} failed: {e}"); ("Failed", Some(e.clone())) }
        };
        let _ = crate::db::query("UPDATE ocr_documents SET status = ?, error = ?, processed_at = ? WHERE id = ?")
            .bind(status).bind(error).bind(now()).bind(&id).execute(&st.db).await;
        if let Some(t) = &tenant { crate::realtime::publish_company(t, "ocr"); }
        // An uploaded claim receipt that read cleanly is checked and its draft claim filled in.
        if status == "Done" { crate::routes::employee::hub::auto_review(&st, &id).await; }
    });
}

pub(crate) async fn run(exe: &FsPath, args: &[&str], secs: u64) -> Result<Vec<u8>, String> {
    let fut = tokio::process::Command::new(exe).args(args).env("OMP_THREAD_LIMIT", "1").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true).output();
    let out = tokio::time::timeout(std::time::Duration::from_secs(secs), fut).await
        .map_err(|_| "Reading the file took too long.".to_string())?
        .map_err(|e| format!("Could not start {}: {e}", exe.display()))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        let msg = err.lines().filter(|l| !l.trim().is_empty()).last().unwrap_or("unknown error");
        return Err(format!("{} failed: {msg}", exe.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default()));
    }
    Ok(out.stdout)
}

async fn process(st: &AppState, id: &str) -> Result<(), String> {
    // Photos from the Vantora app were already read on the phone: that reading is kept exactly as
    // it is (no second reading on the server, nothing overwritten). Each device reads its own.
    let phone: Option<String> = crate::db::query_scalar("SELECT r.device_reading FROM ocr_documents d JOIN receipts r ON r.id = d.source_receipt_id WHERE d.id = ?")
        .bind(id).fetch_optional(&st.db).await.ok().flatten().flatten();
    if let Some(p) = phone.as_deref().and_then(super::phone::PhoneReading::parse) {
        return save_phone_reading(st, id, &p).await;
    }
    let tools = st.cfg.ocr.clone().ok_or("Tesseract is not installed.")?;
    let row: Option<(String, String, String, String)> = crate::db::query_as("SELECT tenant_id, user_id, file_key, mime FROM ocr_documents WHERE id = ?")
        .bind(id).fetch_optional(&st.db).await.map_err(|e| e.to_string())?;
    let (tenant, user, key, mime) = row.ok_or("Document was deleted.")?;
    let work = st.cfg.data_dir.join("ocr-work").join(id);
    let _ = tokio::fs::remove_dir_all(&work).await;
    tokio::fs::create_dir_all(&work).await.map_err(|e| e.to_string())?;
    // Read from a copy on this computer (the stored original is never changed).
    let src = match st.files.local_copy(&key, &work).await {
        Ok(p) => p,
        Err(crate::infra::files::FileError::NotFound) => return Err("The uploaded file is missing.".into()),
        Err(e) => return Err(format!("The uploaded file couldn't be fetched: {e}")),
    };
    let result = read_document(&tools, &src, &mime, &work).await;
    // Keep the cut-out receipts and page previews with the upload: ocr/<tenant>/<doc>/.
    let keep_dir = format!("ocr/{tenant}/{id}");
    let _ = st.files.delete_all(&keep_dir).await;
    let mut crop_keys: Vec<Option<String>> = vec![];
    if let Ok((pages, list)) = &result {
        for (i, r) in list.iter().enumerate() {
            let key = format!("{keep_dir}/r{}.png", i + 1);
            let ok = match &r.crop { Some(c) => st.files.put_file(&key, c).await.is_ok(), None => false };
            crop_keys.push(ok.then_some(key));
        }
        for n in 1..=*pages {
            let _ = st.files.put_file(&format!("{keep_dir}/p{n}.jpg"), &work.join(format!("view-{n}.jpg"))).await;
        }
    }
    if std::env::var("OCR_KEEP_WORK").is_err() { let _ = tokio::fs::remove_dir_all(&work).await; }
    let (pages, list) = result?;
    let crop_keys = crop_keys;

    let mut tx = st.db.begin().await.map_err(|e| e.to_string())?;
    crate::db::query("DELETE FROM ocr_receipts WHERE document_id = ?").bind(id).execute(&mut *tx).await.map_err(|e| e.to_string())?;
    for (i, r) in list.iter().enumerate() {
        crate::db::query("INSERT INTO ocr_receipts (id, document_id, tenant_id, user_id, seq, page, shop_name, receipt_date, receipt_time, currency, total, amount_tendered,
                     change_given, change_calculated, payment_method, receipt_number, confidence, notes, items, raw_text, crop_key, region, category, fields, status, created_at, updated_at)
                     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'Extracted',?,?)")
            .bind(new_id()).bind(id).bind(&tenant).bind(&user).bind((i + 1) as i64).bind(r.page as i64)
            .bind(&r.shop).bind(&r.date).bind(&r.time).bind(&r.currency)
            .bind(r.total.map(to_cents)).bind(r.tendered.map(to_cents)).bind(r.change.map(to_cents)).bind(r.change_calculated as i64)
            .bind(&r.payment).bind(&r.number).bind(&r.confidence).bind(r.notes.join(" "))
            .bind(Value::Array(r.items.iter().map(|(d, a)| json!({"description": d, "amount": a})).collect()).to_string())
            .bind(&r.raw).bind(crop_keys.get(i).cloned().flatten()).bind(r.region_frac.map(|f| json!(f).to_string()))
            .bind(&r.category).bind((!r.fields.is_null()).then(|| r.fields.to_string())).bind(now()).bind(now())
            .execute(&mut *tx).await.map_err(|e| e.to_string())?;
    }
    crate::db::query("UPDATE ocr_documents SET pages = ?, receipt_count = ?, model = ? WHERE id = ?")
        .bind(pages as i64).bind(list.len() as i64).bind(&tools.version).bind(id)
        .execute(&mut *tx).await.map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;
    if list.is_empty() { return Err("No receipts were found in this file. Try a sharper, well-lit photo taken straight on.".into()); }
    Ok(())
}

/// A receipt read on the phone, saved as the phone read it (one receipt per photo).
async fn save_phone_reading(st: &AppState, id: &str, p: &super::phone::PhoneReading) -> Result<(), String> {
    let row: Option<(String, String)> = crate::db::query_as("SELECT tenant_id, user_id FROM ocr_documents WHERE id = ?")
        .bind(id).fetch_optional(&st.db).await.map_err(|e| e.to_string())?;
    let (tenant, user) = row.ok_or("Document was deleted.")?;
    let total = p.total.as_deref().and_then(|t| t.parse::<f64>().ok());
    let field = |v: Option<Value>| v.map(|v| json!({"value": v, "engine": "phone", "confidence": 90.0, "level": "high", "status": "verified", "box": null, "variant": null,
        "note": "Read on the phone — kept as it is."}));
    let mut fields = serde_json::Map::new();
    for (k, v) in [("shop", p.shop.clone().map(Value::from)), ("number", p.number.clone().map(Value::from)), ("date", p.date.clone().map(Value::from)),
                   ("time", p.time.clone().map(Value::from)), ("currency", p.currency.clone().map(Value::from)), ("total", total.map(|t| json!(t)))] {
        if let Some(f) = field(v) { fields.insert(k.into(), f); }
    }
    let found = p.shop.is_some() || total.is_some() || p.date.is_some() || p.number.is_some();
    let mut tx = st.db.begin().await.map_err(|e| e.to_string())?;
    crate::db::query("DELETE FROM ocr_receipts WHERE document_id = ?").bind(id).execute(&mut *tx).await.map_err(|e| e.to_string())?;
    if found {
        crate::db::query("INSERT INTO ocr_receipts (id, document_id, tenant_id, user_id, seq, page, shop_name, receipt_date, receipt_time, currency, total, amount_tendered,
                     change_given, change_calculated, payment_method, receipt_number, confidence, notes, items, raw_text, crop_key, region, category, fields, status, created_at, updated_at)
                     VALUES (?,?,?,?,1,1,?,?,?,?,?,NULL,NULL,0,NULL,?,?,?,'[]',?,NULL,NULL,NULL,?,'Extracted',?,?)")
            .bind(new_id()).bind(id).bind(&tenant).bind(&user)
            .bind(&p.shop).bind(&p.date).bind(&p.time).bind(&p.currency).bind(total.map(to_cents)).bind(&p.number)
            .bind(if total.is_some() && p.date.is_some() { "high" } else { "medium" }).bind("Read on the phone — kept as it is.")
            .bind(p.lines.join("\n")).bind(Value::Object(fields).to_string()).bind(now()).bind(now())
            .execute(&mut *tx).await.map_err(|e| e.to_string())?;
    }
    crate::db::query("UPDATE ocr_documents SET pages = 1, receipt_count = ?, model = 'phone' WHERE id = ?").bind(found as i64).bind(id)
        .execute(&mut *tx).await.map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;
    if !found { return Err("The phone couldn't read this receipt. Fill in the details by hand.".into()); }
    Ok(())
}

/// Runs Tesseract on every (copy, mode) at once — one thread each — and returns the passes in order.
async fn tess_passes(exe: &FsPath, copies: &[(String, PathBuf, &[&str])]) -> Vec<Pass> {
    let mut set = tokio::task::JoinSet::new();
    let mut n = 0usize;
    for (name, p, modes) in copies {
        for psm in modes.iter() {
            let (exe, name, p, psm, i) = (exe.to_path_buf(), name.clone(), p.clone(), psm.to_string(), n);
            n += 1;
            set.spawn(async move {
                let tsv = run(&exe, &[&p.to_string_lossy(), "stdout", "-l", "eng", "--psm", &psm, "tsv"], 180).await.ok()?;
                Some((i, Pass { variant: name, words: parse_tsv(&String::from_utf8_lossy(&tsv)) }))
            });
        }
    }
    let mut out: Vec<(usize, Pass)> = vec![];
    while let Some(r) = set.join_next().await { if let Ok(Some(x)) = r { out.push(x); } }
    out.sort_by_key(|x| x.0);
    out.into_iter().map(|x| x.1).collect()
}

/// Reads one stored file straight away (used by New expense to fill in the form).
/// Returns None when Tesseract isn't installed.
pub async fn read_now(st: &AppState, src: &FsPath, mime: &str, tag: &str) -> Option<Result<Vec<Receipt>, String>> {
    let tools = st.cfg.ocr.clone()?;
    let _permit = slots().acquire().await;
    let work = st.cfg.data_dir.join("ocr-work").join(format!("quick-{tag}"));
    let _ = tokio::fs::remove_dir_all(&work).await;
    if let Err(e) = tokio::fs::create_dir_all(&work).await { return Some(Err(e.to_string())); }
    let r = read_document(&tools, src, mime, &work).await.map(|(_, list)| list);
    // OCR_KEEP_WORK=1 keeps the prepared page images for troubleshooting.
    if std::env::var("OCR_KEEP_WORK").is_err() { let _ = tokio::fs::remove_dir_all(&work).await; }
    Some(r)
}

/// `read_now` for a stored file (R2 or the files folder): read from a copy on this computer.
pub async fn read_stored_now(st: &AppState, key: &str, mime: &str, tag: &str) -> Option<Result<Vec<Receipt>, String>> {
    st.cfg.ocr.as_ref()?;
    let dir = st.cfg.data_dir.join("ocr-work").join(format!("source-{tag}"));
    let src = match st.files.local_copy(key, &dir).await { Ok(p) => p, Err(e) => return Some(Err(e.to_string())) };
    let r = read_now(st, &src, mime, tag).await;
    let _ = tokio::fs::remove_dir_all(&dir).await;
    r
}

/// One page made ready for reading. All copies share the same size and geometry, so words read
/// from any of them line up.
struct Prepared {
    /// Built-in enhanced grey copy (always read).
    path: PathBuf,
    rotate: u32,
    /// Stronger copy for very faded print.
    strong: Option<PathBuf>,
    /// OpenCV variants chosen for this photo by the worker: (name, path).
    variants: Vec<(String, PathBuf)>,
    quality: Option<Value>,
    ops: Vec<String>,
    /// OpenCV display copy: paper whitened, faint print restored. The receipt is cut from this.
    view: Option<PathBuf>,
}

/// How far each read has got (document id → percent, step), for the progress bars.
fn progress_map() -> &'static std::sync::Mutex<std::collections::HashMap<String, (u8, String)>> {
    static M: OnceLock<std::sync::Mutex<std::collections::HashMap<String, (u8, String)>>> = OnceLock::new();
    M.get_or_init(Default::default)
}

/// Progress of the read in `work` (its folder is named after the document).
fn set_progress(work: &FsPath, page: usize, pages: usize, within: u8, step: &str) {
    let Some(key) = work.file_name().map(|k| k.to_string_lossy().to_string()) else { return };
    let pages = pages.max(1);
    let pct = ((page * 100 + within as usize) / pages).min(99) as u8;
    let step = if pages > 1 { format!("{step} · page {} of {pages}", page + 1) } else { step.to_string() };
    if let Ok(mut m) = progress_map().lock() { m.insert(key, (pct, step)); }
}

/// (percent, step) for a document being read, if it is being read right now.
pub fn progress_of(doc_id: &str) -> Option<(u8, String)> {
    progress_map().lock().ok().and_then(|m| m.get(doc_id).cloned())
}

/// Turns a file into page images, OCRs each page, and returns the receipts found.
async fn read_document(tools: &OcrTools, src: &FsPath, mime: &str, work: &FsPath) -> Result<(usize, Vec<Receipt>), String> {
    let mut images: Vec<PathBuf> = vec![];
    if mime == "application/pdf" {
        let pdftoppm = tools.pdftoppm.as_ref().ok_or("PDF scanning needs Poppler (pdftoppm), which is not installed.")?;
        let prefix = work.join("page");
        run(pdftoppm, &["-r", "300", "-gray", "-png", "-l", &MAX_PAGES.to_string(), &src.to_string_lossy(), &prefix.to_string_lossy()], 300).await?;
        let mut rd = tokio::fs::read_dir(work).await.map_err(|e| e.to_string())?;
        while let Ok(Some(e)) = rd.next_entry().await {
            if e.path().extension().map(|x| x == "png").unwrap_or(false) { images.push(e.path()); }
        }
        // page-1.png … page-10.png: sort by the number, not the text.
        images.sort_by_key(|p| p.file_stem().and_then(|s| s.to_string_lossy().rsplit('-').next().and_then(|n| n.parse::<u32>().ok())).unwrap_or(0));
        if images.is_empty() { return Err("The PDF has no pages that could be read.".into()); }
    } else {
        images.push(src.to_path_buf());
    }
    // The OCR worker (OpenCV) is optional: without it, reading works as before.
    let worker = match worker::url() { Some(u) if worker::health(&u).await => Some(u), _ => None };
    let mut pages: Vec<Vec<Line>> = vec![];
    let mut evidence: Vec<PageEvidence> = vec![];
    let mut read_paths: Vec<(PathBuf, bool)> = vec![]; // (image the receipts are cut from, turned before reading)
    let n = images.len();
    for (i, img) in images.iter().enumerate() {
        set_progress(work, i, n, 5, "Straightening and enhancing");
        let prepared = prepare_image(tools, img, &work.join(format!("prep-{i}.png")), worker.as_deref()).await;
        let (path, rotated) = match &prepared { Some(p) => (p.path.clone(), p.rotate != 0), None => (img.clone(), false) };
        // Different layouts read best in different modes: 6 (one block) suits till slips,
        // 4 (columns) and 11 (sparse) catch large headings and totals on invoices. Read every
        // copy and keep every word any pass saw (the most confident copy of duplicates).
        // Fast first: the enhanced and strong copies, all modes at once (in parallel). Only when
        // that read is unsure are the extra OpenCV copies used.
        let mut copies: Vec<(String, PathBuf, &[&str])> = vec![("enhanced".into(), path.clone(), &["6", "4", "11"])];
        if let Some(p) = &prepared {
            if let Some(s) = &p.strong { copies.push(("strong".into(), s.clone(), &["6", "4"])); }
            // Faint print: the OpenCV restored copy is read straight away (it's often the only
            // copy where the faded lines are readable at all).
            for (n, vp) in p.variants.iter().filter(|(n, _)| n == "opencv-restored") { copies.push((n.clone(), vp.clone(), &["6", "4"])); }
        }
        set_progress(work, i, n, 25, "Reading printed text");
        let mut passes = tess_passes(&tools.tesseract, &copies).await;
        if passes.is_empty() { return Err("Tesseract could not read this file.".into()); }
        let sure = |passes: &[Pass]| {
            let words = merge_passes(passes.iter().map(|p| p.words.clone()).collect());
            let rs = receipts_from_pages(&[words]);
            !rs.is_empty() && rs.iter().all(|r| r.confidence == "high" && r.shop.is_some() && r.date.is_some() && r.total.is_some() && r.currency.is_some())
        };
        let quick = sure(&passes);
        if !quick {
            set_progress(work, i, n, 45, "Trying clearer copies");
            if let Some(p) = &prepared {
                let extra: Vec<(String, PathBuf, &[&str])> = p.variants.iter().filter(|(n, _)| n != "opencv-restored").map(|(n, vp)| (n.clone(), vp.clone(), &["6", "4"][..])).collect();
                passes.extend(tess_passes(&tools.tesseract, &extra).await);
                copies.extend(extra);
            }
        }
        // The copy that read best (most confident words) is the one shown as "Enhanced".
        let mut score: Vec<(String, f32)> = vec![];
        for (name, _, _) in &copies {
            let ws: Vec<f32> = passes.iter().filter(|p| &p.variant == name).flat_map(|p| p.words.iter().map(|w| w.conf)).collect();
            if !ws.is_empty() { score.push((name.clone(), ws.iter().sum::<f32>() / ws.len() as f32 * (ws.len() as f32).ln_1p())); }
        }
        let best = score.iter().max_by(|a, b| a.1.total_cmp(&b.1)).map(|b| b.0.clone());
        let cut_from = prepared.as_ref().and_then(|p| p.view.clone())
            .or_else(|| best.as_ref().and_then(|b| copies.iter().find(|c| &c.0 == b)).map(|c| c.1.clone()))
            .unwrap_or(path.clone());
        read_paths.push((cut_from, rotated));
        let words = merge_passes(passes.iter().map(|p| p.words.clone()).collect());
        pages.push(words);
        evidence.push(PageEvidence {
            passes,
            quality: prepared.as_ref().and_then(|p| p.quality.clone()),
            ops: prepared.as_ref().map(|p| p.ops.clone()).unwrap_or_default(),
            best_variant: best,
        });
    }
    set_progress(work, n.saturating_sub(1), n, 85, "Checking the details");
    let mut receipts = receipts_from_pages(&pages);
    for r in receipts.iter_mut() {
        if let Some(ev) = evidence.get(r.page.saturating_sub(1)) { r.fields = fields::report(r, ev); }
    }
    // Cut each receipt out of the copy that read best (shown as the enhanced receipt), and keep
    // small previews of PDF pages (the uploaded file, page by page).
    let pdf = mime == "application/pdf";
    let jobs: Vec<(usize, PathBuf, bool, Option<(i32, i32, i32, i32)>)> = receipts.iter().enumerate()
        .filter_map(|(i, r)| read_paths.get(r.page.saturating_sub(1)).map(|(p, rot)| (i, p.clone(), *rot, r.region))).collect();
    let page_imgs: Vec<PathBuf> = if pdf { images.clone() } else { vec![] };
    let work2 = work.to_path_buf();
    type Cut = (usize, Option<PathBuf>, Option<[f32; 4]>, Option<(i32, i32, i32, i32)>);
    let cut = tokio::task::spawn_blocking(move || {
        let mut out: Vec<Cut> = vec![];
        let mut cache: Option<(PathBuf, image::DynamicImage)> = None;
        for (i, path, rotated, region) in jobs {
            let Some((x0, y0, x1, y1)) = region else { out.push((i, None, None, None)); continue };
            if cache.as_ref().map(|(p, _)| p != &path).unwrap_or(true) {
                match image::open(&path) { Ok(img) => cache = Some((path.clone(), img)), Err(_) => { out.push((i, None, None, None)); continue } }
            }
            let img = &cache.as_ref().unwrap().1;
            let (w, h) = (img.width() as i32, img.height() as i32);
            let pad = (w.max(h) / 80).max(8);
            let (cx0, cy0) = ((x0 - pad).max(0), (y0 - pad).max(0));
            let (cx1, cy1) = ((x1 + pad).min(w), (y1 + pad).min(h));
            if cx1 <= cx0 || cy1 <= cy0 { out.push((i, None, None, None)); continue; }
            let mut c = img.crop_imm(cx0 as u32, cy0 as u32, (cx1 - cx0) as u32, (cy1 - cy0) as u32);
            if c.width() > 1400 { c = c.resize(1400, u32::MAX, image::imageops::FilterType::Triangle); }
            let file = work2.join(format!("crop-{i}.png"));
            let saved = c.save(&file).ok().map(|_| file);
            let frac = (!rotated).then(|| [cx0 as f32 / w as f32, cy0 as f32 / h as f32, cx1 as f32 / w as f32, cy1 as f32 / h as f32]);
            out.push((i, saved, frac, Some((cx0, cy0, cx1, cy1))));
        }
        for (n, p) in page_imgs.iter().enumerate() {
            if let Ok(img) = image::open(p) {
                let img = if img.width().max(img.height()) > 1800 { img.resize(1800, 1800, image::imageops::FilterType::Triangle) } else { img };
                let _ = img.to_luma8().save_with_format(work2.join(format!("view-{}.jpg", n + 1)), image::ImageFormat::Jpeg);
            }
        }
        out
    }).await.unwrap_or_default();
    for (i, crop, frac, rect) in cut {
        receipts[i].crop = crop;
        receipts[i].region_frac = frac;
        // Boxes are shown on the cut-out receipt: convert page pixels to fractions of it.
        if let Some(rc) = rect { fields::to_crop_fractions(&mut receipts[i].fields, rc); }
        else { fields::drop_boxes(&mut receipts[i].fields); }
    }
    if std::env::var("OCR_KEEP_WORK").is_ok() {
        let dump: Vec<String> = receipts.iter().map(|r| r.raw.clone()).collect();
        let _ = tokio::fs::write(work.join("receipts.txt"), dump.join("\n\n========\n\n")).await;
    }
    Ok((images.len(), receipts))
}

/// Straightens and enlarges an image before reading: rotates using Tesseract's orientation
/// check (photos taken sideways or upside down) and scales up small images, which Tesseract
/// reads poorly below ~1600 px. With the OCR worker running, OpenCV then analyses the photo,
/// corrects skew and writes only the enhanced copies this photo needs. Returns None to read the
/// original unchanged. The uploaded original is never modified.
async fn prepare_image(tools: &OcrTools, src: &FsPath, out: &FsPath, worker_url: Option<&str>) -> Option<Prepared> {
    let osd = run(&tools.tesseract, &[&src.to_string_lossy(), "stdout", "--psm", "0"], 60).await.ok().map(|b| String::from_utf8_lossy(&b).to_string()).unwrap_or_default();
    let field = |name: &str| osd.lines().find_map(|l| l.strip_prefix(name).map(|v| v.trim().to_string()));
    let rotate: u32 = field("Rotate:").and_then(|v| v.parse().ok()).unwrap_or(0);
    let conf: f32 = field("Orientation confidence:").and_then(|v| v.parse().ok()).unwrap_or(0.0);
    let rotate = if conf >= 2.0 { rotate } else { 0 };
    let stem = out.file_stem().and_then(|s| s.to_str()).unwrap_or("prep").to_string();
    let base = out.with_file_name(format!("{stem}-base.png"));
    // 1. Turned and enlarged grey copy.
    let (src2, base2) = (src.to_path_buf(), base.clone());
    tokio::task::spawn_blocking(move || {
        let img = image::open(&src2).ok()?;
        let mut img = match rotate { 90 => img.rotate90(), 180 => img.rotate180(), 270 => img.rotate270(), _ => img };
        let long = img.width().max(img.height());
        if long < 1600 {
            let k = (2000.0 / long as f32).min(3.0);
            img = img.resize((img.width() as f32 * k) as u32, (img.height() as f32 * k) as u32, image::imageops::FilterType::CatmullRom);
        }
        img.to_luma8().save(&base2).ok()
    }).await.ok().flatten()?;
    // 2. OpenCV (optional): analysis, deskew and the variants this photo needs.
    let mut base_used = base.clone();
    let mut variants = vec![];
    let (mut quality, mut ops, mut view) = (None, vec![], None);
    if let Some(url) = worker_url {
        let dir = out.with_file_name(format!("{stem}-cv"));
        if let Some(v) = worker::enhance(url, &base, &dir).await {
            if v["deskewed"] == true { if let Some(b) = v["base"].as_str() { base_used = PathBuf::from(b); } }
            for x in v["variants"].as_array().into_iter().flatten() {
                if let (Some(n), Some(p)) = (x["name"].as_str(), x["path"].as_str()) { variants.push((n.to_string(), PathBuf::from(p))); }
            }
            ops = v["variants"].as_array().and_then(|a| a.iter().filter_map(|x| x["ops"].as_array()).max_by_key(|o| o.len()))
                .map(|o| o.iter().filter_map(|s| s.as_str().map(String::from)).collect()).unwrap_or_default();
            quality = Some(v["quality"].clone());
            view = v["view"].as_str().map(PathBuf::from);
            if let Some(vo) = v["view_ops"].as_array() {
                ops = vo.iter().filter_map(|s| s.as_str().map(String::from)).collect();
            }
        }
    }
    // 3. Built-in enhancement of the (straightened) copy, as before.
    let (bu, out2) = (base_used.clone(), out.to_path_buf());
    let strong = tokio::task::spawn_blocking(move || {
        let grey = image::open(&bu).ok()?.to_luma8();
        enhance(&grey).save(&out2).ok()?;
        let strong = out2.with_file_name(format!("{}-strong.png", out2.file_stem().and_then(|s| s.to_str()).unwrap_or("prep")));
        Some(enhance_with(&grey, 28.0).save(&strong).ok().map(|_| strong))
    }).await.ok().flatten()?;
    Some(Prepared { path: out.to_path_buf(), rotate, strong, variants, quality, ops, view })
}

/// Faint-text enhancement: flattens uneven light (shadows, glare, a screen's glow) by dividing
/// each pixel by a heavily blurred copy of the image (the background), then stretches the
/// contrast so the darkest 1% of pixels become black. Pure, for tests.
pub fn enhance(g: &image::GrayImage) -> image::GrayImage {
    enhance_with(g, 60.0)
}

/// `window`: how far below the paper's brightness counts as ink (smaller = stronger, for very faded print).
pub fn enhance_with(g: &image::GrayImage, window: f32) -> image::GrayImage {
    use image::imageops::{self, FilterType};
    let (w, h) = g.dimensions();
    if w < 16 || h < 16 { return g.clone(); }
    // Background: blur a small copy (fast), then scale it back up.
    let small = imageops::resize(g, (w / 8).max(2), (h / 8).max(2), FilterType::Triangle);
    let bg = imageops::resize(&imageops::blur(&small, 6.0), w, h, FilterType::Triangle);
    let mut flat = image::GrayImage::new(w, h);
    let mut hist = [0u64; 256];
    for (x, y, p) in g.enumerate_pixels() {
        let b = bg.get_pixel(x, y)[0].max(1) as f32;
        let v = ((p[0] as f32 / b) * 255.0).min(255.0) as u8;
        hist[v as usize] += 1;
        flat.put_pixel(x, y, image::Luma([v]));
    }
    // Stretch around the paper, not the darkest pixels (a dark table or screen bezel would
    // otherwise hide faint print): paper (most pixels, after flattening) becomes white and
    // anything clearly darker than paper becomes dark.
    let total = (w as u64) * (h as u64);
    let (mut acc, mut paper) = (0u64, 255u8);
    for (i, n) in hist.iter().enumerate() {
        acc += n;
        if acc * 100 >= total * 70 { paper = i as u8; break; }
    }
    let paper = (paper as f32).max(120.0);
    let lo = (paper - window).max(0.0);
    for p in flat.pixels_mut() {
        p[0] = ((p[0] as f32 - lo).max(0.0) / (paper - lo) * 255.0).min(255.0) as u8;
    }
    flat
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/ocr/status", get(status))
        .route("/api/ocr/documents", get(documents).post(upload))
        .route("/api/ocr/documents/{id}", get(document).delete(delete_document))
        .route("/api/ocr/documents/{id}/file", get(document_file))
        .route("/api/ocr/documents/{id}/retry", post(retry))
        .route("/api/ocr/receipts", get(receipts))
        .route("/api/ocr/receipts/{id}", put(edit_receipt))
        .route("/api/ocr/receipts/{id}/history", get(field_history))
        .route("/api/ocr/export.xlsx", get(export))
}


#[cfg(test)]
mod enhance_tests {
    #[test]
    fn faint_text_becomes_dark_and_background_white() {
        // Light-grey page with a faint grey stroke and a shadow on one side.
        let mut g = image::GrayImage::from_pixel(200, 120, image::Luma([215]));
        for x in 0..100 { for y in 0..120 { g.put_pixel(x, y, image::Luma([170])); } } // shadow
        for x in 40..160 { for y in 58..62 { g.put_pixel(x, y, image::Luma([150])); } } // faint text line
        let e = super::enhance(&g);
        let text = e.get_pixel(120, 60)[0];
        let paper = e.get_pixel(150, 20)[0];
        let shadow_paper = e.get_pixel(20, 20)[0];
        assert!(text < 120, "text {text}");
        assert!(paper > 230 && shadow_paper > 200, "paper {paper} shadow {shadow_paper}");
    }
}

#[cfg(test)]
mod enhance_files {
    /// Manual check: OCR_ENHANCE_IN=photo.jpg OCR_ENHANCE_OUT=out.png cargo test enhance_file -- --ignored
    #[test]
    #[ignore]
    fn enhance_file() {
        let (Ok(i), Ok(o)) = (std::env::var("OCR_ENHANCE_IN"), std::env::var("OCR_ENHANCE_OUT")) else { return };
        let w: f32 = std::env::var("OCR_ENHANCE_WINDOW").ok().and_then(|v| v.parse().ok()).unwrap_or(60.0); super::enhance_with(&image::open(i).unwrap().to_luma8(), w).save(o).unwrap();
    }
}

/// Developer check: reads every image in OCR_DIR and prints what was found.
///   OCR_DIR=path cargo test read_folder -- --ignored --nocapture
#[cfg(test)]
mod folder_check {
    #[tokio::test]
    #[ignore]
    async fn read_folder() {
        let dir = std::env::var("OCR_DIR").expect("set OCR_DIR");
        let tools = super::detect_tools().expect("Tesseract");
        let mut files: Vec<_> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.path())
            .filter(|p| p.extension().map(|x| x == "png" || x == "jpg" || x == "jpeg").unwrap_or(false)).collect();
        files.sort();
        let only = std::env::var("OCR_ONLY").ok();
        for f in files {
            if let Some(o) = &only { if !o.split(',').any(|x| f.to_string_lossy().contains(x)) { continue; } }
            let name = f.file_name().unwrap().to_string_lossy().to_string();
            let work = std::env::temp_dir().join(format!("co-ocr-check-{name}"));
            let _ = std::fs::remove_dir_all(&work);
            std::fs::create_dir_all(&work).unwrap();
            let mime = if name.ends_with(".png") { "image/png" } else { "image/jpeg" };
            match super::read_document(&tools, &f, mime, &work).await {
                Ok((_, rs)) => for r in rs {
                    if only.is_some() { println!("---- {name}
{}", r.raw); }
                    println!("RESULT\t{name}\t{}\t{}\t{}\t{}\t{}\t{}", r.shop.unwrap_or_default(), r.date.unwrap_or_default(), r.total.map(|t| format!("{t:.2}")).unwrap_or_default(),
                        r.currency.unwrap_or_default(), r.category.unwrap_or_default(), r.confidence);
                },
                Err(e) => println!("RESULT\t{name}\tERROR {e}"),
            }
        }
    }
}
