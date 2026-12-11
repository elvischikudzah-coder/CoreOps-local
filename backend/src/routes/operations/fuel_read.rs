//! Reads the fuel form's photos so the driver doesn't have to type: the odometer number from the
//! dashboard photo, and everything on the fuel receipt: litres, amount, currency, station, date,
//! and the labelled details (receipt no., time, pump, attendant, product, unit price, payment
//! method, card, card transaction, card balances, status).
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
    let last: Option<i64> = crate::db::query_scalar("SELECT mileage FROM vehicles WHERE id = ?").bind(&id).fetch_one(&st.db).await?;
    let work = st.cfg.data_dir.join("ocr-work").join(format!("fuel-{}", new_id()));
    tokio::fs::create_dir_all(&work).await.map_err(anyhow::Error::from)?;
    // Removed however the request ends (also when the browser gives up waiting).
    struct Cleanup(PathBuf);
    impl Drop for Cleanup { fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); } }
    let _cleanup = Cleanup(work.clone());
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
    Ok(Json(out))
}

// ------------------------------------------------------------------ odometer

/// The odometer number on a dashboard photo. First the display reader (odometer.rs): it finds
/// rows of digits and reads each digit with a small CNN trained on 7-segment and printed digits.
/// If that finds nothing believable, Tesseract reads the rows it found, and last the whole photo
/// (inverted when dark, blurred so segments join, thresholded, digits only). The number seen
/// most often wins; one lower than the last reading (or impossibly far above it) is ignored.
pub async fn read_odometer(st: &AppState, data: &[u8], last: Option<i64>, work: &FsPath) -> Option<i64> {
    read_odometer_with(st.cfg.ocr.as_ref(), data, last, work).await
}

async fn read_odometer_with(tools: Option<&crate::state::OcrTools>, data: &[u8], last: Option<i64>, work: &FsPath) -> Option<i64> {
    let bytes = data.to_vec();
    let rows = tokio::task::spawn_blocking(move || image::load_from_memory(&bytes).ok().map(|i| super::odometer::find_rows(&i.to_luma8())).unwrap_or_default()).await.ok()?;
    let mut seen: std::collections::HashMap<i64, (u32, usize)> = Default::default();
    for (i, r) in rows.iter().enumerate() {
        let Some(d) = r.digits.as_deref().filter(|d| d.len() >= 4) else { continue };
        if let Ok(n) = d.parse::<i64>() { seen.entry(n).or_insert((0, d.len())).0 += if i == 0 { 20 } else { 8 }; }
    }
    if let Some(n) = pick_odometer(seen.clone(), last) && seen.get(&n).is_some_and(|s| s.0 >= 8) { return Some(n); }
    // A clear odometer below the last reading: show what the display says (the form then says
    // the reading can't go down) rather than guess another number.
    if let Some(n) = rows.first().and_then(|r| r.digits.as_deref()).filter(|d| (5..=7).contains(&d.len())).and_then(|d| d.parse().ok()) { return Some(n); }
    let tools = tools?;
    // Tesseract on the display rows found (dark digits on white), then on the whole photo.
    let mut files: Vec<PathBuf> = vec![];
    for (i, r) in rows.iter().take(4).enumerate() {
        let p = work.join(format!("odo-row{i}.png"));
        if r.crop.save(&p).is_ok() { files.push(p); }
    }
    let rows_found = files.len();
    let (bytes, dir) = (data.to_vec(), work.to_path_buf());
    files.extend(tokio::task::spawn_blocking(move || odometer_variants(&bytes, &dir)).await.ok()?);
    for (i, v) in files.iter().enumerate() {
        let weight = if i < rows_found { 3 } else { 1 };
        for psm in if i < rows_found { &["7", "8"][..] } else { &["11", "6", "7"][..] } {
            let Ok(txt) = crate::routes::receipts::ocr::run(&tools.tesseract, &[&v.to_string_lossy(), "stdout", "--psm", psm, "-c", "tessedit_char_whitelist=0123456789"], 60).await else { continue };
            for n in digit_runs(&String::from_utf8_lossy(&txt)) {
                seen.entry(n.0).or_insert((0, n.1)).0 += weight;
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

/// The fuel receipt, read while the driver waits: two quick Tesseract passes (block and column
/// layouts, which miss different lines) merged — about 2 seconds. A PDF goes through the full
/// receipt reader instead (at most 45 s). The receipt is read in full again in Receipts.
async fn read_receipt(st: &AppState, data: &[u8], work: &FsPath) -> Value {
    let pdf = data.starts_with(b"%PDF");
    let file = work.join(if pdf { "receipt.pdf" } else { "receipt.img" });
    if tokio::fs::write(&file, data).await.is_err() { return json!({}); }
    if !pdf && let Some(tools) = st.cfg.ocr.as_ref() {
        let f = file.to_string_lossy().to_string();
        let run = |psm: &'static str| {
            let f = f.clone();
            async move { crate::routes::receipts::ocr::run(&tools.tesseract, &[&f, "stdout", "--psm", psm], 40).await }
        };
        let (a, b) = tokio::join!(run("4"), run("6"));
        let texts: Vec<String> = [a, b].into_iter().flatten().map(|t| clean_lines(&String::from_utf8_lossy(&t))).filter(|t| !t.trim().is_empty()).collect();
        if !texts.is_empty() { return from_texts(&texts, quick_basics(&texts)); }
    }
    let tag = work.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let read = crate::routes::receipts::ocr::read_now(st, &file, if pdf { "application/pdf" } else { "image/jpeg" }, &tag);
    let Ok(Some(Ok(list))) = tokio::time::timeout(std::time::Duration::from_secs(45), read).await else { return json!({}) };
    let Some(r) = list.into_iter().next() else { return json!({}) };
    let base = json!({"station": r.shop, "date": r.date, "amount": r.total, "currency": r.currency, "receipt_number": r.number});
    from_texts(&[clean_lines(&r.raw)], base)
}

/// Adds the labelled details, litres and the not-valid warning to what was read. Earlier texts win.
fn from_texts(texts: &[String], mut out: Value) -> Value {
    let mut details = serde_json::Map::new();
    for t in texts {
        for (k, v) in fuel_details(t) { details.entry(k).or_insert(v); }
    }
    for (k, v) in &details {
        if out.get(k).is_none_or(|x| x.is_null()) { out[k] = v.clone(); }
    }
    // Litres: the quantity line; else the litres redeemed on a fuel card; else amount ÷ unit price.
    let price = details.get("unit_price").and_then(|v| v.as_str()).and_then(|v| v.parse::<f64>().ok()).filter(|p| *p > 0.0);
    let total = out.get("amount").and_then(|v| v.as_f64());
    let litres = texts.iter().find_map(|t| litres_in(t))
        .or_else(|| details.get("fuel_redeemed").and_then(|v| v.as_str()).and_then(litres_in))
        .or_else(|| total.zip(price).map(|(t, p)| (t / p * 100.0).round() / 100.0));
    out["litres"] = json!(litres);
    if texts.iter().any(|t| not_valid(t)) {
        out["warning"] = json!("This receipt says it isn’t valid for payment (sample, copy or training receipt). Use the real receipt.");
    }
    out
}

/// OCR of a photographed receipt puts noise at the edges ("== Pump: 04 =", "-— Date: …"):
/// trim it from every line.
fn clean_lines(text: &str) -> String {
    let junk = |c: char| c.is_whitespace() || "=-—–~_|‘’'\"`".contains(c);
    text.lines().map(|l| l.trim_matches(junk)).collect::<Vec<_>>().join("\n")
}

/// Total, currency, date and station from plain text (the quick read).
fn quick_basics(texts: &[String]) -> Value {
    let money = regex::Regex::new(r"(\d{1,3}(?:[ ,]\d{3})*|\d+)[.,](\d{2})\b").unwrap();
    let cur = regex::Regex::new(r"(?i)\b(USD|ZWG|ZIG|ZAR|ZWL|RTGS)\b|US\$|\$").unwrap();
    let total_line = regex::Regex::new(r"(?i)^(?:grand\s+|amount\s+)?(?:total|amount\s+due|to\s+pay)\b").unwrap();
    let date = regex::Regex::new(r"\b(\d{1,2})[/.\-](\d{1,2})[/.\-](20\d{2})\b").unwrap();
    let station = regex::Regex::new(r"(?i)\b(service\s+station|filling\s+station|service\s+cent(?:re|er)|petroleum|energy|garage|fuels?\s+(?:station|depot)|motorway)\b").unwrap();
    let code = |c: &regex::Captures| match c.get(1).map(|m| m.as_str().to_uppercase()) {
        Some(x) if x == "ZIG" => "ZWG".to_string(),
        Some(x) if x == "RTGS" => "ZWL".to_string(),
        Some(x) => x,
        None => "USD".to_string(),
    };
    let (mut amount, mut currency, mut on, mut shop) = (None, None, None, None);
    for t in texts {
        for l in t.lines() {
            if amount.is_none() && total_line.is_match(l) && !l.to_lowercase().contains("sub")
                && let Some(c) = money.captures_iter(l).last() {
                amount = format!("{}.{}", c[1].replace([' ', ','], ""), &c[2]).parse::<f64>().ok();
                currency = cur.captures(l).map(|c| code(&c));
            }
            if on.is_none() && let Some(c) = date.captures(l) {
                let (d, m, y) = (c[1].parse::<u32>().unwrap_or(0), c[2].parse::<u32>().unwrap_or(0), &c[3]);
                // Day first (as printed in Zimbabwe) unless that can't be a date.
                let (d, m) = if m > 12 && d <= 12 { (m, d) } else { (d, m) };
                if (1..=31).contains(&d) && (1..=12).contains(&m) { on = Some(format!("{y}-{m:02}-{d:02}")); }
            }
            if shop.is_none() && station.is_match(l) && l.chars().filter(|c| c.is_alphabetic()).count() >= 6 { shop = Some(l.trim().to_string()); }
        }
    }
    if currency.is_none() {
        currency = texts.iter().find_map(|t| cur.captures(t).map(|c| code(&c))).filter(|c| ["USD", "ZWG", "ZAR", "ZWL"].contains(&c.as_str()));
    }
    json!({"amount": amount, "currency": currency, "date": on, "station": shop})
}

/// Litres on a fuel receipt: "Quantity: 25.00 L", "Litres 32.50", "Qty 32.50", "32.50 LTRS".
/// A labelled quantity wins over any other "… L" (card balances are in litres too).
pub fn litres_in(text: &str) -> Option<f64> {
    let before = regex::Regex::new(r"(?i)\b(?:quantity|qty|litres?|liters?|ltrs?|volume|vol)\b[^\d\n]{0,12}(\d{1,4}[.,]\d{1,3})").unwrap();
    let after = regex::Regex::new(r"(?i)\b(\d{1,3}[.,]\d{1,3})\s*(?:l|lt|ltr|ltrs|litres?|liters?)\b").unwrap();
    let num = |s: &str| s.replace(',', ".").parse::<f64>().ok().filter(|v| *v > 0.5 && *v < 1500.0);
    before.captures(text).and_then(|c| num(&c[1])).or_else(|| after.captures(text).and_then(|c| num(&c[1])))
}

// ------------------------------------------------------------------ everything else on the receipt

/// What a fuel receipt says besides litres, amount, station and date — kept with the fill-up.
/// (column / JSON key, label). The card number is only ever kept as its last four digits.
pub const FUEL_DETAILS: &[(&str, &str)] = &[
    ("receipt_number", "Receipt no."), ("filled_time", "Time"), ("pump", "Pump"), ("attendant", "Attendant"),
    ("product", "Product"), ("unit_price", "Unit price"), ("payment_method", "Payment method"), ("card_last4", "Card (last 4)"),
    ("card_transaction", "Card transaction"), ("card_balance_before", "Card balance before"), ("fuel_redeemed", "Fuel redeemed"),
    ("card_balance_after", "Card balance after"), ("payment_status", "Status"),
];

/// Reads the labelled lines of a fuel receipt ("Pump: 04", "Card No: **** 4821", …). OCR may
/// drop the colon or double the spaces, so labels are matched loosely and values stop at the
/// end of the line.
pub fn fuel_details(text: &str) -> serde_json::Map<String, Value> {
    let mut out = serde_json::Map::new();
    let find = |pat: &str| regex::Regex::new(&format!(r"(?im)^[^A-Za-z0-9\n]*{pat}")).unwrap().captures(text).map(|c| c[1].trim().trim_end_matches(['.', ',']).to_string()).filter(|v| !v.is_empty());
    let amount = r"(\d{1,6}[.,]\d{2,3})";
    let mut put = |k: &str, v: Option<String>| { if let Some(v) = v { out.insert(k.into(), json!(v)); } };
    put("receipt_number", find(r"(?:receipt|invoice|bill|slip)\s*(?:no|num|number|#)\.?\s*[:#]?\s*([A-Z0-9][A-Z0-9\-/]{2,})"));
    put("filled_time", find(r"time\s*[:.]?\s*(\d{1,2}[:.]\d{2}(?:[:.]\d{2})?(?:\s*[AP]M)?)").map(|t| t.replace('.', ":")));
    put("pump", find(r"pump\s*(?:no|number)?\.?\s*[:#]?\s*(\d{1,3})\b"));
    put("attendant", find(r"(?:attendant|cashier|served\s+by|operator)\s*[:.]?\s*([A-Za-z][A-Za-z .'\-]{1,30}?)\s*$"));
    put("product", find(r"(?:product|fuel\s*type|grade|fuel)\s*[:.]?\s*((?:petrol|diesel|blend|unleaded|ulp|lrp|paraffin|e\d{1,2}|d\d{2})[A-Za-z0-9 \-]{0,20}?)\s*$")
        .or_else(|| regex::Regex::new(r"(?i)\b(petrol|diesel|blend|unleaded(?:\s*\d{2})?|paraffin|ulp\s*\d{2}|d50)\b").unwrap().captures(text).map(|c| c[1].to_string())));
    put("unit_price", find(&format!(r"(?:unit\s*price|price\s*(?:/|per)\s*(?:l|litre|liter)|rate|price)\s*[:.]?\s*(?:[A-Z]{{3}}\s*)?{amount}")).map(|v| v.replace(',', ".")));
    put("payment_method", find(r"(?:payment\s*(?:method|type)?|paid\s*(?:by|with)|tender(?:\s*type)?)\s*[:.]?\s*([A-Za-z][A-Za-z0-9 /&\-]{1,30}?)\s*$"));
    put("card_last4", find(r"card\s*(?:no|num|number|#)\.?\s*[:#]?[^\n]*?(\d{4})\b[^\d\n]{0,4}$"));
    put("card_transaction", find(r"(?:card\s*)?(?:transaction|txn|trans|trx)\s*(?:no|id|ref|#)?\.?\s*[:#]?\s*([A-Z0-9][A-Z0-9\-/]{3,})\s*$"));
    let litres_or_money = |label: &str| find(&format!(r"{label}\s*[:.]?\s*((?:[A-Z]{{3}}\s*)?\d{{1,6}}[.,]\d{{1,3}}(?:\s*(?:L|LT|LTR|LTRS|litres?))?)\b"));
    put("card_balance_before", litres_or_money(r"(?:card\s*)?(?:balance|bal)\.?\s*(?:before|prev(?:ious)?|opening|b/?f)"));
    put("fuel_redeemed", litres_or_money(r"(?:fuel\s*)?(?:redeemed|used|dispensed)"));
    put("card_balance_after", litres_or_money(r"(?:card\s*)?(?:balance|bal)\.?\s*(?:after|new|closing|remaining|c/?f)"));
    put("payment_status", find(r"(?:status|result|auth(?:orisation|orization)?)\s*[:.]?\s*(approved|declined|successful|success|failed|accepted|paid|pending)\b").map(|s| s.to_uppercase()));
    out
}

/// "SAMPLE RECEIPT – NOT VALID…", "TRAINING MODE", "COPY": a receipt that isn't proof of payment.
pub fn not_valid(text: &str) -> bool {
    regex::Regex::new(r"(?i)not\s+valid|sample\s+receipt|training\s+mode|void\b|not\s+a\s+(?:tax\s+)?(?:invoice|receipt)").unwrap().is_match(text)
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

    const REDAN: &str = "Redan\nFueling Your Tomorrow\nREDAN SERVICE STATION\nEastlea, Harare\n-----------\nSAMPLE RECEIPT - NOT VALID FOR PAYMENT\n-----------\n\
Receipt No:   RF-TEST-009184\nDate:         26/11/2026\nTime:         15:12:38\nPump:         04\nAttendant:    Tawanda\n-----------\n\
Product:      Petrol\nQuantity:     25.00 L\nUnit Price:   USD 1.55/L\n-----------\nTotal:            USD 38.75\n-----------\n\
Payment Method:  REDAN FUEL CARD\nCard No:         **** **** **** 4821\nCard Transaction: FC-781204\n\
Card Balance Before:  60.00 L\nFuel Redeemed:        25.00 L\nCard Balance After:   35.00 L\nStatus:          APPROVED\nPIN:             NOT PRINTED\n\
Thank you for choosing Redan.\nDrive safely.";

    #[test]
    fn everything_on_a_fuel_card_receipt_is_read() {
        let d = fuel_details(REDAN);
        let get = |k: &str| d.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
        assert_eq!(get("receipt_number"), "RF-TEST-009184");
        assert_eq!(get("filled_time"), "15:12:38");
        assert_eq!(get("pump"), "04");
        assert_eq!(get("attendant"), "Tawanda");
        assert_eq!(get("product"), "Petrol");
        assert_eq!(get("unit_price"), "1.55");
        assert_eq!(get("payment_method"), "REDAN FUEL CARD");
        assert_eq!(get("card_last4"), "4821");
        assert_eq!(get("card_transaction"), "FC-781204");
        assert_eq!(get("card_balance_before"), "60.00 L");
        assert_eq!(get("fuel_redeemed"), "25.00 L");
        assert_eq!(get("card_balance_after"), "35.00 L");
        assert_eq!(get("payment_status"), "APPROVED");
        // The quantity, not a card balance, is the litres filled.
        assert_eq!(litres_in(REDAN), Some(25.0));
        // OCR often reads the masking stars as letters.
        assert_eq!(fuel_details("Card No: KEK KEKE KKK 4821\n").get("card_last4").and_then(|v| v.as_str()), Some("4821"));
        assert!(not_valid(REDAN));
        assert!(!not_valid("Total USD 20.00 Thank you"));
    }

    /// What Tesseract made of a photo of the Redan receipt (column layout, then block layout).
    #[test]
    fn a_photographed_receipt_is_read_through_the_noise() {
        let block = clean_lines("== Fueling Your Tomorrow\n= REDAN SERVICE STATION\n== Eastlea, Harare =\n= SAMPLE RECEIPT - NOT VALID FOR PAYMENT\n== Receipt No: RF-TEST-009184 =\n=— Date: 26/11/2026 ==\n== Time: 15512828 =\n= Attendant: Tawanda =\n=— Product: Petrol =\n== Quantity: 25.00 1 =\n= Unit Price: USD 1.55/L ==\n= Total: USD 38.75\n=— Payment Method: REDAN FUEL CARD\n= Card No: RRR ORK keEK 1891 z=\n-— Card Transaction: FC-781204 ==\n= Card Balance Before: 60.00 L =\n=~ fuel Redeemed: 25.00 L —\n= Card Balance After: 35.00 L =\n= Status: APPROVED ==");
        let columns = clean_lines("Time: 15:12:38\nPump: 04\nQuantity:\nCard No: RAKK KKKK KKK 4821");
        let texts = vec![columns, block];
        let r = from_texts(&texts, quick_basics(&texts));
        let s = |k: &str| r[k].as_str().unwrap_or("").to_string();
        assert_eq!(s("station"), "REDAN SERVICE STATION");
        assert_eq!(s("date"), "2026-11-26");
        assert_eq!(s("currency"), "USD");
        assert_eq!(r["amount"].as_f64(), Some(38.75));
        assert_eq!(r["litres"].as_f64(), Some(25.0));
        assert_eq!(s("filled_time"), "15:12:38");
        assert_eq!(s("pump"), "04");
        assert_eq!(s("card_last4"), "4821");
        assert_eq!(s("receipt_number"), "RF-TEST-009184");
        assert_eq!(s("attendant"), "Tawanda");
        assert_eq!(s("product"), "Petrol");
        assert_eq!(s("unit_price"), "1.55");
        assert_eq!(s("payment_method"), "REDAN FUEL CARD");
        assert_eq!(s("card_transaction"), "FC-781204");
        assert_eq!(s("payment_status"), "APPROVED");
        assert_eq!(s("card_balance_before"), "60.00 L");
        assert_eq!(s("fuel_redeemed"), "25.00 L");
        assert_eq!(s("card_balance_after"), "35.00 L");
        assert!(r["warning"].is_string());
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
        let tools = crate::routes::receipts::ocr::detect_tools();
        let work = std::env::temp_dir().join("co-odo-check");
        let _ = std::fs::create_dir_all(&work);
        let last = std::env::var("ODO_LAST").ok().and_then(|v| v.parse().ok());
        println!("ODOMETER {:?}", read_odometer_with(tools.as_ref(), &std::fs::read(f).unwrap(), last, &work).await);
    }
}
