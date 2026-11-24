//! Combining the phone's reading with the server's.
//!
//! The CoreOps app reads every receipt photo on the phone (Google ML Kit, works offline) and
//! sends what it found with the upload. The server reads the photo again (Tesseract). This
//! module merges the two, field by field:
//!
//! * a field only one reader found is used, with a note saying where it came from;
//! * when the readers disagree, the phone's value is used (it reads faint print better in our
//!   tests), the confidence drops to low and both values are shown so a person checks it;
//! * when the server found no receipt at all, the phone's reading is used on its own, marked
//!   low confidence, so the receipt still reaches review instead of failing.

use serde::Deserialize;

use super::reader::Receipt;

#[derive(Debug, Default, Clone, Deserialize)]
pub struct PhoneReading {
    pub shop: Option<String>,
    pub number: Option<String>,
    pub date: Option<String>,
    pub time: Option<String>,
    pub currency: Option<String>,
    pub total: Option<String>,
    #[serde(default)]
    pub lines: Vec<String>,
}

impl PhoneReading {
    /// Parses and cleans what the phone sent (limits sizes; drops values that don't look right).
    pub fn parse(json: &str) -> Option<PhoneReading> {
        if json.len() > 16_000 { return None; }
        let mut p: PhoneReading = serde_json::from_str(json).ok()?;
        let tidy = |v: &Option<String>, max: usize| v.as_deref().map(str::trim).filter(|s| !s.is_empty() && s.len() <= max).map(String::from);
        p.shop = tidy(&p.shop, 80);
        p.number = tidy(&p.number, 40);
        p.date = tidy(&p.date, 10).filter(|d| chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").is_ok());
        p.time = tidy(&p.time, 5).filter(|t| t.len() == 5 && t.as_bytes()[2] == b':');
        p.currency = tidy(&p.currency, 3).map(|c| c.to_uppercase()).filter(|c| ["USD", "ZWG", "ZAR", "EUR", "GBP", "ZWL"].contains(&c.as_str()));
        p.total = tidy(&p.total, 20).filter(|t| t.parse::<f64>().is_ok_and(|v| v > 0.0 && v < 10_000_000.0));
        p.lines.truncate(200);
        for l in p.lines.iter_mut() { l.truncate(200); }
        Some(p)
    }

    fn total(&self) -> Option<f64> { self.total.as_deref().and_then(|t| t.parse().ok()) }
}

fn same(a: &str, b: &str) -> bool {
    let n = |s: &str| s.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase();
    n(a) == n(b)
}

/// Merges the phone's reading into the server's receipts (pure, for tests).
pub fn merge(list: &mut Vec<Receipt>, phone: &PhoneReading) {
    // Nothing usable from the phone.
    if phone.total.is_none() && phone.shop.is_none() && phone.number.is_none() && phone.date.is_none() { return; }
    if list.is_empty() {
        list.push(Receipt {
            page: 1,
            shop: phone.shop.clone(),
            number: phone.number.clone(),
            date: phone.date.clone(),
            time: phone.time.clone(),
            currency: phone.currency.clone(),
            total: phone.total(),
            total_found: phone.total.is_some(),
            confidence: "low".into(),
            notes: vec!["Read on the phone only — the server could not read this photo. Check every field against the receipt.".into()],
            raw: phone.lines.join("\n"),
            ..Default::default()
        });
        return;
    }
    // A photo from the app holds one receipt; with several, leave the server's split alone.
    if list.len() != 1 { return; }
    let r = &mut list[0];
    let mut from_phone: Vec<&str> = vec![];
    let mut differ: Vec<String> = vec![];
    macro_rules! field {
        ($label:expr, $server:expr, $phone:expr) => {
            match ($server.clone(), $phone.clone()) {
                (None, Some(p)) => { $server = Some(p); from_phone.push($label); }
                (Some(s), Some(p)) if !same(&s, &p) => { differ.push(format!("{}: server read “{}”, phone read “{}”", $label, s, p)); $server = Some(p); }
                _ => {}
            }
        };
    }
    field!("shop", r.shop, phone.shop);
    field!("receipt number", r.number, phone.number);
    field!("date", r.date, phone.date);
    field!("time", r.time, phone.time);
    field!("currency", r.currency, phone.currency);
    match (r.total, phone.total()) {
        (None, Some(p)) => { r.total = Some(p); r.total_found = true; from_phone.push("total"); }
        (Some(s), Some(p)) if (s - p).abs() > 0.004 => { differ.push(format!("total: server read {s:.2}, phone read {p:.2}")); r.total = Some(p); }
        _ => {}
    }
    if !from_phone.is_empty() {
        r.notes.push(format!("Read on the phone: {}.", from_phone.join(", ")));
    }
    if !differ.is_empty() {
        r.notes.push(format!("The two readings differ — check against the receipt ({}).", differ.join("; ")));
        r.confidence = "low".into();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn phone() -> PhoneReading {
        PhoneReading::parse(r#"{"shop":"Sunrise Hardware","number":"SH-193087","date":"2026-10-22","time":"09:17","currency":"ZWG","total":"1845.00","lines":["SUNRISE HARDWARE"]}"#).unwrap()
    }

    #[test]
    fn phone_fills_a_failed_read() {
        let mut list = vec![];
        merge(&mut list, &phone());
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].total, Some(1845.0));
        assert_eq!(list[0].confidence, "low");
        assert!(list[0].notes[0].contains("phone only"));
    }

    #[test]
    fn disagreement_is_flagged_and_missing_fields_are_filled() {
        let mut list = vec![Receipt { shop: Some("Sunrise Hardware".into()), total: Some(1845.6), number: Some("SH-193087".into()), confidence: "medium".into(), ..Default::default() }];
        merge(&mut list, &phone());
        let r = &list[0];
        assert_eq!(r.total, Some(1845.0));
        assert_eq!(r.date.as_deref(), Some("2026-10-22"));
        assert_eq!(r.confidence, "low");
        assert!(r.notes.iter().any(|n| n.contains("server read 1845.60, phone read 1845.00")));
        assert!(r.notes.iter().any(|n| n.contains("date") && n.starts_with("Read on the phone")));
    }

    #[test]
    fn agreement_changes_nothing() {
        let mut list = vec![Receipt { shop: Some("SUNRISE HARDWARE".into()), total: Some(1845.0), number: Some("SH-193087".into()), date: Some("2026-10-22".into()),
            time: Some("09:17".into()), currency: Some("ZWG".into()), confidence: "high".into(), ..Default::default() }];
        merge(&mut list, &phone());
        assert_eq!(list[0].confidence, "high");
        assert!(list[0].notes.is_empty());
    }

    #[test]
    fn bad_values_are_dropped() {
        let p = PhoneReading::parse(r#"{"date":"22/10/2026","time":"9pm","currency":"XYZ","total":"abc"}"#).unwrap();
        assert!(p.date.is_none() && p.time.is_none() && p.currency.is_none() && p.total.is_none());
    }
}
