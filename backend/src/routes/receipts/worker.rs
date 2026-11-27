//! Client for the OCR worker (ocr-worker/worker.py): OpenCV enhancement of receipt photos.
//!
//! The worker is optional. When it isn't running, receipts are read with Tesseract and the
//! built-in enhancement exactly as before. Set OCR_WORKER_URL (default http://127.0.0.1:8300;
//! "off" disables it) and optionally OCR_WORKER_TOKEN (must match the worker's).
use std::path::Path;
use std::time::Duration;

use serde_json::{json, Value};

pub fn url() -> Option<String> {
    let u = std::env::var("OCR_WORKER_URL").unwrap_or_else(|_| "http://127.0.0.1:8300".into());
    let u = u.trim().trim_end_matches('/').to_string();
    (!u.is_empty() && u != "off").then_some(u)
}

fn client(secs: u64) -> reqwest::Client {
    reqwest::Client::builder().timeout(Duration::from_secs(secs)).no_proxy().build().unwrap_or_default()
}

fn auth(rb: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
    match std::env::var("OCR_WORKER_TOKEN") { Ok(t) if !t.is_empty() => rb.bearer_auth(t), _ => rb }
}

/// Whether the worker is running.
pub async fn health(base: &str) -> bool {
    matches!(client(2).get(format!("{base}/health")).send().await, Ok(r) if r.status().is_success())
}

/// Analyses the image and writes the enhanced copies it needs into `out_dir`.
pub async fn enhance(base: &str, src: &Path, out_dir: &Path) -> Option<Value> {
    let r = auth(client(180).post(format!("{base}/enhance")))
        .json(&json!({"src": abs(src), "out_dir": abs(out_dir)}))
        .send().await.ok()?;
    if !r.status().is_success() { tracing::warn!("OCR worker enhance: {}", r.status()); return None; }
    r.json().await.ok()
}

/// The worker runs in its own folder, so paths are always sent in full (DATA_DIR may be relative).
fn abs(p: &Path) -> String {
    std::path::absolute(p).unwrap_or_else(|_| p.to_path_buf()).to_string_lossy().to_string()
}
