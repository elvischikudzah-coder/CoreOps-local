//! Finance → department dashboard: one department's month at a glance.
//!
//! Definitions used throughout (kept in one place so every card agrees):
//! * Processed = expense claims Approved, Auto-approved or Paid, dated in the month (by expense
//!   date), in the company currency. Pending claims are shown separately; rejected, cancelled and
//!   draft claims are never counted. Each claim is counted once.
//! * A user's monthly allocation = their own allocation (Finance can set one), otherwise the
//!   monthly limit of their expense policy (the highest across their groups), otherwise none.
//! * A department's monthly allocation = its own allocation if Finance set one, otherwise the
//!   sum of its members' allocations, otherwise none (cards then say "No allocation set").
//! * Receipts = what the scanner read for the department's people (time = when it was read).

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    routing::{get, put},
};
use chrono::{Datelike, NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    auth::AuthUser,
    db::all,
    error::{AppError, AppResult, bad},
    state::AppState,
    util::*,
};

const PROCESSED: &str = "('Approved','Auto-approved','Paid')";
const PENDING: &str = "('Submitted','Pending approval')";

fn c2f(c: i64) -> f64 { c as f64 / 100.0 }

/// "YYYY-MM" for the requested month (default: this month) and the month before.
fn months(m: Option<&str>) -> (String, String, NaiveDate) {
    let first = m.and_then(|m| NaiveDate::parse_from_str(&format!("{m}-01"), "%Y-%m-%d").ok())
        .unwrap_or_else(|| { let t = Utc::now().date_naive(); NaiveDate::from_ymd_opt(t.year(), t.month(), 1).unwrap() });
    let prev = first.pred_opt().unwrap();
    (first.format("%Y-%m").to_string(), prev.format("%Y-%m").to_string(), first)
}

fn shift_month(first: NaiveDate, back: i32) -> String {
    let total = first.year() * 12 + first.month() as i32 - 1 - back;
    format!("{:04}-{:02}", total.div_euclid(12), total.rem_euclid(12) + 1)
}

async fn tenant_currency(st: &AppState, tenant: &str) -> AppResult<String> {
    Ok(crate::db::query_scalar("SELECT currency FROM tenants WHERE id = ?").bind(tenant).fetch_one(&st.db).await?)
}

async fn department_name(st: &AppState, u: &AuthUser, id: &str) -> AppResult<String> {
    if id == "none" { return Ok("Unassigned".into()); }
    let n: Option<String> = crate::db::query_scalar("SELECT name FROM departments WHERE id = ? AND tenant_id = ?").bind(id).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    n.ok_or(AppError::NotFound)
}

/// Members with their allocation and processed / pending amounts (cents) for one month.
async fn members(st: &AppState, tenant: &str, dept: &str, month: &str, cur: &str) -> AppResult<Vec<(String, String, Option<String>, Option<i64>, &'static str, i64, i64)>> {
    let rows: Vec<(String, String, Option<String>, Option<i64>, Option<i64>, i64, i64)> = crate::db::query_as(&format!(
        "SELECT u.id, u.name, u.job_title,
            (SELECT amount FROM budget_allocations b WHERE b.tenant_id = u.tenant_id AND b.kind = 'user' AND b.subject_id = u.id),
            (SELECT MAX(gp.monthly_limit) FROM group_members gm JOIN group_policies gp ON gp.group_id = gm.group_id WHERE gm.user_id = u.id),
            COALESCE((SELECT SUM(e.amount) FROM expenses e WHERE e.user_id = u.id AND e.status IN {PROCESSED} AND substr(e.expense_date,1,7) = ? AND e.currency = ?), 0),
            COALESCE((SELECT SUM(e.amount) FROM expenses e WHERE e.user_id = u.id AND e.status IN {PENDING} AND substr(e.expense_date,1,7) = ? AND e.currency = ?), 0)
         FROM users u WHERE u.tenant_id = ? AND COALESCE(u.department_id,'none') = ? AND u.status != 'invited'"
    )).bind(month).bind(cur).bind(month).bind(cur).bind(tenant).bind(dept).fetch_all(&st.db).await?;
    Ok(rows.into_iter().map(|(id, name, title, own, policy, p, q)| {
        let (alloc, src) = match (own, policy) { (Some(a), _) => (Some(a), "user"), (None, Some(a)) => (Some(a), "policy"), _ => (None, "none") };
        (id, name, title, alloc, src, p, q)
    }).collect())
}

/// Department allocation (cents) and where it comes from.
async fn dept_allocation(st: &AppState, tenant: &str, dept: &str, member_allocs: &[Option<i64>]) -> AppResult<(Option<i64>, &'static str)> {
    let own: Option<i64> = crate::db::query_scalar("SELECT amount FROM budget_allocations WHERE tenant_id = ? AND kind = 'department' AND subject_id = ?")
        .bind(tenant).bind(dept).fetch_optional(&st.db).await?;
    if let Some(a) = own { return Ok((Some(a), "department")); }
    let set: Vec<i64> = member_allocs.iter().flatten().copied().collect();
    if set.is_empty() { Ok((None, "none")) } else { Ok((Some(set.iter().sum()), "members")) }
}

/// Processed (cents) per department for two months, company-wide (for the comparison slide).
async fn dept_totals(st: &AppState, tenant: &str, cur: &str, a: &str, b: &str) -> AppResult<Vec<(String, String, i64, i64)>> {
    Ok(crate::db::query_as(&format!(
        "SELECT COALESCE(d.id,'none'), COALESCE(d.name,'Unassigned'),
            COALESCE(SUM(CASE WHEN substr(e.expense_date,1,7) = ? THEN e.amount END), 0),
            COALESCE(SUM(CASE WHEN substr(e.expense_date,1,7) = ? THEN e.amount END), 0)
         FROM expenses e JOIN users u ON u.id = e.user_id LEFT JOIN departments d ON d.id = u.department_id
         WHERE e.tenant_id = ? AND e.status IN {PROCESSED} AND e.currency = ? GROUP BY 1, 2 ORDER BY 3 DESC"
    )).bind(a).bind(b).bind(tenant).bind(cur).fetch_all(&st.db).await?)
}

#[derive(Deserialize)]
struct MonthQ { month: Option<String> }

async fn dashboard(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Query(q): Query<MonthQ>) -> AppResult<Json<Value>> {
    u.require("fin.expenses", "view")?;
    let name = department_name(&st, &u, &id).await?;
    let cur = tenant_currency(&st, &u.tenant_id).await?;
    let (month, prev, first) = months(q.month.as_deref());
    let t = &u.tenant_id;

    let people = members(&st, t, &id, &month, &cur).await?;
    let prev_people = members(&st, t, &id, &prev, &cur).await?;
    let allocs: Vec<Option<i64>> = people.iter().map(|p| p.3).collect();
    let (alloc, alloc_src) = dept_allocation(&st, t, &id, &allocs).await?;
    let processed: i64 = people.iter().map(|p| p.5).sum();
    let pending: i64 = people.iter().map(|p| p.6).sum();
    let prev_processed: i64 = prev_people.iter().map(|p| p.5).sum();

    let mut users: Vec<Value> = people.iter().map(|(id, name, title, a, src, p, q)| json!({
        "id": id, "name": name, "job_title": title,
        "allocation": a.map(c2f), "allocation_source": src,
        "processed": c2f(*p), "pending": c2f(*q),
        "difference": a.map(|a| c2f(a - p)),
    })).collect();
    let pics: Vec<(String, Option<String>, bool)> = crate::db::query_as("SELECT u.id, u.avatar, EXISTS (SELECT 1 FROM departments hd WHERE hd.head_user_id = u.id) AS is_head FROM users u WHERE u.tenant_id = ? AND COALESCE(u.department_id,'none') = ?")
        .bind(t).bind(&id).fetch_all(&st.db).await?;
    for x in users.iter_mut() {
        if let Some(p) = pics.iter().find(|p| Some(p.0.as_str()) == x["id"].as_str()) { x["avatar"] = json!(p.1); x["is_head"] = json!(p.2); }
    }
    users.sort_by(|a, b| b["processed"].as_f64().partial_cmp(&a["processed"].as_f64()).unwrap_or(std::cmp::Ordering::Equal)
        .then_with(|| a["name"].as_str().cmp(&b["name"].as_str())));

    let cat_sql = format!(
        "SELECT e.category, SUM(e.amount), COUNT(*) FROM expenses e JOIN users u ON u.id = e.user_id
         WHERE e.tenant_id = ? AND COALESCE(u.department_id,'none') = ? AND e.status IN {PROCESSED} AND substr(e.expense_date,1,7) = ? AND e.currency = ?
         GROUP BY e.category ORDER BY 2 DESC");
    let cats: Vec<(String, i64, i64)> = crate::db::query_as(&cat_sql).bind(t).bind(&id).bind(&month).bind(&cur).fetch_all(&st.db).await?;
    let prev_cats: Vec<(String, i64, i64)> = crate::db::query_as(&cat_sql).bind(t).bind(&id).bind(&prev).bind(&cur).fetch_all(&st.db).await?;
    let categories: Vec<Value> = cats.iter().map(|(c, a, n)| {
        let before = prev_cats.iter().find(|x| &x.0 == c).map(|x| x.1).unwrap_or(0);
        json!({"category": c, "amount": c2f(*a), "claims": n, "pct": if processed > 0 { (*a as f64) * 100.0 / processed as f64 } else { 0.0 }, "previous": c2f(before)})
    }).collect();

    // Last 12 months of processed spending (oldest first) for the trend slide.
    let since = shift_month(first, 11);
    let trend_rows: Vec<(String, i64)> = crate::db::query_as(&format!(
        "SELECT substr(e.expense_date,1,7) AS m, SUM(e.amount) FROM expenses e JOIN users u ON u.id = e.user_id
         WHERE e.tenant_id = ? AND COALESCE(u.department_id,'none') = ? AND e.status IN {PROCESSED} AND e.currency = ? AND substr(e.expense_date,1,7) BETWEEN ? AND ?
         GROUP BY m"
    )).bind(t).bind(&id).bind(&cur).bind(&since).bind(&month).fetch_all(&st.db).await?;
    let trend: Vec<Value> = (0..12).rev().map(|k| {
        let m = shift_month(first, k);
        json!({"month": m, "processed": c2f(trend_rows.iter().find(|r| r.0 == m).map(|r| r.1).unwrap_or(0))})
    }).collect();

    let comparison: Vec<Value> = dept_totals(&st, t, &cur, &month, &prev).await?.into_iter()
        .map(|(did, dn, a, b)| json!({"id": did, "name": dn, "current": c2f(a), "previous": c2f(b), "selected": did == id})).collect();

    // Receipts the scanner read for the department's people (by time read).
    let rec_sql = "SELECT COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(r.currency, ?) = ? THEN r.total END), 0),
            SUM(r.status IN ('Approved','Rejected')), SUM(r.total IS NOT NULL AND COALESCE(r.currency, ?) = ?)
         FROM ocr_receipts r JOIN ocr_documents d ON d.id = r.document_id JOIN users u ON u.id = r.user_id
         WHERE r.tenant_id = ? AND COALESCE(u.department_id,'none') = ? AND substr(COALESCE(d.processed_at, r.created_at),1,7) = ?";
    let rec_now: (i64, i64, Option<i64>, Option<i64>) = crate::db::query_as(rec_sql).bind(&cur).bind(&cur).bind(&cur).bind(&cur).bind(t).bind(&id).bind(&month).fetch_one(&st.db).await?;
    let rec_prev: (i64, i64, Option<i64>, Option<i64>) = crate::db::query_as(rec_sql).bind(&cur).bind(&cur).bind(&cur).bind(&cur).bind(t).bind(&id).bind(&prev).fetch_one(&st.db).await?;
    let valued = rec_now.3.unwrap_or(0);
    let receipts = json!({
        "count": rec_now.0, "value": c2f(rec_now.1), "average": if valued > 0 { Some(c2f(rec_now.1) / valued as f64) } else { None },
        "reviewed": rec_now.2.unwrap_or(0),
        "previous_count": rec_prev.0, "previous_value": c2f(rec_prev.1),
    });

    let recent = all(crate::db::query(
        "SELECT r.id, r.user_id, u.name, u.avatar, EXISTS (SELECT 1 FROM departments hd WHERE hd.head_user_id = u.id) AS is_head, r.shop_name, r.total/100.0::float8 AS total, r.currency, r.status, r.confidence,
                COALESCE(d.processed_at, r.created_at) AS processed_at
         FROM ocr_receipts r JOIN ocr_documents d ON d.id = r.document_id JOIN users u ON u.id = r.user_id
         WHERE r.tenant_id = ? AND COALESCE(u.department_id,'none') = ?
         ORDER BY COALESCE(d.processed_at, r.created_at) DESC, r.seq LIMIT 12",
    ).bind(t).bind(&id), &st.db).await?;

    let claims: (i64, i64) = crate::db::query_as(&format!(
        "SELECT SUM(e.status IN {PROCESSED}), SUM(e.status IN {PENDING}) FROM expenses e JOIN users u ON u.id = e.user_id
         WHERE e.tenant_id = ? AND COALESCE(u.department_id,'none') = ? AND substr(e.expense_date,1,7) = ? AND e.currency = ?"
    )).bind(t).bind(&id).bind(&month).bind(&cur).fetch_optional(&st.db).await?.map(|(a, b): (Option<i64>, Option<i64>)| (a.unwrap_or(0), b.unwrap_or(0))).unwrap_or((0, 0));
    let other_currency: i64 = crate::db::query_scalar(
        "SELECT COUNT(*) FROM expenses e JOIN users u ON u.id = e.user_id WHERE e.tenant_id = ? AND COALESCE(u.department_id,'none') = ? AND substr(e.expense_date,1,7) = ? AND e.currency != ?",
    ).bind(t).bind(&id).bind(&month).bind(&cur).fetch_one(&st.db).await?;
    let departments = all(crate::db::query("SELECT id, name FROM departments WHERE tenant_id = ? ORDER BY name").bind(t), &st.db).await?;

    Ok(Json(json!({
        "department": {"id": id, "name": name},
        "departments": departments,
        "month": month, "previous_month": prev, "currency": cur,
        "allocation": alloc.map(c2f), "allocation_source": alloc_src,
        "processed": c2f(processed), "pending": c2f(pending), "previous_processed": c2f(prev_processed),
        "remaining": alloc.map(|a| c2f(a - processed)),
        "processed_pct": alloc.filter(|a| *a > 0).map(|a| processed as f64 * 100.0 / a as f64),
        "claims": {"processed": claims.0, "pending": claims.1, "other_currency": other_currency},
        "users": users, "categories": categories, "trend": trend, "comparison": comparison,
        "receipts": receipts, "recent": recent,
        "can_manage": u.perms.can("fin.budgets", "manage"),
    })))
}

#[derive(Deserialize)]
struct ChartQ { period: Option<String> }

/// Processed spending over time against the allocation. Month periods are cumulative by day
/// (against an even budget pace); year periods are per month (against the monthly allocation).
async fn chart(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Query(q): Query<ChartQ>) -> AppResult<Json<Value>> {
    u.require("fin.expenses", "view")?;
    department_name(&st, &u, &id).await?;
    let cur = tenant_currency(&st, &u.tenant_id).await?;
    let t = &u.tenant_id;
    let today = Utc::now().date_naive();
    let this_month = NaiveDate::from_ymd_opt(today.year(), today.month(), 1).unwrap();
    let period = q.period.unwrap_or_else(|| "this_year".into());
    let (month, _, _) = months(None);
    let people = members(&st, t, &id, &month, &cur).await?;
    let (alloc, _) = dept_allocation(&st, t, &id, &people.iter().map(|p| p.3).collect::<Vec<_>>()).await?;

    let by_day = |m: &str| format!(
        "SELECT CAST(substr(e.expense_date,9,2) AS BIGINT), SUM(e.amount) FROM expenses e JOIN users u ON u.id = e.user_id
         WHERE e.tenant_id = ? AND COALESCE(u.department_id,'none') = ? AND e.status IN {PROCESSED} AND e.currency = ? AND substr(e.expense_date,1,7) = '{m}' GROUP BY 1");
    let by_month = |y: i32| format!(
        "SELECT CAST(substr(e.expense_date,6,2) AS BIGINT), SUM(e.amount) FROM expenses e JOIN users u ON u.id = e.user_id
         WHERE e.tenant_id = ? AND COALESCE(u.department_id,'none') = ? AND e.status IN {PROCESSED} AND e.currency = ? AND substr(e.expense_date,1,4) = '{y}' GROUP BY 1");
    let fetch = |sql: String| { let st = st.clone(); let t = t.clone(); let id = id.clone(); let cur = cur.clone(); async move {
        crate::db::query_as::<_, (i64, i64)>(&sql).bind(&t).bind(&id).bind(&cur).fetch_all(&st.db).await
    } };

    let (points, total, previous_total, label, cumulative) = match period.as_str() {
        "this_month" | "last_month" => {
            let first = if period == "this_month" { this_month } else { this_month.pred_opt().unwrap().with_day(1).unwrap() };
            let before = first.pred_opt().unwrap().with_day(1).unwrap();
            let days = (if first.month() == 12 { NaiveDate::from_ymd_opt(first.year() + 1, 1, 1) } else { NaiveDate::from_ymd_opt(first.year(), first.month() + 1, 1) }).unwrap().signed_duration_since(first).num_days() as i64;
            let rows = fetch(by_day(&first.format("%Y-%m").to_string())).await?;
            let prev_rows = fetch(by_day(&before.format("%Y-%m").to_string())).await?;
            let last_day = if period == "this_month" { today.day() as i64 } else { days };
            let mut run = 0i64;
            let pts: Vec<Value> = (1..=days).map(|d| {
                run += rows.iter().find(|r| r.0 == d).map(|r| r.1).unwrap_or(0);
                json!({"label": format!("{d}"), "processed": (d <= last_day).then(|| c2f(run)), "budget": alloc.map(|a| c2f(a) * d as f64 / days as f64)})
            }).collect();
            (pts, c2f(rows.iter().map(|r| r.1).sum()), c2f(prev_rows.iter().map(|r| r.1).sum()), "Budget pace", true)
        }
        _ => {
            let y = if period == "last_year" { today.year() - 1 } else { today.year() };
            let rows = fetch(by_month(y)).await?;
            let prev_rows = fetch(by_month(y - 1)).await?;
            let names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
            let last = if y == today.year() { today.month() as i64 } else { 12 };
            let pts: Vec<Value> = (1..=12).map(|m| json!({
                "label": names[(m - 1) as usize],
                "processed": (m <= last).then(|| c2f(rows.iter().find(|r| r.0 == m).map(|r| r.1).unwrap_or(0))),
                "budget": alloc.map(c2f),
            })).collect();
            (pts, c2f(rows.iter().map(|r| r.1).sum()), c2f(prev_rows.iter().map(|r| r.1).sum()), "Monthly allocation", false)
        }
    };
    Ok(Json(json!({"period": period, "points": points, "total": total, "previous_total": previous_total, "budget_label": label, "cumulative": cumulative, "currency": cur, "has_allocation": alloc.is_some()})))
}

#[derive(Deserialize)]
struct AllocBody { kind: String, subject_id: String, amount: Option<f64> }

/// Sets (or clears, with amount = null) a monthly allocation for a department or a user.
async fn set_allocation(State(st): State<AppState>, u: AuthUser, Json(b): Json<AllocBody>) -> AppResult<Json<Value>> {
    u.require("fin.budgets", "manage")?;
    let exists: i64 = match b.kind.as_str() {
        "department" if b.subject_id == "none" => 1,
        "department" => crate::db::query_scalar("SELECT COUNT(*) FROM departments WHERE id = ? AND tenant_id = ?").bind(&b.subject_id).bind(&u.tenant_id).fetch_one(&st.db).await?,
        "user" => crate::db::query_scalar("SELECT COUNT(*) FROM users WHERE id = ? AND tenant_id = ?").bind(&b.subject_id).bind(&u.tenant_id).fetch_one(&st.db).await?,
        _ => return Err(bad("Unknown allocation type.")),
    };
    if exists == 0 { return Err(AppError::NotFound); }
    match b.amount {
        Some(a) if !(0.0..=1_000_000_000.0).contains(&a) => return Err(bad("Enter an amount of 0 or more.")),
        Some(a) => {
            crate::db::query("INSERT INTO budget_allocations (tenant_id, kind, subject_id, amount, updated_by, updated_at) VALUES (?,?,?,?,?,?)
                         ON CONFLICT (tenant_id, kind, subject_id) DO UPDATE SET amount = excluded.amount, updated_by = excluded.updated_by, updated_at = excluded.updated_at")
                .bind(&u.tenant_id).bind(&b.kind).bind(&b.subject_id).bind(to_cents(a)).bind(&u.id).bind(now()).execute(&st.db).await?;
        }
        None => {
            crate::db::query("DELETE FROM budget_allocations WHERE tenant_id = ? AND kind = ? AND subject_id = ?").bind(&u.tenant_id).bind(&b.kind).bind(&b.subject_id).execute(&st.db).await?;
        }
    }
    u.audit(&st, "budget.allocation_set", Some(&b.subject_id), Some(&format!("{} {}", b.kind, b.amount.map(|a| format!("{a:.2}")).unwrap_or_else(|| "cleared".into())))).await;
    Ok(Json(json!({"ok": true})))
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/finance/departments/{id}/dashboard", get(dashboard))
        .route("/api/finance/departments/{id}/chart", get(chart))
        .route("/api/finance/allocations", put(set_allocation))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn month_arithmetic_crosses_years() {
        let (m, p, first) = months(Some("2026-01"));
        assert_eq!((m.as_str(), p.as_str()), ("2026-01", "2025-12"));
        assert_eq!(shift_month(first, 11), "2025-02");
        assert_eq!(shift_month(first, 0), "2026-01");
        assert_eq!(shift_month(first, 13), "2024-12");
        // Bad input falls back to this month instead of failing.
        let (m, _, _) = months(Some("2026-13"));
        assert_eq!(m.len(), 7);
    }
}
