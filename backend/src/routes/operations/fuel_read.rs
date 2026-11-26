//! Reads the fuel form's photos so the driver doesn't have to type: the odometer number from the
//! dashboard photo, and litres, amount, currency, station and date from the fuel receipt.
//! Nothing is saved here — the values only fill in the form, and the driver checks them.

use std::path::{Path as FsPath, PathBuf};

use axum::{Json, extract::{Multipart, Path, State}};
use serde_json::{Value, json};

use crate::{
    auth::AuthUser,
    error::{AppResult, bad},
    state::AppState,
    util::*,
};

pub(super) async fn read_photos(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, mut mp: Multipart) -> AppResult<Json<Value>> {
    super::vehicles::require_driver(&st, &u, &id).await?;
    u.require("emp.vehicle", "create")?;
    let last: Option<i64> = sqlx::query_scalar("SELECT mileage FROM vehicles WHERE id = ?").bind(&id).fetch_one(&st.db).await?;
    let work = st.cfg.data_dir.join("ocr-work").join(format!("fuel-{}", new_id()));
    tokio::fs::create_dir_all(&work).await.map_err(anyhow::Error::from)?;
    let mut out = json!({});
    while let Some(field) = mp.next_field().await.map_err(|_| bad("Upload failed."))? {
        let name = field.name().unwrap_or("").to_string();
        let data = field.bytes().await.map_err(|_| bad("The photo is too large (max 10 MB)."))?;
        match name.as_str() {
            "odometer" => { out["reading"] = json!(read_odometer(&st, &data, last, &work).await); }
            "receipt" => {
                let r = read_receipt(&st, &data, &work).await;
                for (k, v) in r.as_object().into_iter().flatten() { out[k] = v.clone(); }
            }
            _ => {}
        }
    }
    let _ = tokio::fs::remove_dir_all(&work).await;
    Ok(Json(out))
}

// ------------------------------------------------------------------ odometer

/// The odometer number on a dashboard photo. Dashboards are light digits on a dark screen, often
/// 7-segment: the photo is inverted when dark, blurred a little (so segments join into digits),
/// enlarged and thresholded, then read for digits only. The number seen most often wins, and one
/// lower than the last reading (or impossibly far above it) is ignored.
pub async fn read_odometer(st: &AppState, data: &[u8], last: Option<i64>, work: &FsPath) -> Option<i64> {
    read_odometer_with(st.cfg.ocr.as_ref()?, data, last, work).await
}

async fn read_odometer_with(tools: &crate::state::OcrTools, data: &[u8], last: Option<i64>, work: &FsPath) -> Option<i64> {
    let bytes = data.to_vec();
    let dir = work.to_path_buf();
    let variants: Vec<PathBuf> = tokio::task::spawn_blocking(move || odometer_variants(&bytes, &dir)).await.ok()?;
    let mut seen: std::collections::HashMap<i64, (u32, usize)> = Default::default();
    for v in &variants {
        for psm in ["11", "6", "7"] {
            let Ok(txt) = crate::routes::receipts::ocr::run(&tools.tesseract, &[&v.to_string_lossy(), "stdout", "--psm", psm, "-c", "tessedit_char_whitelist=0123456789"], 60).await else { continue };
            for n in digit_runs(&String::from_utf8_lossy(&txt)) {
                let e = seen.entry(n.0).or_insert((0, n.1));
                e.0 += 1;
            }
        }
    }
    pick_odometer(seen, last)
}

/// (number, digit count) for each run of 3–7 digits.
fn digit_runs(text: &str) -> Vec<(i64, usize)> {
    regex::Regex::new(r"\d{3,7}").unwrap().find_iter(&text.replace([' ', '\n'], " "))
        .filter_map(|m| m.as_str().parse::<i64>().ok().map(|n| (n, m.as_str().len()))).collect()
}

fn pick_odometer(seen: std::collections::HashMap<i64, (u32, usize)>, last: Option<i64>) -> Option<i64> {
    // Seen most often; then a typical odometer length (5–6 digits); then the closest to the last reading.
    let best = |c: Vec<(i64, (u32, usize))>| c.into_iter()
        .max_by_key(|(n, (count, len))| (*count, (*len == 5 || *len == 6) as u8, last.map(|l| -(n - l).abs()).unwrap_or(0)))
        .map(|(n, _)| n);
    let all: Vec<_> = seen.into_iter().filter(|(n, (_, len))| *len >= 4 && last.is_none_or(|l| *n >= l)).collect();
    // A believable reading first (up to 100,000 km more than the last); otherwise the clearest
    // number anyway — saving it sends an unusual jump to the fleet manager to check.
    let near: Vec<_> = all.iter().filter(|(n, _)| last.is_none_or(|l| *n <= l + 100_000)).cloned().collect();
    best(near).or_else(|| best(all))
}

fn odometer_variants(data: &[u8], dir: &FsPath) -> Vec<PathBuf> {
    let Ok(img) = image::load_from_memory(data) else { return vec![] };
    let mut g = img.to_luma8();
    // Work at a size Tesseract likes.
    let long = g.width().max(g.height());
    if long > 1800 || long < 900 {
        let k = 1400.0 / long as f32;
        g = image::imageops::resize(&g, (g.width() as f32 * k) as u32, (g.height() as f32 * k) as u32, image::imageops::FilterType::Triangle);
    }
    let mean = g.pixels().map(|p| p.0[0] as u64).sum::<u64>() / (g.width() as u64 * g.height() as u64).max(1);
    if mean < 128 { image::imageops::invert(&mut g); }
    let mut out = vec![];
    let mut save = |im: &image::GrayImage, name: &str| { let p = dir.join(name); if im.save(&p).is_ok() { out.push(p); } };
    save(&g, "odo-grey.png");
    // Segments joined, then black-and-white at a few levels (the display is the darkest part now).
    let soft = image::imageops::blur(&g, 2.0);
    for (i, cut) in [0.35f32, 0.5, 0.65].iter().enumerate() {
        let mut hist = [0u32; 256];
        for p in soft.pixels() { hist[p.0[0] as usize] += 1; }
        let total: u32 = hist.iter().sum();
        let (mut acc, mut level) = (0u32, 0u8);
        for (v, h) in hist.iter().enumerate() { acc += h; if acc as f32 >= total as f32 * cut * 0.3 { level = v as u8; break; } }
        let level = level.saturating_add(25);
        let bw = image::ImageBuffer::from_fn(soft.width(), soft.height(), |x, y| image::Luma([if soft.get_pixel(x, y).0[0] <= level { 0u8 } else { 255 }]));
        save(&bw, &format!("odo-bw{i}.png"));
    }
    out
}

// ------------------------------------------------------------------ fuel receipt

async fn read_receipt(st: &AppState, data: &[u8], work: &FsPath) -> Value {
    let pdf = data.starts_with(b"%PDF");
    let file = work.join(if pdf { "receipt.pdf" } else { "receipt.img" });
    if tokio::fs::write(&file, data).await.is_err() { return json!({}); }
    let tag = work.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let Some(Ok(list)) = crate::routes::receipts::ocr::read_now(st, &file, if pdf { "application/pdf" } else { "image/jpeg" }, &tag).await else { return json!({}) };
    let Some(r) = list.into_iter().next() else { return json!({}) };
    json!({
        "station": r.shop, "date": r.date, "amount": r.total, "currency": r.currency,
        "litres": litres_in(&r.raw), "receipt_number": r.number,
    })
}

/// Litres on a fuel receipt: "32.50 L", "32.50 LTRS", "Litres 32.50", "Qty 32.50".
pub fn litres_in(text: &str) -> Option<f64> {
    let after = regex::Regex::new(r"(?i)\b(\d{1,3}[.,]\d{1,3})\s*(?:l|lt|ltr|ltrs|litres?|liters?)\b").unwrap();
    let before = regex::Regex::new(r"(?i)\b(?:litres?|liters?|ltrs?|qty|volume|vol)\b[^\d\n]{0,12}(\d{1,3}[.,]\d{1,3})").unwrap();
    let num = |s: &str| s.replace(',', ".").parse::<f64>().ok().filter(|v| *v > 0.5 && *v < 1500.0);
    after.captures(text).and_then(|c| num(&c[1])).or_else(|| before.captures(text).and_then(|c| num(&c[1])))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn litres_are_found() {
        assert_eq!(litres_in("Diesel     32.50 L   ZWL 25.50   ZWL 828.75"), Some(32.5));
        assert_eq!(litres_in("Litres: 40,00\nTotal 62.00"), Some(40.0));
        assert_eq!(litres_in("Qty 18.25 Unit price 1.55"), Some(18.25));
        assert_eq!(litres_in("Total USD 20.00"), None);
    }

    #[test]
    fn odometer_choice_respects_the_last_reading() {
        let seen: std::collections::HashMap<i64, (u32, usize)> =
            [(123456, (3, 6)), (100, (5, 3)), (20500, (2, 5)), (21350, (2, 5))].into_iter().collect();
        // Speedometer marks and numbers below the last reading are ignored; a believable one wins.
        assert_eq!(pick_odometer(seen.clone(), Some(21000)), Some(21350));
        // Nothing believable: the clearest number is still offered (the fleet manager checks it).
        let only: std::collections::HashMap<i64, (u32, usize)> = [(123456, (3, 6)), (100, (5, 3))].into_iter().collect();
        assert_eq!(pick_odometer(only, Some(21000)), Some(123456));
        assert_eq!(pick_odometer(seen, None), Some(123456));
    }

    /// Developer check: ODO_FILE=photo.jpg cargo test odometer_file -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn odometer_file() {
        let f = std::env::var("ODO_FILE").expect("set ODO_FILE");
        let tools = crate::routes::receipts::ocr::detect_tools().expect("Tesseract");
        let work = std::env::temp_dir().join("co-odo-check");
        let _ = std::fs::create_dir_all(&work);
        let last = std::env::var("ODO_LAST").ok().and_then(|v| v.parse().ok());
        println!("ODOMETER {:?}", read_odometer_with(&tools, &std::fs::read(f).unwrap(), last, &work).await);
    }
}
