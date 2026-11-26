//! Client for the OCR worker (ocr-worker/worker.py): OpenCV enhancement and TrOCR handwriting.
//!
//! The worker is optional. When it isn't running, receipts are read with Tesseract and the
//! built-in enhancement exactly as before. Set OCR_WORKER_URL (default http://127.0.0.1:8300;
//! "off" disables it) and optionally OCR_WORKER_TOKEN (must match the worker's).
use std::path::Path;
use std::time::Duration;

use serde_json::{json, Value};

use super::fields::Hand;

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

/// Worker state: None = not running; Some(true) = handwriting model ready.
pub async fn health(base: &str) -> Option<bool> {
    let v: Value = client(2).get(format!("{base}/health")).send().await.ok()?.json().await.ok()?;
    Some(v["model"] == "ready")
}

/// Analyses the image and writes the enhanced copies it needs into `out_dir`.
pub async fn enhance(base: &str, src: &Path, out_dir: &Path) -> Option<Value> {
    let r = auth(client(180).post(format!("{base}/enhance")))
        .json(&json!({"src": abs(src), "out_dir": abs(out_dir)}))
        .send().await.ok()?;
    if !r.status().is_success() { tracing::warn!("OCR worker enhance: {}", r.status()); return None; }
    r.json().await.ok()
}

/// Reads lines with TrOCR: `detect` finds lines Tesseract didn't read (not in `known`);
/// `extra` are boxes to read for a second opinion.
pub async fn handwriting(base: &str, src: &Path, known: &[[i32; 4]], extra: &[[i32; 4]], detect: bool) -> Vec<Hand> {
    let Ok(r) = auth(client(600).post(format!("{base}/handwriting")))
        .json(&json!({"src": abs(src), "known": known, "extra": extra, "detect": detect}))
        .send().await else { return vec![] };
    let Ok(v) = r.json::<Value>().await else { return vec![] };
    v["lines"].as_array().map(|a| a.iter().filter_map(|l| {
        let b: Vec<i32> = l["box"].as_array()?.iter().filter_map(|x| x.as_i64().map(|x| x as i32)).collect();
        (b.len() == 4).then(|| Hand {
            text: l["text"].as_str().unwrap_or("").to_string(),
            score: l["score"].as_f64().unwrap_or(0.0) as f32,
            bx: [b[0], b[1], b[2], b[3]],
            why: l["why"].as_str().unwrap_or("uncovered").to_string(),
        })
    }).collect()).unwrap_or_default()
}

/// The worker runs in its own folder, so paths are always sent in full (DATA_DIR may be relative).
fn abs(p: &Path) -> String {
    std::path::absolute(p).unwrap_or_else(|_| p.to_path_buf()).to_string_lossy().to_string()
}
