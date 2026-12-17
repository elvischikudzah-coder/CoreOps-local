//! Importing locations from a spreadsheet: Excel (.xlsx, .xlsm, .xls) and OpenDocument (.ods)
//! files are converted here into rows (the first sheet with data; its first filled row is the
//! header). The page matches the columns, shows a preview and sends the rows to the import.
//! Also the template people fill in, with what to put in each column on a second sheet.

use std::io::Cursor;

use axum::{
    Json,
    body::Body,
    extract::Multipart,
    http::header,
    response::Response,
};
use calamine::{Data, Reader};
use serde_json::{Map, Value, json};

use crate::{
    auth::AuthUser,
    error::{AppResult, bad},
};

const MAX_BYTES: usize = 10 * 1024 * 1024;
const MAX_ROWS: usize = 5000;

fn cell(d: &Data) -> Value {
    match d {
        Data::Empty => Value::Null,
        Data::Int(i) => json!(i),
        Data::Float(f) => json!(f),
        Data::Bool(b) => json!(b),
        Data::String(s) => { let s = s.trim(); if s.is_empty() { Value::Null } else { json!(s) } }
        other => json!(other.to_string()),
    }
}

/// POST /api/compliance/locations/read-file (multipart "file"): the spreadsheet as rows.
pub(super) async fn read_file(u: AuthUser, mut mp: Multipart) -> AppResult<Json<Value>> {
    u.require("ops.loc_add", "create")?;
    let mut bytes = None;
    while let Some(f) = mp.next_field().await.map_err(|_| bad("Upload failed."))? {
        if f.name() == Some("file") {
            let b = f.bytes().await.map_err(|_| bad("Upload failed."))?;
            if b.len() > MAX_BYTES { return Err(bad("The file is too big (10 MB at most).")); }
            bytes = Some(b.to_vec());
        }
    }
    let bytes = bytes.ok_or_else(|| bad("Choose a file."))?;
    let mut book = calamine::open_workbook_auto_from_rs(Cursor::new(bytes))
        .map_err(|_| bad("That file could not be read as a spreadsheet. Save it as .xlsx, .xls, .ods or .csv."))?;
    for name in book.sheet_names().to_vec() {
        let Ok(range) = book.worksheet_range(&name) else { continue };
        let mut rows = range.rows();
        // The header: the first row with at least two filled cells (titles above it are skipped).
        let Some(head) = rows.by_ref().find(|r| r.iter().filter(|c| !matches!(cell(c), Value::Null)).count() >= 2) else { continue };
        let headers: Vec<String> = head.iter().map(|c| match cell(c) { Value::String(s) => s, Value::Null => String::new(), v => v.to_string() }).collect();
        let mut out = vec![];
        for r in rows {
            let mut o = Map::new();
            for (h, c) in headers.iter().zip(r.iter()) {
                if h.is_empty() { continue }
                let v = cell(c);
                if !v.is_null() { o.insert(h.clone(), v); }
            }
            if !o.is_empty() { out.push(Value::Object(o)); }
            if out.len() > MAX_ROWS { return Err(bad("Import at most 5,000 rows at a time.")); }
        }
        return Ok(Json(json!({"sheet": name, "headers": headers.into_iter().filter(|h| !h.is_empty()).collect::<Vec<_>>(), "rows": out})));
    }
    Err(bad("No data found in the file. The first row should name the columns."))
}

/// GET /api/compliance/locations/template.xlsx: the file to fill in.
pub(super) async fn template(u: AuthUser) -> AppResult<Response> {
    u.require("ops.loc_add", "create")?;
    let mut wb = rust_xlsxwriter::Workbook::new();
    let bold = rust_xlsxwriter::Format::new().set_bold();
    let e = |x: rust_xlsxwriter::XlsxError| anyhow::Error::from(x);
    let ws = wb.add_worksheet().set_name("Locations").map_err(e)?;
    let heads = ["name", "loc_type", "province", "lat", "lng", "partner_status", "partner_name", "address"];
    for (i, h) in heads.iter().enumerate() { ws.write_with_format(0, i as u16, *h, &bold).map_err(e)?; }
    // Choices for the columns that take fixed values. No example rows here: they would be imported.
    for (col, choices) in [(1u16, super::LOC_TYPES), (2, super::PROVINCES), (5, &["Stand-alone", "Third-Party Partner"][..])] {
        let list = rust_xlsxwriter::DataValidation::new().allow_list_strings(choices).map_err(e)?;
        ws.add_data_validation(1, col, MAX_ROWS as u32, col, &list).map_err(e)?;
    }
    for c in 0..heads.len() as u16 { ws.set_column_width(c, 20).map_err(e)?; }
    let ws = wb.add_worksheet().set_name("How to fill it in").map_err(e)?;
    ws.write_with_format(0, 0, "Column", &bold).map_err(e)?;
    ws.write_with_format(0, 1, "What to put", &bold).map_err(e)?;
    ws.write_with_format(0, 2, "Example", &bold).map_err(e)?;
    let examples = ["Avondale Booth", "Lite Branch", "Harare", "-17.8001", "31.0402", "Third-Party Partner", "Example Stores", "12 King George Rd, Avondale"];
    let notes: Vec<(&str, String)> = vec![
        ("name", "Required. The location's name (up to 120 characters).".into()),
        ("loc_type", format!("Required. One of: {}.", super::LOC_TYPES.join(", "))),
        ("province", format!("Optional. Left empty, it is filled in from lat and lng. One of: {}.", super::PROVINCES.join(", "))),
        ("lat", "Required. Latitude in decimal degrees, inside Zimbabwe (e.g. -17.8001).".into()),
        ("lng", "Required. Longitude in decimal degrees, inside Zimbabwe (e.g. 31.0402).".into()),
        ("partner_status", "Optional. Stand-alone or Third-Party Partner (Third-Party Partner when partner_name is filled).".into()),
        ("partner_name", "Required for a Third-Party Partner: the partner's name.".into()),
        ("address", "Optional. Street address.".into()),
    ];
    for (i, (c, n)) in notes.iter().enumerate() {
        ws.write((i + 1) as u32, 0, *c).map_err(e)?;
        ws.write((i + 1) as u32, 1, n.as_str()).map_err(e)?;
        ws.write((i + 1) as u32, 2, examples[i]).map_err(e)?;
    }
    ws.autofit();
    let buf = wb.save_to_buffer().map_err(e)?;
    Ok(Response::builder()
        .header(header::CONTENT_TYPE, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        .header(header::CONTENT_DISPOSITION, "attachment; filename=\"locations-template.xlsx\"")
        .body(Body::from(buf)).unwrap())
}
