//! Which province a position is in, from the real borders (geoBoundaries gbOpen: ZIMSTAT / OCHA
//! ROSEA, CC BY 3.0 IGO; the same outlines the map draws). None = outside Zimbabwe.
//! The web (provinces.ts) and the phone (provinces.dart) use the same rules.

use std::{collections::BTreeMap, sync::OnceLock};

/// The outlines are simplified: a place this close to the border still counts as inside.
const BORDER_KM: f64 = 2.0;

fn outlines() -> &'static BTreeMap<String, Vec<(f64, f64)>> {
    static DATA: OnceLock<BTreeMap<String, Vec<(f64, f64)>>> = OnceLock::new();
    DATA.get_or_init(|| {
        let raw: BTreeMap<String, Vec<i32>> = serde_json::from_str(include_str!("zw-provinces.json")).expect("province outlines");
        raw.into_iter().map(|(n, v)| (n, v.chunks_exact(2).map(|p| (p[0] as f64 / 1e4, p[1] as f64 / 1e4)).collect())).collect()
    })
}

fn inside(ring: &[(f64, f64)], x: f64, y: f64) -> bool {
    let mut on = false;
    let mut j = ring.len() - 1;
    for i in 0..ring.len() {
        let ((xi, yi), (xj, yj)) = (ring[i], ring[j]);
        if (yi > y) != (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi { on = !on; }
        j = i;
    }
    on
}

/// Kilometres from the point to the outline.
fn distance_km(ring: &[(f64, f64)], x: f64, y: f64) -> f64 {
    let kx = 111.32 * y.to_radians().cos();
    let flat = |p: (f64, f64)| ((p.0 - x) * kx, (p.1 - y) * 110.57);
    ring.windows(2).map(|w| {
        let ((ax, ay), (bx, by)) = (flat(w[0]), flat(w[1]));
        let (dx, dy) = (bx - ax, by - ay);
        let len = dx * dx + dy * dy;
        let t = if len == 0.0 { 0.0 } else { (-(ax * dx + ay * dy) / len).clamp(0.0, 1.0) };
        (ax + t * dx).hypot(ay + t * dy)
    }).fold(f64::INFINITY, f64::min)
}

pub fn of(lat: f64, lng: f64) -> Option<&'static str> {
    let all = outlines();
    if let Some((n, _)) = all.iter().find(|(_, r)| inside(r, lng, lat)) { return Some(n); }
    all.iter().map(|(n, r)| (n.as_str(), distance_km(r, lng, lat)))
        .min_by(|a, b| a.1.total_cmp(&b.1)).filter(|(_, d)| *d <= BORDER_KM).map(|(n, _)| n)
}

#[cfg(test)]
mod tests {
    use super::of;

    #[test]
    fn places_are_in_their_province() {
        for (place, lat, lng, want) in [
            ("Harare", -17.8292, 31.0522, "Harare"), ("Bulawayo", -20.1500, 28.5833, "Bulawayo"),
            ("Mutare", -18.9707, 32.6709, "Manicaland"), ("Bindura", -17.3019, 31.3306, "Mashonaland Central"),
            ("Marondera", -18.1853, 31.5519, "Mashonaland East"), ("Chinhoyi", -17.3667, 30.2000, "Mashonaland West"),
            ("Masvingo", -20.0637, 30.8277, "Masvingo"), ("Hwange", -18.3645, 26.4988, "Matabeleland North"),
            ("Gwanda", -20.9333, 29.0000, "Matabeleland South"), ("Gweru", -19.4500, 29.8167, "Midlands"),
            // Border towns: right on the edge, still in Zimbabwe.
            ("Beitbridge", -22.2167, 30.0000, "Matabeleland South"), ("Victoria Falls", -17.9318, 25.8256, "Matabeleland North"),
            ("Chirundu", -16.0333, 28.8500, "Mashonaland West"), ("Plumtree", -20.4833, 27.8167, "Matabeleland South"),
        ] { assert_eq!(of(lat, lng), Some(want), "{place}"); }
    }

    #[test]
    fn other_countries_are_outside() {
        for (place, lat, lng) in [("Lusaka", -15.4167, 28.2833), ("Francistown", -21.1661, 27.5144), ("Musina", -22.3500, 30.0333),
            ("Chimoio", -19.1164, 33.4833), ("London", 51.5, -0.12), ("Null Island", 0.0, 0.0), ("swapped", 31.0522, -17.8292)] {
            assert_eq!(of(lat, lng), None, "{place}");
        }
    }
}
