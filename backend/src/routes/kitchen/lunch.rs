//! Lunch (Kitchen module): dietary needs, the dishes of each day, the attendance sheets and the
//! workbook kept in Microsoft 365.
//!
//! * Dietary needs: asked the first time someone opens the food portal; the kitchen sees them.
//! * Dishes: the kitchen adds any number of dishes for a day; people may pick one when ordering.
//! * Sheets: one per period, like the tabs of the old Excel workbook ("22 April – 23 May 2026").
//!   The kitchen manager chooses the dates and the weekdays captured. Rows: Name, Employee number
//!   ("External" for guests), Department, one column per day (1 = had lunch), Total.
//! * Workbook: every sheet in one .xlsx — downloadable, and (when connected) uploaded to OneDrive or
//!   SharePoint through Microsoft Graph after every change, so the file there is always current.
//!
//! Server-side checks: reading needs a kitchen permission (or `emp.meals` for today's dishes);
//! changing dishes needs `ops.kitchen` create or `kit.settings` manage; sheets and the Microsoft 365
//! connection need `kit.settings` manage (or `ops.kitchen` manage). The client secret is never sent back.

use std::collections::{BTreeMap, HashSet};

use axum::{
    Json, Router,
    body::Body,
    extract::{Path, Query, State},
    http::header,
    response::Response,
    routing::{get, post, put},
};
use chrono::{Datelike, Duration, NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::{
    auth::AuthUser,
    db::all,
    error::{AppError, AppResult, bad},
    state::AppState,
    util::*,
};

pub const DIETS: &[&str] = &[
    "Vegetarian", "Vegan", "Halal", "No pork", "No beef", "No fish or seafood", "Gluten-free", "Dairy-free",
    "Diabetic friendly", "Low salt", "Nut allergy",
];

fn kitchen_view(u: &AuthUser) -> bool { u.perms.can("kit.dashboard", "view") || u.perms.can("ops.kitchen", "view") }
fn dishes_edit(u: &AuthUser) -> bool { u.perms.can("kit.settings", "manage") || u.perms.can("ops.kitchen", "create") }
fn sheets_edit(u: &AuthUser) -> bool { u.perms.can("kit.settings", "manage") || u.perms.can("ops.kitchen", "manage") }
fn need(ok: bool) -> AppResult<()> { if ok { Ok(()) } else { Err(AppError::Forbidden) } }
fn date(s: &str) -> AppResult<NaiveDate> { NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d").map_err(|_| bad("Choose a valid date.")) }

/// The workbook in Microsoft 365 needs refreshing (called after any change that shows in it).
pub async fn mark_dirty(db: &PgPool, tenant: &str) {
    let _ = crate::db::query("UPDATE kitchen_m365 SET dirty = 1 WHERE tenant_id = ?").bind(tenant).execute(db).await;
}

// ------------------------------------------------------------------ dietary needs

async fn get_dietary(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("emp.meals", "view")?;
    let (d, note, at): (Option<String>, Option<String>, Option<String>) =
        crate::db::query_as("SELECT dietary, dietary_note, dietary_set_at FROM users WHERE id = ?").bind(&u.id).fetch_one(&st.db).await?;
    let items: Vec<String> = d.and_then(|d| serde_json::from_str(&d).ok()).unwrap_or_default();
    Ok(Json(json!({"set": at.is_some(), "items": items, "note": note, "options": DIETS})))
}

#[derive(Deserialize)]
struct DietBody { items: Option<Vec<String>>, note: Option<String> }

async fn put_dietary(State(st): State<AppState>, u: AuthUser, Json(b): Json<DietBody>) -> AppResult<Json<Value>> {
    u.require("emp.meals", "view")?;
    let items: Vec<String> = b.items.unwrap_or_default().into_iter().filter(|i| DIETS.contains(&i.as_str())).collect();
    let note = b.note.map(|n| n.trim().chars().take(200).collect::<String>()).filter(|n| !n.is_empty());
    crate::db::query("UPDATE users SET dietary = ?, dietary_note = ?, dietary_set_at = ? WHERE id = ?")
        .bind(serde_json::to_string(&items).unwrap()).bind(&note).bind(now()).bind(&u.id).execute(&st.db).await?;
    Ok(Json(json!({"ok": true})))
}

// ------------------------------------------------------------------ dishes

#[derive(Deserialize)]
struct RangeQ { from: Option<String>, to: Option<String>, days: Option<i64> }

async fn list_dishes(State(st): State<AppState>, u: AuthUser, Query(q): Query<RangeQ>) -> AppResult<Json<Value>> {
    need(kitchen_view(&u) || u.perms.can("emp.meals", "view"))?;
    let from = match q.from.as_deref() { Some(d) => date(d)?, None => super::orders::company_today(&st.db, &u.tenant_id).await? };
    let to = q.to.as_deref().map(date).transpose()?.unwrap_or(from);
    if to < from || (to - from).num_days() > 62 { return Err(bad("Choose up to two months.")); }
    let items = all(crate::db::query(
        "SELECT k.id, k.dish_date, k.name, k.description, k.created_at,
                (SELECT COUNT(*) FROM meal_orders o WHERE o.dish_id = k.id AND o.status IN ('Ordered','Served')) AS orders,
                (SELECT COUNT(*) FROM meal_orders o WHERE o.dish_id = k.id AND o.status = 'Suggested') AS suggested
         FROM kitchen_dishes k WHERE k.tenant_id = ? AND k.dish_date BETWEEN ? AND ? ORDER BY k.dish_date, k.created_at"
    ).bind(&u.tenant_id).bind(from.to_string()).bind(to.to_string()), &st.db).await?;
    Ok(Json(json!({"from": from.to_string(), "to": to.to_string(), "items": items, "can_edit": dishes_edit(&u)})))
}

#[derive(Deserialize)]
struct DishBody { date: Option<String>, name: Option<String>, description: Option<String> }

fn dish_fields(b: &DishBody) -> AppResult<(String, Option<String>)> {
    let name = req_str(&b.name, "Dish name")?;
    if name.chars().count() > 80 { return Err(bad("Keep the dish name under 80 characters.")); }
    let desc = b.description.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(|s| s.chars().take(200).collect());
    Ok((name, desc))
}

/// Dishes can be added for today and tomorrow only. Pure, for tests.
pub fn dish_day_ok(day: NaiveDate, today: NaiveDate) -> Result<(), String> {
    if day < today { return Err("That day has passed.".into()); }
    if day > today + chrono::Duration::days(1) { return Err("Add meals for today and tomorrow only.".into()); }
    Ok(())
}

async fn add_dish(State(st): State<AppState>, u: AuthUser, Json(b): Json<DishBody>) -> AppResult<Json<Value>> {
    need(dishes_edit(&u))?;
    let day = date(&req_str(&b.date, "Date")?)?;
    // Meals are planned a day ahead at most: today and tomorrow (company time).
    let today = super::orders::company_today(&st.db, &u.tenant_id).await?;
    dish_day_ok(day, today).map_err(bad)?;
    let (name, desc) = dish_fields(&b)?;
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM kitchen_dishes WHERE tenant_id = ? AND dish_date = ?").bind(&u.tenant_id).bind(day.to_string()).fetch_one(&st.db).await?;
    if n >= 100 { return Err(bad("That day already has 100 dishes.")); }
    let id = new_id();
    crate::db::query("INSERT INTO kitchen_dishes (id, tenant_id, dish_date, name, description, created_by, created_at) VALUES (?,?,?,?,?,?,?)")
        .bind(&id).bind(&u.tenant_id).bind(day.to_string()).bind(&name).bind(&desc).bind(&u.id).bind(now()).execute(&st.db).await?;
    u.audit(&st, "kitchen.dish_added", Some(&day.to_string()), Some(&name)).await;
    Ok(Json(json!({"id": id})))
}

async fn edit_dish(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<DishBody>) -> AppResult<Json<Value>> {
    need(dishes_edit(&u))?;
    let (name, desc) = dish_fields(&b)?;
    let r = crate::db::query("UPDATE kitchen_dishes SET name = ?, description = ? WHERE id = ? AND tenant_id = ?")
        .bind(&name).bind(&desc).bind(&id).bind(&u.tenant_id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(AppError::NotFound); }
    Ok(Json(json!({"ok": true})))
}

async fn delete_dish(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    need(dishes_edit(&u))?;
    let ordered: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM meal_orders WHERE dish_id = ? AND tenant_id = ? AND status NOT IN ('Cancelled','Declined')").bind(&id).bind(&u.tenant_id).fetch_one(&st.db).await?;
    if ordered > 0 { return Err(bad(format!("{ordered} order(s) chose this dish. Rename it instead of deleting it."))); }
    let r = crate::db::query("DELETE FROM kitchen_dishes WHERE id = ? AND tenant_id = ?").bind(&id).bind(&u.tenant_id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(AppError::NotFound); }
    Ok(Json(json!({"ok": true})))
}

// ------------------------------------------------------------------ people (ordering on behalf)

async fn people(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    need(u.perms.can("kit.dashboard", "view") || u.perms.can("ops.kitchen", "create"))?;
    let items = all(crate::db::query(
        "SELECT u.id, u.name, u.avatar, CASE WHEN u.guest_expires_at IS NOT NULL THEN 'External' ELSE u.employee_number END AS employee_number, d.name AS department, u.dietary, u.dietary_note FROM users u
         LEFT JOIN departments d ON d.id = u.department_id WHERE u.tenant_id = ? AND u.status = 'active' AND u.role != 'garage' ORDER BY u.name"
    ).bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({"items": items})))
}

// ------------------------------------------------------------------ requests per day

async fn requests_per_day(State(st): State<AppState>, u: AuthUser, Query(q): Query<RangeQ>) -> AppResult<Json<Value>> {
    need(kitchen_view(&u))?;
    let n = q.days.unwrap_or(7).clamp(3, 31);
    let today = super::orders::company_today(&st.db, &u.tenant_id).await?;
    let from = today - Duration::days(n - 1);
    let rows: Vec<(String, i64, i64)> = crate::db::query_as(
        "SELECT order_date, COUNT(*), SUM(for_user_id IS NULL) FROM meal_orders WHERE tenant_id = ? AND status IN ('Ordered','Served') AND order_date BETWEEN ? AND ? GROUP BY 1"
    ).bind(&u.tenant_id).bind(from.to_string()).bind(today.to_string()).fetch_all(&st.db).await?;
    let by: BTreeMap<String, (i64, i64)> = rows.into_iter().map(|(d, a, g)| (d, (a, g))).collect();
    let days: Vec<Value> = (0..n).map(|i| {
        let d = (from + Duration::days(i)).to_string();
        let (total, guests) = by.get(&d).copied().unwrap_or((0, 0));
        json!({"date": d, "requests": total, "guests": guests})
    }).collect();
    Ok(Json(json!({"days": days})))
}

// ------------------------------------------------------------------ sheets

pub struct Sheet { pub id: String, pub start: NaiveDate, pub end: NaiveDate, pub weekdays: Vec<u32> }

impl Sheet {
    pub fn title(&self) -> String {
        if self.start.year() == self.end.year() {
            format!("{} - {}", self.start.format("%-d %B"), self.end.format("%-d %B %Y"))
        } else {
            format!("{} - {}", self.start.format("%-d %B %Y"), self.end.format("%-d %B %Y"))
        }
    }
    /// Excel tab name: at most 31 characters, no []:*?/\.
    fn tab(&self) -> String {
        let long = self.title();
        let t = if long.chars().count() <= 31 { long } else {
            format!("{} - {}", self.start.format("%-d %b"), self.end.format("%-d %b %Y"))
        };
        t.chars().filter(|c| !"[]:*?/\\".contains(*c)).take(31).collect()
    }
    pub fn days(&self) -> Vec<NaiveDate> {
        self.start.iter_days().take_while(|d| *d <= self.end).filter(|d| self.weekdays.contains(&d.weekday().num_days_from_sunday())).collect()
    }
}

async fn sheets_of(db: &PgPool, tenant: &str) -> AppResult<Vec<Sheet>> {
    let rows: Vec<(String, String, String, String)> = crate::db::query_as("SELECT id, start_date, end_date, weekdays FROM kitchen_sheets WHERE tenant_id = ? ORDER BY start_date, created_at")
        .bind(tenant).fetch_all(db).await?;
    if rows.is_empty() {
        // First use: this calendar month, Monday to Friday.
        let t = super::orders::company_today(db, tenant).await?;
        let start = t.with_day(1).unwrap();
        let end = (start + chrono::Months::new(1)).pred_opt().unwrap();
        crate::db::query("INSERT INTO kitchen_sheets (id, tenant_id, start_date, end_date, weekdays, created_at) VALUES (?,?,?,?, '[1,2,3,4,5]', ?)")
            .bind(new_id()).bind(tenant).bind(start.to_string()).bind(end.to_string()).bind(now()).execute(db).await?;
        return Box::pin(sheets_of(db, tenant)).await;
    }
    Ok(rows.into_iter().filter_map(|(id, s, e, w)| Some(Sheet {
        id, start: NaiveDate::parse_from_str(&s, "%Y-%m-%d").ok()?, end: NaiveDate::parse_from_str(&e, "%Y-%m-%d").ok()?,
        weekdays: serde_json::from_str(&w).unwrap_or_else(|_| vec![1, 2, 3, 4, 5]),
    })).collect())
}

pub struct Row { pub name: String, pub number: String, pub external: bool, pub department: String, pub marks: Vec<bool> }

/// The sheet's rows: every active employee (eligible for the kitchen) plus anyone who had lunch in
/// the period, then guests (Employee number "External").
pub async fn grid(db: &PgPool, tenant: &str, s: &Sheet) -> AppResult<(Vec<NaiveDate>, Vec<Row>)> {
    let days = s.days();
    let (from, to) = (s.start.to_string(), s.end.to_string());
    let eligible: Vec<String> = crate::db::query_scalar::<_, String>("SELECT eligible_departments FROM kitchen_settings WHERE tenant_id = ?").bind(tenant).fetch_optional(db).await?
        .and_then(|r| serde_json::from_str(&r).ok()).unwrap_or_default();
    let entries: Vec<(String, String)> = crate::db::query_as("SELECT user_id, meal_date FROM meal_entries WHERE tenant_id = ? AND meal_date BETWEEN ? AND ?")
        .bind(tenant).bind(&from).bind(&to).fetch_all(db).await?;
    let ate: HashSet<(String, String)> = entries.into_iter().collect();
    // Guest accounts (with an access end date) count as external, like guests ordered for.
    let users: Vec<(String, String, Option<String>, Option<String>, Option<String>, String, bool)> = crate::db::query_as(
        "SELECT u.id, u.name, u.employee_number, d.name, u.department_id, u.status, u.guest_expires_at IS NOT NULL FROM users u LEFT JOIN departments d ON d.id = u.department_id
         WHERE u.tenant_id = ? AND u.role != 'garage' ORDER BY u.name"
    ).bind(tenant).fetch_all(db).await?;
    let mut rows = Vec::new();
    for (id, name, num, dept, dept_id, status, guest) in users {
        let marks: Vec<bool> = days.iter().map(|d| ate.contains(&(id.clone(), d.to_string()))).collect();
        let listed = status == "active" && (eligible.is_empty() || dept_id.as_ref().is_some_and(|d| eligible.contains(d)));
        if !listed && !marks.iter().any(|m| *m) { continue; }
        let number = if guest { "External".into() } else { num.filter(|n| !n.trim().is_empty()).unwrap_or_else(|| "—".into()) };
        rows.push(Row { name, number, external: guest, department: dept.unwrap_or_default(), marks });
    }
    let guests: Vec<(Option<String>, Option<String>, String)> = crate::db::query_as(
        "SELECT guest_name, guest_company, order_date FROM meal_orders WHERE tenant_id = ? AND for_user_id IS NULL AND status IN ('Ordered','Served') AND order_date BETWEEN ? AND ?"
    ).bind(tenant).bind(&from).bind(&to).fetch_all(db).await?;
    let mut by_guest: BTreeMap<(String, String), HashSet<String>> = BTreeMap::new();
    for (g, co, d) in guests { by_guest.entry((g.unwrap_or_default(), co.unwrap_or_default())).or_default().insert(d); }
    for ((g, co), ds) in by_guest {
        rows.push(Row {
            name: if co.is_empty() { g } else { format!("{g} ({co})") }, number: "External".into(), external: true, department: String::new(),
            marks: days.iter().map(|d| ds.contains(&d.to_string())).collect(),
        });
    }
    Ok((days, rows))
}

async fn list_sheets(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    need(kitchen_view(&u))?;
    let today = super::orders::company_today(&st.db, &u.tenant_id).await?;
    let sheets = sheets_of(&st.db, &u.tenant_id).await?;
    let items: Vec<Value> = sheets.iter().map(|s| json!({
        "id": s.id, "title": s.title(), "start": s.start.to_string(), "end": s.end.to_string(), "weekdays": s.weekdays,
        "current": s.start <= today && today <= s.end, "days": s.days().len(),
    })).collect();
    let m365: Option<(i64, Option<String>, Option<String>, Option<String>)> = crate::db::query_as("SELECT enabled, last_sync, last_error, web_url FROM kitchen_m365 WHERE tenant_id = ?")
        .bind(&u.tenant_id).fetch_optional(&st.db).await?;
    Ok(Json(json!({
        "items": items, "can_edit": sheets_edit(&u),
        "m365": m365.map(|(e, s, err, url)| json!({"enabled": e == 1, "last_sync": s, "last_error": err, "web_url": url})),
    })))
}

async fn sheet_grid(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    need(kitchen_view(&u))?;
    let sheets = sheets_of(&st.db, &u.tenant_id).await?;
    let s = sheets.iter().find(|s| s.id == id).ok_or(AppError::NotFound)?;
    let (days, rows) = grid(&st.db, &u.tenant_id, s).await?;
    let per_day: Vec<usize> = (0..days.len()).map(|i| rows.iter().filter(|r| r.marks[i]).count()).collect();
    Ok(Json(json!({
        "id": s.id, "title": s.title(), "days": days.iter().map(|d| d.to_string()).collect::<Vec<_>>(), "per_day": per_day,
        "rows": rows.iter().map(|r| json!({"name": r.name, "number": r.number, "external": r.external, "department": r.department, "marks": r.marks, "total": r.marks.iter().filter(|m| **m).count()})).collect::<Vec<_>>(),
    })))
}

#[derive(Deserialize)]
struct SheetBody { start: Option<String>, end: Option<String>, weekdays: Option<Vec<u32>> }

fn sheet_fields(b: &SheetBody) -> AppResult<(NaiveDate, NaiveDate, Vec<u32>)> {
    let (s, e) = (date(&req_str(&b.start, "Start date")?)?, date(&req_str(&b.end, "End date")?)?);
    if e < s { return Err(bad("The end date must be on or after the start date.")); }
    if (e - s).num_days() > 92 { return Err(bad("A sheet can cover up to three months.")); }
    let mut w: Vec<u32> = b.weekdays.clone().unwrap_or_else(|| vec![1, 2, 3, 4, 5]).into_iter().filter(|d| *d <= 6).collect();
    w.sort(); w.dedup();
    if w.is_empty() { return Err(bad("Choose at least one day of the week.")); }
    Ok((s, e, w))
}

async fn add_sheet(State(st): State<AppState>, u: AuthUser, Json(b): Json<SheetBody>) -> AppResult<Json<Value>> {
    need(sheets_edit(&u))?;
    let (s, e, w) = sheet_fields(&b)?;
    let id = new_id();
    crate::db::query("INSERT INTO kitchen_sheets (id, tenant_id, start_date, end_date, weekdays, created_by, created_at) VALUES (?,?,?,?,?,?,?)")
        .bind(&id).bind(&u.tenant_id).bind(s.to_string()).bind(e.to_string()).bind(serde_json::to_string(&w).unwrap()).bind(&u.id).bind(now()).execute(&st.db).await?;
    mark_dirty(&st.db, &u.tenant_id).await;
    u.audit(&st, "kitchen.sheet_added", Some(&s.to_string()), Some(&e.to_string())).await;
    Ok(Json(json!({"id": id})))
}

async fn edit_sheet(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<SheetBody>) -> AppResult<Json<Value>> {
    need(sheets_edit(&u))?;
    let (s, e, w) = sheet_fields(&b)?;
    let r = crate::db::query("UPDATE kitchen_sheets SET start_date = ?, end_date = ?, weekdays = ? WHERE id = ? AND tenant_id = ?")
        .bind(s.to_string()).bind(e.to_string()).bind(serde_json::to_string(&w).unwrap()).bind(&id).bind(&u.tenant_id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(AppError::NotFound); }
    mark_dirty(&st.db, &u.tenant_id).await;
    Ok(Json(json!({"ok": true})))
}

async fn delete_sheet(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    need(sheets_edit(&u))?;
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM kitchen_sheets WHERE tenant_id = ?").bind(&u.tenant_id).fetch_one(&st.db).await?;
    if n <= 1 { return Err(bad("Keep at least one sheet.")); }
    let r = crate::db::query("DELETE FROM kitchen_sheets WHERE id = ? AND tenant_id = ?").bind(&id).bind(&u.tenant_id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(AppError::NotFound); }
    mark_dirty(&st.db, &u.tenant_id).await;
    Ok(Json(json!({"ok": true})))
}

// ------------------------------------------------------------------ workbook

/// Every sheet in one workbook (newest tab last, like the old file).
pub async fn workbook(db: &PgPool, tenant: &str) -> AppResult<Vec<u8>> {
    use rust_xlsxwriter::{Color, Format, FormatAlign, FormatBorder, Workbook};
    let x = |e: rust_xlsxwriter::XlsxError| AppError::from(anyhow::Error::from(e));
    let company: String = crate::db::query_scalar("SELECT name FROM tenants WHERE id = ?").bind(tenant).fetch_one(db).await?;
    let mut wb = Workbook::new();
    let title = Format::new().set_bold().set_font_size(13);
    let head = Format::new().set_bold().set_background_color(Color::RGB(0x1F1F23)).set_font_color(Color::White).set_border(FormatBorder::Thin).set_align(FormatAlign::Center);
    let head_l = Format::new().set_bold().set_background_color(Color::RGB(0x1F1F23)).set_font_color(Color::White).set_border(FormatBorder::Thin);
    let cell = Format::new().set_border(FormatBorder::Thin).set_border_color(Color::RGB(0xD9D9DE));
    let mark = Format::new().set_border(FormatBorder::Thin).set_border_color(Color::RGB(0xD9D9DE)).set_align(FormatAlign::Center).set_background_color(Color::RGB(0xE9E9EC)).set_bold();
    let ext = Format::new().set_border(FormatBorder::Thin).set_border_color(Color::RGB(0xD9D9DE)).set_italic();
    let total = Format::new().set_bold().set_border(FormatBorder::Thin).set_align(FormatAlign::Center).set_background_color(Color::RGB(0xF2F2F4));
    let total_l = Format::new().set_bold().set_border(FormatBorder::Thin).set_background_color(Color::RGB(0xF2F2F4));
    for s in sheets_of(db, tenant).await? {
        let (days, rows) = grid(db, tenant, &s).await?;
        let ws = wb.add_worksheet();
        ws.set_name(s.tab()).map_err(x)?;
        ws.write_with_format(0, 0, format!("{company} · Lunch register · {}", s.title()), &title).map_err(x)?;
        ws.write(1, 0, "1 = had lunch that day. Updated automatically by Vantora.").map_err(x)?;
        let h = 3u32;
        for (c, t) in ["Name", "Employee number", "Department"].iter().enumerate() { ws.write_with_format(h, c as u16, *t, &head_l).map_err(x)?; }
        for (i, d) in days.iter().enumerate() { ws.write_with_format(h, (i + 3) as u16, d.format("%a %-d %b").to_string(), &head).map_err(x)?; }
        let tc = (days.len() + 3) as u16;
        ws.write_with_format(h, tc, "Total", &head).map_err(x)?;
        for (r, row) in rows.iter().enumerate() {
            let rr = h + 1 + r as u32;
            ws.write_with_format(rr, 0, row.name.as_str(), &cell).map_err(x)?;
            ws.write_with_format(rr, 1, row.number.as_str(), if row.external { &ext } else { &cell }).map_err(x)?;
            ws.write_with_format(rr, 2, row.department.as_str(), &cell).map_err(x)?;
            for (i, m) in row.marks.iter().enumerate() {
                if *m { ws.write_with_format(rr, (i + 3) as u16, 1, &mark).map_err(x)?; } else { ws.write_blank(rr, (i + 3) as u16, &cell).map_err(x)?; }
            }
            ws.write_with_format(rr, tc, row.marks.iter().filter(|m| **m).count() as u32, &total).map_err(x)?;
        }
        let tr = h + 1 + rows.len() as u32;
        ws.write_with_format(tr, 0, "Total per day", &total_l).map_err(x)?;
        ws.write_with_format(tr, 1, "", &total_l).map_err(x)?;
        ws.write_with_format(tr, 2, "", &total_l).map_err(x)?;
        let mut all_total = 0u32;
        for i in 0..days.len() {
            let n = rows.iter().filter(|r| r.marks[i]).count() as u32;
            all_total += n;
            ws.write_with_format(tr, (i + 3) as u16, n, &total).map_err(x)?;
        }
        ws.write_with_format(tr, tc, all_total, &total).map_err(x)?;
        ws.set_column_width(0, 28).map_err(x)?;
        ws.set_column_width(1, 17).map_err(x)?;
        ws.set_column_width(2, 18).map_err(x)?;
        for i in 0..days.len() { ws.set_column_width((i + 3) as u16, 11).map_err(x)?; }
        ws.set_column_width(tc, 8).map_err(x)?;
        ws.set_freeze_panes(h + 1, 3).map_err(x)?;
    }
    wb.save_to_buffer().map_err(x)
}

async fn download_workbook(State(st): State<AppState>, u: AuthUser) -> AppResult<Response> {
    need(kitchen_view(&u))?;
    let bytes = workbook(&st.db, &u.tenant_id).await?;
    Ok(Response::builder()
        .header(header::CONTENT_TYPE, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        .header(header::CONTENT_DISPOSITION, "attachment; filename=\"Lunch register.xlsx\"")
        .body(Body::from(bytes)).map_err(anyhow::Error::from)?)
}

// ------------------------------------------------------------------ Microsoft 365 (OneDrive / SharePoint)

async fn get_m365(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    need(u.perms.can("kit.settings", "view") || u.perms.can("ops.kitchen", "manage"))?;
    let r: Option<(Option<String>, Option<String>, Option<String>, String, Option<String>, String, String, i64, Option<String>, Option<String>, Option<String>)> = crate::db::query_as(
        "SELECT directory_id, client_id, client_secret, target_kind, target, folder, file_name, enabled, last_sync, last_error, web_url FROM kitchen_m365 WHERE tenant_id = ?"
    ).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    Ok(Json(match r {
        Some((d, c, sec, k, t, f, n, e, ls, le, url)) => json!({
            "directory_id": d, "client_id": c, "has_secret": sec.is_some_and(|s| !s.is_empty()), "target_kind": k, "target": t,
            "folder": f, "file_name": n, "enabled": e == 1, "last_sync": ls, "last_error": le, "web_url": url, "can_edit": sheets_edit(&u),
        }),
        None => json!({"target_kind": "onedrive", "folder": "Vantora", "file_name": "Lunch register.xlsx", "enabled": false, "has_secret": false, "can_edit": sheets_edit(&u)}),
    }))
}

#[derive(Deserialize)]
struct M365Body {
    directory_id: Option<String>, client_id: Option<String>, client_secret: Option<String>, target_kind: Option<String>,
    target: Option<String>, folder: Option<String>, file_name: Option<String>, enabled: Option<bool>,
}

fn guid(s: &str) -> bool {
    let p: Vec<&str> = s.split('-').collect();
    p.len() == 5 && [8, 4, 4, 4, 12].iter().zip(&p).all(|(n, x)| x.len() == *n && x.chars().all(|c| c.is_ascii_hexdigit()))
}

async fn put_m365(State(st): State<AppState>, u: AuthUser, Json(b): Json<M365Body>) -> AppResult<Json<Value>> {
    need(sheets_edit(&u))?;
    let dir = b.directory_id.unwrap_or_default().trim().to_string();
    let cid = b.client_id.unwrap_or_default().trim().to_string();
    if !dir.is_empty() && !guid(&dir) { return Err(bad("The Directory (tenant) ID looks like 00000000-0000-0000-0000-000000000000.")); }
    if !cid.is_empty() && !guid(&cid) { return Err(bad("The Application (client) ID looks like 00000000-0000-0000-0000-000000000000.")); }
    let kind = b.target_kind.unwrap_or_else(|| "onedrive".into());
    if kind != "onedrive" && kind != "sharepoint" { return Err(bad("Choose OneDrive or SharePoint.")); }
    let target = b.target.unwrap_or_default().trim().to_string();
    if kind == "onedrive" && !target.is_empty() && !target.contains('@') { return Err(bad("Enter the email of the OneDrive owner.")); }
    if kind == "sharepoint" && !target.is_empty() && !(target.starts_with("https://") && target.contains(".sharepoint.com/")) {
        return Err(bad("Enter the SharePoint site address, like https://company.sharepoint.com/sites/Kitchen."));
    }
    let folder = b.folder.unwrap_or_else(|| "Vantora".into()).trim().trim_matches('/').to_string();
    let mut file = b.file_name.unwrap_or_else(|| "Lunch register.xlsx".into()).trim().to_string();
    if file.is_empty() { file = "Lunch register.xlsx".into(); }
    if !file.to_lowercase().ends_with(".xlsx") { file.push_str(".xlsx"); }
    if file.chars().any(|c| "\\/:*?\"<>|#%".contains(c)) || folder.chars().any(|c| "\\:*?\"<>|#%".contains(c)) { return Err(bad("Remove special characters from the folder or file name.")); }
    let enabled = b.enabled.unwrap_or(false);
    // Kept sealed (AES-256-GCM) in the database; opened only to sign in to Microsoft.
    let secret = b.client_secret.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).map(|s| crate::infra::crypt::seal_text(&s));
    let has_secret: bool = crate::db::query_scalar::<_, Option<String>>("SELECT client_secret FROM kitchen_m365 WHERE tenant_id = ?").bind(&u.tenant_id).fetch_optional(&st.db).await?
        .flatten().is_some_and(|s| !s.is_empty());
    if enabled && (dir.is_empty() || cid.is_empty() || target.is_empty() || (secret.is_none() && !has_secret)) {
        return Err(bad("Fill in the directory ID, client ID, client secret and where to save before turning it on."));
    }
    crate::db::query(
        "INSERT INTO kitchen_m365 (tenant_id, directory_id, client_id, client_secret, target_kind, target, folder, file_name, enabled, dirty, last_error, updated_by, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,1,NULL,?,?)
         ON CONFLICT(tenant_id) DO UPDATE SET directory_id = excluded.directory_id, client_id = excluded.client_id,
           client_secret = COALESCE(excluded.client_secret, kitchen_m365.client_secret), target_kind = excluded.target_kind, target = excluded.target,
           folder = excluded.folder, file_name = excluded.file_name, enabled = excluded.enabled, dirty = 1, last_error = NULL, last_attempt = NULL,
           updated_by = excluded.updated_by, updated_at = excluded.updated_at"
    ).bind(&u.tenant_id).bind(&dir).bind(&cid).bind(&secret).bind(&kind).bind(&target).bind(&folder).bind(&file).bind(enabled as i64).bind(&u.id).bind(now())
     .execute(&st.db).await?;
    u.audit(&st, "kitchen.m365_updated", None, Some(if enabled { "on" } else { "off" })).await;
    Ok(Json(json!({"ok": true})))
}

/// Path segments for Graph ("folder/sub/file.xlsx"), percent-encoded.
fn enc_path(p: &str) -> String {
    p.split('/').filter(|s| !s.is_empty()).map(|s| s.bytes().map(|b| match b {
        b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => (b as char).to_string(),
        _ => format!("%{b:02X}"),
    }).collect::<String>()).collect::<Vec<_>>().join("/")
}

/// Upload the workbook to OneDrive / SharePoint. Returns the file's web address.
async fn sync_tenant(db: &PgPool, tenant: &str) -> Result<String, String> {
    let r: Option<(String, String, String, String, String, String, String)> = crate::db::query_as(
        "SELECT COALESCE(directory_id,''), COALESCE(client_id,''), COALESCE(client_secret,''), target_kind, COALESCE(target,''), folder, file_name FROM kitchen_m365 WHERE tenant_id = ?"
    ).bind(tenant).fetch_optional(db).await.map_err(|e| e.to_string())?;
    let (dir, cid, secret, kind, target, folder, file) = r.ok_or("Microsoft 365 isn't set up.")?;
    let secret = crate::infra::crypt::open_text(&secret);
    if dir.is_empty() || cid.is_empty() || secret.is_empty() || target.is_empty() { return Err("Microsoft 365 isn't fully set up.".into()); }
    let bytes = workbook(db, tenant).await.map_err(|_| "The workbook couldn't be built.".to_string())?;
    let http = reqwest::Client::builder().timeout(std::time::Duration::from_secs(60)).build().map_err(|e| e.to_string())?;
    // App-only sign-in (client credentials).
    let tok: Value = http.post(format!("https://login.microsoftonline.com/{dir}/oauth2/v2.0/token"))
        .form(&[("client_id", cid.as_str()), ("client_secret", secret.as_str()), ("scope", "https://graph.microsoft.com/.default"), ("grant_type", "client_credentials")])
        .send().await.map_err(|e| format!("Couldn't reach Microsoft: {e}"))?.json().await.map_err(|e| e.to_string())?;
    let token = tok["access_token"].as_str().ok_or_else(|| format!("Microsoft refused the sign-in: {}", tok["error_description"].as_str().unwrap_or("check the IDs and secret").lines().next().unwrap_or("")))?;
    let drive = if kind == "sharepoint" {
        let rest = target.trim_start_matches("https://");
        let (host, path) = rest.split_once('/').ok_or("Check the SharePoint site address.")?;
        let site: Value = http.get(format!("https://graph.microsoft.com/v1.0/sites/{host}:/{}", enc_path(path))).bearer_auth(token)
            .send().await.map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
        let id = site["id"].as_str().ok_or_else(|| format!("SharePoint site not found or no access: {}", site["error"]["message"].as_str().unwrap_or("")))?;
        format!("https://graph.microsoft.com/v1.0/sites/{id}/drive")
    } else {
        format!("https://graph.microsoft.com/v1.0/users/{}/drive", enc_path(&target))
    };
    let path = enc_path(&if folder.is_empty() { file.clone() } else { format!("{folder}/{file}") });
    let res = http.put(format!("{drive}/root:/{path}:/content")).bearer_auth(token)
        .header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").body(bytes)
        .send().await.map_err(|e| format!("Upload failed: {e}"))?;
    let status = res.status();
    let body: Value = res.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        return Err(format!("Upload refused ({status}): {}", body["error"]["message"].as_str().unwrap_or("check the app's Files.ReadWrite.All / Sites permission")));
    }
    Ok(body["webUrl"].as_str().unwrap_or("").to_string())
}

async fn record_sync(db: &PgPool, tenant: &str, r: &Result<String, String>) {
    let _ = match r {
        Ok(url) => crate::db::query("UPDATE kitchen_m365 SET dirty = 0, last_sync = ?, last_attempt = ?, last_error = NULL, web_url = NULLIF(?, '') WHERE tenant_id = ?")
            .bind(now()).bind(now()).bind(url).bind(tenant).execute(db).await,
        Err(e) => crate::db::query("UPDATE kitchen_m365 SET last_attempt = ?, last_error = ? WHERE tenant_id = ?").bind(now()).bind(e).bind(tenant).execute(db).await,
    };
}

async fn sync_now(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    need(sheets_edit(&u))?;
    let r = sync_tenant(&st.db, &u.tenant_id).await;
    record_sync(&st.db, &u.tenant_id, &r).await;
    match r {
        Ok(url) => Ok(Json(json!({"ok": true, "web_url": url}))),
        Err(e) => Err(bad(e)),
    }
}

/// Keeps the Microsoft 365 workbook current: checks every minute for changes; after a failure it
/// waits 10 minutes before trying again.
pub fn spawn_sync(db: PgPool) {
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(60)).await;
            let due: Vec<String> = crate::db::query_scalar(
                "SELECT tenant_id FROM kitchen_m365 WHERE enabled = 1 AND dirty = 1 AND (last_attempt IS NULL OR last_error IS NULL OR last_attempt < ?)"
            ).bind((Utc::now() - Duration::minutes(10)).to_rfc3339()).fetch_all(&db).await.unwrap_or_default();
            for t in due {
                let r = sync_tenant(&db, &t).await;
                if let Err(e) = &r { tracing::warn!("kitchen workbook sync failed: {e}"); }
                record_sync(&db, &t, &r).await;
            }
        }
    });
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/meals/dietary", get(get_dietary).put(put_dietary))
        .route("/api/kitchen/dishes", get(list_dishes).post(add_dish))
        .route("/api/kitchen/dishes/{id}", put(edit_dish).delete(delete_dish))
        .route("/api/kitchen/people", get(people))
        .route("/api/kitchen/requests", get(requests_per_day))
        .route("/api/kitchen/sheets", get(list_sheets).post(add_sheet))
        .route("/api/kitchen/sheets/{id}", get(sheet_grid).put(edit_sheet).delete(delete_sheet))
        .route("/api/kitchen/workbook.xlsx", get(download_workbook))
        .route("/api/kitchen/m365", get(get_m365).put(put_m365))
        .route("/api/kitchen/m365/sync", post(sync_now))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sheet_titles_days_and_paths() {
        let s = Sheet { id: "x".into(), start: NaiveDate::from_ymd_opt(2026, 5, 23).unwrap(), end: NaiveDate::from_ymd_opt(2026, 6, 24).unwrap(), weekdays: vec![1, 2, 3, 4, 5] };
        assert_eq!(s.title(), "23 May - 24 June 2026");
        assert!(s.tab().chars().count() <= 31);
        assert!(s.days().iter().all(|d| (1..=5).contains(&d.weekday().num_days_from_sunday())));
        assert_eq!(s.days().len(), 23);
        assert_eq!(enc_path("Vantora/Lunch register.xlsx"), "Vantora/Lunch%20register.xlsx");
        assert!(guid("00000000-0000-0000-0000-000000000000") && !guid("abc"));
    }
}
