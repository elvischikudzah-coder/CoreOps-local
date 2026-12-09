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
/// Through the worker's bulkhead and circuit breaker, with quick retries for connection errors
/// and 5xx answers (a refused request isn't retried). When the worker is down the breaker opens
/// and receipts are read without the enhancement instead of waiting on it.
pub async fn enhance(base: &str, src: &Path, out_dir: &Path) -> Option<Value> {
    use crate::infra::resilience::{RetryPolicy, bulkhead, guarded};
    let _slot = bulkhead("ocr_worker").acquire().await.ok()?;
    let body = json!({"src": abs(src), "out_dir": abs(out_dir)});
    let r = guarded("ocr_worker", RetryPolicy::LOCAL, |e: &String| !e.starts_with("refused"), || {
        let req = auth(client(180).post(format!("{base}/enhance"))).json(&body);
        async move {
            let r = req.send().await.map_err(|e| format!("unreachable: {e}"))?;
            let s = r.status();
            if s.is_server_error() { return Err(format!("worker error {s}")); }
            if !s.is_success() { return Err(format!("refused {s}")); }
            r.json::<Value>().await.map_err(|e| format!("bad answer: {e}"))
        }
    }).await;
    match r { Ok(v) => Some(v), Err(e) => { tracing::warn!("OCR worker enhance: {e}"); None } }
}

/// The worker runs in its own folder, so paths are always sent in full (DATA_DIR may be relative).
fn abs(p: &Path) -> String {
    std::path::absolute(p).unwrap_or_else(|_| p.to_path_buf()).to_string_lossy().to_string()
}
