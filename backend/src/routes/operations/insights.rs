//! Vehicle monitoring: the service schedule for the whole fleet, and per vehicle its fuel use per
//! month, an estimate of its value (depreciation) and the problems it is likely to have next.
//!
//! The predictions learn from the company's own records and get better as garages record more:
//! • Part lifetimes: the distance between two replacements of the same part on the same vehicle,
//!   across the fleet (median), blended with a typical lifetime while there is little history.
//! • Problem areas: how often each kind of problem (driver reports and repairs) happens per km on
//!   similar vehicles (same make and model, else the fleet), shrunk towards that rate for a
//!   vehicle with little history, then the chance of at least one in the next 10,000 km.
//! • Value: declining balance from the purchase price; the yearly rate depends on the vehicle
//!   type, how much it is driven and how often it needs repairs compared with the fleet.
//! Fleet Managers (ops.fleet) and the people they add as Monitors (ops.fleet_insights) see it.

use std::collections::BTreeMap;

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    routing::{delete, get},
};
use chrono::{Datelike, Duration, NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    auth::AuthUser,
    db::{all, one},
    error::{AppError, AppResult, bad},
    state::AppState,
};

use super::vehicles::{ServiceInput, fuel_rows, service_status};

// ================================================================== parts (pure)

/// (category, typical lifetime km, typical lifetime months, words that identify it)
pub const PARTS: &[(&str, Option<i64>, Option<i64>, &[&str])] = &[
    ("Engine oil and filter", Some(10_000), Some(12), &["oil"]),
    ("Air filter", Some(20_000), Some(24), &["air filter", "air cleaner"]),
    ("Fuel filter", Some(40_000), Some(36), &["fuel filter", "diesel filter"]),
    ("Brake pads", Some(40_000), None, &["pad"]),
    ("Brake discs", Some(80_000), None, &["disc", "rotor"]),
    ("Tyres", Some(50_000), Some(60), &["tyre", "tire"]),
    ("Battery", None, Some(36), &["battery"]),
    ("Spark plugs", Some(40_000), None, &["spark", "plug"]),
    ("Timing belt", Some(100_000), Some(72), &["timing", "cambelt", "cam belt"]),
    ("Clutch", Some(120_000), None, &["clutch"]),
    ("Shock absorbers", Some(80_000), None, &["shock", "absorber", "strut"]),
    ("Wiper blades", None, Some(12), &["wiper"]),
    ("Coolant", Some(60_000), Some(36), &["coolant", "radiator"]),
    ("Wheel bearings", Some(100_000), None, &["bearing"]),
    ("Alternator", None, None, &["alternator"]),
    ("Starter motor", None, None, &["starter"]),
    ("Exhaust", None, None, &["exhaust", "silencer", "muffler"]),
    ("Lights and bulbs", None, None, &["bulb", "lamp", "light"]),
    ("Other", None, None, &[]),
];

/// The part category for a part written in free text ("Front brake pads" → "Brake pads").
pub fn classify(part: &str) -> &'static str {
    let p = part.to_lowercase();
    if let Some((c, ..)) = PARTS.iter().find(|(c, ..)| c.to_lowercase() == p) { return c; }
    PARTS.iter().find(|(_, _, _, words)| words.iter().any(|w| p.contains(w))).map(|(c, ..)| *c).unwrap_or("Other")
}

fn median(v: &mut [i64]) -> Option<i64> {
    if v.is_empty() { return None; }
    v.sort_unstable();
    let n = v.len();
    Some(if n % 2 == 1 { v[n / 2] } else { (v[n / 2 - 1] + v[n / 2]) / 2 })
}

/// Lifetime in km learned from observed intervals, blended with the typical lifetime:
/// with no history the typical value, with many observations the fleet's own median.
pub fn learned_km(observed: &[i64], typical_km: Option<i64>) -> Option<i64> {
    const PRIOR: f64 = 3.0;
    let mut v: Vec<i64> = observed.iter().copied().filter(|k| *k > 500).collect();
    let n = v.len() as f64;
    match (median(&mut v), typical_km) {
        (Some(m), Some(t)) => Some(((n * m as f64 + PRIOR * t as f64) / (n + PRIOR)).round() as i64),
        (Some(m), None) if n >= 2.0 => Some(m),
        (_, t) => t,
    }
}

/// Chance of at least one problem in the next `km`, from a per-km rate (Poisson).
pub fn chance(rate_per_km: f64, km: f64) -> f64 {
    1.0 - (-rate_per_km * km).exp()
}

/// Shrinks a vehicle's own rate (events / km) towards the rate of similar vehicles.
pub fn shrunk_rate(events: f64, km: f64, peer_rate: f64) -> f64 {
    const STRENGTH: f64 = 2.0; // worth two events of the peers' experience
    if peer_rate <= 0.0 { return if km > 0.0 { events / km } else { 0.0 }; }
    (events + STRENGTH) / (km + STRENGTH / peer_rate)
}

/// Yearly depreciation rate from the type, the yearly distance and the repair rate compared with
/// the fleet (1.0 = like the fleet).
pub fn depreciation_rate(vtype: &str, km_per_year: f64, repair_ratio: f64) -> f64 {
    let base = match vtype { "Car" => 0.15, "Pickup" => 0.12, "Truck" => 0.12, "Van" => 0.15, "Motorbike" => 0.20, _ => 0.15 };
    let usage = 0.02 * ((km_per_year - 20_000.0) / 10_000.0).clamp(-1.0, 2.0);
    let condition = 0.015 * (repair_ratio - 1.0).clamp(-1.0, 2.0);
    (base + usage + condition).clamp(0.08, 0.35)
}

/// Value after `years` at a yearly rate; never below 10% of the price.
pub fn value_after(price: f64, rate: f64, years: f64) -> f64 {
    (price * (1.0 - rate).powf(years.max(0.0))).max(price * 0.10)
}

// ================================================================== access

fn can_view(u: &AuthUser) -> AppResult<()> {
    u.require_any(&[("ops.fleet", "view"), ("ops.fleet_insights", "view")])
}

fn day(s: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(s.get(..10)?, "%Y-%m-%d").ok()
}

// ================================================================== service schedule

/// One row per vehicle: registration, driver (the car owner), odometer, km left to the next
/// service. Sorted with the most urgent first.
async fn schedule(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    can_view(&u)?;
    let rows = all(crate::db::query(
        "SELECT v.id, v.registration, v.make, v.model, v.year, v.vtype, v.status, v.department,
                GREATEST(COALESCE(v.mileage,0), COALESCE((SELECT MAX(reading) FROM vehicle_mileage_logs m WHERE m.vehicle_id = v.id AND m.status = 'Accepted'),0)) AS mileage,
                v.service_interval_km, v.service_interval_months, v.last_service_date, v.last_service_km, v.next_service,
                (SELECT string_agg(u.name, ', ') FROM vehicle_assignments a JOIN users u ON u.id = a.user_id WHERE a.vehicle_id = v.id AND a.ended_at IS NULL) AS owner,
                (SELECT string_agg(u.email, ', ') FROM vehicle_assignments a JOIN users u ON u.id = a.user_id WHERE a.vehicle_id = v.id AND a.ended_at IS NULL) AS owner_email,
                (SELECT g.name FROM garage_jobs j JOIN garage_partners g ON g.id = j.garage_id WHERE j.vehicle_id = v.id ORDER BY j.opened_at DESC LIMIT 1) AS last_garage,
                (SELECT COUNT(*) FROM garage_jobs j WHERE j.vehicle_id = v.id AND j.ready_for_collection = 1) AS ready
         FROM vehicles v WHERE v.tenant_id = ? AND v.status != 'Retired' ORDER BY v.registration",
    ).bind(&u.tenant_id), &st.db).await?;
    let today = Utc::now().date_naive();
    let mut items = Vec::with_capacity(rows.len());
    for mut v in rows {
        let s = service_status(&ServiceInput {
            today, mileage: v["mileage"].as_i64(), interval_km: v["service_interval_km"].as_i64(), interval_months: v["service_interval_months"].as_i64(),
            last_date: v["last_service_date"].as_str(), last_km: v["last_service_km"].as_i64(), next_service: v["next_service"].as_str(), km_per_day: None,
        });
        v["due_km"] = s["due_km"].clone();
        v["km_left"] = s["km_left"].clone();
        v["due_date"] = s["due_date"].clone();
        v["days_left"] = s["days_left"].clone();
        v["service_status"] = s["status"].clone();
        items.push(v);
    }
    // Most urgent first: least km left (unknown last).
    items.sort_by_key(|v| v["km_left"].as_i64().unwrap_or(i64::MAX));
    Ok(Json(json!({"items": items})))
}

// ================================================================== vehicle insights

#[derive(Deserialize)]
struct Period { from: Option<String>, to: Option<String> }

/// Accepted odometer readings and garage mileages: the earliest known reading (for the km a
/// vehicle has been observed over).
async fn first_known_km(st: &AppState, vehicle: &str) -> Option<i64> {
    crate::db::query_scalar("SELECT MIN(km) FROM (SELECT MIN(reading) AS km FROM vehicle_mileage_logs WHERE vehicle_id = ? AND status = 'Accepted'
                         UNION ALL SELECT MIN(mileage_at_service) FROM garage_jobs WHERE vehicle_id = ?)")
        .bind(vehicle).bind(vehicle).fetch_one(&st.db).await.ok().flatten()
}

async fn insights(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Query(p): Query<Period>) -> AppResult<Json<Value>> {
    can_view(&u)?;
    let t = &u.tenant_id;
    let v = one(crate::db::query("SELECT * FROM vehicles WHERE id = ? AND tenant_id = ?").bind(&id).bind(t), &st.db).await?.ok_or(AppError::NotFound)?;
    let today = Utc::now().date_naive();
    let from = match p.from.as_deref().filter(|s| !s.is_empty()) { Some(s) => day(s).ok_or_else(|| bad("From: enter a valid date."))?, None => today - Duration::days(365) };
    let to = match p.to.as_deref().filter(|s| !s.is_empty()) { Some(s) => day(s).ok_or_else(|| bad("To: enter a valid date."))?, None => today };
    if from > to { return Err(bad("The period must start before it ends.")); }

    // ---- odometer and usage
    let latest: Option<i64> = crate::db::query_scalar("SELECT MAX(reading) FROM vehicle_mileage_logs WHERE vehicle_id = ? AND status = 'Accepted'").bind(&id).fetch_one(&st.db).await?;
    let mileage = [v["mileage"].as_i64(), latest].into_iter().flatten().max().unwrap_or(0);
    let first = first_known_km(&st, &id).await.unwrap_or(0).min(mileage);
    let observed_km = ((mileage - first) as f64).max(1_000.0);
    let since = v["purchase_date"].as_str().and_then(day)
        .or_else(|| v["year"].as_i64().and_then(|y| NaiveDate::from_ymd_opt(y as i32, 1, 1)))
        .or_else(|| v["created_at"].as_str().and_then(day)).unwrap_or(today);
    let age_years = ((today - since).num_days() as f64 / 365.25).max(0.1);
    let km_per_year = mileage as f64 / age_years;
    let km_per_day = km_per_year / 365.25;

    // ---- fuel per month in the period
    let fuel = fuel_rows(&st, t, Some(&id), None).await?;
    let mut months: BTreeMap<String, (f64, f64, i64, i64)> = BTreeMap::new(); // litres, amount, km, fills
    let mut m = NaiveDate::from_ymd_opt(from.year(), from.month(), 1).unwrap_or(from);
    while m <= to {
        months.insert(m.format("%Y-%m").to_string(), (0.0, 0.0, 0, 0));
        m = m.checked_add_months(chrono::Months::new(1)).unwrap_or(to + Duration::days(1));
    }
    for f in &fuel {
        let Some(d) = f["filled_on"].as_str().and_then(day) else { continue };
        if d < from || d > to { continue; }
        let e = months.entry(d.format("%Y-%m").to_string()).or_default();
        e.0 += f["litres"].as_f64().unwrap_or(0.0);
        e.1 += f["amount"].as_f64().unwrap_or(0.0);
        e.2 += f["distance"].as_i64().unwrap_or(0);
        e.3 += 1;
    }
    let r1 = |x: f64| (x * 10.0).round() / 10.0;
    let r2 = |x: f64| (x * 100.0).round() / 100.0;
    let month_rows: Vec<Value> = months.iter().map(|(k, (l, a, km, n))| json!({
        "month": k, "litres": r1(*l), "amount": r2(*a), "km": km, "fills": n,
        "km_per_litre": if *l > 0.0 && *km > 0 { Some(r1(*km as f64 / l)) } else { None },
    })).collect();
    let (tl, ta, tk, tn) = months.values().fold((0.0, 0.0, 0i64, 0i64), |a, b| (a.0 + b.0, a.1 + b.1, a.2 + b.2, a.3 + b.3));
    let n_months = months.len().max(1) as f64;
    let fuel_out = json!({
        "from": from.to_string(), "to": to.to_string(), "months": month_rows,
        "totals": {"litres": r1(tl), "amount": r2(ta), "km": tk, "fills": tn, "litres_per_month": r1(tl / n_months), "amount_per_month": r2(ta / n_months),
                   "km_per_litre": if tl > 0.0 && tk > 0 { Some(r1(tk as f64 / tl)) } else { None },
                   "cost_per_km": if tk > 0 { Some((ta / tk as f64 * 1000.0).round() / 1000.0) } else { None }},
    });

    // ---- part lifetimes learned from the fleet
    let parts: Vec<(String, String, Option<i64>, String)> = crate::db::query_as(
        "SELECT vehicle_id, category, mileage, fitted_on FROM garage_job_parts WHERE tenant_id = ? AND action = 'Replaced' ORDER BY vehicle_id, category, mileage")
        .bind(t).fetch_all(&st.db).await?;
    let mut intervals: BTreeMap<String, Vec<i64>> = BTreeMap::new();
    let mut month_intervals: BTreeMap<String, Vec<i64>> = BTreeMap::new();
    let mut last: BTreeMap<String, (Option<i64>, String)> = BTreeMap::new();
    for w in parts.windows(2) {
        let (a, b) = (&w[0], &w[1]);
        if a.0 != b.0 || a.1 != b.1 { continue; }
        if let (Some(x), Some(y)) = (a.2, b.2) { if y > x { intervals.entry(a.1.clone()).or_default().push(y - x); } }
        if let (Some(x), Some(y)) = (day(&a.3), day(&b.3)) { let mo = (y - x).num_days() / 30; if mo > 0 { month_intervals.entry(a.1.clone()).or_default().push(mo); } }
    }
    for p in parts.iter().filter(|p| p.0 == id) { last.insert(p.1.clone(), (p.2, p.3.clone())); }
    let mut forecast = vec![];
    for (cat, tk, tm, _) in PARTS {
        if tk.is_none() && tm.is_none() { continue; }
        let obs = intervals.get(*cat).map(Vec::as_slice).unwrap_or(&[]);
        let life_km = learned_km(obs, *tk);
        let life_mo = match month_intervals.get(*cat) { Some(v) if v.len() >= 2 => median(&mut v.clone()), _ => *tm };
        let Some((last_km, last_on)) = last.get(*cat).cloned() else {
            // Never recorded on this vehicle: only worth a check once it is past a lifetime.
            if life_km.is_some_and(|l| mileage >= l) || life_mo.is_some_and(|l| age_years * 12.0 >= l as f64) {
                forecast.push(json!({"part": cat, "status": "Check", "note": "No replacement recorded. Ask the garage to check it at the next visit.",
                    "life_km": life_km, "life_months": life_mo, "learned_from": obs.len()}));
            }
            continue;
        };
        let due_km = life_km.zip(last_km).map(|(l, k)| k + l);
        let km_left = due_km.map(|d| d - mileage);
        let due_by_date = life_mo.and_then(|l| day(&last_on)?.checked_add_months(chrono::Months::new(l as u32)));
        let by_km_date = km_left.filter(|_| km_per_day > 0.0).map(|k| today + Duration::days((k as f64 / km_per_day) as i64));
        let due_on = match (by_km_date, due_by_date) { (Some(a), Some(b)) => Some(a.min(b)), (a, b) => a.or(b) };
        let days_left = due_on.map(|d| (d - today).num_days());
        let status = match (km_left, days_left) {
            (Some(k), _) if k < 0 => "Overdue",
            (_, Some(d)) if d < 0 => "Overdue",
            (Some(k), _) if k <= life_km.unwrap_or(0) / 10 + 1_000 => "Due soon",
            (_, Some(d)) if d <= 45 => "Due soon",
            _ => "OK",
        };
        forecast.push(json!({"part": cat, "status": status, "last_km": last_km, "last_on": last_on, "life_km": life_km, "life_months": life_mo,
            "due_km": due_km, "km_left": km_left, "due_on": due_on.map(|d| d.to_string()), "days_left": days_left, "learned_from": obs.len()}));
    }
    let rank = |s: &str| match s { "Overdue" => 0, "Due soon" => 1, "Check" => 2, _ => 3 };
    forecast.sort_by_key(|f| (rank(f["status"].as_str().unwrap_or("")), f["km_left"].as_i64().unwrap_or(i64::MAX)));

    // ---- problem areas: driver reports and repair parts, per km, against similar vehicles
    let area_of = |cat: &str| -> &'static str {
        match cat {
            "Brake pads" | "Brake discs" | "Brakes" => "Brakes",
            "Tyres" => "Tyres",
            "Battery" | "Alternator" | "Starter motor" | "Lights and bulbs" | "Electrical" | "Lights" | "Warning light" => "Electrical",
            "Clutch" => "Clutch and gearbox",
            "Shock absorbers" | "Wheel bearings" => "Suspension and wheels",
            "Coolant" | "Air conditioning" => "Cooling and air conditioning",
            "Body damage" | "Accident" => "Body and accidents",
            "Fuel or leaks" | "Fuel filter" | "Exhaust" => "Fuel and exhaust",
            _ => "Engine and mechanical",
        }
    };
    // Events per vehicle and area (a report and the repair it led to count once).
    let events: Vec<(String, String)> = crate::db::query_as(
        "SELECT i.vehicle_id, i.category FROM vehicle_issues i WHERE i.tenant_id = ? AND i.status != 'Rejected'
         UNION ALL
         SELECT p.vehicle_id, p.category FROM garage_job_parts p JOIN garage_jobs j ON j.id = p.job_id
         WHERE p.tenant_id = ? AND j.job_type IN ('Repair','Accident') AND NOT EXISTS (SELECT 1 FROM vehicle_issues i WHERE i.garage_job_id = j.id)")
        .bind(t).bind(t).fetch_all(&st.db).await?;
    let fleet: Vec<(String, String, String, Option<i64>)> = crate::db::query_as("SELECT id, make, model, mileage FROM vehicles WHERE tenant_id = ?").bind(t).fetch_all(&st.db).await?;
    let mut fleet_km: BTreeMap<String, f64> = BTreeMap::new();
    for (vid, ..) in &fleet {
        let lo = first_known_km(&st, vid).await.unwrap_or(0);
        let hi = fleet.iter().find(|f| &f.0 == vid).and_then(|f| f.3).unwrap_or(0);
        fleet_km.insert(vid.clone(), ((hi - lo) as f64).max(1_000.0));
    }
    // Peers: the other vehicles of the same make and model when at least two have enough history,
    // otherwise the rest of the fleet (the vehicle itself only if it is the whole fleet).
    let same_model: Vec<&String> = fleet.iter()
        .filter(|f| f.0 != id && Some(f.1.as_str()) == v["make"].as_str() && Some(f.2.as_str()) == v["model"].as_str()).map(|f| &f.0).collect();
    let peers_km_model: f64 = same_model.iter().map(|x| fleet_km.get(*x).copied().unwrap_or(0.0)).sum();
    let use_model = same_model.len() >= 2 && peers_km_model >= 100_000.0;
    let alone = fleet.iter().all(|f| f.0 == id);
    let is_peer = |vid: &String| if use_model { same_model.contains(&vid) } else { alone || *vid != id };
    let peers_km: f64 = fleet_km.iter().filter(|(k, _)| is_peer(k)).map(|(_, km)| km).sum();
    let mut per_area: BTreeMap<&str, (f64, f64)> = BTreeMap::new(); // (this vehicle, peers)
    for (vid, cat) in &events {
        let a = area_of(cat);
        let e = per_area.entry(a).or_default();
        if *vid == id { e.0 += 1.0; }
        if is_peer(vid) { e.1 += 1.0; }
    }
    let ahead = 10_000.0;
    let mut risks: Vec<Value> = per_area.iter().map(|(a, (mine, peers))| {
        let peer_rate = peers / peers_km.max(1.0);
        let rate = shrunk_rate(*mine, observed_km, peer_rate);
        let p = chance(rate, ahead);
        json!({"area": a, "chance": (p * 100.0).round(), "events": mine, "per_100k_km": r1(rate * 100_000.0),
               "fleet_per_100k_km": r1(peer_rate * 100_000.0), "level": if p >= 0.5 { "High" } else if p >= 0.25 { "Medium" } else { "Low" }})
    }).collect();
    risks.sort_by(|a, b| b["chance"].as_f64().partial_cmp(&a["chance"].as_f64()).unwrap_or(std::cmp::Ordering::Equal));

    // ---- maintenance cost and value
    let (cost, repairs): (f64, i64) = crate::db::query_as("SELECT COALESCE(SUM(parts_total + labour_total),0)/100.0::float8, COALESCE(SUM(job_type IN ('Repair','Accident')),0) FROM garage_jobs WHERE vehicle_id = ? AND status = 'Completed'")
        .bind(&id).fetch_one(&st.db).await?;
    let fleet_repairs: (i64,) = crate::db::query_as("SELECT COALESCE(SUM(job_type IN ('Repair','Accident')),0) FROM garage_jobs WHERE tenant_id = ? AND status = 'Completed'").bind(t).fetch_one(&st.db).await?;
    let fleet_total_km: f64 = fleet_km.values().sum();
    let my_rate = repairs as f64 / observed_km;
    let fleet_rate = fleet_repairs.0 as f64 / fleet_total_km.max(1.0);
    let repair_ratio = if fleet_rate > 0.0 { my_rate / fleet_rate } else { 1.0 };
    let cost_per_km = if mileage - first > 0 { cost / (mileage - first) as f64 } else { 0.0 };
    let maintenance = json!({"total": r2(cost), "repairs": repairs, "cost_per_km": (cost_per_km * 1000.0).round() / 1000.0,
        "next_12_months": r2(cost_per_km * km_per_year), "repair_ratio": r2(repair_ratio)});
    let value = match v["purchase_price"].as_i64().filter(|p| *p > 0) {
        None => json!({"missing": "purchase_price"}),
        Some(cents) => {
            let price = cents as f64 / 100.0;
            let rate = depreciation_rate(v["vtype"].as_str().unwrap_or("Car"), km_per_year, repair_ratio);
            let now_v = value_after(price, rate, age_years);
            let curve: Vec<Value> = (0..=((age_years.ceil() as i64) + 5)).map(|y| {
                let d = since.checked_add_months(chrono::Months::new(12 * y as u32)).unwrap_or(since);
                json!({"name": d.year().to_string(), "value": r2(value_after(price, rate, y as f64)), "future": d > today})
            }).collect();
            json!({"price": price, "since": since.to_string(), "age_years": r1(age_years), "rate": (rate * 1000.0).round() / 10.0,
                   "now": r2(now_v), "lost": r2(price - now_v), "in_one_year": r2(value_after(price, rate, age_years + 1.0)),
                   "in_three_years": r2(value_after(price, rate, age_years + 3.0)), "curve": curve,
                   "basis": {"km_per_year": km_per_year.round(), "repair_ratio": r2(repair_ratio), "vtype": v["vtype"]}})
        }
    };
    let service = service_status(&ServiceInput {
        today, mileage: Some(mileage), interval_km: v["service_interval_km"].as_i64(), interval_months: v["service_interval_months"].as_i64(),
        last_date: v["last_service_date"].as_str(), last_km: v["last_service_km"].as_i64(), next_service: v["next_service"].as_str(), km_per_day: Some(km_per_day).filter(|r| *r > 0.0),
    });
    let owner = all(crate::db::query("SELECT u.id, u.name, u.email, u.avatar FROM vehicle_assignments a JOIN users u ON u.id = a.user_id WHERE a.vehicle_id = ? AND a.ended_at IS NULL").bind(&id), &st.db).await?;
    let history = all(crate::db::query(
        "SELECT j.id, j.job_number, j.job_type, j.description, j.work_summary, j.mileage_at_service, COALESCE(j.completed_at, j.opened_at) AS at, j.status,
                (j.parts_total + j.labour_total)/100.0::float8 AS cost, g.name AS garage, j.ready_for_collection,
                (SELECT string_agg(p.part || CASE WHEN p.action != 'Replaced' THEN ' (' || lower(p.action) || ')' ELSE '' END, ', ') FROM garage_job_parts p WHERE p.job_id = j.id) AS parts
         FROM garage_jobs j LEFT JOIN garage_partners g ON g.id = j.garage_id WHERE j.vehicle_id = ? ORDER BY at DESC").bind(&id), &st.db).await?;
    Ok(Json(json!({
        "vehicle": {"id": v["id"], "registration": v["registration"], "make": v["make"], "model": v["model"], "year": v["year"], "vtype": v["vtype"],
                    "fuel_type": v["fuel_type"], "mileage": mileage, "purchase_price": v["purchase_price"].as_i64().map(|c| c as f64 / 100.0), "purchase_date": v["purchase_date"]},
        "owner": owner, "service": service, "km_per_day": r1(km_per_day), "fuel": fuel_out, "parts": forecast, "risks": risks,
        "maintenance": maintenance, "value": value, "history": history,
        "model": {"peers": if use_model { format!("other {} {}s", v["make"].as_str().unwrap_or(""), v["model"].as_str().unwrap_or("")) } else { "the rest of the fleet".into() },
                  "service_records": history_count(&st, t).await, "part_records": parts.len()},
    })))
}

async fn history_count(st: &AppState, t: &str) -> i64 {
    crate::db::query_scalar("SELECT COUNT(*) FROM garage_jobs WHERE tenant_id = ? AND status = 'Completed'").bind(t).fetch_one(&st.db).await.unwrap_or(0)
}

// ================================================================== monitors

/// People the Fleet Manager has added to Vehicle monitoring (a per-person allow).
async fn monitors(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "edit")?;
    let items = all(crate::db::query(
        "SELECT u.id, u.name, u.email, u.avatar, u.job_title, d.name AS department FROM user_overrides o JOIN users u ON u.id = o.user_id
         LEFT JOIN departments d ON d.id = u.department_id
         WHERE o.tenant_id = ? AND o.feature = 'ops.fleet_insights' AND o.action = 'view' AND o.effect = 'allow' ORDER BY u.name").bind(&u.tenant_id), &st.db).await?;
    let people = all(crate::db::query(
        "SELECT u.id, u.name, u.email, u.avatar, d.name AS department FROM users u LEFT JOIN departments d ON d.id = u.department_id
         WHERE u.tenant_id = ? AND u.status = 'active' AND u.role != 'garage' ORDER BY u.name").bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({"items": items, "people": people})))
}

#[derive(Deserialize)]
struct AddMonitor { user_ids: Vec<String> }

async fn add_monitors(State(st): State<AppState>, u: AuthUser, Json(b): Json<AddMonitor>) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "edit")?;
    if b.user_ids.is_empty() { return Err(bad("Choose at least one person.")); }
    let mut added = vec![];
    for who in &b.user_ids {
        let p: Option<(String, String)> = crate::db::query_as("SELECT name, role FROM users WHERE id = ? AND tenant_id = ? AND status = 'active'").bind(who).bind(&u.tenant_id).fetch_optional(&st.db).await?;
        let Some((name, role)) = p else { return Err(bad("Choose active people in your company.")) };
        if role == "garage" { return Err(bad("Garage accounts can't monitor the fleet.")); }
        crate::db::query("DELETE FROM user_overrides WHERE user_id = ? AND tenant_id = ? AND feature = 'ops.fleet_insights' AND action = 'view'").bind(who).bind(&u.tenant_id).execute(&st.db).await?;
        crate::db::query("INSERT INTO user_overrides (tenant_id, user_id, feature, action, effect) VALUES (?,?, 'ops.fleet_insights', 'view', 'allow')").bind(&u.tenant_id).bind(who).execute(&st.db).await?;
        crate::notify::send(&st, &u.tenant_id, std::slice::from_ref(who), &crate::notify::Note {
            kind: "fleet.monitor", title: "You can now monitor the fleet".into(),
            body: "Vehicle monitoring shows the service schedule, fuel use and predictions for each vehicle.".into(), link: Some("/monitor".into()), dedupe: None,
        }).await;
        added.push(name);
    }
    crate::routes::admin::bump_perm_version(&st, &u.tenant_id).await?;
    u.audit(&st, "fleet.monitors_added", Some(&added.join(", ")), None).await;
    Ok(Json(json!({"added": added.len()})))
}

async fn remove_monitor(State(st): State<AppState>, u: AuthUser, Path(who): Path<String>) -> AppResult<Json<Value>> {
    u.require("ops.fleet", "edit")?;
    let r = crate::db::query("DELETE FROM user_overrides WHERE user_id = ? AND tenant_id = ? AND feature = 'ops.fleet_insights' AND action = 'view' AND effect = 'allow'")
        .bind(&who).bind(&u.tenant_id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(AppError::NotFound); }
    crate::routes::admin::bump_perm_version(&st, &u.tenant_id).await?;
    let name: Option<String> = crate::db::query_scalar("SELECT name FROM users WHERE id = ?").bind(&who).fetch_optional(&st.db).await?;
    u.audit(&st, "fleet.monitor_removed", name.as_deref(), None).await;
    Ok(Json(json!({"ok": true})))
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/fleet/schedule", get(schedule))
        .route("/api/fleet/vehicles/{id}/insights", get(insights))
        .route("/api/fleet/monitors", get(monitors).post(add_monitors))
        .route("/api/fleet/monitors/{id}", delete(remove_monitor))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_free_text_parts() {
        assert_eq!(classify("Front brake pads"), "Brake pads");
        assert_eq!(classify("Oil filter, 7 L engine oil"), "Engine oil and filter");
        assert_eq!(classify("4x Bridgestone tyres"), "Tyres");
        assert_eq!(classify("Battery"), "Battery");
        assert_eq!(classify("Door handle"), "Other");
    }

    #[test]
    fn learning_moves_from_typical_to_observed() {
        assert_eq!(learned_km(&[], Some(40_000)), Some(40_000));
        let few = learned_km(&[30_000], Some(40_000)).unwrap();
        let many = learned_km(&[30_000; 30], Some(40_000)).unwrap();
        assert!(few > many && many > 30_000 && few < 40_000);
        assert_eq!(learned_km(&[50_000, 60_000], None), Some(55_000));
    }

    #[test]
    fn rates_and_chances() {
        // A vehicle with no history gets the peers' rate.
        let peer = 2.0 / 100_000.0;
        assert!((shrunk_rate(0.0, 0.0, peer) - peer).abs() < 1e-12);
        // Many events of its own pull it up.
        assert!(shrunk_rate(10.0, 100_000.0, peer) > peer * 2.5);
        assert!((chance(1.0 / 10_000.0, 10_000.0) - 0.632).abs() < 0.01);
    }

    #[test]
    fn depreciation_depends_on_use_and_repairs() {
        let base = depreciation_rate("Pickup", 20_000.0, 1.0);
        assert!(depreciation_rate("Pickup", 40_000.0, 1.0) > base);
        assert!(depreciation_rate("Pickup", 20_000.0, 2.5) > base);
        assert!(value_after(10_000.0, 0.15, 1.0) < 10_000.0);
        assert_eq!(value_after(10_000.0, 0.3, 50.0), 1_000.0);
    }
}
