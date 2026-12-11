//! Food orders (Kitchen module): LUNCH, for TODAY — for yourself, a colleague in your own
//! department, or a guest. An order marks the person as having lunch straight away (`meal_entries`),
//! so the employee's side, the kitchen and the attendance sheets all show it at once; cancelling
//! removes the mark again.
//!
//! Canteen (kitchen) staff can order for any employee, for today or tomorrow. Such an order is a
//! SUGGESTION: the employee accepts it (it becomes their order) or rejects it ('Declined'). Until
//! accepted it doesn't count as a lunch anywhere.
//!
//! Rules (server-side): ordering needs `emp.meals` create (kitchen staff: `kit.dashboard` view or
//! `ops.kitchen` create); colleagues must be active and in the orderer's department (and eligible
//! under kitchen settings); orders close at the kitchen's registration cut-off (company time zone)
//! except for kitchen staff; one lunch per person per day; up to 10 guests per person per day.

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    routing::{delete, get, post},
};
use chrono::{Duration, FixedOffset, NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    auth::AuthUser,
    db::{all, one},
    error::{AppError, AppResult, bad},
    notify::{self, Note},
    state::AppState,
    util::*,
};

const MAX_GUESTS: i64 = 10;

/// Company time zones in use are fixed-offset (no daylight saving in the region).
fn offset_hours(tz: &str) -> i32 {
    match tz {
        "Africa/Harare" | "Africa/Johannesburg" | "Africa/Maputo" | "Africa/Lusaka" | "Africa/Gaborone" | "Africa/Blantyre" => 2,
        "Africa/Nairobi" | "Africa/Dar_es_Salaam" | "Africa/Kampala" => 3,
        "Africa/Lagos" | "Africa/Kinshasa" => 1,
        _ => 0,
    }
}

/// Today in the company's time zone (orders, dishes, sheets and counts all use this date).
pub async fn company_today(db: &sqlx::PgPool, tenant: &str) -> AppResult<NaiveDate> {
    let tz: String = crate::db::query_scalar("SELECT timezone FROM tenants WHERE id = ?").bind(tenant).fetch_one(db).await?;
    Ok(Utc::now().with_timezone(&FixedOffset::east_opt(offset_hours(&tz) * 3600).unwrap()).date_naive())
}

struct Policy { today: NaiveDate, now_hhmm: String, cutoff: String, eligible: Vec<String> }

async fn policy(st: &AppState, tenant: &str) -> AppResult<Policy> {
    let tz: String = crate::db::query_scalar("SELECT timezone FROM tenants WHERE id = ?").bind(tenant).fetch_one(&st.db).await?;
    let local = Utc::now().with_timezone(&FixedOffset::east_opt(offset_hours(&tz) * 3600).unwrap());
    let s: Option<(String, i64, String)> = crate::db::query_as("SELECT registration_cutoff, max_meals_per_day, eligible_departments FROM kitchen_settings WHERE tenant_id = ?")
        .bind(tenant).fetch_optional(&st.db).await?;
    let (cutoff, _max, elig) = s.unwrap_or(("10:00".into(), 1, "[]".into()));
    Ok(Policy { today: local.date_naive(), now_hhmm: local.format("%H:%M").to_string(), cutoff, eligible: serde_json::from_str(&elig).unwrap_or_default() })
}

/// Whether lunch can be ordered for `day`: today (the kitchen: today or tomorrow); after the
/// cut-off only by the kitchen. Pure, for tests.
pub fn open_for(day: NaiveDate, today: NaiveDate, now_hhmm: &str, cutoff: &str, kitchen: bool) -> Result<(), String> {
    if kitchen && day == today + Duration::days(1) { return Ok(()); }
    if day != today { return Err(if kitchen { "The kitchen can order for today and tomorrow only.".into() } else { "Lunch can be ordered for today only.".into() }); }
    if !kitchen && now_hhmm >= cutoff { return Err(format!("Lunch orders for today closed at {cutoff}. Ask the kitchen.")); }
    Ok(())
}

/// Kitchen staff: may order on behalf of anyone and after the cut-off.
fn is_kitchen(u: &AuthUser) -> bool { u.perms.can("kit.dashboard", "view") || u.perms.can("ops.kitchen", "create") }

/// The "Lunch" meal type if the kitchen defined one (orders are lunch only).
async fn lunch_type(st: &AppState, tenant: &str) -> AppResult<Option<String>> {
    Ok(crate::db::query_scalar("SELECT id FROM kitchen_meal_types WHERE tenant_id = ? AND active = 1 AND lower(name) ILIKE '%lunch%' ORDER BY sort LIMIT 1").bind(tenant).fetch_optional(&st.db).await?)
}

/// Record (or remove) "had lunch" for a person on a day, kept in step with their orders.
async fn sync_mark(st: &AppState, tenant: &str, user: &str, day: &str, by: &str) -> AppResult<()> {
    let active: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM meal_orders WHERE tenant_id = ? AND for_user_id = ? AND order_date = ? AND status IN ('Ordered','Served')")
        .bind(tenant).bind(user).bind(day).fetch_one(&st.db).await?;
    if active > 0 {
        crate::db::query("INSERT INTO meal_entries (tenant_id, user_id, meal_date, marked_by, created_at) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING")
            .bind(tenant).bind(user).bind(day).bind(by).bind(now()).execute(&st.db).await?;
    } else {
        crate::db::query("DELETE FROM meal_entries WHERE tenant_id = ? AND user_id = ? AND meal_date = ?").bind(tenant).bind(user).bind(day).execute(&st.db).await?;
    }
    super::lunch::mark_dirty(&st.db, tenant).await;
    Ok(())
}

#[derive(Deserialize)]
struct DayQ { date: Option<String> }

/// What the order screen needs: meal types, colleagues you may order for, your orders that day.
async fn options(State(st): State<AppState>, u: AuthUser, Query(q): Query<DayQ>) -> AppResult<Json<Value>> {
    u.require("emp.meals", "view")?;
    let p = policy(&st, &u.tenant_id).await?;
    let day = q.date.as_deref().and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok()).unwrap_or(p.today);
    let dept: Option<String> = crate::db::query_scalar("SELECT department_id FROM users WHERE id = ?").bind(&u.id).fetch_one(&st.db).await?;
    let dishes = all(crate::db::query("SELECT id, name, description FROM kitchen_dishes WHERE tenant_id = ? AND dish_date = ? ORDER BY created_at").bind(&u.tenant_id).bind(p.today.to_string()), &st.db).await?;
    let diet_set: Option<String> = crate::db::query_scalar("SELECT dietary_set_at FROM users WHERE id = ?").bind(&u.id).fetch_one(&st.db).await?;
    let dept_name: Option<String> = match &dept {
        Some(d) => crate::db::query_scalar("SELECT name FROM departments WHERE id = ?").bind(d).fetch_optional(&st.db).await?,
        None => None,
    };
    let colleagues = match &dept {
        Some(d) => all(crate::db::query("SELECT id, name, avatar, job_title FROM users WHERE tenant_id = ? AND department_id = ? AND status = 'active' AND role != 'garage' AND id != ? ORDER BY name")
            .bind(&u.tenant_id).bind(d).bind(&u.id), &st.db).await?,
        None => vec![],
    };
    let mine = all(crate::db::query(
        "SELECT o.id, o.order_date, o.status, o.guest_name, o.guest_company, o.note, o.created_at, 'Lunch' AS meal, f.name AS for_name, o.for_user_id,
                ob.name AS ordered_by_name, o.ordered_by = ? AS mine, k.name AS dish
         FROM meal_orders o LEFT JOIN kitchen_dishes k ON k.id = o.dish_id LEFT JOIN users f ON f.id = o.for_user_id LEFT JOIN users ob ON ob.id = o.ordered_by
         WHERE o.tenant_id = ? AND o.order_date >= ? AND (o.ordered_by = ? OR o.for_user_id = ?) AND o.status NOT IN ('Cancelled','Declined') ORDER BY o.order_date, o.created_at"
    ).bind(&u.id).bind(&u.tenant_id).bind(p.today.to_string()).bind(&u.id).bind(&u.id), &st.db).await?;
    Ok(Json(json!({
        "date": day.to_string(), "today": p.today.to_string(), "cutoff": p.cutoff, "open": open_for(day, p.today, &p.now_hhmm, &p.cutoff, is_kitchen(&u)).err(),
        "max_guests": MAX_GUESTS, "meal": "Lunch", "dishes": dishes, "dietary_set": diet_set.is_some(),
        "colleagues": colleagues, "department": dept_name, "orders": mine, "can_order": u.perms.can("emp.meals", "create") || is_kitchen(&u), "kitchen": is_kitchen(&u),
    })))
}

#[derive(Deserialize)]
#[derive(Default)]
pub(crate) struct OrderBody { date: Option<String>, r#for: Option<String>, user_id: Option<String>, guest_name: Option<String>, guest_company: Option<String>, note: Option<String>, dish_id: Option<String> }

impl OrderBody {
    /// Lunch for yourself today (used by the company Wi-Fi automation).
    pub(crate) fn for_me_today() -> Self { OrderBody { r#for: Some("self".into()), note: Some("Requested automatically on the company Wi-Fi".into()), ..Default::default() } }
}

pub(crate) async fn place(State(st): State<AppState>, u: AuthUser, Json(b): Json<OrderBody>) -> AppResult<Json<Value>> {
    let kitchen = is_kitchen(&u);
    if !kitchen { u.require("emp.meals", "create")?; }
    let p = policy(&st, &u.tenant_id).await?;
    let day = match b.date.as_deref().filter(|d| !d.is_empty()) {
        Some(d) => NaiveDate::parse_from_str(d, "%Y-%m-%d").map_err(|_| bad("Choose a date."))?,
        None => p.today,
    };
    open_for(day, p.today, &p.now_hhmm, &p.cutoff, kitchen).map_err(bad)?;
    let meal = lunch_type(&st, &u.tenant_id).await?;
    let dish = match b.dish_id.as_deref().filter(|s| !s.is_empty()) {
        Some(d) => {
            let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM kitchen_dishes WHERE id = ? AND tenant_id = ? AND dish_date = ?").bind(d).bind(&u.tenant_id).bind(day.to_string()).fetch_one(&st.db).await?;
            if n == 0 { return Err(bad("That dish isn't on today's menu.")); }
            Some(d.to_string())
        }
        None => None,
    };
    let my_dept: Option<String> = crate::db::query_scalar("SELECT department_id FROM users WHERE id = ?").bind(&u.id).fetch_one(&st.db).await?;
    let kind = b.r#for.as_deref().unwrap_or("self");
    let note = b.note.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(|s| s.chars().take(200).collect::<String>());
    let (for_user, guest, guest_co, for_name): (Option<String>, Option<String>, Option<String>, String) = match kind {
        "self" => (Some(u.id.clone()), None, None, "you".into()),
        // Kitchen staff ordering on behalf of any employee.
        "employee" if kitchen => {
            let who = req_str(&b.user_id, "Employee")?;
            let name: Option<String> = crate::db::query_scalar("SELECT name FROM users WHERE id = ? AND tenant_id = ? AND status = 'active' AND role != 'garage'")
                .bind(&who).bind(&u.tenant_id).fetch_optional(&st.db).await?;
            (Some(who), None, None, name.ok_or_else(|| bad("Choose an employee."))?)
        }
        "colleague" => {
            let who = req_str(&b.user_id, "Colleague")?;
            let r: Option<(String, Option<String>)> = crate::db::query_as("SELECT name, department_id FROM users WHERE id = ? AND tenant_id = ? AND status = 'active' AND role != 'garage'")
                .bind(&who).bind(&u.tenant_id).fetch_optional(&st.db).await?;
            let (name, dept) = r.ok_or_else(|| bad("Choose a colleague."))?;
            if dept.is_none() || dept != my_dept { return Err(bad("You can order only for colleagues in your own department.")); }
            (Some(who), None, None, name)
        }
        "guest" => {
            let g = req_str(&b.guest_name, "Guest name")?;
            if g.chars().count() > 80 { return Err(bad("Guest name is too long.")); }
            let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM meal_orders WHERE tenant_id = ? AND ordered_by = ? AND order_date = ? AND for_user_id IS NULL AND status NOT IN ('Cancelled','Declined')")
                .bind(&u.tenant_id).bind(&u.id).bind(day.to_string()).fetch_one(&st.db).await?;
            if n >= MAX_GUESTS { return Err(bad(format!("Up to {MAX_GUESTS} guests per day. Ask the kitchen for larger groups."))); }
            let co = b.guest_company.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(|s| s.chars().take(80).collect());
            (None, Some(g.clone()), co, g)
        }
        _ => return Err(bad("Order for yourself, a colleague or a guest.")),
    };
    if let Some(fu) = &for_user {
        // Eligibility (kitchen settings) and meals per day.
        if !p.eligible.is_empty() {
            let d: Option<String> = crate::db::query_scalar("SELECT department_id FROM users WHERE id = ?").bind(fu).fetch_one(&st.db).await?;
            if !d.is_some_and(|d| p.eligible.contains(&d)) { return Err(bad(format!("{} isn't in a department the kitchen serves.", if kind == "self" { "You" } else { for_name.as_str() }))); }
        }
        let pending: Option<String> = crate::db::query_scalar("SELECT id FROM meal_orders WHERE for_user_id = ? AND order_date = ? AND status = 'Suggested'")
            .bind(fu).bind(day.to_string()).fetch_optional(&st.db).await?;
        if pending.is_some() {
            return Err(bad(if kind == "self" { format!("The canteen suggested lunch for you for {}. Accept or reject it in Order food.", date_label(day, p.today)) }
                           else { format!("{for_name} already has a lunch suggestion for {}, waiting for their reply.", date_label(day, p.today)) }));
        }
        let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM meal_orders WHERE for_user_id = ? AND order_date = ? AND status IN ('Ordered','Served')")
            .bind(fu).bind(day.to_string()).fetch_one(&st.db).await?;
        if n >= 1 { return Err(bad(format!("{} already {} lunch ordered for {}.", if kind == "self" { "You" } else { for_name.as_str() }, if kind == "self" { "have" } else { "has" }, date_label(day, p.today)))); }
    }
    let id = new_id();
    // The canteen ordering for someone else: a suggestion they accept or reject.
    let suggested = kind == "employee" && for_user.as_deref() != Some(u.id.as_str());
    // Charged to the department of the person eating (the orderer's for guests).
    let charge_dept: Option<String> = match &for_user {
        Some(fu) => crate::db::query_scalar("SELECT department_id FROM users WHERE id = ?").bind(fu).fetch_one(&st.db).await?,
        None => my_dept.clone(),
    };
    crate::db::query("INSERT INTO meal_orders (id, tenant_id, order_date, meal_type_id, for_user_id, guest_name, guest_company, ordered_by, department_id, note, status, created_at, dish_id)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(&id).bind(&u.tenant_id).bind(day.to_string()).bind(&meal).bind(&for_user).bind(&guest).bind(&guest_co).bind(&u.id).bind(&charge_dept).bind(&note)
        .bind(if suggested { "Suggested" } else { "Ordered" }).bind(now()).bind(&dish)
        .execute(&st.db).await?;
    // Marked as having lunch straight away (employee side, kitchen and sheets); a suggestion
    // only once it is accepted.
    match &for_user {
        Some(fu) if !suggested => sync_mark(&st, &u.tenant_id, fu, &day.to_string(), &u.id).await?,
        Some(_) => {}
        None => super::lunch::mark_dirty(&st.db, &u.tenant_id).await,
    }
    if suggested {
        let dish_name: Option<String> = match &dish { Some(d) => crate::db::query_scalar("SELECT name FROM kitchen_dishes WHERE id = ?").bind(d).fetch_optional(&st.db).await?, None => None };
        notify::send(&st, &u.tenant_id, &[for_user.clone().unwrap_or_default()], &Note {
            kind: "meal.suggested", title: format!("The canteen suggests lunch for you {}", date_label(day, p.today)),
            body: format!("{}Accept or reject it in Meals → Order food.", dish_name.map(|d| format!("{d}. ")).unwrap_or_default()),
            link: Some(format!("/meals/order?open={id}")), dedupe: None,
        }).await;
    } else if kind == "colleague" {
        notify::send(&st, &u.tenant_id, &[for_user.clone().unwrap_or_default()], &Note {
            kind: "meal.ordered", title: format!("{} ordered lunch for you", u.name),
            body: format!("For {}. You can cancel it in Meals → Order food before the cut-off.", date_label(day, p.today)),
            link: Some("/meals/order".into()), dedupe: None,
        }).await;
    }
    u.audit(&st, "meal.ordered", Some(&day.to_string()), Some(&format!("{kind}: {for_name}"))).await;
    Ok(Json(json!({"id": id, "suggested": suggested})))
}

#[derive(Deserialize)]
struct Reply { accept: bool }

/// The employee answers a canteen suggestion: accepted, it becomes their lunch order; rejected,
/// the canteen is told.
async fn reply(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<Reply>) -> AppResult<Json<Value>> {
    let r: Option<(String, String)> = crate::db::query_as("SELECT order_date, ordered_by FROM meal_orders WHERE id = ? AND tenant_id = ? AND for_user_id = ? AND status = 'Suggested'")
        .bind(&id).bind(&u.tenant_id).bind(&u.id).fetch_optional(&st.db).await?;
    let (day, by) = r.ok_or_else(|| bad("This suggestion was already answered or withdrawn."))?;
    let p = policy(&st, &u.tenant_id).await?;
    let d = NaiveDate::parse_from_str(&day, "%Y-%m-%d").map_err(|_| bad("Bad date."))?;
    if d < p.today { return Err(bad("That day has passed.")); }
    if b.accept {
        let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM meal_orders WHERE for_user_id = ? AND order_date = ? AND status IN ('Ordered','Served')")
            .bind(&u.id).bind(&day).fetch_one(&st.db).await?;
        if n > 0 { return Err(bad(format!("You already have lunch ordered for {}. Reject this one.", date_label(d, p.today)))); }
        crate::db::query("UPDATE meal_orders SET status = 'Ordered' WHERE id = ?").bind(&id).execute(&st.db).await?;
        sync_mark(&st, &u.tenant_id, &u.id, &day, &u.id).await?;
    } else {
        crate::db::query("UPDATE meal_orders SET status = 'Declined', cancelled_at = ? WHERE id = ?").bind(now()).bind(&id).execute(&st.db).await?;
        super::lunch::mark_dirty(&st.db, &u.tenant_id).await;
        notify::send(&st, &u.tenant_id, &[by], &Note {
            kind: "meal.declined", title: format!("{} rejected the lunch suggested for {}", u.name, date_label(d, p.today)),
            body: String::new(), link: Some(format!("/kitchen/orders?date={day}")), dedupe: None,
        }).await;
    }
    u.audit(&st, if b.accept { "meal.suggestion_accepted" } else { "meal.suggestion_rejected" }, Some(&day), None).await;
    Ok(Json(json!({"ok": true})))
}

fn date_label(day: NaiveDate, today: NaiveDate) -> String {
    if day == today { "today".into() } else if day == today + Duration::days(1) { "tomorrow".into() } else { day.format("%a %-d %b").to_string() }
}

/// Cancel before the cut-off: whoever ordered it, or the person it's for; kitchen staff at any time today.
async fn cancel(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    let kitchen = is_kitchen(&u);
    if !kitchen { u.require("emp.meals", "view")?; }
    let r: Option<(String, String, Option<String>)> = crate::db::query_as("SELECT order_date, status, for_user_id FROM meal_orders WHERE id = ? AND tenant_id = ? AND (? OR ordered_by = ? OR for_user_id = ?)")
        .bind(&id).bind(&u.tenant_id).bind(kitchen).bind(&u.id).bind(&u.id).fetch_optional(&st.db).await?;
    let (day, status, for_user) = r.ok_or(AppError::NotFound)?;
    if status != "Ordered" && !(status == "Suggested" && kitchen) { return Err(bad("Only orders that haven't been served can be cancelled.")); }
    let p = policy(&st, &u.tenant_id).await?;
    let d = NaiveDate::parse_from_str(&day, "%Y-%m-%d").map_err(|_| bad("Bad date."))?;
    open_for(d, p.today, &p.now_hhmm, &p.cutoff, kitchen).map_err(|_| bad(format!("Changes for {} closed at {}. Tell the kitchen.", date_label(d, p.today), p.cutoff)))?;
    crate::db::query("UPDATE meal_orders SET status = 'Cancelled', cancelled_at = ? WHERE id = ?").bind(now()).bind(&id).execute(&st.db).await?;
    match &for_user {
        Some(fu) => sync_mark(&st, &u.tenant_id, fu, &day, &u.id).await?,
        None => super::lunch::mark_dirty(&st.db, &u.tenant_id).await,
    }
    u.audit(&st, "meal.order_cancelled", Some(&day), None).await;
    Ok(Json(json!({"ok": true})))
}

// ------------------------------------------------------------------ kitchen

async fn kitchen_orders(State(st): State<AppState>, u: AuthUser, Query(q): Query<DayQ>) -> AppResult<Json<Value>> {
    u.require("kit.dashboard", "view")?;
    let p = policy(&st, &u.tenant_id).await?;
    let day = q.date.as_deref().and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok()).unwrap_or(p.today).to_string();
    let items = all(crate::db::query(
        "SELECT o.id, o.status, o.guest_name, o.guest_company, o.note, o.created_at, o.served_at, 'Lunch' AS meal, k.name AS dish,
                COALESCE(f.name, o.guest_name) AS name, f.avatar, f.id AS user_id, CASE WHEN f.guest_expires_at IS NOT NULL THEN 'External' ELSE f.employee_number END AS employee_number, f.dietary, f.dietary_note,
                o.for_user_id IS NULL AS guest, d.name AS department, ob.name AS ordered_by_name
         FROM meal_orders o LEFT JOIN kitchen_dishes k ON k.id = o.dish_id LEFT JOIN users f ON f.id = o.for_user_id
         LEFT JOIN departments d ON d.id = o.department_id LEFT JOIN users ob ON ob.id = o.ordered_by
         WHERE o.tenant_id = ? AND o.order_date = ? AND o.status NOT IN ('Cancelled','Declined') ORDER BY name"
    ).bind(&u.tenant_id).bind(&day), &st.db).await?;
    let by_meal = all(crate::db::query(
        "SELECT COALESCE(k.name, 'No dish chosen') AS name, COUNT(*) AS value, SUM(o.status = 'Served') AS served, SUM(o.for_user_id IS NULL) AS guests
         FROM meal_orders o LEFT JOIN kitchen_dishes k ON k.id = o.dish_id WHERE o.tenant_id = ? AND o.order_date = ? AND o.status IN ('Ordered','Served') GROUP BY 1 ORDER BY 2 DESC"
    ).bind(&u.tenant_id).bind(&day), &st.db).await?;
    Ok(Json(json!({"date": day, "today": p.today.to_string(), "items": items, "by_dish": by_meal, "can_serve": u.perms.can("ops.kitchen", "create"), "can_order": is_kitchen(&u)})))
}

/// The kitchen hands the meal over: the order is served and, for employees, the meal is recorded
/// in daily meal marking (so the monthly sheet stays complete).
async fn serve(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    u.require("ops.kitchen", "create")?;
    let r = one(crate::db::query("SELECT order_date, for_user_id, status FROM meal_orders WHERE id = ? AND tenant_id = ?").bind(&id).bind(&u.tenant_id), &st.db).await?.ok_or(AppError::NotFound)?;
    if r["status"] != "Ordered" { return Err(bad("This order was already served or cancelled.")); }
    crate::db::query("UPDATE meal_orders SET status = 'Served', served_at = ?, served_by = ? WHERE id = ?").bind(now()).bind(&u.id).bind(&id).execute(&st.db).await?;
    if let Some(fu) = r["for_user_id"].as_str() {
        crate::db::query("INSERT INTO meal_entries (tenant_id, user_id, meal_date, marked_by, created_at) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING")
            .bind(&u.tenant_id).bind(fu).bind(r["order_date"].as_str()).bind(&u.id).bind(now()).execute(&st.db).await?;
    }
    super::lunch::mark_dirty(&st.db, &u.tenant_id).await;
    u.audit(&st, "meal.order_served", Some(&id), None).await;
    Ok(Json(json!({"ok": true})))
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/meals/orders", get(options).post(place))
        .route("/api/meals/orders/{id}", delete(cancel))
        .route("/api/meals/orders/{id}/reply", post(reply))
        .route("/api/kitchen/orders", get(kitchen_orders))
        .route("/api/kitchen/orders/{id}/served", post(serve))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cutoff_and_window() {
        let t = NaiveDate::from_ymd_opt(2026, 11, 24).unwrap();
        assert!(open_for(t, t, "09:59", "10:00", false).is_ok());
        assert!(open_for(t, t, "10:00", "10:00", false).is_err());
        assert!(open_for(t, t, "15:00", "10:00", true).is_ok()); // the kitchen, after the cut-off
        assert!(open_for(t + Duration::days(1), t, "08:00", "10:00", false).is_err()); // not tomorrow
        assert!(open_for(t + Duration::days(1), t, "08:00", "10:00", true).is_ok()); // the kitchen, tomorrow
        assert!(open_for(t + Duration::days(2), t, "08:00", "10:00", true).is_err());
        assert!(open_for(t - Duration::days(1), t, "08:00", "10:00", false).is_err());
        assert_eq!(offset_hours("Africa/Harare"), 2);
    }
}
