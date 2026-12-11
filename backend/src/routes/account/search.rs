//! Global search (top-bar search box): people, departments, expenses and scanned receipts,
//! limited to what the signed-in person may open. Pages are matched in the browser.

use axum::{Json, Router, extract::{Query, State}, routing::get};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{auth::AuthUser, db::all, error::AppResult, state::AppState};

#[derive(Deserialize)]
struct Q { q: Option<String> }

async fn search(State(st): State<AppState>, u: AuthUser, Query(q): Query<Q>) -> AppResult<Json<Value>> {
    let term = q.q.unwrap_or_default().trim().to_string();
    if term.chars().count() < 2 { return Ok(Json(json!({"items": []}))); }
    let like = format!("%{}%", term.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"));
    let t = &u.tenant_id;
    let finance = u.perms.can("fin.expenses", "view");
    let admin_users = u.perms.can("adm.users", "view");
    let review = u.perms.can("fin.ocr", "view") || u.perms.can("fin.ocr", "approve");
    let mut items: Vec<Value> = vec![];

    if finance || admin_users {
        let rows = all(crate::db::query(
            "SELECT u.id, u.name, u.email, u.job_title, d.name AS department, u.avatar, EXISTS (SELECT 1 FROM departments hd WHERE hd.head_user_id = u.id) AS is_head FROM users u LEFT JOIN departments d ON d.id = u.department_id
             WHERE u.tenant_id = ? AND (u.name ILIKE ? ESCAPE '\\' OR u.email ILIKE ? ESCAPE '\\' OR u.employee_number ILIKE ? ESCAPE '\\') ORDER BY u.name LIMIT 6",
        ).bind(t).bind(&like).bind(&like).bind(&like), &st.db).await?;
        for r in rows {
            let id = r["id"].as_str().unwrap_or_default();
            let path = if finance { format!("/finance/expenses/by-employee/{id}") } else { format!("/admin/users/{id}") };
            let sub = [r["job_title"].as_str(), r["department"].as_str(), r["email"].as_str()].into_iter().flatten().collect::<Vec<_>>().join(" · ");
            items.push(json!({"kind": "person", "label": r["name"], "sub": sub, "path": path, "id": id, "avatar": r["avatar"], "is_head": r["is_head"]}));
        }
    }
    if finance {
        let rows = all(crate::db::query("SELECT id, name FROM departments WHERE tenant_id = ? AND name ILIKE ? ESCAPE '\\' ORDER BY name LIMIT 4").bind(t).bind(&like), &st.db).await?;
        for r in rows {
            items.push(json!({"kind": "department", "label": r["name"], "sub": "Department dashboard", "path": format!("/finance/expenses/by-department/{}", r["id"].as_str().unwrap_or_default())}));
        }
    }
    // Expenses: finance sees everyone's (opens the person's receipts); others see their own.
    let own_expenses = u.perms.can("emp.expenses", "view");
    if finance || own_expenses {
        let rows = all(crate::db::query(
            "SELECT e.reference, e.merchant, e.amount/100.0::float8 AS amount, e.currency, e.status, e.expense_date, e.user_id, u.name FROM expenses e JOIN users u ON u.id = e.user_id
             WHERE e.tenant_id = ? AND (? OR e.user_id = ?) AND (e.reference ILIKE ? ESCAPE '\\' OR e.merchant ILIKE ? ESCAPE '\\' OR e.description ILIKE ? ESCAPE '\\')
             ORDER BY e.expense_date DESC LIMIT 6",
        ).bind(t).bind(finance).bind(&u.id).bind(&like).bind(&like).bind(&like), &st.db).await?;
        for r in rows {
            let path = if finance { format!("/finance/expenses/by-employee/{}", r["user_id"].as_str().unwrap_or_default()) } else { "/expenses/all".to_string() };
            let amount = r["amount"].as_f64().map(|a| format!("{} {:.2}", r["currency"].as_str().unwrap_or(""), a)).unwrap_or_default();
            let sub = if finance { format!("{} · {} · {} · {}", r["name"].as_str().unwrap_or(""), r["merchant"].as_str().unwrap_or(""), amount, r["status"].as_str().unwrap_or("")) }
                      else { format!("{} · {} · {}", r["merchant"].as_str().unwrap_or(""), amount, r["status"].as_str().unwrap_or("")) };
            items.push(json!({"kind": "expense", "label": r["reference"], "sub": sub, "path": path}));
        }
    }
    // Scanned receipts by shop or receipt number.
    let own_scans = u.perms.can("emp.ocr", "view");
    if review || own_scans {
        let rows = all(crate::db::query(
            "SELECT r.shop_name, r.receipt_number, r.total/100.0::float8 AS total, r.currency, r.receipt_date, r.user_id, r.document_id, u.name FROM ocr_receipts r JOIN users u ON u.id = r.user_id
             WHERE r.tenant_id = ? AND (? OR r.user_id = ?) AND (r.shop_name ILIKE ? ESCAPE '\\' OR r.receipt_number ILIKE ? ESCAPE '\\')
             ORDER BY r.created_at DESC LIMIT 6",
        ).bind(t).bind(review).bind(&u.id).bind(&like).bind(&like), &st.db).await?;
        for r in rows {
            let path = if review { format!("/finance/ocr/review/{}", r["user_id"].as_str().unwrap_or_default()) } else { format!("/ocr/{}", r["document_id"].as_str().unwrap_or_default()) };
            let total = r["total"].as_f64().map(|a| format!("{} {:.2}", r["currency"].as_str().unwrap_or(""), a)).unwrap_or_else(|| "no total".into());
            let sub = [Some(r["name"].as_str().unwrap_or("")).filter(|_| review), r["receipt_date"].as_str(), Some(total.as_str())].into_iter().flatten().collect::<Vec<_>>().join(" · ");
            items.push(json!({"kind": "receipt", "label": r["shop_name"].as_str().or(r["receipt_number"].as_str()).unwrap_or("Receipt"), "sub": sub, "path": path}));
        }
    }
    Ok(Json(json!({"items": items})))
}

pub fn routes() -> Router<AppState> {
    Router::new().route("/api/search", get(search))
}
