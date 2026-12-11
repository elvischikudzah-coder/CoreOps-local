//! Kitchen: daily meal marking, the monthly summary and its Excel export.

use axum::{
    Json, Router,
    body::Body,
    extract::{Query, State},
    http::header,
    response::Response,
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    auth::AuthUser,
    db::all,
    error::{AppError, AppResult, bad},
    state::AppState,
    util::*,
};

// ================================================================== Kitchen

#[derive(Deserialize)]
struct DateQ { date: Option<String>, month: Option<String>, from: Option<String>, to: Option<String> }

async fn kitchen_daily(State(st): State<AppState>, u: AuthUser, Query(q): Query<DateQ>) -> AppResult<Json<Value>> {
    u.require("ops.kitchen", "view")?;
    let date = q.date.unwrap_or_else(today);
    let items = all(crate::db::query(
        "SELECT u.id, u.name, u.employee_number, COALESCE(d.name,'') AS department, m.created_at AS marked_at, (SELECT name FROM users WHERE id = m.marked_by) AS marked_by, m.user_id IS NOT NULL AS ate
         FROM users u LEFT JOIN departments d ON d.id = u.department_id LEFT JOIN meal_entries m ON m.user_id = u.id AND m.meal_date = ? AND m.tenant_id = u.tenant_id
         WHERE u.tenant_id = ? AND u.role != 'garage' AND u.status != 'suspended' ORDER BY u.name"
    ).bind(&date).bind(&u.tenant_id), &st.db).await?;
    Ok(Json(json!({"date": date, "items": items})))
}

#[derive(Deserialize)]
struct MarkBody { user_id: String, date: String, ate: bool }

async fn kitchen_mark(State(st): State<AppState>, u: AuthUser, Json(b): Json<MarkBody>) -> AppResult<Json<Value>> {
    u.require("ops.kitchen", "create")?;
    if chrono::NaiveDate::parse_from_str(&b.date, "%Y-%m-%d").is_err() { return Err(bad("Invalid date.")); }
    if b.date > today() { return Err(bad("You cannot mark future dates.")); }
    if b.date < today() { u.require("ops.kitchen", "manage")?; }
    let ok: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM users WHERE id = ? AND tenant_id = ?").bind(&b.user_id).bind(&u.tenant_id).fetch_one(&st.db).await?;
    if ok == 0 { return Err(AppError::NotFound); }
    if b.ate {
        crate::db::query("INSERT INTO meal_entries (tenant_id, user_id, meal_date, marked_by, created_at) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING")
            .bind(&u.tenant_id).bind(&b.user_id).bind(&b.date).bind(&u.id).bind(now()).execute(&st.db).await?;
    } else {
        crate::db::query("DELETE FROM meal_entries WHERE tenant_id = ? AND user_id = ? AND meal_date = ?").bind(&u.tenant_id).bind(&b.user_id).bind(&b.date).execute(&st.db).await?;
    }
    if b.date < today() { u.audit(&st, "meal.past_date_changed", Some(&b.user_id), Some(&b.date)).await; }
    super::lunch::mark_dirty(&st.db, &u.tenant_id).await;
    Ok(Json(json!({"ok": true})))
}

async fn month_grid(st: &AppState, tenant: &str, from: &str, to: &str) -> AppResult<(Vec<String>, Vec<(String, String, String, Vec<bool>)>)> {
    let f = chrono::NaiveDate::parse_from_str(from, "%Y-%m-%d").map_err(|_| bad("Invalid start date."))?;
    let t = chrono::NaiveDate::parse_from_str(to, "%Y-%m-%d").map_err(|_| bad("Invalid end date."))?;
    if t < f || (t - f).num_days() > 366 { return Err(bad("Choose a period of up to one year.")); }
    let days: Vec<String> = f.iter_days().take_while(|d| *d <= t).map(|d| d.format("%Y-%m-%d").to_string()).collect();
    let users: Vec<(String, String, Option<String>, Option<String>)> = crate::db::query_as(
        "SELECT u.id, u.name, u.employee_number, d.name FROM users u LEFT JOIN departments d ON d.id = u.department_id WHERE u.tenant_id = ? AND u.role != 'garage' ORDER BY u.name",
    ).bind(tenant).fetch_all(&st.db).await?;
    let entries: Vec<(String, String)> = crate::db::query_as("SELECT user_id, meal_date FROM meal_entries WHERE tenant_id = ? AND meal_date BETWEEN ? AND ?")
        .bind(tenant).bind(from).bind(to).fetch_all(&st.db).await?;
    let set: std::collections::HashSet<(String, String)> = entries.into_iter().collect();
    let rows = users.into_iter().map(|(id, n, num, dept)| {
        let marks = days.iter().map(|d| set.contains(&(id.clone(), d.clone()))).collect();
        (n, num.unwrap_or_default(), dept.unwrap_or_default(), marks)
    }).collect();
    Ok((days, rows))
}

fn month_range(month: &str) -> AppResult<(String, String)> {
    let f = chrono::NaiveDate::parse_from_str(&format!("{month}-01"), "%Y-%m-%d").map_err(|_| bad("Invalid month."))?;
    let next = if f.format("%m").to_string() == "12" { chrono::NaiveDate::from_ymd_opt(f.format("%Y").to_string().parse::<i32>().unwrap() + 1, 1, 1) } else { f.checked_add_months(chrono::Months::new(1)) };
    let last = next.unwrap().pred_opt().unwrap();
    Ok((f.format("%Y-%m-%d").to_string(), last.format("%Y-%m-%d").to_string()))
}

async fn kitchen_summary(State(st): State<AppState>, u: AuthUser, Query(q): Query<DateQ>) -> AppResult<Json<Value>> {
    u.require("ops.kitchen", "view")?;
    let month = q.month.unwrap_or_else(|| today()[..7].to_string());
    let (from, to) = month_range(&month)?;
    let (days, rows) = month_grid(&st, &u.tenant_id, &from, &to).await?;
    let per_day: Vec<i64> = (0..days.len()).map(|i| rows.iter().filter(|r| r.3[i]).count() as i64).collect();
    let today_count: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM meal_entries WHERE tenant_id = ? AND meal_date = ?").bind(&u.tenant_id).bind(today()).fetch_one(&st.db).await?;
    let by_dept = all(crate::db::query("SELECT COALESCE(d.name,'Unassigned') AS name, COUNT(*) AS value FROM meal_entries m JOIN users u ON u.id = m.user_id LEFT JOIN departments d ON d.id = u.department_id WHERE m.tenant_id = ? AND m.meal_date BETWEEN ? AND ? GROUP BY 1").bind(&u.tenant_id).bind(&from).bind(&to), &st.db).await?;
    Ok(Json(json!({
        "month": month, "days": days, "per_day": per_day, "today": today_count, "by_department": by_dept,
        "rows": rows.into_iter().map(|(n, num, dept, m)| { let total = m.iter().filter(|x| **x).count(); json!({"name": n, "employee_number": num, "department": dept, "marks": m, "total": total}) }).collect::<Vec<_>>(),
    })))
}

async fn kitchen_export(State(st): State<AppState>, u: AuthUser, Query(q): Query<DateQ>) -> AppResult<Response> {
    u.require("ops.kitchen", "view")?;
    let (from, to) = match (q.from, q.to) {
        (Some(f), Some(t)) => (f, t),
        _ => month_range(&q.month.unwrap_or_else(|| today()[..7].to_string()))?,
    };
    let (days, rows) = month_grid(&st, &u.tenant_id, &from, &to).await?;
    let mut wb = rust_xlsxwriter::Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Meals").map_err(anyhow::Error::from)?;
    let bold = rust_xlsxwriter::Format::new().set_bold();
    let e = |r: Result<&mut rust_xlsxwriter::Worksheet, rust_xlsxwriter::XlsxError>| r.map(|_| ()).map_err(anyhow::Error::from);
    e(ws.write_with_format(0, 0, "Employee number", &bold))?;
    e(ws.write_with_format(0, 1, "Name", &bold))?;
    e(ws.write_with_format(0, 2, "Department", &bold))?;
    for (i, d) in days.iter().enumerate() { e(ws.write_with_format(0, (i + 3) as u16, d.as_str(), &bold))?; }
    let tc = (days.len() + 3) as u16;
    e(ws.write_with_format(0, tc, "Total", &bold))?;
    for (r, (n, num, dept, marks)) in rows.iter().enumerate() {
        let rr = (r + 1) as u32;
        e(ws.write(rr, 0, num.as_str()))?;
        e(ws.write(rr, 1, n.as_str()))?;
        e(ws.write(rr, 2, dept.as_str()))?;
        for (i, m) in marks.iter().enumerate() { if *m { e(ws.write(rr, (i + 3) as u16, 1))?; } }
        let fc = rust_xlsxwriter::utility::column_number_to_name(3);
        let lc = rust_xlsxwriter::utility::column_number_to_name(tc - 1);
        e(ws.write_formula(rr, tc, format!("=SUM({fc}{}:{lc}{})", rr + 1, rr + 1).as_str()))?;
    }
    let tr = (rows.len() + 1) as u32;
    e(ws.write_with_format(tr, 1, "Total per day", &bold))?;
    for i in 0..=days.len() {
        let col = (i + 3) as u16;
        let cn = rust_xlsxwriter::utility::column_number_to_name(col);
        e(ws.write_formula(tr, col, format!("=SUM({cn}2:{cn}{})", tr).as_str()))?;
    }
    ws.set_freeze_panes(1, 3).map_err(anyhow::Error::from)?;
    let buf = wb.save_to_buffer().map_err(anyhow::Error::from)?;
    u.audit(&st, "kitchen.exported", None, Some(&format!("{from}..{to}"))).await;
    Ok(Response::builder()
        .header(header::CONTENT_TYPE, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        .header(header::CONTENT_DISPOSITION, format!("attachment; filename=\"meals_{from}_{to}.xlsx\""))
        .body(Body::from(buf)).unwrap())
}

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/kitchen/daily", get(kitchen_daily))
        .route("/api/kitchen/mark", post(kitchen_mark))
        .route("/api/kitchen/summary", get(kitchen_summary))
        .route("/api/kitchen/export.xlsx", get(kitchen_export))
}
