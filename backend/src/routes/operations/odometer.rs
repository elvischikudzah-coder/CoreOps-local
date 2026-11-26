//! Finds and reads the odometer on a dashboard photo without Tesseract.
//!
//! Most odometers are digital 7-segment displays, which general OCR reads badly (each digit is
//! seven separate bars, and the speedometer, trip meter and clock are full of other numbers).
//! This looks for a row of digit-shaped marks of the same height, evenly spaced, and decodes each
//! one by which of its seven segments are lit. Light-on-dark and dark-on-light displays, italic
//! (slanted) digits and LCD "ghost" segments are handled. Each row found is also returned as a
//! crop, so Tesseract can read displays that aren't segmented (drum odometers, TFT screens).

use image::{GrayImage, imageops};

/// A row of digit-shaped marks found on the photo.
#[derive(Debug, Clone)]
pub struct Row {
    /// The digits decoded from the segments, when every mark in the row is a valid digit.
    pub digits: Option<String>,
    /// Number of marks in the row.
    pub marks: usize,
    /// Height of the marks, in pixels of the working image (bigger = more likely the odometer).
    pub height: u32,
    /// The row cut out (dark ink on white), for Tesseract.
    pub crop: GrayImage,
    /// Where the row is on the working image (x0, y0, x1, y1).
    pub at: (u32, u32, u32, u32),
    /// Read from a whole display line split at its gaps (more reliable than mark by mark).
    pub whole_line: bool,
}

impl Row {
    fn overlaps(&self, o: &Row) -> bool {
        let (a, b) = (self.at, o.at);
        let ix = (a.2.min(b.2) as i64 - a.0.max(b.0) as i64).max(0);
        let iy = (a.3.min(b.3) as i64 - a.1.max(b.1) as i64).max(0);
        ix * 2 > (a.2 - a.0).min(b.2 - b.0) as i64 && iy * 2 > (a.3 - a.1).min(b.3 - b.1) as i64
    }
}

/// Blank rows inside one digit that still count as the same digit (working-image pixels).
const GAP: usize = 5;

/// Working size: the long side of the photo is scaled to this.
const WORK: u32 = 1400;

pub fn find_rows(img: &GrayImage) -> Vec<Row> {
    let long = img.width().max(img.height()).max(1);
    let k = WORK as f32 / long as f32;
    let g = imageops::resize(img, ((img.width() as f32 * k) as u32).max(1), ((img.height() as f32 * k) as u32).max(1), imageops::FilterType::Triangle);
    let g = imageops::blur(&g, 1.2);
    let (w, h) = g.dimensions();
    let sums = Integral::of(w, h, |x, y| g.get_pixel(x, y).0[0] as u64);
    let r = (WORK / 50) as i64; // local-mean window: much wider than a segment
    // Light-on-dark and dark-on-light, at two contrast levels: four passes, run side by side.
    let passes = [(true, 14i64), (true, 28), (false, 14), (false, 28)];
    let mut rows: Vec<Row> = std::thread::scope(|sc| {
        let (g, sums) = (&g, &sums);
        let jobs: Vec<_> = passes.iter().map(|&(bright, off)| sc.spawn(move || {
            let mut rows: Vec<Row> = vec![];
            // Ink: pixels clearly brighter (or darker) than their surroundings.
            let ink: Vec<bool> = (0..h).flat_map(|y| (0..w).map(move |x| (x, y))).map(|(x, y)| {
                let (n, s) = sums.mean_around(x as i64, y as i64, r);
                let v = g.get_pixel(x, y).0[0] as i64 * n;
                if bright { v > s + off * n } else { v < s - off * n }
            }).collect();
            let inks = Integral::of(w, h, |x, y| ink[(y * w + x) as usize] as u64);
            // Join the bars of each digit (but not neighbouring digits) at a few strengths.
            for (jx, jy) in [(2i64, 6i64), (3, 8), (4, 10), (5, 12), (6, 15)] {
                let joined: Vec<bool> = (0..h).flat_map(|y| (0..w).map(move |x| (x, y)))
                    .map(|(x, y)| inks.sum(x as i64 - jx, y as i64 - jy, x as i64 + jx, y as i64 + jy) > 0).collect();
                let boxes: Vec<Blob> = components(&joined, w, h).into_iter()
                    .map(|b| Blob { x0: b.0 + jx as u32, y0: b.1 + jy as u32, x1: b.2.saturating_sub(jx as u32), y1: b.3.saturating_sub(jy as u32) })
                    .filter(|b| b.x1 > b.x0 && b.y1 > b.y0).collect();
                // A whole display line joined into one wide area: split it into digits.
                for b in boxes.iter().filter(|b| b.h() >= WORK / 45 && b.h() <= WORK / 4 && b.w() >= b.h() * 2 && b.w() <= WORK * 3 / 4) {
                    if let Some(r) = split_line(b, &ink, &inks, w, &g, bright) { rows.push(r); }
                }
                let blobs: Vec<Blob> = boxes.into_iter()
                    .filter(|b| { let (bw, bh) = (b.w(), b.h()); bh >= WORK / 45 && bh <= WORK / 4 && bw * 10 <= bh * 13 && bw * 25 >= bh })
                    .collect();
                for chain in chains(&blobs) {
                    rows.push(read_row(&chain, &ink, &inks, w, &g, bright));
                }
            }
            rows
        })).collect();
        jobs.into_iter().flat_map(|j| j.join().unwrap_or_default()).collect()
    });
    // The same row is found by several settings. For each place on the photo keep a reading of
    // the whole line, then one that isn't mostly "1"s (a digit broken into bars reads as "1"s),
    // then the longest.
    rows.sort_by_key(|r| (std::cmp::Reverse(r.digits.is_some()), std::cmp::Reverse(r.digits.as_ref().is_some_and(|d| (5..=7).contains(&d.len()))), std::cmp::Reverse(r.whole_line), r.digits.as_deref().map(|d| d.matches('1').count() * 2 > d.len()).unwrap_or(false), std::cmp::Reverse(r.marks), std::cmp::Reverse(r.height)));
    let mut out: Vec<Row> = vec![];
    for r in rows {
        if !out.iter().any(|o| o.overlaps(&r)) { out.push(r); }
    }
    // Most likely the odometer first: a full reading of 5–7 digits, then the tallest.
    out.sort_by_key(|r| (std::cmp::Reverse(r.digits.as_ref().map(|d| (d.len() >= 5 && d.len() <= 7) as u8 * 2 + (d.len() >= 4) as u8).unwrap_or(0)), std::cmp::Reverse(r.height)));
    out
}

#[derive(Debug, Clone, Copy)]
struct Blob { x0: u32, y0: u32, x1: u32, y1: u32 }
impl Blob {
    fn w(&self) -> u32 { self.x1 - self.x0 + 1 }
    fn h(&self) -> u32 { self.y1 - self.y0 + 1 }
    fn cy(&self) -> i64 { (self.y0 + self.y1) as i64 / 2 }
}

/// Rows: marks of about the same height, on the same line, close together. 3+ marks.
fn chains(blobs: &[Blob]) -> Vec<Vec<Blob>> {
    let mut out: Vec<Vec<Blob>> = vec![];
    for seed in blobs {
        let hs = seed.h() as i64;
        let mut same: Vec<Blob> = blobs.iter().copied().filter(|b| {
            (b.h() as i64 - hs).abs() * 5 <= hs && (b.cy() - seed.cy()).abs() * 5 <= hs
        }).collect();
        same.sort_by_key(|b| b.x0);
        let mut run: Vec<Blob> = vec![];
        for b in same {
            if let Some(p) = run.last() && (b.x0 as i64 - p.x1 as i64) > hs {
                if run.len() >= 3 { out.push(std::mem::take(&mut run)); } else { run.clear(); }
            }
            run.push(b);
        }
        if run.len() >= 3 { out.push(run); }
    }
    out.sort_by_key(|c| (c[0].x0, c[0].y0, c.len()));
    out.dedup_by(|a, b| a.len() == b.len() && a[0].x0 == b[0].x0 && a[0].y0 == b[0].y0);
    out
}

fn read_row(chain: &[Blob], ink: &[bool], inks: &Integral, w: u32, g: &GrayImage, bright: bool) -> Row {
    let height = chain.iter().map(|b| b.h()).sum::<u32>() / chain.len() as u32;
    // Italic displays lean right: try a few slants and keep the one that decodes best.
    let mut best: (usize, Option<String>) = (0, None);
    for slant in [0.0f32, 0.08, 0.16, 0.24] {
        let ds: Vec<Option<char>> = chain.iter().map(|b| {
            if slant == 0.0 && let Some((d, _)) = classify(b.x0, b.y0, b.x1, b.y1, |x, y| ink[(y * w + x) as usize]) { return Some(d); }
            digit(b, slant, ink, inks, w, height)
        }).collect();
        let good = ds.iter().filter(|d| d.is_some()).count();
        if good > best.0 || best.1.is_none() && good == ds.len() {
            best = (good, (good == ds.len()).then(|| ds.iter().map(|d| d.unwrap()).collect()));
        }
    }
    // Crop for Tesseract: dark digits on white, with a margin.
    let (x0, x1) = (chain[0].x0, chain[chain.len() - 1].x1);
    let (y0, y1) = (chain.iter().map(|b| b.y0).min().unwrap(), chain.iter().map(|b| b.y1).max().unwrap());
    let m = height / 3;
    let (cx0, cy0) = (x0.saturating_sub(m), y0.saturating_sub(m));
    let (cx1, cy1) = ((x1 + m).min(g.width() - 1), (y1 + m).min(g.height() - 1));
    let mut crop = imageops::crop_imm(g, cx0, cy0, cx1 - cx0 + 1, cy1 - cy0 + 1).to_image();
    if bright { imageops::invert(&mut crop); }
    Row { digits: best.1, marks: chain.len(), height, crop, at: (x0, y0, x1, y1), whole_line: false }
}

/// Splits one display line into digits: after straightening italics, digits are separated by
/// columns with no ink (the bars inside a digit always overlap across).
fn split_line(joined: &Blob, ink: &[bool], inks: &Integral, w: u32, g: &GrayImage, bright: bool) -> Option<Row> {
    // Reach out by a digit's height each side: a lone "1" sits far from its neighbours.
    let reach = joined.h();
    let area = &Blob { x0: joined.x0.saturating_sub(reach), y0: joined.y0, x1: (joined.x1 + reach).min(w - 1), y1: joined.y1 };
    let mut best: Option<(f32, Vec<Blob>, String)> = None;
    for slant in [0.0f32, 0.08, 0.16, 0.24] {
        let sw = area.w() as usize + 1;
        // Ink per sheared column, and each column's ink rows.
        let mut col = vec![0u32; sw];
        let mut top = vec![u32::MAX; sw];
        let mut bot = vec![0u32; sw];
        for y in area.y0..=area.y1 {
            let lean = (slant * (area.y1 - y) as f32) as i64;
            for x in area.x0..=area.x1 {
                if !ink[(y * w + x) as usize] { continue; }
                let sx = x as i64 - lean - area.x0 as i64;
                if sx < 0 || sx as usize >= sw { continue; }
                let i = sx as usize;
                col[i] += 1; top[i] = top[i].min(y); bot[i] = bot[i].max(y);
            }
        }
        // Cells: runs of columns with ink.
        let mut cells: Vec<Blob> = vec![];
        let mut i = 0;
        while i < sw {
            if col[i] == 0 { i += 1; continue; }
            let s0 = i;
            let (mut t, mut b) = (u32::MAX, 0);
            while i < sw && col[i] > 0 { t = t.min(top[i]); b = b.max(bot[i]); i += 1; }
            // A label right above or below ("ODO", "km/h") shares the columns: keep the tallest
            // unbroken stretch of ink, which is the digit.
            let (c0, c1) = (s0 as i64, i as i64 - 1);
            let rows_ink: Vec<bool> = (t..=b).map(|y| {
                let lean = (slant * (area.y1 - y) as f32) as i64;
                (c0..=c1).any(|sx| { let x = sx + lean + area.x0 as i64; x >= 0 && x < w as i64 && ink[(y * w + x as u32) as usize] })
            }).collect();
            // Gaps of a few pixels (between the two bars of a "1") don't break a stretch.
            let mut rows_ink = rows_ink;
            let mut k = 0;
            while k < rows_ink.len() {
                if !rows_ink[k] { let e = (k..rows_ink.len()).find(|j| rows_ink[*j]).unwrap_or(rows_ink.len()); if k > 0 && e < rows_ink.len() && e - k <= GAP { rows_ink[k..e].fill(true); } k = e; } else { k += 1; }
            }
            let (mut best_run, mut run_start) = ((t, t), None::<u32>);
            for (k, on) in rows_ink.iter().chain([&false]).enumerate() {
                let y = t + k as u32;
                match (on, run_start) {
                    (true, None) => run_start = Some(y),
                    (false, Some(y0)) => { if y - y0 > best_run.1 - best_run.0 { best_run = (y0, y); } run_start = None; }
                    _ => {}
                }
            }
            cells.push(Blob { x0: area.x0 + s0 as u32, y0: best_run.0, x1: area.x0 + i as u32 - 1, y1: best_run.1.saturating_sub(1).max(best_run.0) });
        }
        // Digits are the tallest cells; drop labels ("km", "ODO") and specks.
        let tall = cells.iter().map(|c| c.h()).max().unwrap_or(0);
        if tall < WORK / 45 { continue; }
        let cells: Vec<Blob> = cells.into_iter().filter(|c| c.h() * 10 >= tall * 8 && c.w() * 25 >= c.h()).collect();
        // Longest run of evenly spaced cells.
        let mut run: Vec<Blob> = vec![];
        let mut longest: Vec<Blob> = vec![];
        for c in cells {
            if let Some(p) = run.last() && c.x0 as i64 - p.x1 as i64 > tall as i64 { run.clear(); }
            run.push(c);
            if run.len() > longest.len() { longest = run.clone(); }
        }
        if longest.len() < 3 { continue; }
        // Two digits that touch (tight italic displays) make one wide cell: split it at its
        // thinnest column.
        let mut widths: Vec<u32> = longest.iter().map(|c| c.w()).collect();
        widths.sort();
        let typical = widths[widths.len() / 2].max(tall / 3);
        let mut parts: Vec<Blob> = vec![];
        for c in &longest {
            if c.w() * 20 > typical * 27 && c.w() * 10 > tall * 6 {
                let (from, to) = ((c.x0 + c.w() * 3 / 10 - area.x0) as usize, (c.x0 + c.w() * 7 / 10 - area.x0) as usize);
                let cut = (from..=to).min_by_key(|i| col[*i]).unwrap_or(from) as u32 + area.x0;
                parts.push(Blob { x1: cut.saturating_sub(1).max(c.x0), ..*c });
                parts.push(Blob { x0: cut + 1, ..*c });
            } else {
                parts.push(*c);
            }
        }
        // Each digit: the ink inside its straightened column, read by the CNN. Something that
        // isn't a digit (the "P" of the gear display, a label) ends a run; the longest run of
        // digits is the reading.
        let read: Vec<Option<(char, f32)>> = parts.iter().map(|c| {
            let in_cell = |x: u32, y: u32| {
                let sx = x as i64 - (slant * (area.y1 - y) as f32) as i64;
                ink[(y * w + x) as usize] && sx >= c.x0 as i64 && sx <= c.x1 as i64
            };
            let x1 = (c.x1 + (slant * (area.y1 - c.y0) as f32) as u32 + 1).min(w - 1);
            classify(c.x0, c.y0, x1, c.y1, in_cell)
        }).collect();
        let (mut start, mut run) = (0, (0usize, 0usize));
        for i in 0..=read.len() {
            if i == read.len() || read[i].is_none() {
                if i - start > run.1 - run.0 { run = (start, i); }
                start = i + 1;
            }
        }
        if run.1 - run.0 < 3 { continue; }
        let text: String = read[run.0..run.1].iter().map(|d| d.unwrap().0).collect();
        let sure: f32 = read[run.0..run.1].iter().map(|d| d.unwrap().1.ln()).sum();
        // Longer readings first, then the more confident.
        let score = text.len() as f32 * 10.0 + sure / text.len() as f32;
        if best.as_ref().is_none_or(|b| score > b.0) {
            let digits: Vec<Blob> = parts[run.0..run.1].iter().map(|c| Blob { x0: c.x0 + (slant * (area.y1 - c.y1) as f32) as u32, y0: c.y0, x1: c.x1 + (slant * (area.y1 - c.y0) as f32) as u32, y1: c.y1 }).collect();
            best = Some((score, digits, text));
        }
    }
    let (_, digits, text) = best?;
    let mut row = read_row(&digits, ink, inks, w, g, bright);
    row.digits = Some(text);
    row.whole_line = true;
    Some(row)
}

/// The digit shown by one mark, from which of its seven segments have ink.
fn digit(b: &Blob, slant: f32, ink: &[bool], inks: &Integral, w: u32, row_h: u32) -> Option<char> {
    let (bw, bh) = (b.w() as f32, b.h() as f32);
    let lean = slant * bh;
    let core = (bw - lean).max(1.0);
    // A "1" is just the two right-hand bars: narrow, ink top and bottom.
    if core < 0.42 * row_h as f32 {
        let half = (b.y0 + b.y1) / 2;
        let top = inks.sum(b.x0 as i64, b.y0 as i64, b.x1 as i64, half as i64 - 1);
        let bottom = inks.sum(b.x0 as i64, half as i64 + 1, b.x1 as i64, b.y1 as i64);
        let area = (b.w() * b.h() / 2).max(1) as u64;
        return (top * 5 > area && bottom * 5 > area).then_some('1');
    }
    // Segment areas in the digit's own (u, v) coordinates, 0..1 across and down.
    const SEGS: [(f32, f32, f32, f32); 7] = [
        (0.30, 0.70, 0.00, 0.17), // a  top
        (0.72, 1.00, 0.20, 0.40), // b  top right
        (0.72, 1.00, 0.60, 0.80), // c  bottom right
        (0.30, 0.70, 0.83, 1.00), // d  bottom
        (0.00, 0.28, 0.60, 0.80), // e  bottom left
        (0.00, 0.28, 0.20, 0.40), // f  top left
        (0.30, 0.70, 0.42, 0.58), // g  middle
    ];
    let mut fill = [0f32; 7];
    for (i, (u0, u1, v0, v1)) in SEGS.iter().enumerate() {
        let (mut on, mut all) = (0u32, 0u32);
        let (ya, yb) = (b.y0 as f32 + v0 * bh, b.y0 as f32 + v1 * bh);
        let mut y = ya;
        while y < yb {
            let v = (y - b.y0 as f32) / bh;
            let shift = lean * (1.0 - v);
            let (xa, xb) = (b.x0 as f32 + shift + u0 * core, b.x0 as f32 + shift + u1 * core);
            let mut x = xa;
            while x < xb {
                all += 1;
                if ink[(y as u32 * w + x as u32) as usize] { on += 1; }
                x += 1.0;
            }
            y += 1.0;
        }
        fill[i] = on as f32 / all.max(1) as f32;
    }
    let top = fill.iter().cloned().fold(0.0, f32::max);
    if top < 0.25 { return None; }
    let mut bits = 0u8;
    for (i, f) in fill.iter().enumerate() { if *f >= 0.2 && *f >= top * 0.4 { bits |= 1 << i; } }
    //            gfedcba
    let table: [(u8, char); 10] = [
        (0b0111111, '0'), (0b0000110, '1'), (0b1011011, '2'), (0b1001111, '3'), (0b1100110, '4'),
        (0b1101101, '5'), (0b1111101, '6'), (0b0000111, '7'), (0b1111111, '8'), (0b1101111, '9'),
    ];
    // Some displays draw 6 without the top bar, 7 with the top-left bar, 9 without the bottom.
    let extra: [(u8, char); 3] = [(0b1111100, '6'), (0b0100111, '7'), (0b1100111, '9')];
    table.iter().chain(extra.iter()).find(|(p, _)| *p == bits).map(|(_, c)| *c)
}

// ------------------------------------------------------------------ CNN digit reader

/// Size of the network's input square.
const S: usize = 32;

/// Which digit the ink in the box shows, and how sure the network is; None for "not a digit".
/// `on(x, y)` says whether a pixel is ink belonging to this digit.
fn classify(x0: u32, y0: u32, x1: u32, y1: u32, on: impl Fn(u32, u32) -> bool) -> Option<(char, f32)> {
    let input = cnn_input(x0, y0, x1, y1, on)?;
    let p = Cnn::get().run(&input);
    let (best, conf) = p.iter().enumerate().fold((0, 0f32), |a, (i, v)| if *v > a.1 { (i, *v) } else { a });
    (best < 10 && conf >= 0.55).then(|| ((b'0' + best as u8) as char, conf))
}

/// The digit's ink, cut to its tight box, scaled to 32 high (box-averaged), at most 32 wide,
/// centred on a 32×32 square — the same as tools/odometer-cnn/train.py `to_input`.
fn cnn_input(x0: u32, y0: u32, x1: u32, y1: u32, on: impl Fn(u32, u32) -> bool) -> Option<Vec<f32>> {
    let (mut tx0, mut ty0, mut tx1, mut ty1) = (u32::MAX, u32::MAX, 0, 0);
    for y in y0..=y1 {
        for x in x0..=x1 {
            if on(x, y) { tx0 = tx0.min(x); ty0 = ty0.min(y); tx1 = tx1.max(x); ty1 = ty1.max(y); }
        }
    }
    if tx0 > tx1 { return None; }
    let (cw, ch) = ((tx1 - tx0 + 1) as usize, (ty1 - ty0 + 1) as usize);
    let nw = ((cw as f32 * S as f32 / ch as f32).round() as usize).clamp(1, S);
    let (wx, wy) = (box_weights(cw, nw), box_weights(ch, S));
    let mut out = vec![0f32; S * S];
    let off = (S - nw) / 2;
    for (oy, ys) in wy.iter().enumerate() {
        for (ox, xs) in wx.iter().enumerate() {
            let mut v = 0f32;
            for (sy, fy) in ys {
                for (sx, fx) in xs { if on(tx0 + *sx as u32, ty0 + *sy as u32) { v += fy * fx; } }
            }
            out[oy * S + off + ox] = v;
        }
    }
    Some(out)
}

/// Area weights for scaling `src` samples to `dst`: each output takes the part of every input
/// it covers, normalised (as Pillow's BOX filter).
fn box_weights(src: usize, dst: usize) -> Vec<Vec<(usize, f32)>> {
    let k = src as f32 / dst as f32;
    (0..dst).map(|o| {
        let (a, b) = (o as f32 * k, (o + 1) as f32 * k);
        let mut ws: Vec<(usize, f32)> = (a.floor() as usize..(b.ceil() as usize).min(src))
            .map(|i| (i, (b.min(i as f32 + 1.0) - a.max(i as f32)).max(0.0))).filter(|w| w.1 > 0.0).collect();
        let t: f32 = ws.iter().map(|w| w.1).sum();
        for w in &mut ws { w.1 /= t.max(1e-6); }
        ws
    }).collect()
}

/// Three 3×3 convolutions (16, 32, 32 channels, each followed by ReLU and 2×2 max-pooling),
/// then 512 → 64 → 11 (0–9 and "not a digit"). Weights trained by tools/odometer-cnn/train.py.
struct Cnn { layers: Vec<Vec<f32>> }

impl Cnn {
    fn get() -> &'static Cnn {
        static NET: std::sync::OnceLock<Cnn> = std::sync::OnceLock::new();
        NET.get_or_init(|| {
            let raw = include_bytes!("../../../assets/odometer-cnn.bin");
            let all: Vec<f32> = raw.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
            let sizes = [16 * 9, 16, 32 * 16 * 9, 32, 32 * 32 * 9, 32, 64 * 512, 64, 11 * 64, 11];
            assert_eq!(all.len(), sizes.iter().sum::<usize>(), "odometer-cnn.bin doesn't match the network");
            let mut at = 0;
            Cnn { layers: sizes.iter().map(|n| { at += n; all[at - n..at].to_vec() }).collect() }
        })
    }

    /// Probabilities for 0–9 and "not a digit".
    fn run(&self, x: &[f32]) -> Vec<f32> {
        let l = &self.layers;
        let a = pool(&conv(x, 1, S, &l[0], &l[1], 16), 16, S);
        let a = pool(&conv(&a, 16, S / 2, &l[2], &l[3], 32), 32, S / 2);
        let a = pool(&conv(&a, 32, S / 4, &l[4], &l[5], 32), 32, S / 4);
        let h: Vec<f32> = (0..64).map(|o| (l[7][o] + (0..512).map(|i| l[6][o * 512 + i] * a[i]).sum::<f32>()).max(0.0)).collect();
        let z: Vec<f32> = (0..11).map(|o| l[9][o] + (0..64).map(|i| l[8][o * 64 + i] * h[i]).sum::<f32>()).collect();
        let m = z.iter().cloned().fold(f32::MIN, f32::max);
        let e: Vec<f32> = z.iter().map(|v| (v - m).exp()).collect();
        let t: f32 = e.iter().sum();
        e.iter().map(|v| v / t).collect()
    }
}

/// 3×3 convolution with zero padding, then ReLU. Input and output are [channel][y][x].
fn conv(x: &[f32], cin: usize, n: usize, w: &[f32], b: &[f32], cout: usize) -> Vec<f32> {
    let mut out = vec![0f32; cout * n * n];
    for o in 0..cout {
        for y in 0..n {
            for xx in 0..n {
                let mut v = b[o];
                for i in 0..cin {
                    for ky in 0..3 {
                        let sy = y as isize + ky as isize - 1;
                        if sy < 0 || sy >= n as isize { continue; }
                        for kx in 0..3 {
                            let sx = xx as isize + kx as isize - 1;
                            if sx < 0 || sx >= n as isize { continue; }
                            v += w[((o * cin + i) * 3 + ky) * 3 + kx] * x[(i * n + sy as usize) * n + sx as usize];
                        }
                    }
                }
                out[(o * n + y) * n + xx] = v.max(0.0);
            }
        }
    }
    out
}

/// 2×2 max-pooling.
fn pool(x: &[f32], c: usize, n: usize) -> Vec<f32> {
    let m = n / 2;
    let mut out = vec![0f32; c * m * m];
    for ch in 0..c {
        for y in 0..m {
            for xx in 0..m {
                let at = |dy: usize, dx: usize| x[(ch * n + 2 * y + dy) * n + 2 * xx + dx];
                out[(ch * m + y) * m + xx] = at(0, 0).max(at(0, 1)).max(at(1, 0)).max(at(1, 1));
            }
        }
    }
    out
}

/// Bounding boxes (x0, y0, x1, y1) of the connected areas of `on`.
fn components(on: &[bool], w: u32, h: u32) -> Vec<(u32, u32, u32, u32)> {
    let mut seen = vec![false; on.len()];
    let mut out = vec![];
    let mut stack = vec![];
    for start in 0..on.len() {
        if !on[start] || seen[start] { continue; }
        seen[start] = true;
        stack.push(start);
        let (mut x0, mut y0, mut x1, mut y1) = (u32::MAX, u32::MAX, 0, 0);
        while let Some(i) = stack.pop() {
            let (x, y) = (i as u32 % w, i as u32 / w);
            x0 = x0.min(x); y0 = y0.min(y); x1 = x1.max(x); y1 = y1.max(y);
            let mut push = |j: usize| if on[j] && !seen[j] { seen[j] = true; stack.push(j); };
            if x > 0 { push(i - 1); }
            if x + 1 < w { push(i + 1); }
            if y > 0 { push(i - w as usize); }
            if y + 1 < h { push(i + w as usize); }
        }
        out.push((x0, y0, x1, y1));
    }
    out
}

/// Summed-area table: the sum over any rectangle in constant time.
struct Integral { w: i64, h: i64, s: Vec<u64> }
impl Integral {
    fn of(w: u32, h: u32, f: impl Fn(u32, u32) -> u64) -> Self {
        let (wi, hi) = (w as usize + 1, h as usize + 1);
        let mut s = vec![0u64; wi * hi];
        for y in 0..h as usize {
            let mut row = 0u64;
            for x in 0..w as usize {
                row += f(x as u32, y as u32);
                s[(y + 1) * wi + x + 1] = s[y * wi + x + 1] + row;
            }
        }
        Integral { w: w as i64, h: h as i64, s }
    }
    /// Sum over the inclusive rectangle, clipped to the image.
    fn sum(&self, x0: i64, y0: i64, x1: i64, y1: i64) -> u64 {
        let (x0, y0, x1, y1) = (x0.max(0), y0.max(0), x1.min(self.w - 1), y1.min(self.h - 1));
        if x1 < x0 || y1 < y0 { return 0; }
        let wi = (self.w + 1) as usize;
        let at = |x: i64, y: i64| self.s[y as usize * wi + x as usize];
        at(x1 + 1, y1 + 1) + at(x0, y0) - at(x0, y1 + 1) - at(x1 + 1, y0)
    }
    /// (pixel count, sum) of the square of radius r around (x, y).
    fn mean_around(&self, x: i64, y: i64, r: i64) -> (i64, i64) {
        let (x0, y0, x1, y1) = ((x - r).max(0), (y - r).max(0), (x + r).min(self.w - 1), (y + r).min(self.h - 1));
        ((x1 - x0 + 1) * (y1 - y0 + 1), self.sum(x0, y0, x1, y1) as i64)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cnn_matches_the_trained_network() {
        let checks: Vec<serde_json::Value> = serde_json::from_str(include_str!("../../../assets/odometer-cnn.check.json")).unwrap();
        for c in checks {
            let x: Vec<f32> = c["x"].as_array().unwrap().iter().flat_map(|r| r.as_array().unwrap().iter().map(|v| v.as_f64().unwrap() as f32)).collect();
            let want: Vec<f32> = c["logits"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap() as f32).collect();
            let p = Cnn::get().run(&x);
            let m = want.iter().cloned().fold(f32::MIN, f32::max);
            let t: f32 = want.iter().map(|v| (v - m).exp()).sum();
            for (a, b) in p.iter().zip(want.iter().map(|v| (v - m).exp() / t)) { assert!((a - b).abs() < 1e-3, "{a} vs {b}"); }
        }
    }

    /// Developer check over a folder of photos named like "05-white-166963.jpg":
    /// ODO_DIR=folder cargo test odometer_rows -- --ignored --nocapture
    #[test]
    #[ignore]
    fn odometer_rows() {
        let dir = std::env::var("ODO_DIR").expect("set ODO_DIR");
        let mut right = 0;
        let mut files: Vec<_> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "jpg" || e == "png")).collect();
        files.sort();
        for p in &files {
            let want = p.file_stem().unwrap().to_string_lossy().rsplit('-').next().unwrap().to_string();
            let t = std::time::Instant::now();
            let rows = find_rows(&image::open(p).unwrap().to_luma8());
            let got: Vec<_> = rows.iter().filter_map(|r| r.digits.clone().map(|d| (d, r.height))).take(4).collect();
            let ok = got.first().is_some_and(|g| g.0 == want);
            right += ok as usize;
            println!("{} {:?} want {want} got {got:?} ({} ms)", if ok { "OK " } else { "BAD" }, p.file_name().unwrap(), t.elapsed().as_millis());
        }
        println!("ROWS {right}/{}", files.len());
    }
}
