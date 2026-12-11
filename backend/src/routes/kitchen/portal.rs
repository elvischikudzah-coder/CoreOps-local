//! Kitchen module — Phase 1: Kitchen portal dashboard, kitchen settings (locations, meal
//! types, meal policies) and kitchen staff (people in the kitchen role groups).
//!
//! Every endpoint checks a `kit.*` permission on the server. The features belong to the
//! `kitchen` module, so when the platform hasn't made the module available, or the Company
//! Admin switched it off, the permission engine removes them and these endpoints answer 403.
//! Meals served come from the existing daily meal marking (`meal_entries`).

use std::collections::BTreeMap;

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    routing::{delete, get, post, put},
};
use chrono::{Datelike, Duration, NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    auth::AuthUser,
    db::{all, one},
    error::{AppError, AppResult, bad},
    seed::KITCHEN_ROLES,
    state::AppState,
    util::*,
};

fn day(s: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(s.get(..10)?, "%Y-%m-%d").ok()
}

fn hhmm(s: &str) -> bool {
    let b = s.as_bytes();
    s.len() == 5 && b[2] == b':' && s[..2].parse::<u8>().is_ok_and(|h| h < 24) && s[3..].parse::<u8>().is_ok_and(|m| m < 60)
}

async fn eligible_departments(st: &AppState, tenant: &str) -> AppResult<Vec<String>> {
    let raw: Option<String> = crate::db::query_scalar("SELECT eligible_departments FROM kitchen_settings WHERE tenant_id = ?").bind(tenant).fetch_optional(&st.db).await?;
    Ok(raw.and_then(|r| serde_json::from_str(&r).ok()).unwrap_or_default())
}

// ------------------------------------------------------------------ dashboard

#[derive(Deserialize)]
struct DashQ { from: Option<String>, to: Option<String>, department: Option<String> }

async fn dashboard(State(st): State<AppState>, u: AuthUser, Query(q): Query<DashQ>) -> AppResult<Json<Value>> {
    u.require("kit.dashboard", "view")?;
    let t = &u.tenant_id;
    let today = Utc::now().date_naive();
    let month_start = today.with_day(1).unwrap_or(today);
    let to = q.to.as_deref().and_then(day).unwrap_or(today).min(today);
    let from = q.from.as_deref().and_then(day).unwrap_or(month_start).min(to);
    if (to - from).num_days() > 366 { return Err(bad("Choose a period of a year or less.")); }
    let dept = q.department.filter(|d| !d.is_empty());
    let (f, tt) = (from.to_string(), to.to_string());

    // People who may eat: active employees (not Garage accounts), limited to eligible departments when set.
    let eligible = eligible_departments(&st, t).await?;
    let people: Vec<(String, Option<String>)> = crate::db::query_as("SELECT id, department_id FROM users WHERE tenant_id = ? AND status = 'active' AND role != 'garage'")
        .bind(t).fetch_all(&st.db).await?;
    let eligible_count = people.iter()
        .filter(|(_, d)| eligible.is_empty() || d.as_ref().is_some_and(|d| eligible.contains(d)))
        .filter(|(_, d)| dept.is_none() || d.as_deref() == dept.as_deref())
        .count();

    let filter = "AND (? IS NULL OR u.department_id = ?)";
    let count = |from: String, to: String| {
        let dept = dept.clone();
        let st = st.clone();
        let t = t.clone();
        async move {
            crate::db::query_scalar::<_, i64>(&format!("SELECT COUNT(*) FROM meal_entries m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = ? AND m.meal_date BETWEEN ? AND ? {filter}"))
                .bind(&t).bind(from).bind(to).bind(&dept).bind(&dept).fetch_one(&st.db).await
        }
    };
    let week_start = today - Duration::days(today.weekday().num_days_from_monday() as i64);
    let today_n = count(today.to_string(), today.to_string()).await?;
    let week_n = count(week_start.to_string(), today.to_string()).await?;
    let month_n = count(month_start.to_string(), today.to_string()).await?;
    let period_n = count(f.clone(), tt.clone()).await?;
    let yesterday_n = count((today - Duration::days(1)).to_string(), (today - Duration::days(1)).to_string()).await?;
    let eaters: i64 = crate::db::query_scalar(&format!("SELECT COUNT(DISTINCT m.user_id) FROM meal_entries m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = ? AND m.meal_date BETWEEN ? AND ? {filter}"))
        .bind(t).bind(&f).bind(&tt).bind(&dept).bind(&dept).fetch_one(&st.db).await?;

    // Meals per day in the period (zero-filled).
    let rows: Vec<(String, i64)> = crate::db::query_as(&format!("SELECT m.meal_date, COUNT(*) FROM meal_entries m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = ? AND m.meal_date BETWEEN ? AND ? {filter} GROUP BY 1"))
        .bind(t).bind(&f).bind(&tt).bind(&dept).bind(&dept).fetch_all(&st.db).await?;
    let by_day: BTreeMap<String, i64> = rows.into_iter().collect();
    let mut per_day = Vec::new();
    let mut d = from;
    while d <= to {
        let k = d.to_string();
        per_day.push(json!({"name": k, "value": by_day.get(&k).copied().unwrap_or(0)}));
        d += Duration::days(1);
    }
    let serving_days = by_day.values().filter(|v| **v > 0).count() as i64;
    let by_department = all(crate::db::query(&format!(
        "SELECT COALESCE(d.name, 'No department') AS name, COUNT(*) AS value FROM meal_entries m JOIN users u ON u.id = m.user_id
         LEFT JOIN departments d ON d.id = u.department_id WHERE m.tenant_id = ? AND m.meal_date BETWEEN ? AND ? {filter} GROUP BY 1 ORDER BY 2 DESC"
    )).bind(t).bind(&f).bind(&tt).bind(&dept).bind(&dept), &st.db).await?;
    let by_weekday_rows: Vec<(String, i64)> = crate::db::query_as(&format!(
        "SELECT EXTRACT(DOW FROM m.meal_date::date)::bigint::text, COUNT(*) FROM meal_entries m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = ? AND m.meal_date BETWEEN ? AND ? {filter} GROUP BY 1"
    )).bind(t).bind(&f).bind(&tt).bind(&dept).bind(&dept).fetch_all(&st.db).await?;
    let names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    let by_weekday: Vec<Value> = [1, 2, 3, 4, 5, 6, 0].iter().map(|i| json!({
        "name": names[*i], "value": by_weekday_rows.iter().find(|(w, _)| w == &i.to_string()).map(|x| x.1).unwrap_or(0)
    })).collect();
    let recent = all(crate::db::query(&format!(
        "SELECT u.name, u.avatar, d.name AS department, m.meal_date, m.created_at, mb.name AS marked_by FROM meal_entries m JOIN users u ON u.id = m.user_id
         LEFT JOIN departments d ON d.id = u.department_id LEFT JOIN users mb ON mb.id = m.marked_by
         WHERE m.tenant_id = ? {filter} ORDER BY m.created_at DESC LIMIT 8"
    )).bind(t).bind(&dept).bind(&dept), &st.db).await?;

    let meal_types = all(crate::db::query("SELECT id, name, starts_at, ends_at, expected_qty FROM kitchen_meal_types WHERE tenant_id = ? AND active = 1 ORDER BY sort, starts_at").bind(t), &st.db).await?;
    let expected_today: i64 = meal_types.iter().filter_map(|m| m["expected_qty"].as_i64()).sum();
    let locations: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM kitchen_locations WHERE tenant_id = ? AND active = 1").bind(t).fetch_one(&st.db).await?;
    let staff: i64 = crate::db::query_scalar("SELECT COUNT(DISTINCT gm.user_id) FROM group_members gm JOIN kitchen_roles kr ON kr.group_id = gm.group_id JOIN users u ON u.id = gm.user_id
                                          WHERE kr.tenant_id = ? AND u.status = 'active'").bind(t).fetch_one(&st.db).await?;
    let name: Option<String> = crate::db::query_scalar("SELECT kitchen_name FROM kitchen_settings WHERE tenant_id = ?").bind(t).fetch_optional(&st.db).await?;
    let departments = all(crate::db::query("SELECT id, name FROM departments WHERE tenant_id = ? ORDER BY name").bind(t), &st.db).await?;

    Ok(Json(json!({
        "kitchen_name": name.unwrap_or_else(|| "Staff canteen".into()),
        "period": {"from": f, "to": tt},
        "cards": {
            "today": today_n, "yesterday": yesterday_n, "week": week_n, "month": month_n, "period": period_n,
            "eligible": eligible_count, "eaters": eaters,
            "participation": if eligible_count > 0 { (eaters as f64 / eligible_count as f64 * 1000.0).round() / 10.0 } else { 0.0 },
            "average_per_day": if serving_days > 0 { (period_n as f64 / serving_days as f64 * 10.0).round() / 10.0 } else { 0.0 },
            "serving_days": serving_days, "expected_today": expected_today, "locations": locations, "staff": staff,
        },
        "per_day": per_day, "by_department": by_department, "by_weekday": by_weekday, "recent": recent,
        "meal_types": meal_types, "departments": departments,
        "can": {"mark": u.perms.can("ops.kitchen", "create"), "settings": u.perms.can("kit.settings", "view"), "staff": u.perms.can("kit.staff", "view")},
    })))
}

// ------------------------------------------------------------------ settings

async fn get_settings(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("kit.settings", "view")?;
    let t = &u.tenant_id;
    let s = one(crate::db::query("SELECT kitchen_name, registration_cutoff, allow_walk_ins, max_meals_per_day, eligible_departments, updated_at, u.name AS updated_by
                             FROM kitchen_settings k LEFT JOIN users u ON u.id = k.updated_by WHERE k.tenant_id = ?").bind(t), &st.db).await?;
    let settings = match s {
        Some(mut v) => {
            let raw = v["eligible_departments"].as_str().unwrap_or("[]").to_string();
            v["eligible_departments"] = serde_json::from_str(&raw).unwrap_or(json!([]));
            v
        }
        None => json!({"kitchen_name": "Staff canteen", "registration_cutoff": "10:00", "allow_walk_ins": 1, "max_meals_per_day": 1, "eligible_departments": [], "updated_at": null}),
    };
    let locations = all(crate::db::query("SELECT id, name, description, active, created_at FROM kitchen_locations WHERE tenant_id = ? ORDER BY active DESC, name").bind(t), &st.db).await?;
    let meal_types = all(crate::db::query("SELECT id, name, starts_at, ends_at, expected_qty, active, sort FROM kitchen_meal_types WHERE tenant_id = ? ORDER BY active DESC, sort, starts_at").bind(t), &st.db).await?;
    let departments = all(crate::db::query("SELECT id, name FROM departments WHERE tenant_id = ? ORDER BY name").bind(t), &st.db).await?;
    Ok(Json(json!({"settings": settings, "locations": locations, "meal_types": meal_types, "departments": departments, "can_manage": u.perms.can("kit.settings", "manage")})))
}

#[derive(Deserialize)]
struct SettingsBody { kitchen_name: Option<String>, registration_cutoff: Option<String>, allow_walk_ins: Option<bool>, max_meals_per_day: Option<i64>, eligible_departments: Option<Vec<String>> }

async fn put_settings(State(st): State<AppState>, u: AuthUser, Json(b): Json<SettingsBody>) -> AppResult<Json<Value>> {
    u.require("kit.settings", "manage")?;
    let t = &u.tenant_id;
    let name = req_str(&b.kitchen_name, "Kitchen name")?;
    if name.chars().count() > 80 { return Err(bad("Keep the kitchen name under 80 characters.")); }
    let cutoff = req_str(&b.registration_cutoff, "Registration cut-off")?;
    if !hhmm(&cutoff) { return Err(bad("Enter the cut-off time as HH:MM.")); }
    let max = b.max_meals_per_day.unwrap_or(1);
    if !(1..=5).contains(&max) { return Err(bad("Meals per person per day must be between 1 and 5.")); }
    let mut depts = b.eligible_departments.unwrap_or_default();
    depts.sort();
    depts.dedup();
    for d in &depts {
        let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM departments WHERE id = ? AND tenant_id = ?").bind(d).bind(t).fetch_one(&st.db).await?;
        if n == 0 { return Err(bad("Unknown department.")); }
    }
    crate::db::query("INSERT INTO kitchen_settings (tenant_id, kitchen_name, registration_cutoff, allow_walk_ins, max_meals_per_day, eligible_departments, updated_by, updated_at)
                 VALUES (?,?,?,?,?,?,?,?) ON CONFLICT (tenant_id) DO UPDATE SET kitchen_name = excluded.kitchen_name, registration_cutoff = excluded.registration_cutoff,
                 allow_walk_ins = excluded.allow_walk_ins, max_meals_per_day = excluded.max_meals_per_day, eligible_departments = excluded.eligible_departments,
                 updated_by = excluded.updated_by, updated_at = excluded.updated_at")
        .bind(t).bind(&name).bind(&cutoff).bind(b.allow_walk_ins.unwrap_or(true) as i64).bind(max).bind(json!(depts).to_string()).bind(&u.id).bind(now())
        .execute(&st.db).await?;
    u.audit(&st, "kitchen.settings_updated", Some(&name), Some(&format!("cut-off {cutoff}, max {max}/day, {} eligible department(s)", depts.len()))).await;
    Ok(Json(json!({"ok": true})))
}

#[derive(Deserialize)]
struct LocationBody { name: Option<String>, description: Option<String>, active: Option<bool> }

async fn create_location(State(st): State<AppState>, u: AuthUser, Json(b): Json<LocationBody>) -> AppResult<Json<Value>> {
    u.require("kit.settings", "manage")?;
    let name = req_str(&b.name, "Name")?;
    let id = new_id();
    crate::db::query("INSERT INTO kitchen_locations (id, tenant_id, name, description, created_at) VALUES (?,?,?,?,?)")
        .bind(&id).bind(&u.tenant_id).bind(&name).bind(b.description.unwrap_or_default().trim()).bind(now())
        .execute(&st.db).await.map_err(|e| if e.to_string().contains("UNIQUE") { bad("A location with this name already exists.") } else { e.into() })?;
    u.audit(&st, "kitchen.location_added", Some(&name), None).await;
    Ok(Json(json!({"id": id})))
}

async fn update_location(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<LocationBody>) -> AppResult<Json<Value>> {
    u.require("kit.settings", "manage")?;
    let name = req_str(&b.name, "Name")?;
    let r = crate::db::query("UPDATE kitchen_locations SET name = ?, description = ?, active = COALESCE(?, active) WHERE id = ? AND tenant_id = ?")
        .bind(&name).bind(b.description.unwrap_or_default().trim()).bind(b.active.map(|a| a as i64)).bind(&id).bind(&u.tenant_id)
        .execute(&st.db).await.map_err(|e| if e.to_string().contains("UNIQUE") { bad("A location with this name already exists.") } else { e.into() })?;
    if r.rows_affected() == 0 { return Err(AppError::NotFound); }
    u.audit(&st, "kitchen.location_updated", Some(&name), b.active.map(|a| if a { "active" } else { "inactive" })).await;
    Ok(Json(json!({"ok": true})))
}

#[derive(Deserialize)]
struct MealTypeBody { name: Option<String>, starts_at: Option<String>, ends_at: Option<String>, expected_qty: Option<i64>, active: Option<bool>, sort: Option<i64> }

fn check_meal_type(b: &MealTypeBody) -> AppResult<(String, String, String, i64)> {
    let name = req_str(&b.name, "Name")?;
    let (s, e) = (req_str(&b.starts_at, "Start time")?, req_str(&b.ends_at, "End time")?);
    if !hhmm(&s) || !hhmm(&e) { return Err(bad("Enter times as HH:MM.")); }
    if e <= s { return Err(bad("The end time must be after the start time.")); }
    let q = b.expected_qty.unwrap_or(0);
    if !(0..=100_000).contains(&q) { return Err(bad("Expected quantity looks wrong.")); }
    Ok((name, s, e, q))
}

async fn create_meal_type(State(st): State<AppState>, u: AuthUser, Json(b): Json<MealTypeBody>) -> AppResult<Json<Value>> {
    u.require("kit.settings", "manage")?;
    let (name, s, e, q) = check_meal_type(&b)?;
    let id = new_id();
    crate::db::query("INSERT INTO kitchen_meal_types (id, tenant_id, name, starts_at, ends_at, expected_qty, sort, created_at) VALUES (?,?,?,?,?,?,?,?)")
        .bind(&id).bind(&u.tenant_id).bind(&name).bind(&s).bind(&e).bind(q).bind(b.sort.unwrap_or(0)).bind(now())
        .execute(&st.db).await.map_err(|e| if e.to_string().contains("UNIQUE") { bad("A meal type with this name already exists.") } else { e.into() })?;
    u.audit(&st, "kitchen.meal_type_added", Some(&name), Some(&format!("{s}–{e}, expected {q}"))).await;
    Ok(Json(json!({"id": id})))
}

async fn update_meal_type(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<MealTypeBody>) -> AppResult<Json<Value>> {
    u.require("kit.settings", "manage")?;
    let (name, s, e, q) = check_meal_type(&b)?;
    let r = crate::db::query("UPDATE kitchen_meal_types SET name = ?, starts_at = ?, ends_at = ?, expected_qty = ?, active = COALESCE(?, active), sort = COALESCE(?, sort) WHERE id = ? AND tenant_id = ?")
        .bind(&name).bind(&s).bind(&e).bind(q).bind(b.active.map(|a| a as i64)).bind(b.sort).bind(&id).bind(&u.tenant_id)
        .execute(&st.db).await.map_err(|e| if e.to_string().contains("UNIQUE") { bad("A meal type with this name already exists.") } else { e.into() })?;
    if r.rows_affected() == 0 { return Err(AppError::NotFound); }
    u.audit(&st, "kitchen.meal_type_updated", Some(&name), Some(&format!("{s}–{e}, expected {q}{}", if b.active == Some(false) { ", inactive" } else { "" }))).await;
    Ok(Json(json!({"ok": true})))
}

// ------------------------------------------------------------------ kitchen staff

async fn staff(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    u.require("kit.staff", "view")?;
    let t = &u.tenant_id;
    let mut roles = Vec::new();
    for (key, _, _, perms, _) in KITCHEN_ROLES {
        let Some(g) = one(crate::db::query("SELECT g.id, g.name, g.description FROM kitchen_roles kr JOIN groups g ON g.id = kr.group_id WHERE kr.tenant_id = ? AND kr.role_key = ?")
            .bind(t).bind(key), &st.db).await? else { continue };
        let members = all(crate::db::query(
            "SELECT u.id, u.name, u.email, u.avatar, u.status, u.job_title, d.name AS department FROM group_members gm JOIN users u ON u.id = gm.user_id
             LEFT JOIN departments d ON d.id = u.department_id WHERE gm.group_id = ? ORDER BY u.name"
        ).bind(g["id"].as_str().unwrap_or_default()), &st.db).await?;
        let can: Vec<String> = perms.iter().map(|(f, a)| format!("{} ({})", crate::perms::feature(f).map(|x| x.label).unwrap_or(f), a.join(", "))).collect();
        roles.push(json!({"key": key, "group_id": g["id"], "name": g["name"], "description": g["description"], "members": members, "permissions": can}));
    }
    let manage = u.perms.can("kit.staff", "manage");
    let people = if manage {
        all(crate::db::query("SELECT u.id, u.name, u.email, u.avatar, d.name AS department FROM users u LEFT JOIN departments d ON d.id = u.department_id
                         WHERE u.tenant_id = ? AND u.status IN ('active','invited') AND u.role NOT IN ('garage') ORDER BY u.name").bind(t), &st.db).await?
    } else { vec![] };
    Ok(Json(json!({"roles": roles, "people": people, "can_manage": manage})))
}

async fn role_group(st: &AppState, tenant: &str, role: &str) -> AppResult<(String, String)> {
    let r: Option<(String, String)> = crate::db::query_as("SELECT g.id, g.name FROM kitchen_roles kr JOIN groups g ON g.id = kr.group_id WHERE kr.tenant_id = ? AND kr.role_key = ?")
        .bind(tenant).bind(role).fetch_optional(&st.db).await?;
    r.ok_or_else(|| bad("Unknown kitchen role."))
}

#[derive(Deserialize)]
struct StaffBody { user_id: Option<String>, role: Option<String> }

async fn add_staff(State(st): State<AppState>, u: AuthUser, Json(b): Json<StaffBody>) -> AppResult<Json<Value>> {
    u.require("kit.staff", "manage")?;
    let who = req_str(&b.user_id, "Person")?;
    let (gid, gname) = role_group(&st, &u.tenant_id, &req_str(&b.role, "Role")?).await?;
    let person: Option<(String, String)> = crate::db::query_as("SELECT name, role FROM users WHERE id = ? AND tenant_id = ? AND status IN ('active','invited')")
        .bind(&who).bind(&u.tenant_id).fetch_optional(&st.db).await?;
    let (name, role) = person.ok_or_else(|| bad("Choose a person in your company."))?;
    if role == "garage" { return Err(bad("Garage accounts can only use the Garage portal.")); }
    let r = crate::db::query("INSERT INTO group_members (group_id, user_id, tenant_id) VALUES (?,?,?) ON CONFLICT DO NOTHING").bind(&gid).bind(&who).bind(&u.tenant_id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(bad(format!("{name} is already {gname}."))); }
    crate::routes::admin::bump_perm_version(&st, &u.tenant_id).await?;
    u.audit(&st, "kitchen.staff_added", Some(&name), Some(&gname)).await;
    Ok(Json(json!({"ok": true})))
}

async fn remove_staff(State(st): State<AppState>, u: AuthUser, Path((who, role)): Path<(String, String)>) -> AppResult<Json<Value>> {
    u.require("kit.staff", "manage")?;
    let (gid, gname) = role_group(&st, &u.tenant_id, &role).await?;
    if role == "manager" && u.role != "company_admin" {
        let managers: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM group_members WHERE group_id = ?").bind(&gid).fetch_one(&st.db).await?;
        if managers <= 1 { return Err(bad("The kitchen needs at least one Kitchen Manager. Add another before removing this one.")); }
    }
    let r = crate::db::query("DELETE FROM group_members WHERE group_id = ? AND user_id = ? AND tenant_id = ?").bind(&gid).bind(&who).bind(&u.tenant_id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(AppError::NotFound); }
    crate::routes::admin::bump_perm_version(&st, &u.tenant_id).await?;
    let name: Option<String> = crate::db::query_scalar("SELECT name FROM users WHERE id = ?").bind(&who).fetch_optional(&st.db).await?;
    u.audit(&st, "kitchen.staff_removed", name.as_deref(), Some(&gname)).await;
    Ok(Json(json!({"ok": true})))
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/kitchen/dashboard", get(dashboard))
        .route("/api/kitchen/settings", get(get_settings).put(put_settings))
        .route("/api/kitchen/locations", post(create_location))
        .route("/api/kitchen/locations/{id}", put(update_location))
        .route("/api/kitchen/meal-types", post(create_meal_type))
        .route("/api/kitchen/meal-types/{id}", put(update_meal_type))
        .route("/api/kitchen/staff", get(staff).post(add_staff))
        .route("/api/kitchen/staff/{user}/{role}", delete(remove_staff))
}

#[cfg(test)]
mod tests {
    #[test]
    fn times() {
        assert!(super::hhmm("07:30") && super::hhmm("23:59"));
        assert!(!super::hhmm("24:00") && !super::hhmm("7:30") && !super::hhmm("07-30"));
    }
}
