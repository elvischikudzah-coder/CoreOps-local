//! A device's reading of a receipt (sent with the upload by a Vantora app).
//!
//! The Vantora phone app reads every receipt photo on the phone (Google ML Kit, works offline),
//! and the Windows app reads photos on the PC (Windows' own text reader); each sends what it
//! found with the upload. That reading is kept exactly as it is: the server does
//! not read phone photos again (each device reads its own receipts).

use serde::Deserialize;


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
        // Dates as phones write them (2026-10-22, 22/10/2026, 22-10-2026, 22.10.2026, 22 Oct 2026…) → 2026-10-22.
        p.date = tidy(&p.date, 24).and_then(|d| {
            ["%Y-%m-%d", "%Y/%m/%d", "%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%d/%m/%y", "%d %b %Y", "%d %B %Y", "%b %d, %Y", "%Y%m%d"]
                .iter().find_map(|f| chrono::NaiveDate::parse_from_str(d.trim(), f).ok()).map(|x| x.format("%Y-%m-%d").to_string())
        });
        p.time = tidy(&p.time, 8).map(|t| t.chars().take(5).collect::<String>()).filter(|t| t.len() == 5 && t.as_bytes()[2] == b':');
        p.currency = tidy(&p.currency, 3).map(|c| c.to_uppercase()).filter(|c| ["USD", "ZWG", "ZAR", "EUR", "GBP", "ZWL"].contains(&c.as_str()));
        p.total = tidy(&p.total, 20).filter(|t| t.parse::<f64>().is_ok_and(|v| v > 0.0 && v < 10_000_000.0));
        p.lines.truncate(200);
        for l in p.lines.iter_mut() { l.truncate(200); }
        Some(p)
    }

}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn phone_dates_in_any_usual_format_are_kept() {
        for d in ["2026-10-22", "22/10/2026", "22-10-2026", "22.10.2026", "22 Oct 2026", "22 October 2026"] {
            let p = PhoneReading::parse(&format!(r#"{{"date":"{d}","total":"1845.00","currency":"zwg","time":"09:17:44"}}"#)).unwrap();
            assert_eq!(p.date.as_deref(), Some("2026-10-22"), "{d}");
            assert_eq!(p.time.as_deref(), Some("09:17"));
            assert_eq!(p.currency.as_deref(), Some("ZWG"));
        }
        assert!(PhoneReading::parse(r#"{"date":"31/02/2026"}"#).unwrap().date.is_none(), "impossible dates are dropped");
    }
}
