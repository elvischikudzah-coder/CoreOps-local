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
use regex::Regex;
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::sync::Semaphore;

use crate::{
    auth::AuthUser,
    db::{all, one},
    error::{AppError, AppResult, bad},
    state::{AppState, OcrTools},
    util::*,
};

const MAX_BYTES: usize = 20 * 1024 * 1024;
const MAX_PAGES: usize = 60;
/// Tesseract is CPU-heavy: read at most this many documents at once.
fn slots() -> &'static Semaphore {
    static S: OnceLock<Semaphore> = OnceLock::new();
    S.get_or_init(|| Semaphore::new(2))
}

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
        return Err(bad("The receipt scanner is not set up yet: Tesseract was not found on this PC. Ask your administrator to install it (see README) and restart CoreOps."));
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
        let existing: Option<String> = sqlx::query_scalar("SELECT id FROM ocr_documents WHERE tenant_id = ? AND sha256 = ? AND status != 'Failed' ORDER BY created_at LIMIT 1")
            .bind(&u.tenant_id).bind(&hash).fetch_optional(&st.db).await?;
        if let Some(prev) = existing {
            out.push(json!({"id": prev, "name": name, "duplicate": true}));
            continue;
        }
        let id = new_id();
        let key = format!("ocr/{}/{}.{}", u.tenant_id, id, ext);
        let path = st.cfg.data_dir.join(&key);
        tokio::fs::create_dir_all(path.parent().unwrap()).await.map_err(anyhow::Error::from)?;
        tokio::fs::write(&path, &data).await.map_err(anyhow::Error::from)?;
        sqlx::query("INSERT INTO ocr_documents (id, tenant_id, user_id, file_key, original_name, mime, size, sha256, status, created_at) VALUES (?,?,?,?,?,?,?,?, 'Queued', ?)")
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
    let items = all(sqlx::query(
        "SELECT d.id, d.original_name, d.mime, d.size, d.status, d.pages, d.receipt_count, d.error, d.created_at, d.processed_at, u.name AS uploaded_by,
           (SELECT SUM(total)/100.0 FROM ocr_receipts r WHERE r.document_id = d.id) AS total_sum,
           (SELECT COUNT(*) FROM ocr_receipts r WHERE r.document_id = d.id AND r.status = 'Confirmed') AS confirmed
         FROM ocr_documents d JOIN users u ON u.id = d.user_id
         WHERE d.tenant_id = ? AND (? OR d.user_id = ?) ORDER BY d.created_at DESC LIMIT 300",
    ).bind(&u.tenant_id).bind(everyone).bind(&u.id), &st.db).await?;
    Ok(Json(json!({"items": items})))
}

pub const RECEIPT_COLS: &str = "r.id, r.document_id, r.seq, r.page, r.shop_name, r.receipt_date, r.receipt_time, r.currency,
    r.total/100.0 AS total, r.amount_tendered/100.0 AS amount_tendered, r.change_given/100.0 AS change_given, r.change_calculated,
    r.payment_method, r.receipt_number, r.confidence, r.notes, r.items, r.raw_text, r.status, r.updated_at,
    r.crop_key IS NOT NULL AS has_crop, r.region, r.reviewed_at, r.review_note";

async fn document(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    require_any_ocr(&u)?;
    let finance = u.perms.can("fin.ocr", "view");
    let d = one(sqlx::query(
        "SELECT d.*, u.name AS uploaded_by FROM ocr_documents d JOIN users u ON u.id = d.user_id WHERE d.id = ? AND d.tenant_id = ? AND (d.user_id = ? OR ?)",
    ).bind(&id).bind(&u.tenant_id).bind(&u.id).bind(finance), &st.db).await?.ok_or(AppError::NotFound)?;
    let receipts = all(sqlx::query(&format!("SELECT {RECEIPT_COLS} FROM ocr_receipts r WHERE r.document_id = ? ORDER BY r.seq")).bind(&id), &st.db).await?;
    Ok(Json(json!({"document": d, "receipts": receipts, "can_edit": d["user_id"].as_str() == Some(&u.id) && u.perms.can("emp.ocr", "create")})))
}

async fn document_file(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Response> {
    require_any_ocr(&u)?;
    let finance = u.perms.can("fin.ocr", "view");
    let row: Option<(String, String)> = sqlx::query_as("SELECT file_key, mime FROM ocr_documents WHERE id = ? AND tenant_id = ? AND (user_id = ? OR ?)")
        .bind(&id).bind(&u.tenant_id).bind(&u.id).bind(finance).fetch_optional(&st.db).await?;
    let Some((key, mime)) = row else { return Err(AppError::NotFound) };
    let bytes = tokio::fs::read(st.cfg.data_dir.join(key)).await.map_err(|_| AppError::NotFound)?;
    Ok(Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, "private, no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(Body::from(bytes))
        .unwrap())
}

async fn own_document(st: &AppState, u: &AuthUser, id: &str) -> AppResult<()> {
    u.require("emp.ocr", "create")?;
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM ocr_documents WHERE id = ? AND tenant_id = ? AND user_id = ?")
        .bind(id).bind(&u.tenant_id).bind(&u.id).fetch_one(&st.db).await?;
    if n == 0 { Err(AppError::NotFound) } else { Ok(()) }
}

/// Reading a file again or deleting it would throw away Finance's decisions on its receipts.
async fn not_reviewed(st: &AppState, id: &str, what: &str) -> AppResult<()> {
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM ocr_receipts WHERE document_id = ? AND status IN ('Approved', 'Rejected')")
        .bind(id).fetch_one(&st.db).await?;
    if n > 0 {
        return Err(AppError::Conflict(format!("Finance has already reviewed {n} receipt{} from this file, so it can't be {what}. Ask Finance to move them back to waiting first.", if n == 1 { "" } else { "s" })));
    }
    Ok(())
}

async fn retry(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    own_document(&st, &u, &id).await?;
    if st.cfg.ocr.is_none() { return Err(bad("The receipt scanner is not set up (Tesseract was not found).")); }
    let status: String = sqlx::query_scalar("SELECT status FROM ocr_documents WHERE id = ?").bind(&id).fetch_one(&st.db).await?;
    if status == "Queued" || status == "Processing" { return Err(AppError::Conflict("This file is being read right now.".into())); }
    not_reviewed(&st, &id, "read again").await?;
    sqlx::query("DELETE FROM ocr_receipts WHERE document_id = ?").bind(&id).execute(&st.db).await?;
    sqlx::query("UPDATE ocr_documents SET status = 'Queued', error = NULL, receipt_count = 0 WHERE id = ?").bind(&id).execute(&st.db).await?;
    spawn(st.clone(), id);
    Ok(Json(json!({"ok": true})))
}

async fn delete_document(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    own_document(&st, &u, &id).await?;
    not_reviewed(&st, &id, "deleted").await?;
    let key: String = sqlx::query_scalar("SELECT file_key FROM ocr_documents WHERE id = ?").bind(&id).fetch_one(&st.db).await?;
    sqlx::query("DELETE FROM ocr_documents WHERE id = ?").bind(&id).execute(&st.db).await?;
    let _ = tokio::fs::remove_file(st.cfg.data_dir.join(key)).await;
    let _ = tokio::fs::remove_dir_all(st.cfg.data_dir.join(format!("ocr/{}/{}", u.tenant_id, id))).await;
    u.audit(&st, "ocr.deleted", Some(&id), None).await;
    Ok(Json(json!({"ok": true})))
}

async fn receipts(State(st): State<AppState>, u: AuthUser, Query(q): Query<ScopeQ>) -> AppResult<Json<Value>> {
    require_any_ocr(&u)?;
    let everyone = sees_all(&u, q.scope.as_deref());
    let items = all(sqlx::query(&format!(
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
    confirm: Option<bool>,
}

fn clean(s: &Option<String>) -> Option<String> {
    s.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(String::from)
}

async fn edit_receipt(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<EditReceipt>) -> AppResult<Json<Value>> {
    u.require("emp.ocr", "create")?;
    let cur: Option<String> = sqlx::query_scalar("SELECT status FROM ocr_receipts WHERE id = ? AND tenant_id = ? AND user_id = ?")
        .bind(&id).bind(&u.tenant_id).bind(&u.id).fetch_optional(&st.db).await?;
    let cur = cur.ok_or(AppError::NotFound)?;
    if cur == "Approved" || cur == "Rejected" { return Err(AppError::Conflict(format!("Finance has {} this receipt, so it can't be changed.", cur.to_lowercase()))); }
    let date = clean(&b.receipt_date);
    if let Some(d) = &date { if chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").is_err() { return Err(bad("Use the date format YYYY-MM-DD.")); } }
    let time = clean(&b.receipt_time);
    if let Some(t) = &time { if chrono::NaiveTime::parse_from_str(t, "%H:%M").is_err() { return Err(bad("Use the time format HH:MM (24-hour).")); } }
    for v in [b.total, b.amount_tendered, b.change_given].into_iter().flatten() {
        if !(0.0..=100_000_000.0).contains(&v) { return Err(bad("Amounts must be positive.")); }
    }
    let status = if b.confirm.unwrap_or(false) { "Confirmed" } else { "Extracted" };
    sqlx::query("UPDATE ocr_receipts SET shop_name=?, receipt_date=?, receipt_time=?, currency=?, total=?, amount_tendered=?, change_given=?, change_calculated=0,
                 payment_method=?, receipt_number=?, status=?, updated_at=? WHERE id=?")
        .bind(clean(&b.shop_name)).bind(date).bind(time).bind(clean(&b.currency).map(|c| c.to_uppercase()))
        .bind(b.total.map(to_cents)).bind(b.amount_tendered.map(to_cents)).bind(b.change_given.map(to_cents))
        .bind(clean(&b.payment_method)).bind(clean(&b.receipt_number)).bind(status).bind(now()).bind(&id)
        .execute(&st.db).await?;
    u.audit(&st, "ocr.receipt_edited", Some(&id), Some(status)).await;
    Ok(Json(json!({"ok": true})))
}

async fn export(State(st): State<AppState>, u: AuthUser, Query(q): Query<ScopeQ>) -> AppResult<Response> {
    require_any_ocr(&u)?;
    let everyone = sees_all(&u, q.scope.as_deref());
    type Row = (String, i64, Option<i64>, Option<String>, Option<String>, Option<String>, Option<String>, Option<i64>, Option<i64>, Option<i64>, i64, Option<String>, Option<String>, Option<String>, String, String);
    let rows: Vec<Row> = sqlx::query_as(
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
pub async fn resume(st: &AppState) {
    if st.cfg.ocr.is_none() { return; }
    let ids: Vec<String> = sqlx::query_scalar("SELECT id FROM ocr_documents WHERE status IN ('Queued','Processing')")
        .fetch_all(&st.db).await.unwrap_or_default();
    for id in ids { spawn(st.clone(), id); }
}

/// Documents being read right now: a document is never read twice at the same time
/// (two runs would overwrite each other's receipts and cut-outs).
fn in_flight() -> &'static std::sync::Mutex<std::collections::HashSet<String>> {
    static S: OnceLock<std::sync::Mutex<std::collections::HashSet<String>>> = OnceLock::new();
    S.get_or_init(Default::default)
}

fn spawn(st: AppState, id: String) {
    if !in_flight().lock().map(|mut s| s.insert(id.clone())).unwrap_or(false) { return; }
    tokio::spawn(async move {
        struct Done(String);
        impl Drop for Done { fn drop(&mut self) { if let Ok(mut s) = in_flight().lock() { s.remove(&self.0); } } }
        let _done = Done(id.clone());
        let _permit = slots().acquire().await;
        let _ = sqlx::query("UPDATE ocr_documents SET status = 'Processing' WHERE id = ?").bind(&id).execute(&st.db).await;
        let result = process(&st, &id).await;
        let (status, error) = match &result {
            Ok(_) => ("Done", None),
            Err(e) => { tracing::warn!("OCR {id} failed: {e}"); ("Failed", Some(e.clone())) }
        };
        let _ = sqlx::query("UPDATE ocr_documents SET status = ?, error = ?, processed_at = ? WHERE id = ?")
            .bind(status).bind(error).bind(now()).bind(&id).execute(&st.db).await;
    });
}

async fn run(exe: &FsPath, args: &[&str], secs: u64) -> Result<Vec<u8>, String> {
    let fut = tokio::process::Command::new(exe).args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true).output();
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
    let tools = st.cfg.ocr.clone().ok_or("Tesseract is not installed.")?;
    let row: Option<(String, String, String, String)> = sqlx::query_as("SELECT tenant_id, user_id, file_key, mime FROM ocr_documents WHERE id = ?")
        .bind(id).fetch_optional(&st.db).await.map_err(|e| e.to_string())?;
    let (tenant, user, key, mime) = row.ok_or("Document was deleted.")?;
    let src = st.cfg.data_dir.join(&key);
    if !src.exists() { return Err("The uploaded file is missing.".into()); }
    let work = st.cfg.data_dir.join("ocr-work").join(id);
    let _ = tokio::fs::remove_dir_all(&work).await;
    tokio::fs::create_dir_all(&work).await.map_err(|e| e.to_string())?;
    let result = read_document(&tools, &src, &mime, &work).await;
    // Keep the cut-out receipts and page previews next to the upload: ocr/<tenant>/<doc>/.
    let keep_dir = format!("ocr/{tenant}/{id}");
    let _ = tokio::fs::remove_dir_all(st.cfg.data_dir.join(&keep_dir)).await;
    let mut crop_keys: Vec<Option<String>> = vec![];
    if let Ok((pages, list)) = &result {
        let _ = tokio::fs::create_dir_all(st.cfg.data_dir.join(&keep_dir)).await;
        for (i, r) in list.iter().enumerate() {
            let key = format!("{keep_dir}/r{}.png", i + 1);
            let ok = match &r.crop { Some(c) => tokio::fs::copy(c, st.cfg.data_dir.join(&key)).await.is_ok(), None => false };
            crop_keys.push(ok.then_some(key));
        }
        for n in 1..=*pages {
            let _ = tokio::fs::copy(work.join(format!("view-{n}.jpg")), st.cfg.data_dir.join(format!("{keep_dir}/p{n}.jpg"))).await;
        }
    }
    if std::env::var("OCR_KEEP_WORK").is_err() { let _ = tokio::fs::remove_dir_all(&work).await; }
    let (pages, list) = result?;

    let mut tx = st.db.begin().await.map_err(|e| e.to_string())?;
    sqlx::query("DELETE FROM ocr_receipts WHERE document_id = ?").bind(id).execute(&mut *tx).await.map_err(|e| e.to_string())?;
    for (i, r) in list.iter().enumerate() {
        sqlx::query("INSERT INTO ocr_receipts (id, document_id, tenant_id, user_id, seq, page, shop_name, receipt_date, receipt_time, currency, total, amount_tendered,
                     change_given, change_calculated, payment_method, receipt_number, confidence, notes, items, raw_text, crop_key, region, status, created_at, updated_at)
                     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'Extracted',?,?)")
            .bind(new_id()).bind(id).bind(&tenant).bind(&user).bind((i + 1) as i64).bind(r.page as i64)
            .bind(&r.shop).bind(&r.date).bind(&r.time).bind(&r.currency)
            .bind(r.total.map(to_cents)).bind(r.tendered.map(to_cents)).bind(r.change.map(to_cents)).bind(r.change_calculated as i64)
            .bind(&r.payment).bind(&r.number).bind(&r.confidence).bind(r.notes.join(" "))
            .bind(Value::Array(r.items.iter().map(|(d, a)| json!({"description": d, "amount": a})).collect()).to_string())
            .bind(&r.raw).bind(crop_keys.get(i).cloned().flatten()).bind(r.region_frac.map(|f| json!(f).to_string()))
            .bind(now()).bind(now())
            .execute(&mut *tx).await.map_err(|e| e.to_string())?;
    }
    sqlx::query("UPDATE ocr_documents SET pages = ?, receipt_count = ?, model = ? WHERE id = ?")
        .bind(pages as i64).bind(list.len() as i64).bind(&tools.version).bind(id)
        .execute(&mut *tx).await.map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;
    if list.is_empty() { return Err("No receipts were found in this file. Try a sharper, well-lit photo taken straight on.".into()); }
    Ok(())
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
    let mut pages: Vec<Vec<Line>> = vec![];
    let mut read_paths: Vec<(PathBuf, bool)> = vec![]; // (image that was read, turned before reading)
    for (i, img) in images.iter().enumerate() {
        let prepared = prepare_image(tools, img, &work.join(format!("prep-{i}.png"))).await;
        let (path, rotated) = match &prepared { Some((p, rot)) => (p.as_path(), *rot != 0), None => (img.as_path(), false) };
        read_paths.push((path.to_path_buf(), rotated));
        // Different layouts read best in different modes: 6 (one block) suits till slips,
        // 4 (columns) and 11 (sparse) catch large headings and totals on invoices. Read all
        // three and keep every word any of them saw (the most confident copy of duplicates).
        let mut passes: Vec<Vec<Line>> = vec![];
        for psm in ["6", "4", "11"] {
            if let Ok(tsv) = run(&tools.tesseract, &[&path.to_string_lossy(), "stdout", "-l", "eng", "--psm", psm, "tsv"], 180).await {
                passes.push(parse_tsv(&String::from_utf8_lossy(&tsv)));
            }
        }
        if passes.is_empty() { return Err("Tesseract could not read this file.".into()); }
        pages.push(merge_passes(passes));
    }
    let mut receipts = receipts_from_pages(&pages);
    // Cut each receipt out of the page it was read from (shown to Finance as the processed
    // receipt), and keep small previews of PDF pages (the uploaded file, page by page).
    let pdf = mime == "application/pdf";
    let jobs: Vec<(usize, PathBuf, bool, Option<(i32, i32, i32, i32)>)> = receipts.iter().enumerate()
        .filter_map(|(i, r)| read_paths.get(r.page.saturating_sub(1)).map(|(p, rot)| (i, p.clone(), *rot, r.region))).collect();
    let page_imgs: Vec<PathBuf> = if pdf { images.clone() } else { vec![] };
    let work2 = work.to_path_buf();
    let cut = tokio::task::spawn_blocking(move || {
        let mut out: Vec<(usize, Option<PathBuf>, Option<[f32; 4]>)> = vec![];
        let mut cache: Option<(PathBuf, image::DynamicImage)> = None;
        for (i, path, rotated, region) in jobs {
            let Some((x0, y0, x1, y1)) = region else { out.push((i, None, None)); continue };
            if cache.as_ref().map(|(p, _)| p != &path).unwrap_or(true) {
                match image::open(&path) { Ok(img) => cache = Some((path.clone(), img)), Err(_) => { out.push((i, None, None)); continue } }
            }
            let img = &cache.as_ref().unwrap().1;
            let (w, h) = (img.width() as i32, img.height() as i32);
            let pad = (w.max(h) / 80).max(8);
            let (cx0, cy0) = ((x0 - pad).max(0), (y0 - pad).max(0));
            let (cx1, cy1) = ((x1 + pad).min(w), (y1 + pad).min(h));
            if cx1 <= cx0 || cy1 <= cy0 { out.push((i, None, None)); continue; }
            let mut c = img.crop_imm(cx0 as u32, cy0 as u32, (cx1 - cx0) as u32, (cy1 - cy0) as u32);
            if c.width() > 1400 { c = c.resize(1400, u32::MAX, image::imageops::FilterType::Triangle); }
            let file = work2.join(format!("crop-{i}.png"));
            let saved = c.save(&file).ok().map(|_| file);
            let frac = (!rotated).then(|| [cx0 as f32 / w as f32, cy0 as f32 / h as f32, cx1 as f32 / w as f32, cy1 as f32 / h as f32]);
            out.push((i, saved, frac));
        }
        for (n, p) in page_imgs.iter().enumerate() {
            if let Ok(img) = image::open(p) {
                let img = if img.width().max(img.height()) > 1800 { img.resize(1800, 1800, image::imageops::FilterType::Triangle) } else { img };
                let _ = img.to_luma8().save_with_format(work2.join(format!("view-{}.jpg", n + 1)), image::ImageFormat::Jpeg);
            }
        }
        out
    }).await.unwrap_or_default();
    for (i, crop, frac) in cut { receipts[i].crop = crop; receipts[i].region_frac = frac; }
    if std::env::var("OCR_KEEP_WORK").is_ok() {
        let dump: Vec<String> = receipts.iter().map(|r| r.raw.clone()).collect();
        let _ = tokio::fs::write(work.join("receipts.txt"), dump.join("

========

")).await;
    }
    Ok((images.len(), receipts))
}

/// Straightens and enlarges an image before reading: rotates using Tesseract's orientation
/// check (photos taken sideways or upside down) and scales up small images, which Tesseract
/// reads poorly below ~1600 px. Returns None to read the original unchanged.
async fn prepare_image(tools: &OcrTools, src: &FsPath, out: &FsPath) -> Option<(PathBuf, u32)> {
    let osd = run(&tools.tesseract, &[&src.to_string_lossy(), "stdout", "--psm", "0"], 60).await.ok().map(|b| String::from_utf8_lossy(&b).to_string()).unwrap_or_default();
    let field = |name: &str| osd.lines().find_map(|l| l.strip_prefix(name).map(|v| v.trim().to_string()));
    let rotate: u32 = field("Rotate:").and_then(|v| v.parse().ok()).unwrap_or(0);
    let conf: f32 = field("Orientation confidence:").and_then(|v| v.parse().ok()).unwrap_or(0.0);
    let rotate = if conf >= 2.0 { rotate } else { 0 };
    let (src, out) = (src.to_path_buf(), out.to_path_buf());
    tokio::task::spawn_blocking(move || {
        let img = image::open(&src).ok()?;
        let mut img = match rotate { 90 => img.rotate90(), 180 => img.rotate180(), 270 => img.rotate270(), _ => img };
        let long = img.width().max(img.height());
        let enlarge = long < 1600;
        if enlarge {
            let k = (2000.0 / long as f32).min(3.0);
            img = img.resize((img.width() as f32 * k) as u32, (img.height() as f32 * k) as u32, image::imageops::FilterType::CatmullRom);
        }
        if rotate == 0 && !enlarge { return None; }
        img.grayscale().save(&out).ok()?;
        Some((out, rotate))
    }).await.ok().flatten()
}

/// Combines several reading passes of the same page. The first pass is the main reading;
/// later passes only add words where nothing has been read yet (a large heading or total the
/// first pass missed). Words are never swapped between passes: passes split words differently
/// ("2026-03-04" vs "20" + "26-03-04"), and mixing pieces corrupts them.
pub fn merge_passes(passes: Vec<Vec<Line>>) -> Vec<Line> {
    let mut it = passes.into_iter();
    let mut kept: Vec<Line> = it.next().unwrap_or_default();
    let area = |a: &Line| ((a.x1 - a.x0).max(1) * (a.y1 - a.y0).max(1)) as f32;
    for pass in it {
        let add: Vec<Line> = pass.into_iter().filter(|w| !kept.iter().any(|k| {
            let ix = (k.x1.min(w.x1) - k.x0.max(w.x0)).max(0) as f32;
            let iy = (k.y1.min(w.y1) - k.y0.max(w.y0)).max(0) as f32;
            ix * iy > 0.15 * area(k).min(area(w))
        })).collect();
        kept.extend(add);
    }
    kept
}

// ------------------------------------------------------------------ layout: words → lines → receipts

#[derive(Clone, Debug)]
pub struct Line {
    pub text: String,
    pub x0: i32,
    pub y0: i32,
    pub x1: i32,
    pub y1: i32,
    pub conf: f32,
}

/// Tesseract TSV (level page block par line word left top width height conf text) → words.
/// Tesseract's own line grouping is not used: on till slips it often puts the right-aligned
/// price column in a different block from the item names, so we rebuild lines ourselves.
pub fn parse_tsv(tsv: &str) -> Vec<Line> {
    tsv.lines().skip(1).filter_map(|row| {
        let c: Vec<&str> = row.split('\t').collect();
        if c.len() < 12 || c[0] != "5" { return None; }
        let text = c[11].trim();
        let conf: f32 = c[10].parse().unwrap_or(-1.0);
        if text.is_empty() || conf < 0.0 || !text.chars().any(|c| c.is_alphanumeric()) { return None; }
        // Dashed separator lines come back as low-confidence junk ("nano", "eee"); numbers are kept
        // even when Tesseract is unsure about them, because the rules can still parse them.
        if conf < 35.0 && !text.chars().any(|c| c.is_ascii_digit()) { return None; }
        let n = |i: usize| c[i].parse::<i32>().unwrap_or(0);
        Some(Line { text: text.to_string(), x0: n(6), y0: n(7), x1: n(6) + n(8), y1: n(7) + n(9), conf })
    }).collect()
}

fn overlap(a: (i32, i32), b: (i32, i32)) -> i32 { (a.1.min(b.1) - a.0.max(b.0)).max(0) }

fn median_height(words: &[Line]) -> i32 {
    let mut h: Vec<i32> = words.iter().map(|w| w.y1 - w.y0).filter(|h| *h > 2).collect();
    if h.is_empty() { return 12; }
    h.sort();
    h[h.len() / 2].max(6)
}

/// Widest empty band along one axis: (gap size, split position).
fn widest_gap(words: &[Line], span: impl Fn(&Line) -> (i32, i32)) -> Option<(i32, i32)> {
    let mut iv: Vec<(i32, i32)> = words.iter().map(&span).collect();
    iv.sort();
    let mut best: Option<(i32, i32)> = None;
    let mut end = iv[0].1;
    for (s, e) in iv.into_iter().skip(1) {
        if s > end && best.map(|b| s - end > b.0).unwrap_or(true) { best = Some((s - end, end + (s - end) / 2)); }
        end = end.max(e);
    }
    best
}

/// Recursive XY-cut: split at whichever empty band (horizontal or vertical) is widest
/// relative to the text size, until no band is wide enough to separate two receipts.
fn xy_cut(words: Vec<Line>, h: i32, out: &mut Vec<Vec<Line>>) {
    if words.len() < 2 { if !words.is_empty() { out.push(words); } return; }
    let y = widest_gap(&words, |w| (w.y0, w.y1)).map(|(g, p)| (g as f32 / (h as f32 * 3.0), p, true));
    let x = widest_gap(&words, |w| (w.x0, w.x1)).map(|(g, p)| (g as f32 / (h as f32 * 4.0), p, false));
    let best = [y, x].into_iter().flatten().filter(|c| c.0 >= 1.0).max_by(|a, b| a.0.total_cmp(&b.0));
    match best {
        Some((_, pos, horizontal)) => {
            let (a, b): (Vec<Line>, Vec<Line>) = words.into_iter().partition(|w| if horizontal { w.y0 < pos } else { w.x0 < pos });
            xy_cut(a, h, out);
            xy_cut(b, h, out);
        }
        None => out.push(words),
    }
}

/// Mostly numbers (a price column that a gutter split away from its item names)?
fn numeric_only(words: &[Line]) -> bool {
    let num = words.iter().filter(|w| !w.text.chars().any(|c| c.is_alphabetic() && !matches!(c, 'O' | 'o' | 'l' | 'I' | 'S'))).count();
    num * 10 >= words.len() * 7
}

fn bbox(words: &[Line]) -> (i32, i32, i32, i32) {
    (words.iter().map(|w| w.x0).min().unwrap_or(0), words.iter().map(|w| w.y0).min().unwrap_or(0),
     words.iter().map(|w| w.x1).max().unwrap_or(0), words.iter().map(|w| w.y1).max().unwrap_or(0))
}

/// Words of one receipt → text lines, by vertical position (left to right within a line).
fn rows(mut words: Vec<Line>, h: i32) -> Vec<Line> {
    words.sort_by_key(|w| (w.y0 + w.y1) / 2);
    let mut out: Vec<Vec<Line>> = vec![];
    for w in words {
        let yc = (w.y0 + w.y1) / 2;
        match out.last_mut() {
            Some(r) if (yc - r.iter().map(|x| (x.y0 + x.y1) / 2).sum::<i32>() / r.len() as i32).abs() <= h / 2 => r.push(w),
            _ => out.push(vec![w]),
        }
    }
    out.into_iter().map(|mut r| {
        r.sort_by_key(|w| w.x0);
        let mut text = String::new();
        for (i, w) in r.iter().enumerate() {
            if i > 0 { text.push_str(if w.x0 - r[i - 1].x1 > h * 2 { "  " } else { " " }); }
            text.push_str(&w.text);
        }
        let (x0, y0, x1, y1) = bbox(&r);
        Line { text, x0, y0, x1, y1, conf: r.iter().map(|w| w.conf).sum::<f32>() / r.len() as f32 }
    }).collect()
}

/// Splits one page's words into receipts (each a group of words), in reading order.
pub fn segment_page(words: &[Line]) -> Vec<Vec<Line>> {
    if words.is_empty() { return vec![]; }
    let h = median_height(words);
    let mut leaves: Vec<Vec<Line>> = vec![];
    xy_cut(words.to_vec(), h, &mut leaves);
    // Glue split-off price columns back onto the receipt to their left.
    let (nums, mut blocks): (Vec<Vec<Line>>, Vec<Vec<Line>>) = leaves.into_iter().partition(|l| numeric_only(l) && l.len() >= 2);
    for col in nums {
        let (cx0, cy0, _, cy1) = bbox(&col);
        let target = blocks.iter_mut()
            .filter(|b| { let (_, by0, bx1, by1) = bbox(b); bx1 <= cx0 + h && overlap((by0, by1), (cy0, cy1)) > 0 })
            .min_by_key(|b| cx0 - bbox(b).2);
        match target { Some(t) => t.extend(col), None => blocks.push(col) }
    }
    // Small pieces (a label or value on its own: "RECEIPT TOTAL" far from "$154.06") join the
    // nearest piece on the same text row. What is still small, with no price, is a speck or
    // stray mark (a signature, a logo) and is dropped.
    let big = |b: &Vec<Line>| { let r = rows(b.clone(), h); r.len() >= 2 && r.iter().map(|l| l.text.len()).sum::<usize>() >= 12 };
    let n = blocks.len();
    let mut parent: Vec<usize> = (0..n).collect();
    fn root(p: &mut Vec<usize>, i: usize) -> usize { let mut i = i; while p[i] != i { p[i] = p[p[i]]; i = p[i]; } i }
    for i in 0..n {
        if big(&blocks[i]) { continue; }
        let (ax0, ay0, ax1, ay1) = bbox(&blocks[i]);
        let near = (0..n).filter(|&j| j != i)
            .filter(|&j| { let (_, by0, _, by1) = bbox(&blocks[j]); overlap((ay0, ay1), (by0, by1)) > 0 })
            .min_by_key(|&j| { let (bx0, _, bx1, _) = bbox(&blocks[j]); (bx0 - ax1).max(ax0 - bx1).max(0) });
        if let Some(j) = near { let (ri, rj) = (root(&mut parent, i), root(&mut parent, j)); parent[ri] = rj; }
    }
    let mut groups: Vec<Vec<Line>> = vec![vec![]; n];
    for (i, b) in blocks.into_iter().enumerate() { let r = root(&mut parent, i); groups[r].extend(b); }
    let mut blocks: Vec<Vec<Line>> = groups.into_iter().filter(|g| !g.is_empty())
        .filter(|g| big(g) || rows(g.clone(), h).iter().any(|l| !amounts(&l.text).is_empty())).collect();
    // Reading order: rows of receipts top to bottom, then left to right.
    blocks.sort_by_key(|b| { let (x0, y0, _, _) = bbox(b); (y0 / (h * 12), x0) });
    blocks
}

/// Whole document: segment each page, then join pieces of one receipt that were split apart —
/// an invoice's header, address columns and item table, or a slip that runs onto the next
/// page. A piece without a total followed by a piece without a date belong together.
/// Lines are rebuilt after joining, so labels and values in different pieces line up again.
pub fn receipts_from_pages(pages: &[Vec<Line>]) -> Vec<Receipt> {
    let h = median_height(&pages.iter().flatten().cloned().collect::<Vec<_>>());
    let mut blocks: Vec<(usize, Vec<Line>)> = vec![];
    for (p, words) in pages.iter().enumerate() {
        for b in segment_page(words) { blocks.push((p + 1, b)); }
    }
    let mut merged: Vec<(usize, usize, Vec<Line>, (i32, i32, i32, i32))> = vec![]; // (first page, last page, words, region on first page)
    for (page, mut b) in blocks {
        if let Some((first_page, last_page, last, region)) = merged.last_mut() {
            let prev = extract(&rows(last.clone(), h), 0);
            let next = extract(&rows(b.clone(), h), 0);
            let same_page = *last_page == page;
            // A header on its own (name and address: no date, no prices) leads into what follows it.
            let header_only = same_page && prev.date.is_none() && prev.total.is_none() && prev.items.is_empty();
            let continues = !prev.total_found && next.date.is_none() && (next.total_found || prev.date.is_some()) && (same_page || next.shop.is_none());
            // A loose fragment (subtotal and tax, a few lines of the table) belongs to the receipt before it.
            let fragment = same_page && next.date.is_none() && next.shop.is_none() && !next.total_found;
            if header_only || continues || fragment {
                if !same_page {
                    // Continue below the previous page's words so rebuilt lines don't interleave.
                    let shift = bbox(last).3 + h * 4 - bbox(&b).1;
                    for w in &mut b { w.y0 += shift; w.y1 += shift; }
                }
                if *first_page == page {
                    let (x0, y0, x1, y1) = bbox(&b);
                    *region = (region.0.min(x0), region.1.min(y0), region.2.max(x1), region.3.max(y1));
                }
                last.extend(b);
                *last_page = page;
                continue;
            }
        }
        let region = bbox(&b);
        merged.push((page, page, b, region));
    }
    merged.into_iter().map(|(p, _, b, region)| { let mut r = extract(&rows(b, h), p); r.region = Some(region); r }).filter(|r| r.total.is_some() || r.date.is_some() || r.items.len() >= 2).collect()
}

// ------------------------------------------------------------------ field extraction

#[derive(Debug, Default, Clone)]
pub struct Receipt {
    pub page: usize,
    pub shop: Option<String>,
    pub date: Option<String>,
    pub time: Option<String>,
    pub currency: Option<String>,
    pub total: Option<f64>,
    pub tendered: Option<f64>,
    pub change: Option<f64>,
    pub change_calculated: bool,
    /// A TOTAL-type line was found (not the largest-amount fallback).
    pub total_found: bool,
    pub payment: Option<String>,
    pub number: Option<String>,
    /// VAT / tax amount, if printed on its own line.
    pub tax: Option<f64>,
    pub items: Vec<(String, Option<f64>)>,
    pub confidence: String,
    pub notes: Vec<String>,
    pub raw: String,
    /// Where the receipt sits on its (first) page, in pixels of the image that was read.
    pub region: Option<(i32, i32, i32, i32)>,
    /// The receipt cut out of the page as read (set by read_document).
    pub crop: Option<PathBuf>,
    /// Region as fractions of the page, for highlighting it on the uploaded file
    /// (None when the page had to be turned before reading).
    pub region_frac: Option<[f32; 4]>,
}

fn re(p: &str) -> Regex { Regex::new(p).unwrap() }
macro_rules! rx { ($name:ident, $p:expr) => { fn $name() -> &'static Regex { static R: OnceLock<Regex> = OnceLock::new(); R.get_or_init(|| re($p)) } } }
rx!(money_re, r"(?:^|[^\d.,])(\d{1,3}(?:,\d{3})+\.\d{2}|\d+[.,]\d{2})(?:[^\d]|$)");
rx!(date_dmy, r"\b(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{4}|\d{2})\b");
rx!(date_ymd, r"\b(20\d{2})[/\-.](\d{1,2})[/\-.](\d{1,2})\b");
rx!(date_dmony, r"(?i)\b(\d{1,2})[\s\-./]*(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*[\s\-./,]*(\d{4}|\d{2})\b");
rx!(date_mondy, r"(?i)\b(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*\.?\s+(\d{1,2}),?\s+(\d{4})\b");
rx!(time_re, r"(?i)\b([01]?\d|2[0-3])\s*:\s*([0-5]\d)(?:\s*:\s*[0-5]\d)?\s*(AM|PM)?");
rx!(time_ampm, r"(?i)\b(1[0-2]|0?\d)[.:]([0-5]\d)\s*(AM|PM)\b");
rx!(number_re, r"(?i)\b(?:RECEIPT|RCPT|INVOICE|INV|TRANSACTION|TRANS|TXN|BILL|SLIP|DOC(?:UMENT)?|REF)\s*(?:NO\.?|NUMBER|NUM|#)?\s*[:#.]?\s*([A-Z0-9][A-Z0-9\-/]{2,})");
rx!(word_cash, r"\bCASH\b");
rx!(word_change, r"\b(CHANGE|CHG)\b");
rx!(subtotal_re, r"\bSUB[\s\-]?TOTAL\b");
rx!(punct_run, r"(\d)\s*[.,;:]{2,}\s*(\d)");
rx!(percent_re, r"\d+(?:[.,]\d+)?\s*%");

const MONTHS: [&str; 12] = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/// Common Zimbabwean merchants, matched on letters only so OCR spacing doesn't matter.
const MERCHANTS: &[&str] = &[
    "OK Zimbabwe", "OK Mart", "Bon Marche", "TM Pick n Pay", "Pick n Pay", "Spar", "Choppies", "Food Lover's Market", "Gain Cash & Carry",
    "N Richards", "Mahomed Mahomed", "Zuva Petroleum", "TotalEnergies", "Puma Energy", "Engen", "Redan", "Sakunda", "Trek Petroleum",
    "Chicken Inn", "Pizza Inn", "Bakers Inn", "Creamy Inn", "Chicken Slice", "Nando's", "KFC", "Steers", "Debonairs", "Simbisa", "Edgars", "Jet",
    "Truworths", "Clicks", "Greenwood Pharmacy", "Econet", "NetOne", "Telecel", "Liquor Hub", "Halsted Builders Express", "Electrosales",
    "Pelhams", "Barbours", "Meikles", "Rainbow Towers", "Vaya",
];

fn letters(s: &str) -> String { s.chars().filter(|c| c.is_ascii_alphabetic()).map(|c| c.to_ascii_uppercase()).collect() }

/// Fixes common OCR slips inside numbers (O→0, l/I→1, S→5) without touching words.
fn fix_digits(s: &str) -> String {
    let ch: Vec<char> = s.chars().collect();
    let digitish = |c: char| c.is_ascii_digit() || matches!(c, '.' | ',');
    (0..ch.len()).map(|i| {
        let c = ch[i];
        let near = (i > 0 && digitish(ch[i - 1])) || (i + 1 < ch.len() && digitish(ch[i + 1]));
        match c { 'O' | 'o' if near => '0', 'l' | 'I' | '|' if near => '1', 'S' if near => '5', _ => c }
    }).collect()
}

pub fn amounts(s: &str) -> Vec<f64> {
    // "13;.:60" / "5..20" → "13.60" / "5.20"
    let s = punct_run().replace_all(&fix_digits(s), "$1.$2").to_string();
    // The regex consumes the separator on each side, so scan with an offset to allow adjacent amounts.
    let mut out = vec![];
    let mut start = 0;
    while let Some(c) = money_re().captures(&s[start..]) {
        let m = c.get(1).unwrap();
        let raw = m.as_str();
        let v = if raw.contains(',') && raw.contains('.') { raw.replace(',', "") } else { raw.replace(',', ".") };
        if let Ok(x) = v.parse::<f64>() { out.push(x); }
        start += m.end();
        if start >= s.len() { break; }
    }
    out
}

fn year4(y: &str) -> i32 { let n: i32 = y.parse().unwrap_or(0); if y.len() == 2 { 2000 + n } else { n } }

fn valid_date(y: i32, m: u32, d: u32) -> Option<String> {
    let this_year = chrono::Utc::now().format("%Y").to_string().parse::<i32>().unwrap_or(2100);
    if !(2000..=this_year + 1).contains(&y) { return None; }
    chrono::NaiveDate::from_ymd_opt(y, m, d).map(|d| d.format("%Y-%m-%d").to_string())
}

/// Dates in Zimbabwe are day-first (03/04/2026 = 3 April), unless that's impossible.
pub fn find_date(s: &str) -> Option<String> {
    let s = fix_digits(s);
    if let Some(c) = date_ymd().captures(&s) {
        if let Some(d) = valid_date(year4(&c[1]), c[2].parse().ok()?, c[3].parse().ok()?) { return Some(d); }
    }
    if let Some(c) = date_dmony().captures(&s) {
        let m = MONTHS.iter().position(|x| c[2].to_uppercase().starts_with(x))? as u32 + 1;
        if let Some(d) = valid_date(year4(&c[3]), m, c[1].parse().ok()?) { return Some(d); }
    }
    if let Some(c) = date_mondy().captures(&s) {
        let m = MONTHS.iter().position(|x| c[1].to_uppercase().starts_with(x))? as u32 + 1;
        if let Some(d) = valid_date(year4(&c[3]), m, c[2].parse().ok()?) { return Some(d); }
    }
    for c in date_dmy().captures_iter(&s) {
        let (a, b, y): (u32, u32, i32) = (c[1].parse().ok()?, c[2].parse().ok()?, year4(&c[3]));
        if let Some(d) = valid_date(y, b, a).or_else(|| valid_date(y, a, b)) { return Some(d); }
    }
    None
}

pub fn find_time(s: &str) -> Option<String> {
    let s = fix_digits(s);
    let to24 = |h: u32, m: u32, ap: Option<&str>| {
        let h = match ap.map(|x| x.to_uppercase()) { Some(x) if x == "PM" && h < 12 => h + 12, Some(x) if x == "AM" && h == 12 => 0, _ => h };
        (h < 24 && m < 60).then(|| format!("{h:02}:{m:02}"))
    };
    if let Some(c) = time_ampm().captures(&s) { return to24(c[1].parse().ok()?, c[2].parse().ok()?, Some(&c[3])); }
    time_re().captures(&s).and_then(|c| to24(c[1].parse().ok()?, c[2].parse().ok()?, c.get(3).map(|m| m.as_str())))
}

fn is_noise_header(u: &str) -> bool {
    const BAD: &[&str] = &["TEL", "PHONE", "CELL", "FAX", "VAT", "TIN", "BP NO", "BPN", "ADDRESS", "STREET", " ST ", "AVENUE", " AVE", "ROAD", " RD", "WWW", "@", ".COM",
        "RECEIPT", "INVOICE", "TAX", "DATE", "TIME", "WELCOME", "CASHIER", "TILL", "OPERATOR", "P.O", "PO BOX", "P O BOX", "COPY", "REPRINT", "HARARE", "BULAWAYO", "ZIMBABWE",
        // invoice-style labels
        "BILL TO", "BILLTO", "SHIP TO", "SHIPTO", "SOLD TO", "DELIVER TO", "CUSTOMER", "LOGO", " DUE", "QTY", "DESCRIPTION", "UNIT PRICE", "AMOUNT", "TERMS", "PAYMENT"];
    let padded = format!(" {u} ");
    BAD.iter().any(|b| padded.contains(b))
}

fn tidy_name(s: &str) -> String {
    let t = s.trim_matches(|c: char| !c.is_alphanumeric() && c != '\'' && c != '&').trim();
    // ALL CAPS → Title Case for display; keep short all-caps words (OK, TM, KFC) as they are.
    if t.chars().filter(|c| c.is_alphabetic()).all(|c| c.is_uppercase()) {
        t.split_whitespace().map(|w| if w.len() <= 3 { w.to_string() } else { let mut c = w.chars(); c.next().map(|f| f.to_string() + &c.as_str().to_lowercase()).unwrap_or_default() }).collect::<Vec<_>>().join(" ")
    } else { t.to_string() }
}

/// Words that mark a business name ("East Repair Inc.", "Mbare Hardware", "Pvt Ltd").
const COMPANY_WORDS: &[&str] = &["INC", "LTD", "LIMITED", "PVT", "PL", "LLC", "PLC", "CO", "COMPANY", "CORP", "ENTERPRISES", "STORES", "STORE", "SUPERMARKET",
    "PHARMACY", "HOTEL", "LODGE", "RESTAURANT", "MOTORS", "HARDWARE", "TRADING", "HOLDINGS", "SERVICES", "GARAGE", "WHOLESALERS", "BUTCHERY", "BAKERY", "INVESTMENTS"];

fn find_shop(lines: &[&str]) -> Option<String> {
    for l in lines.iter().take(8) {
        let lt = letters(l);
        if let Some(m) = MERCHANTS.iter().find(|m| { let ml = letters(m); ml.len() >= 4 && lt.contains(&ml) }) { return Some(m.to_string()); }
    }
    // A labelled name: "Shop: Spar Avondale", "Merchant: N Richards". A bare "Shop:" is a blank form field.
    for l in lines.iter().take(10) {
        let t = l.trim();
        let u = t.to_uppercase();
        for label in ["SHOP", "STORE", "MERCHANT", "SELLER", "VENDOR", "SUPPLIER", "COMPANY"] {
            if let Some(rest) = u.strip_prefix(label).and_then(|r| r.trim_start().strip_prefix(':')) {
                let v = t[t.len() - rest.len()..].trim();
                if v.chars().filter(|c| c.is_alphabetic()).count() >= 2 { return Some(tidy_name(v)); }
            }
        }
    }
    // Columns on one line (seller name  ·  "LOGO", or seller  ·  "Bill To") are separate candidates.
    let head: Vec<&str> = lines.iter().take(8).filter(|l| amounts(l).is_empty()).flat_map(|l| l.split("  ")).map(str::trim).filter(|x| !x.is_empty()).collect();
    let plausible = |l: &&str| {
        let u = l.to_uppercase();
        let alpha = l.chars().filter(|c| c.is_alphabetic()).count();
        alpha >= 3 && !l.trim_end().ends_with(':') && !is_noise_header(&u) && amounts(l).is_empty() && find_date(l).is_none()
    };
    if let Some(l) = head.iter().copied().filter(plausible).find(|l| l.split(|c: char| !c.is_alphanumeric()).any(|w| COMPANY_WORDS.contains(&w.to_uppercase().as_str()))) {
        return Some(tidy_name(l));
    }
    head.iter().take(6).find(|l| {
        let u = l.to_uppercase();
        let alpha = l.chars().filter(|c| c.is_alphabetic()).count();
        let total = l.chars().filter(|c| !c.is_whitespace()).count().max(1);
        alpha >= 3 && alpha * 10 >= total * 6 && !l.trim_end().ends_with(':') && !is_noise_header(&u) && amounts(l).is_empty() && find_date(l).is_none()
    }).map(|l| tidy_name(l))
}

fn find_currency(text: &str) -> Option<String> {
    let u = text.to_uppercase();
    if u.contains("ZWG") || u.contains("ZIG") { return Some("ZWG".into()); }
    if u.contains("ZWL") || u.contains("RTGS") { return Some("ZWL".into()); }
    if u.contains("ZAR") || u.contains("RAND") { return Some("ZAR".into()); }
    if u.contains("EUR") || u.contains('€') { return Some("EUR".into()); }
    if u.contains("GBP") || u.contains('£') { return Some("GBP".into()); }
    if u.contains("USD") || u.contains("US$") || u.contains('$') { return Some("USD".into()); }
    None
}

fn find_payment(u: &str) -> Option<String> {
    let map: &[(&str, &str)] = &[("ECOCASH", "EcoCash"), ("ONEMONEY", "OneMoney"), ("ONE MONEY", "OneMoney"), ("INNBUCKS", "InnBucks"), ("ZIPIT", "ZIPIT"),
        ("MASTERCARD", "Card"), ("VISA", "Card"), ("SWIPE", "Card"), ("CARD", "Card"), ("POS", "Card"), ("TRANSFER", "Bank transfer")];
    if let Some((_, v)) = map.iter().find(|(k, _)| u.contains(k)) { return Some(v.to_string()); }
    word_cash().is_match(u).then(|| "Cash".into())
}

/// Picks the value on a keyword line: the last amount on it, or the first on the next line.
fn value_at(lines: &[&str], i: usize) -> Option<f64> {
    amounts(lines[i]).last().copied().or_else(|| lines.get(i + 1).and_then(|n| amounts(n).first().copied()))
}

/// Description of an item line: the columns before the first price, without a quantity
/// column in front. "2 Pc Meal  6.50" → "2 Pc Meal"; "1  Brake cables  100.00  100.00" → "Brake cables".
fn item_description(l: &str) -> String {
    let cols: Vec<&str> = l.split("  ").map(str::trim).filter(|c| !c.is_empty()).collect();
    let desc = if cols.len() > 1 {
        let first_price = cols.iter().position(|c| !amounts(c).is_empty()).unwrap_or(cols.len());
        let mut d: Vec<&str> = cols[..first_price].to_vec();
        if d.len() > 1 && d[0].chars().all(|c| c.is_ascii_digit() || matches!(c, 'x' | 'X' | '.' | ',')) { d.remove(0); }
        d.join(" ")
    } else {
        l.rfind(' ').map(|i| l[..i].to_string()).unwrap_or_default()
    };
    desc.trim_matches(|c: char| !c.is_alphanumeric()).trim().to_string()
}

/// The receipt's own date: a date labelled DATE (not a due / expiry date), else the first
/// date that isn't on a due-date line, else any date.
fn find_receipt_date(lines: &[&str]) -> Option<String> {
    let other = |u: &str| u.contains("DUE") || u.contains("EXPIR") || u.contains("VALID") || u.contains("BIRTH");
    for l in lines {
        let cols: Vec<&str> = l.split("  ").map(str::trim).filter(|c| !c.is_empty()).collect();
        for (i, c) in cols.iter().enumerate() {
            let u = c.to_uppercase();
            if u.contains("DATE") && !other(&u) {
                if let Some(d) = find_date(c).or_else(|| cols.get(i + 1).and_then(|n| find_date(n))) { return Some(d); }
            }
        }
    }
    lines.iter().filter(|l| !other(&l.to_uppercase())).find_map(|l| find_date(l)).or_else(|| lines.iter().find_map(|l| find_date(l)))
}

pub fn extract(block: &[Line], page: usize) -> Receipt {
    let lines: Vec<&str> = block.iter().map(|l| l.text.as_str()).collect();
    let upper: Vec<String> = lines.iter().map(|l| fix_digits(&l.to_uppercase())).collect();
    let text = lines.join("\n");
    let mut r = Receipt { page, raw: text.clone(), ..Default::default() };

    r.shop = find_shop(&lines);
    r.date = find_receipt_date(&lines);
    r.time = lines.iter().find_map(|l| find_time(l));
    r.currency = find_currency(&text);
    r.number = lines.iter().flat_map(|l| number_re().captures_iter(l).map(|c| c[1].to_string()).collect::<Vec<_>>()).find(|n| n.chars().any(|c| c.is_ascii_digit()));
    r.payment = upper.iter().find_map(|u| if word_change().is_match(u) { None } else { find_payment(u) });

    // Total: strongest keyword wins; SUBTOTAL / tax / item-count lines are never the total.
    const TOTAL_KEYS: &[&str] = &["GRAND TOTAL", "RECEIPT TOTAL", "INVOICE TOTAL", "TOTAL DUE", "AMOUNT DUE NOW", "AMOUNT DUE", "BALANCE DUE", "TOTAL PAYABLE", "AMOUNT PAYABLE", "TO PAY", "TOTAL AMOUNT", "TOTAL USD", "TOTAL ZWG", "TOTAL"];
    const NOT_TOTAL: &[&str] = &["TOTAL TAX", "TAX TOTAL", "TOTAL VAT", "VAT TOTAL", "TOTAL ITEMS", "TOTAL QTY", "ITEMS", "TOTAL DISCOUNT", "SAVING", "TOTAL EXCL", "EXCL"];
    let mut best: Option<(usize, usize)> = None; // (keyword rank, line)
    let mut total_line: Option<usize> = None;
    for (i, u) in upper.iter().enumerate() {
        if subtotal_re().is_match(u) || NOT_TOTAL.iter().any(|k| u.contains(k)) { continue; }
        if let Some(rank) = TOTAL_KEYS.iter().position(|k| u.contains(k)) {
            if value_at(&lines, i).is_some() && best.map(|(br, _)| rank < br).unwrap_or(true) { best = Some((rank, i)); }
        }
    }
    if let Some((_, i)) = best { r.total = value_at(&lines, i); total_line = Some(i); r.total_found = true; }

    // VAT / tax line ("VAT 15%  2.45", "TAX 0.90"); the last amount on it is the tax value.
    r.tax = upper.iter().position(|u| (u.contains("VAT") || u.split_whitespace().any(|w| w.trim_matches(|c: char| !c.is_alphanumeric()) == "TAX")) && !u.contains("EXCL") && !u.contains("TIN") && !u.contains("REG"))
        // "Sales Tax 6.25%  9.06": the amount, not the rate.
        .and_then(|i| amounts(&percent_re().replace_all(lines[i], " ")).last().copied())
        .filter(|t| r.total.map(|tot| *t < tot).unwrap_or(true));

    // Tendered and change: usually after the total.
    let after = total_line.unwrap_or(0);
    for (i, u) in upper.iter().enumerate().skip(after) {
        if r.change.is_none() && word_change().is_match(u) { r.change = value_at(&lines, i); continue; }
        if r.tendered.is_none() && (u.contains("TENDER") || u.contains("AMOUNT PAID") || u.contains("PAID") || (word_cash().is_match(u) && !u.contains("CASHIER") && !u.contains("CASH BACK"))
            || ["ECOCASH", "SWIPE", "CARD", "ONEMONEY", "INNBUCKS", "ZIPIT"].iter().any(|k| u.contains(k))) && Some(i) != total_line {
            r.tendered = value_at(&lines, i);
        }
    }
    if r.total.is_none() {
        // No total keyword: take the largest amount, but say so.
        r.total = lines.iter().flat_map(|l| amounts(l)).filter(|v| Some(*v) != r.tendered).fold(None, |m: Option<f64>, v| Some(m.map_or(v, |x| x.max(v))));
        if r.total.is_some() { r.notes.push("No TOTAL line found; the largest amount was used.".into()); }
    }
    if r.change.is_none() {
        if let (Some(t), Some(p)) = (r.total, r.tendered) {
            if p > t + 0.004 { r.change = Some(((p - t) * 100.0).round() / 100.0); r.change_calculated = true; }
        }
    } else if let (Some(t), Some(p), Some(c)) = (r.total, r.tendered, r.change) {
        if ((p - t) - c).abs() > 0.02 { r.notes.push("The printed change doesn't equal tendered minus total.".into()); }
    }

    // Line items: description + amount, between the header and the total.
    const SKIP: &[&str] = &["TOTAL", "VAT", "TAX", "CHANGE", "CASH", "TENDER", "DISCOUNT", "BALANCE", "ROUNDING", "PAID", "ECOCASH", "SWIPE", "CARD"];
    let end = total_line.unwrap_or(lines.len());
    for (i, l) in lines.iter().enumerate().take(end) {
        if SKIP.iter().any(|k| upper[i].contains(k)) || find_date(l).is_some() { continue; }
        let amts = amounts(l);
        let Some(v) = amts.last() else { continue };
        let desc = item_description(l);
        if desc.chars().filter(|c| c.is_alphabetic()).count() >= 3 { r.items.push((desc, Some(*v))); }
    }

    // Confidence from Tesseract's word scores and how many key fields were found.
    let conf = if block.is_empty() { 0.0 } else { block.iter().map(|l| l.conf).sum::<f32>() / block.len() as f32 };
    let found = [r.shop.is_some(), r.date.is_some(), r.total.is_some(), total_line.is_some()].iter().filter(|x| **x).count();
    r.confidence = if conf >= 80.0 && found == 4 { "high" } else if conf >= 60.0 && r.total.is_some() && found >= 3 { "medium" } else { "low" }.into();
    if r.date.is_none() { r.notes.push("Date not found.".into()); }
    if r.shop.is_none() { r.notes.push("Shop name not found.".into()); }
    if conf > 0.0 && conf < 60.0 { r.notes.push(format!("Hard to read (text quality {:.0}%) — check every value.", conf)); }
    r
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
        .route("/api/ocr/export.xlsx", get(export))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lines(text: &str, x: i32, y: i32) -> Vec<Line> {
        text.lines().enumerate().map(|(i, t)| Line { text: t.trim().into(), x0: x, x1: x + 600, y0: y + i as i32 * 40, y1: y + i as i32 * 40 + 30, conf: 90.0 }).collect()
    }

    /// Like a real till slip as Tesseract sees it: separate words, prices right-aligned far
    /// from their labels (so the price column could be mistaken for its own block).
    fn words(text: &str, x: i32, y: i32) -> Vec<Line> {
        let mut out = vec![];
        for (i, t) in text.lines().enumerate() {
            let yy = y + i as i32 * 40;
            let (label, price) = match t.trim().rsplit_once("  ") { Some((l, p)) if !amounts(p).is_empty() => (l.trim(), Some(p.trim())), _ => (t.trim(), None) };
            let mut cx = x;
            for w in label.split_whitespace() {
                out.push(Line { text: w.into(), x0: cx, x1: cx + w.len() as i32 * 18, y0: yy, y1: yy + 30, conf: 90.0 });
                cx += w.len() as i32 * 18 + 18;
            }
            if let Some(p) = price { out.push(Line { text: p.into(), x0: x + 520, x1: x + 600, y0: yy, y1: yy + 30, conf: 90.0 }); }
        }
        out
    }

    const OK: &str = "OK ZIMBABWE LIMITED\nBorrowdale Branch\nTel 0242 123456\nDate: 04/03/2026  Time: 13:42\nReceipt No: R-004512\nBread 700g  1.25\nMazoe Orange 2L  4.50\nChicken pieces 2kg  13.00\nSUBTOTAL  18.75\nVAT 15%  2.45\nTOTAL USD  18.75\nCASH  20.00\nCHANGE  1.25\nThank you for shopping";
    const FUEL: &str = "ZUVA PETROLEUM\nMsasa Service Station\n2026-03-04 05:05 PM\nINV 88213\nDiesel 25L  40.00\nTOTAL  40.00\nTENDERED  50.00";

    #[test]
    fn reads_a_supermarket_slip() {
        let r = extract(&lines(OK, 0, 0), 1);
        assert_eq!(r.shop.as_deref(), Some("OK Zimbabwe"));
        assert_eq!(r.date.as_deref(), Some("2026-03-04")); // day-first
        assert_eq!(r.time.as_deref(), Some("13:42"));
        assert_eq!(r.total, Some(18.75)); // not the SUBTOTAL, not the VAT
        assert_eq!(r.tendered, Some(20.0));
        assert_eq!(r.change, Some(1.25));
        assert!(!r.change_calculated);
        assert_eq!(r.currency.as_deref(), Some("USD"));
        assert_eq!(r.tax, Some(2.45));
        assert_eq!(r.payment.as_deref(), Some("Cash"));
        assert_eq!(r.number.as_deref(), Some("R-004512"));
        assert_eq!(r.items.len(), 3);
        assert_eq!(r.items[0].0, "Bread 700g");
        let meal = extract(&lines("CHICKEN INN\n06 Mar 2026 12:18\n2 Pc Meal  6.50\nAMOUNT DUE  6.50", 0, 0), 1);
        assert_eq!(meal.items, vec![("2 Pc Meal".to_string(), Some(6.5))]);
        assert_eq!(r.confidence, "high");
    }

    #[test]
    fn calculates_change_when_not_printed() {
        let r = extract(&lines(FUEL, 0, 0), 1);
        assert_eq!(r.shop.as_deref(), Some("Zuva Petroleum"));
        assert_eq!(r.date.as_deref(), Some("2026-03-04"));
        assert_eq!(r.time.as_deref(), Some("17:05"));
        assert_eq!(r.total, Some(40.0));
        assert_eq!(r.change, Some(10.0));
        assert!(r.change_calculated);
    }

    #[test]
    fn splits_receipts_side_by_side_and_stacked() {
        let mut page = words(OK, 0, 0); // left column
        page.extend(words(FUEL, 900, 0)); // right column, same height
        page.extend(words(FUEL, 0, 1400)); // below the first, after a big gap
        let out = receipts_from_pages(&[page]);
        assert_eq!(out.len(), 3);
        assert_eq!(out[0].shop.as_deref(), Some("OK Zimbabwe"));
        assert_eq!(out[1].shop.as_deref(), Some("Zuva Petroleum"));
        assert_eq!(out[2].total, Some(40.0));
    }

    #[test]
    fn joins_a_receipt_that_runs_onto_the_next_page() {
        let first = lines("SPAR AVONDALE\n12 Mar 2026 09:15\nMilk 2L  3.10\nEggs x30  6.50", 0, 0);
        let second = lines("Rice 5kg  8.40\nTOTAL  18.00\nECOCASH  18.00", 0, 0);
        let out = receipts_from_pages(&[first, second]);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].page, 1);
        assert_eq!(out[0].total, Some(18.0));
        assert_eq!(out[0].date.as_deref(), Some("2026-03-12"));
        assert_eq!(out[0].payment.as_deref(), Some("EcoCash"));
    }

    #[test]
    fn reads_an_invoice_style_receipt() {
        // Header, address columns, item table and totals sit far apart, so the page is cut into
        // pieces; they must come back together as one receipt.
        let mut page = lines("East Repair Inc.\n1912 Harvest Lane\nNew York, NY 12210", 0, 0);
        page.extend(lines("LOGO", 1400, 0));
        page.extend(lines("RECEIPT", 0, 300));
        page.extend(lines("BILL TO\nJohn Smith\n2 Court Square", 0, 500));
        page.extend(lines("SHIP TO\nJohn Smith\n3787 Pineview Drive", 500, 500));
        page.extend(lines("RECEIPT #  US-001\nRECEIPT DATE  11/02/2019\nP.O.#  2312/2019\nDUE DATE  26/02/2019", 1100, 500));
        page.extend(lines("QTY  DESCRIPTION  UNIT PRICE  AMOUNT\n1  Front and rear brake cables  100.00  100.00\n2  New set of pedal arms  15.00  30.00\n3  Labor 3hrs  5.00  15.00", 0, 900));
        page.extend(lines("Subtotal  145.00\nSales Tax 6.25%  9.06", 900, 1200));
        page.extend(lines("RECEIPT TOTAL  $154.06", 0, 1400)); // big type, set apart: a piece of its own
        page.extend(lines("Terms & Conditions\nPayment is due within 15 days", 0, 1700));
        let out = receipts_from_pages(&[page]);
        assert_eq!(out.len(), 1, "{out:#?}");
        let r = &out[0];
        assert_eq!(r.shop.as_deref(), Some("East Repair Inc"), "{}", r.raw);
        assert_eq!(r.date.as_deref(), Some("2019-02-11")); // the receipt date, not the due date
        assert_eq!(r.total, Some(154.06));
        assert!(r.total_found);
        assert_eq!(r.tax, Some(9.06)); // the amount, not the 6.25% rate
        assert_eq!(r.currency.as_deref(), Some("USD"));
        assert_eq!(r.number.as_deref(), Some("US-001"));
        let names: Vec<&str> = r.items.iter().map(|i| i.0.as_str()).collect();
        assert_eq!(names, vec!["Front and rear brake cables", "New set of pedal arms", "Labor 3hrs"]);
        assert_eq!(r.items[0].1, Some(100.0));
    }

    #[test]
    fn reads_printed_cash_receipts_with_blank_labels() {
        const CASH: &str = "CASH RECEIPT
Shop:
Address:
Date:
Lorem ipsum  1 x $2.43
Dolor sit amet  3 x $0.27
Consectetuer  1 x $0.52
Adipiscing elit  2 x $1.44
Discount:  3%  $0,97
Tax:  $6,44
Total:  $31,24";
        let mut page = words(CASH, 0, 0);
        page.extend(words(CASH, 1000, 120)); // a second receipt beside it, a little lower
        page.extend(words(CASH, 0, 1300)); // and one below the first
        let out = receipts_from_pages(&[page]);
        assert_eq!(out.len(), 3, "{out:#?}");
        for r in &out {
            assert_eq!(r.shop, None, "a bare 'Shop:' label is not a shop name");
            assert_eq!(r.total, Some(31.24));
            assert_eq!(r.tax, Some(6.44));
            assert_eq!(r.currency.as_deref(), Some("USD"));
            assert_eq!(r.items[0], ("Lorem ipsum".to_string(), Some(2.43)));
        }
        let named = extract(&lines("CASH RECEIPT\nShop: Mbare Corner Shop\nTotal:  $5.00", 0, 0), 1);
        assert_eq!(named.shop.as_deref(), Some("Mbare Corner Shop"));
    }

    #[test]
    fn extra_passes_only_fill_gaps() {
        let w = |t: &str, x0: i32, x1: i32, y: i32| Line { text: t.into(), x0, x1, y0: y, y1: y + 30, conf: 90.0 };
        let main = vec![w("2026-03-04", 0, 200, 0)];
        let other = vec![w("20", 0, 40, 0), w("26-03-04", 50, 200, 0), w("TOTAL", 0, 120, 400), w("$154.06", 300, 440, 400)];
        let got: Vec<String> = merge_passes(vec![main, other]).into_iter().map(|l| l.text).collect();
        assert_eq!(got, vec!["2026-03-04", "TOTAL", "$154.06"]);
    }

    #[test]
    fn fixes_ocr_slips_in_numbers() {
        assert_eq!(amounts("T0TAL  1O.5O"), vec![10.5]);
        assert_eq!(amounts("TOTAL 1,234.50"), vec![1234.5]);
        assert_eq!(amounts("ECOCASH  13;.:60"), vec![13.6]);
        assert_eq!(amounts("Cooking oil 2L  5..20"), vec![5.2]);
        assert_eq!(find_date("Date 31/12/25"), Some("2025-12-31".into()));
        assert_eq!(find_date("03-04-2026"), Some("2026-04-03".into()));
    }

    #[test]
    fn parses_tesseract_tsv() {
        let tsv = "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n\
                   5\t1\t1\t1\t1\t1\t10\t10\t80\t20\t95.1\tTOTAL\n\
                   5\t1\t1\t1\t1\t2\t400\t10\t60\t20\t91.0\t18.75\n\
                   5\t1\t1\t1\t2\t1\t10\t40\t60\t20\t88.0\tCASH\n";
        let w = parse_tsv(tsv);
        assert_eq!(w.len(), 3);
        // Rebuilt lines join the far-right price to its label.
        let l = rows(w, 20);
        assert_eq!(l[0].text, "TOTAL  18.75");
        assert_eq!((l[0].x0, l[0].x1), (10, 460));
    }
}

#[cfg(test)]
mod debug_tsv {
    use super::*;
    /// OCR_TSV="a.tsv;b.tsv" cargo test debug_tsv -- --ignored --nocapture
    #[test]
    #[ignore]
    fn dump_segments() {
        let files = std::env::var("OCR_TSV").unwrap();
        let passes: Vec<Vec<Line>> = files.split(';').map(|f| parse_tsv(&std::fs::read_to_string(f).unwrap())).collect();
        let words = merge_passes(passes);
        let h = median_height(&words);
        for (i, b) in segment_page(&words).iter().enumerate() {
            println!("--- piece {i} bbox {:?}", bbox(b));
            for l in rows(b.clone(), h) { println!("{}", l.text); }
        }
    }
}
