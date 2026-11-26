//! Field-level evidence for each value read off a receipt.
//!
//! For every field (shop, receipt number, date, time, currency, total) this records: the value,
//! which engine read it (Tesseract for print, TrOCR for handwriting, the phone's ML Kit, or a
//! rule such as "subtotal + VAT"), a calibrated confidence, where it is on the image, which
//! enhanced copy it was read from, and a status (read / check / conflict). People confirm or
//! correct each field in review; nothing is approved just because the confidence is high.
//!
//! Confidence is calibrated per engine — the numbers are not interchangeable:
//! * Tesseract word confidence runs high even on misreads, so it is scaled down a little, and
//!   values that needed a repair rule are capped below "high".
//! * TrOCR's score is a mean token probability (the model's belief, not an accuracy), so it is
//!   mapped conservatively and capped at 90: handwriting is always shown as "check" unless
//!   Tesseract read the same value.
use serde_json::{json, Map, Value};

use super::reader::{amounts, find_date, Line, Receipt};

/// One Tesseract reading pass and the image copy it read.
pub struct Pass {
    pub variant: String,
    pub words: Vec<Line>,
}

/// A line read by TrOCR.
#[derive(Clone, Debug)]
pub struct Hand {
    pub text: String,
    pub score: f32,
    pub bx: [i32; 4],
    /// "uncovered" (a line Tesseract didn't read — likely handwriting) or "second-opinion".
    pub why: String,
}

/// Everything known about one page, used to explain each field.
#[derive(Default)]
pub struct PageEvidence {
    pub passes: Vec<Pass>,
    pub hand: Vec<Hand>,
    /// OpenCV's analysis of the photo (blur, contrast, shadows, faint print, skew).
    pub quality: Option<Value>,
    /// Enhancements that were applied.
    pub ops: Vec<String>,
    /// The enhanced copy that read best (shown as "Enhanced" in review).
    pub best_variant: Option<String>,
}

pub fn cal_tesseract(conf: f32) -> f32 { (conf * 0.97).clamp(0.0, 99.0) }
pub fn cal_trocr(p: f32) -> f32 { (100.0 * p.clamp(0.0, 1.0).powf(1.5) * 0.9).clamp(0.0, 90.0) }
pub fn level(c: f32) -> &'static str { if c >= 95.0 { "high" } else if c >= 80.0 { "medium" } else { "low" } }

#[derive(Clone)]
struct Hit { conf: f32, engine: &'static str, bx: [i32; 4], variant: String, text: String }

fn centre_in(b: [i32; 4], region: Option<(i32, i32, i32, i32)>) -> bool {
    region.map(|(x0, y0, x1, y1)| {
        let (cx, cy) = ((b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
        cx >= x0 - 12 && cx <= x1 + 12 && cy >= y0 - 12 && cy <= y1 + 12
    }).unwrap_or(true)
}

fn overlaps(a: [i32; 4], b: [i32; 4]) -> bool {
    let ix = (a[2].min(b[2]) - a[0].max(b[0])).max(0);
    let iy = (a[3].min(b[3]) - a[1].max(b[1])).max(0);
    ix * iy > 0 && iy * 2 >= (a[3] - a[1]).min(b[3] - b[1])
}

fn best_tesseract(ev: &PageEvidence, region: Option<(i32, i32, i32, i32)>, pred: &dyn Fn(&str) -> bool) -> Option<Hit> {
    let mut best: Option<Hit> = None;
    for p in &ev.passes {
        for w in &p.words {
            let bx = [w.x0, w.y0, w.x1, w.y1];
            if !centre_in(bx, region) || !pred(&w.text) { continue; }
            let c = cal_tesseract(w.conf);
            if best.as_ref().map(|b| c > b.conf).unwrap_or(true) {
                best = Some(Hit { conf: c, engine: "tesseract", bx, variant: p.variant.clone(), text: w.text.clone() });
            }
        }
    }
    best
}

fn best_trocr(ev: &PageEvidence, region: Option<(i32, i32, i32, i32)>, pred: &dyn Fn(&str) -> bool) -> Option<Hit> {
    ev.hand.iter().filter(|h| centre_in(h.bx, region) && pred(&h.text))
        .map(|h| Hit { conf: cal_trocr(h.score), engine: "trocr", bx: h.bx, variant: "handwriting".into(), text: h.text.clone() })
        .max_by(|a, b| a.conf.total_cmp(&b.conf))
}

fn digits(s: &str) -> String { s.chars().filter(|c| c.is_ascii_digit()).collect() }
fn alnum_upper(s: &str) -> String { s.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_uppercase() }

fn currency_of(word: &str) -> Option<&'static str> {
    let u = word.to_uppercase();
    let w = alnum_upper(&u);
    match w.as_str() {
        "USD" | "US" => return Some("USD"),
        "ZWG" | "ZIG" | "Z1G" => return Some("ZWG"),
        "ZAR" | "RAND" => return Some("ZAR"),
        "ZWL" | "RTGS" => return Some("ZWL"),
        _ => {}
    }
    if u.contains('$') { return Some("USD"); }
    None
}

/// Builds the field report for one receipt from its page's evidence.
pub fn report(r: &Receipt, ev: &PageEvidence) -> Value {
    let region = r.region;
    let notes = r.notes.join(" ").to_lowercase();
    let mut out = Map::new();

    // A field: find the best Tesseract word and the best TrOCR line that hold the value.
    let mut put = |key: &str, value: Option<Value>, pred: &dyn Fn(&str) -> bool, repaired: bool, conflict_pred: Option<&dyn Fn(&str) -> bool>| {
        let Some(value) = value else { return };
        let t = best_tesseract(ev, region, pred);
        let h = best_trocr(ev, region, pred);
        // TrOCR read the same spot as the Tesseract word but disagrees?
        let disagree = match (&t, conflict_pred) {
            (Some(t), Some(cp)) => ev.hand.iter().find(|x| overlaps(x.bx, t.bx) && cp(&x.text) && !pred(&x.text)).map(|x| x.text.clone()),
            _ => None,
        };
        let (hit, agreed) = match (t, h) {
            (Some(t), Some(h)) if overlaps(t.bx, h.bx) => (Hit { conf: (t.conf.max(h.conf) + 4.0).min(99.0), engine: "tesseract+trocr", ..t }, true),
            (Some(t), _) => (t, false),
            (None, Some(h)) => (h, false),
            (None, None) => (Hit { conf: 55.0, engine: "rules", bx: [0; 4], variant: String::new(), text: String::new() }, false),
        };
        let mut conf = hit.conf;
        if repaired { conf = conf.min(78.0); }
        let status = if disagree.is_some() { "conflict" } else if level(conf) == "high" { "read" } else { "check" };
        let mut f = json!({
            "value": value, "engine": hit.engine, "confidence": (conf * 10.0).round() / 10.0, "level": level(conf),
            "variant": if hit.variant.is_empty() { Value::Null } else { json!(hit.variant) },
            "box": if hit.bx == [0; 4] { Value::Null } else { json!(hit.bx) },
            "status": status, "agreed": agreed,
        });
        if let Some(d) = disagree { f["note"] = json!(format!("Handwriting reader saw “{d}” here.")); }
        else if repaired { f["note"] = json!("Worked out by a rule — check it."); }
        out.insert(key.into(), f);
    };

    if let Some(total) = r.total {
        let p = move |t: &str| amounts(t).iter().any(|a| (a - total).abs() < 0.005);
        let any_amount = |t: &str| !amounts(t).is_empty();
        let repaired = notes.contains("subtotal") || notes.contains("largest amount") || notes.contains("no total");
        put("total", Some(json!(total)), &p, repaired, Some(&any_amount));
    }
    if let Some(d) = r.date.clone() {
        let (yyyy, dd, mm) = (d.get(0..4).unwrap_or("").to_string(), d.get(8..10).unwrap_or("").to_string(), d.get(5..7).unwrap_or("").to_string());
        let d2 = d.clone();
        let p = move |t: &str| find_date(t).as_deref() == Some(d2.as_str()) || { let g = digits(t); g.len() >= 6 && g.contains(&dd) && g.contains(&mm) && (g.contains(&yyyy) || g.contains(&yyyy[2..])) };
        let any_date = |t: &str| find_date(t).is_some();
        put("date", Some(json!(d)), &p, false, Some(&any_date));
    }
    if let Some(tm) = r.time.clone() {
        let p = move |t: &str| t.contains(&tm);
        put("time", Some(json!(r.time)), &p, false, None);
    }
    if let Some(n) = r.number.clone() {
        let key = alnum_upper(&n);
        let p = move |t: &str| { let a = alnum_upper(t); a.len() >= 3 && (key.contains(&a) || a.contains(&key)) };
        put("number", Some(json!(n)), &p, false, None);
    }
    if let Some(s) = r.shop.clone() {
        let word = s.split_whitespace().map(alnum_upper).find(|w| w.len() >= 3).unwrap_or_default();
        let p = move |t: &str| !word.is_empty() && alnum_upper(t) == word;
        put("shop", Some(json!(s)), &p, false, None);
    }
    if let Some(c) = r.currency.clone() {
        let c2 = c.clone();
        let p = move |t: &str| currency_of(t) == Some(c2.as_str());
        put("currency", Some(json!(c)), &p, false, None);
    }

    // Recognised text regions for the review overlay: printed words and handwritten lines.
    let mut regions: Vec<Value> = vec![];
    if let Some(p) = ev.passes.first() {
        for w in p.words.iter().filter(|w| centre_in([w.x0, w.y0, w.x1, w.y1], region)) {
            regions.push(json!({"box": [w.x0, w.y0, w.x1, w.y1], "engine": "tesseract"}));
        }
    }
    for h in ev.hand.iter().filter(|h| centre_in(h.bx, region) && h.why == "uncovered") {
        regions.push(json!({"box": h.bx, "engine": "trocr", "text": h.text}));
    }
    out.insert("_regions".into(), Value::Array(regions));
    out.insert("_image".into(), json!({"quality": ev.quality, "ops": ev.ops, "variant": ev.best_variant}));
    Value::Object(out)
}

/// After the phone's reading was merged in: mark fields that came from the phone, and
/// conflicts where the two readings differ.
pub fn apply_phone(fields: &mut Value, r: &Receipt) {
    let Some(map) = fields.as_object_mut() else { return };
    let now: [(&str, Option<Value>); 6] = [
        ("total", r.total.map(|v| json!(v))), ("date", r.date.clone().map(Value::from)), ("time", r.time.clone().map(Value::from)),
        ("number", r.number.clone().map(Value::from)), ("shop", r.shop.clone().map(Value::from)), ("currency", r.currency.clone().map(Value::from)),
    ];
    for (k, v) in now {
        let Some(v) = v else { continue };
        match map.get_mut(k) {
            None => { map.insert(k.into(), json!({"value": v, "engine": "phone", "confidence": 75.0, "level": "low", "status": "check", "box": null, "variant": null, "note": "Read on the phone (ML Kit)."})); }
            Some(f) if f["value"] != v && !(f["value"].as_f64().zip(v.as_f64()).map(|(a, b)| (a - b).abs() < 0.005).unwrap_or(false)) => {
                let server = f["value"].clone();
                f["note"] = json!(format!("Server read {server}, the phone read {v}."));
                f["value"] = v;
                f["engine"] = json!("phone");
                f["status"] = json!("conflict");
                f["level"] = json!("low");
            }
            _ => {}
        }
    }
}

/// Page-pixel boxes → fractions of the cut-out receipt image (what review shows).
pub fn to_crop_fractions(fields: &mut Value, crop: (i32, i32, i32, i32)) {
    let (x0, y0, x1, y1) = crop;
    let (w, h) = ((x1 - x0).max(1) as f64, (y1 - y0).max(1) as f64);
    let conv = |b: &Value| -> Value {
        let a: Vec<f64> = b.as_array().map(|a| a.iter().filter_map(|v| v.as_f64()).collect()).unwrap_or_default();
        if a.len() != 4 { return Value::Null; }
        let f = |v: f64, o: i32, s: f64| (((v - o as f64) / s).clamp(0.0, 1.0) * 10000.0).round() / 10000.0;
        json!([f(a[0], x0, w), f(a[1], y0, h), f(a[2], x0, w), f(a[3], y0, h)])
    };
    let Some(map) = fields.as_object_mut() else { return };
    for (k, v) in map.iter_mut() {
        if k == "_regions" {
            if let Some(arr) = v.as_array_mut() { for r in arr { let b = conv(&r["box"]); r["box"] = b; } }
        } else if v.get("box").map(|b| !b.is_null()).unwrap_or(false) {
            let b = conv(&v["box"]);
            v["box"] = b;
        }
    }
}

/// Records what a person did to each field: "corrected" (value changed, old → new) or, when
/// they confirm, "verified". Updates the field statuses and writes the audit trail
/// (ocr_field_history: who, when, old and new value). `new` uses the review form's values.
pub async fn record_review(c: &mut sqlx::SqliteConnection, receipt_id: &str, user_id: &str, new: &[(&str, Option<String>)], verify: bool, now: &str) -> sqlx::Result<()> {
    type Row = (String, Option<String>, Option<String>, Option<String>, Option<String>, Option<i64>, Option<String>, Option<String>);
    let Some(row): Option<Row> = sqlx::query_as("SELECT tenant_id, shop_name, receipt_date, receipt_time, currency, total, receipt_number, fields FROM ocr_receipts WHERE id = ?")
        .bind(receipt_id).fetch_optional(&mut *c).await? else { return Ok(()) };
    let old: [(&str, Option<String>); 6] = [
        ("shop", row.1), ("date", row.2), ("time", row.3), ("currency", row.4),
        ("total", row.5.map(|v| format!("{:.2}", v as f64 / 100.0))), ("number", row.6),
    ];
    let mut fields: Value = row.7.as_deref().and_then(|f| serde_json::from_str(f).ok()).unwrap_or_else(|| json!({}));
    if !fields.is_object() { fields = json!({}); }
    for (key, before) in old {
        let Some((_, after)) = new.iter().find(|(k, _)| *k == key) else { continue };
        let norm = |v: &Option<String>| v.as_deref().map(|s| s.trim().to_uppercase()).filter(|s| !s.is_empty());
        let changed = norm(&before) != norm(after);
        let action = if changed { "corrected" } else if verify && after.is_some() { "verified" } else { continue };
        sqlx::query("INSERT INTO ocr_field_history (id, tenant_id, receipt_id, field, old_value, new_value, action, engine, confidence, user_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
            .bind(crate::util::new_id()).bind(&row.0).bind(receipt_id).bind(key).bind(&before).bind(after).bind(action)
            .bind(fields[key]["engine"].as_str()).bind(fields[key]["confidence"].as_f64()).bind(user_id).bind(now)
            .execute(&mut *c).await?;
        let f = fields.as_object_mut().unwrap().entry(key.to_string()).or_insert_with(|| json!({"engine": "person"}));
        if changed { f["value"] = json!(after); f["read_value"] = json!(before); }
        f["status"] = json!(if changed { "corrected" } else { "verified" });
        f["by"] = json!(user_id);
        f["at"] = json!(now);
    }
    sqlx::query("UPDATE ocr_receipts SET fields = ? WHERE id = ?").bind(fields.to_string()).bind(receipt_id).execute(&mut *c).await?;
    Ok(())
}

/// The receipt couldn't be cut out: boxes can't be placed, so drop them.
pub fn drop_boxes(fields: &mut Value) {
    let Some(map) = fields.as_object_mut() else { return };
    map.insert("_regions".into(), json!([]));
    for (k, v) in map.iter_mut() { if !k.starts_with('_') && v.get("box").is_some() { v["box"] = Value::Null; } }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn w(t: &str, x: i32, y: i32, conf: f32) -> Line { Line { text: t.into(), x0: x, y0: y, x1: x + 80, y1: y + 30, conf } }

    #[test]
    fn each_field_says_where_it_came_from_and_how_sure() {
        let ev = PageEvidence {
            passes: vec![Pass { variant: "enhanced".into(), words: vec![w("SPAR", 10, 10, 96.0), w("TOTAL", 10, 200, 95.0), w("USD", 120, 200, 97.0), w("12.50", 220, 200, 99.0), w("14/05/2026", 10, 100, 91.0)] }],
            hand: vec![Hand { text: "12.80".into(), score: 0.8, bx: [215, 198, 300, 232], why: "second-opinion".into() }],
            ..Default::default()
        };
        let r = Receipt { shop: Some("Spar".into()), total: Some(12.5), date: Some("2026-05-14".into()), currency: Some("USD".into()), region: Some((0, 0, 400, 300)), ..Default::default() };
        let f = report(&r, &ev);
        assert_eq!(f["shop"]["engine"], "tesseract");
        assert_eq!(f["shop"]["variant"], "enhanced");
        assert_eq!(f["date"]["level"], "medium");
        // TrOCR read 12.80 where Tesseract read 12.50: flagged for review, never auto-accepted.
        assert_eq!(f["total"]["status"], "conflict");
        assert_eq!(f["currency"]["value"], "USD");
        assert!(cal_trocr(1.0) <= 90.0, "handwriting alone never reaches high confidence");
    }

    #[test]
    fn phone_readings_are_marked_and_disagreements_flagged() {
        let mut f = json!({"total": {"value": 12.5, "status": "read"}});
        let r = Receipt { total: Some(13.5), shop: Some("Spar".into()), ..Default::default() };
        apply_phone(&mut f, &r);
        assert_eq!(f["total"]["status"], "conflict");
        assert_eq!(f["shop"]["engine"], "phone");
    }
}
