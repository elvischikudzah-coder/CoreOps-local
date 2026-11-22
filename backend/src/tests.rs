//! Acceptance tests: permission-driven navigation for four groups, revocation,
//! tenant isolation, portal separation and the password-link flows.
//! Run with: cargo test

use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode, header},
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;

use crate::{
    AppState, app_router, console_router, db, seed,
    state::Config,
};

const PW: &str = seed::DEMO_PASSWORD;

async fn setup() -> (Router, Router, AppState) {
    let dir = std::env::temp_dir().join(format!("coreops-test-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let pool = db::connect(&dir.join("t.db")).await.unwrap();
    let st = AppState {
        db: pool,
        cfg: Config {
            app_url: "http://localhost:8080".into(),
            console_url: "http://localhost:8090".into(),
            data_dir: dir.clone(),
            web_dir: dir.clone(),
            smtp: None,
            secure_cookies: false,
            google_maps_key: None,
            ocr: None,
        },
    };
    seed::demo(&st).await.unwrap();
    seed::bootstrap(&st, "superadmin@coreops.local").await.unwrap();
    (app_router(st.clone()), console_router(st.clone()), st)
}

struct Client {
    app: Router,
    cookie: Option<String>,
}

impl Client {
    fn new(app: &Router) -> Self {
        Client { app: app.clone(), cookie: None }
    }
    async fn req(&mut self, method: &str, path: &str, body: Option<Value>) -> (StatusCode, Value) {
        let mut b = Request::builder().method(method).uri(path);
        if let Some(c) = &self.cookie {
            b = b.header(header::COOKIE, c);
        }
        let req = match body {
            Some(v) => b.header(header::CONTENT_TYPE, "application/json").body(Body::from(v.to_string())).unwrap(),
            None => b.body(Body::empty()).unwrap(),
        };
        let res = self.app.clone().oneshot(req).await.unwrap();
        if let Some(sc) = res.headers().get(header::SET_COOKIE) {
            let s = sc.to_str().unwrap();
            let kv = s.split(';').next().unwrap().to_string();
            if !kv.ends_with('=') {
                self.cookie = Some(kv);
            }
        }
        let status = res.status();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        let v = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        (status, v)
    }
    async fn login(app: &Router, email: &str, pw: &str) -> (Self, StatusCode) {
        let mut c = Client::new(app);
        let (s, _) = c.req("POST", "/api/auth/login", Some(json!({"email": email, "password": pw}))).await;
        (c, s)
    }
}

fn has(me: &Value, feature: &str) -> bool {
    me["permissions"].get(feature).is_some()
}

fn nav_paths(me: &Value) -> Vec<String> {
    let mut out = vec![];
    for p in me["nav"].as_array().unwrap() {
        for i in p["items"].as_array().unwrap() {
            out.push(i["path"].as_str().unwrap().to_string());
        }
    }
    out
}

async fn last_link(st: &AppState, to: &str) -> String {
    let link: String = sqlx::query_scalar("SELECT link FROM outbox_emails WHERE to_addr = ? ORDER BY created_at DESC, rowid DESC LIMIT 1")
        .bind(to).fetch_one(&st.db).await.unwrap();
    link.split("token=").nth(1).unwrap().to_string()
}

#[tokio::test]
async fn four_groups_see_only_their_features() {
    let (app, _, _) = setup().await;

    // General Employees
    let (mut c, s) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    assert_eq!(s, StatusCode::OK);
    let (_, me) = c.req("GET", "/api/me", None).await;
    assert!(has(&me, "emp.expenses"));
    assert!(!has(&me, "fin.dashboard") && !has(&me, "ops.fleet") && !has(&me, "ops.compliance") && !has(&me, "adm.users"));
    assert_eq!(me["portals"], json!(["employee"]));
    assert!(!nav_paths(&me).iter().any(|p| p.starts_with("/f/") || p.starts_with("/a/") || p.starts_with("/g/")));
    assert_eq!(c.req("GET", "/api/finance/dashboard", None).await.0, StatusCode::FORBIDDEN);
    assert_eq!(c.req("GET", "/api/fleet/vehicles", None).await.0, StatusCode::FORBIDDEN);

    // Finance Team
    let (mut c, _) = Client::login(&app, "finance@demo.co.zw", PW).await;
    let (_, me) = c.req("GET", "/api/me", None).await;
    assert!(has(&me, "fin.dashboard") && has(&me, "fin.payments"));
    assert!(!has(&me, "ops.fleet") && !has(&me, "adm.users"));
    assert!(nav_paths(&me).contains(&"/f/dashboard".to_string()));
    assert_eq!(c.req("GET", "/api/finance/dashboard", None).await.0, StatusCode::OK);

    // Fleet Managers
    let (mut c, _) = Client::login(&app, "fleet@demo.co.zw", PW).await;
    let (_, me) = c.req("GET", "/api/me", None).await;
    assert!(has(&me, "ops.fleet"));
    assert!(!has(&me, "fin.dashboard") && !has(&me, "ops.compliance"));
    assert!(nav_paths(&me).contains(&"/e/fleet".to_string()));

    // Compliance Officers
    let (mut c, _) = Client::login(&app, "compliance@demo.co.zw", PW).await;
    let (_, me) = c.req("GET", "/api/me", None).await;
    assert!(has(&me, "ops.compliance"));
    assert!(!has(&me, "ops.fleet") && !has(&me, "fin.dashboard"));
    assert_eq!(c.req("GET", "/api/compliance/locations", None).await.0, StatusCode::OK);
}

#[tokio::test]
async fn removing_a_feature_from_a_group_revokes_menu_and_api() {
    let (app, _, _) = setup().await;
    let (mut fleet, _) = Client::login(&app, "fleet@demo.co.zw", PW).await;
    assert_eq!(fleet.req("GET", "/api/fleet/vehicles", None).await.0, StatusCode::OK);
    let (_, me) = fleet.req("GET", "/api/me", None).await;
    let v1 = me["perm_version"].as_i64().unwrap();

    let (mut admin, _) = Client::login(&app, "admin@demo.co.zw", PW).await;
    let (_, groups) = admin.req("GET", "/api/admin/groups", None).await;
    let gid = groups["items"].as_array().unwrap().iter().find(|g| g["name"] == "Fleet Managers").unwrap()["id"].as_str().unwrap().to_string();
    let (s, _) = admin.req("PUT", &format!("/api/admin/groups/{gid}"), Some(json!({"name": "Fleet Managers", "permissions": [], "portals": ["employee"]}))).await;
    assert_eq!(s, StatusCode::OK);

    // Same session, no sign-out: menu and API both lose the feature.
    let (_, me) = fleet.req("GET", "/api/me", None).await;
    assert!(me["perm_version"].as_i64().unwrap() > v1);
    assert!(!has(&me, "ops.fleet"));
    assert!(!nav_paths(&me).contains(&"/e/fleet".to_string()));
    assert_eq!(fleet.req("GET", "/api/fleet/vehicles", None).await.0, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn per_person_deny_wins_over_group() {
    let (app, _, st) = setup().await;
    let chipo: String = sqlx::query_scalar("SELECT id FROM users WHERE email = 'chipo@demo.co.zw'").fetch_one(&st.db).await.unwrap();
    let (mut admin, _) = Client::login(&app, "admin@demo.co.zw", PW).await;
    let (s, _) = admin.req("PUT", &format!("/api/admin/users/{chipo}/overrides"), Some(json!({"overrides": [{"feature": "emp.petty_cash", "action": "view", "effect": "deny"}]}))).await;
    assert_eq!(s, StatusCode::OK);
    let (mut chipo_c, _) = Client::login(&app, "chipo@demo.co.zw", PW).await;
    assert_eq!(chipo_c.req("GET", "/api/requests?kind=petty_cash", None).await.0, StatusCode::FORBIDDEN);
    // Tariro is in the same group and keeps it.
    let (mut tariro, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    assert_eq!(tariro.req("GET", "/api/requests?kind=petty_cash", None).await.0, StatusCode::OK);
}

#[tokio::test]
async fn admin_and_platform_sites_are_hidden() {
    let (app, console, _) = setup().await;
    let (mut emp, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    // Company Admin API does not exist for non-admins.
    assert_eq!(emp.req("GET", "/api/admin/users", None).await.0, StatusCode::NOT_FOUND);
    // Finance users cannot reach it either.
    let (mut fin, _) = Client::login(&app, "finance@demo.co.zw", PW).await;
    assert_eq!(fin.req("GET", "/api/admin/summary", None).await.0, StatusCode::NOT_FOUND);
    // Platform API is not served on the company app at all, even for a Company Admin.
    let (mut adm, _) = Client::login(&app, "admin@demo.co.zw", PW).await;
    assert_eq!(adm.req("GET", "/api/console/tenants", None).await.0, StatusCode::NOT_FOUND);
    assert_eq!(adm.req("POST", "/api/console/auth/login", Some(json!({"email": "x@y.z", "password": "x"}))).await.0, StatusCode::NOT_FOUND);
    // A company session cookie means nothing to the console.
    let mut c = Client::new(&console);
    c.cookie = adm.cookie.clone();
    assert_eq!(c.req("GET", "/api/console/tenants", None).await.0, StatusCode::UNAUTHORIZED);
    // A group can never grant Company Admin features or the admin portal.
    let (_, groups) = adm.req("GET", "/api/admin/groups", None).await;
    let gid = groups["items"][0]["id"].as_str().unwrap().to_string();
    let (s, _) = adm.req("PUT", &format!("/api/admin/groups/{gid}"), Some(json!({"name": "X", "permissions": [{"feature": "adm.users", "action": "view"}]}))).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, _) = adm.req("PUT", &format!("/api/admin/groups/{gid}"), Some(json!({"name": "X", "portals": ["admin"]}))).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn tenant_isolation() {
    let (app, _, st) = setup().await;
    let demo_exp: String = sqlx::query_scalar("SELECT e.id FROM expenses e JOIN tenants t ON t.id = e.tenant_id WHERE t.email_domain = 'demo.co.zw' LIMIT 1").fetch_one(&st.db).await.unwrap();
    let demo_user: String = sqlx::query_scalar("SELECT id FROM users WHERE email = 'tariro@demo.co.zw'").fetch_one(&st.db).await.unwrap();
    let (mut acme_admin, _) = Client::login(&app, "admin@acme.co.zw", PW).await;
    let (_, users) = acme_admin.req("GET", "/api/admin/users", None).await;
    assert!(users["items"].as_array().unwrap().iter().all(|u| u["email"].as_str().unwrap().ends_with("@acme.co.zw")));
    assert_eq!(acme_admin.req("GET", &format!("/api/admin/users/{demo_user}"), None).await.0, StatusCode::NOT_FOUND);
    assert_eq!(acme_admin.req("POST", &format!("/api/admin/users/{demo_user}/status"), Some(json!({"status": "suspended"}))).await.0, StatusCode::NOT_FOUND);
    // Demo finance cannot see Acme's expense; Acme worker cannot see Demo's.
    let (mut fin, _) = Client::login(&app, "finance@demo.co.zw", PW).await;
    let (_, list) = fin.req("GET", "/api/finance/expenses", None).await;
    assert!(!list["items"].as_array().unwrap().iter().any(|e| e["merchant"] == "Acme Secret Supplier"));
    let (mut worker, _) = Client::login(&app, "worker@acme.co.zw", PW).await;
    assert_eq!(worker.req("GET", &format!("/api/expenses/{demo_exp}"), None).await.0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn invite_email_link_sets_password_once() {
    let (app, _, st) = setup().await;
    let (mut admin, _) = Client::login(&app, "admin@demo.co.zw", PW).await;
    // Must be a company email.
    let (s, _) = admin.req("POST", "/api/admin/users", Some(json!({"name": "Outsider", "email": "someone@gmail.com"}))).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, _) = admin.req("POST", "/api/admin/users", Some(json!({"name": "New Person", "email": "New.Person@demo.co.zw", "group_ids": []}))).await;
    assert_eq!(s, StatusCode::OK);
    // No password yet: cannot sign in.
    let (_, s) = Client::login(&app, "new.person@demo.co.zw", "Whatever123").await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    let token = last_link(&st, "new.person@demo.co.zw").await;
    let mut anon = Client::new(&app);
    let (_, chk) = anon.req("GET", &format!("/api/auth/check-token?token={token}"), None).await;
    assert_eq!(chk["valid"], json!(true));
    // Weak password rejected.
    assert_eq!(anon.req("POST", "/api/auth/set-password", Some(json!({"token": token, "password": "short"}))).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(anon.req("POST", "/api/auth/set-password", Some(json!({"token": token, "password": "MyNewPassw0rd"}))).await.0, StatusCode::OK);
    // Link is single-use.
    assert_eq!(anon.req("POST", "/api/auth/set-password", Some(json!({"token": token, "password": "Another1Passw0rd"}))).await.0, StatusCode::BAD_REQUEST);
    let (_, s) = Client::login(&app, "new.person@demo.co.zw", "MyNewPassw0rd").await;
    assert_eq!(s, StatusCode::OK);
    // Forgot password: generic answer for unknown emails, link for known ones.
    let (s, r) = anon.req("POST", "/api/auth/request-link", Some(json!({"email": "nobody@demo.co.zw"}))).await;
    assert_eq!(s, StatusCode::OK);
    assert!(r["message"].as_str().unwrap().contains("If this email"));
    anon.req("POST", "/api/auth/request-link", Some(json!({"email": "new.person@demo.co.zw"}))).await;
    let t2 = last_link(&st, "new.person@demo.co.zw").await;
    assert_ne!(t2, token);
}

#[tokio::test]
async fn admin_temporary_password_forces_change() {
    let (app, _, st) = setup().await;
    let uid: String = sqlx::query_scalar("SELECT id FROM users WHERE email = 'chipo@demo.co.zw'").fetch_one(&st.db).await.unwrap();
    let (mut admin, _) = Client::login(&app, "admin@demo.co.zw", PW).await;
    assert_eq!(admin.req("POST", &format!("/api/admin/users/{uid}/set-password"), Some(json!({"password": "TempPass2026"}))).await.0, StatusCode::OK);
    let (mut c, s) = Client::login(&app, "chipo@demo.co.zw", "TempPass2026").await;
    assert_eq!(s, StatusCode::OK);
    let (_, me) = c.req("GET", "/api/me", None).await;
    assert_eq!(me["user"]["must_change_password"], json!(true));
    assert_eq!(me["nav"], json!([]));
    let (s, e) = c.req("GET", "/api/home", None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    assert_eq!(e["error"], "password_change_required");
    assert_eq!(c.req("POST", "/api/auth/change-password", Some(json!({"current_password": "TempPass2026", "new_password": "MyOwnPassw0rd"}))).await.0, StatusCode::OK);
    assert_eq!(c.req("GET", "/api/home", None).await.0, StatusCode::OK);
}

#[tokio::test]
async fn expired_guest_and_suspended_users_cannot_sign_in() {
    let (app, _, st) = setup().await;
    let (mut g, s) = Client::login(&app, "auditor@demo.co.zw", PW).await;
    assert_eq!(s, StatusCode::OK);
    sqlx::query("UPDATE users SET guest_expires_at = '2000-01-01T00:00:00Z' WHERE email = 'auditor@demo.co.zw'").execute(&st.db).await.unwrap();
    assert_eq!(g.req("GET", "/api/me", None).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(Client::login(&app, "auditor@demo.co.zw", PW).await.1, StatusCode::UNAUTHORIZED);

    let uid: String = sqlx::query_scalar("SELECT id FROM users WHERE email = 'tariro@demo.co.zw'").fetch_one(&st.db).await.unwrap();
    let (mut t, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    let (mut admin, _) = Client::login(&app, "admin@demo.co.zw", PW).await;
    admin.req("POST", &format!("/api/admin/users/{uid}/status"), Some(json!({"status": "suspended"}))).await;
    assert_eq!(t.req("GET", "/api/me", None).await.0, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn lockout_after_repeated_failures() {
    let (app, _, _) = setup().await;
    for _ in 0..5 {
        assert_eq!(Client::login(&app, "tariro@demo.co.zw", "wrong-password-1").await.1, StatusCode::UNAUTHORIZED);
    }
    // Correct password is refused while locked.
    assert_eq!(Client::login(&app, "tariro@demo.co.zw", PW).await.1, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn expense_policy_and_finance_flow() {
    let (app, _, _) = setup().await;
    let (mut t, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    // Small claim: auto-approved and queued for payment.
    let (s, r) = t.req("POST", "/api/expenses", Some(json!({"merchant": "Test Cafe", "expense_date": "2026-11-20", "category": "Meals", "amount": 12.5, "currency": "USD"}))).await;
    assert_eq!(s, StatusCode::OK);
    assert!(r["message"].as_str().unwrap().contains("auto-approved"));
    // Large claim without receipt: exception for Finance.
    let (_, r) = t.req("POST", "/api/expenses", Some(json!({"merchant": "Big Hotel", "expense_date": "2026-11-20", "category": "Accommodation", "amount": 600, "currency": "USD"}))).await;
    let id = r["id"].as_str().unwrap().to_string();
    // The employee cannot approve.
    assert_eq!(t.req("POST", &format!("/api/finance/expenses/{id}/decision"), Some(json!({"decision": "approve", "note": "x"}))).await.0, StatusCode::FORBIDDEN);
    let (mut f, _) = Client::login(&app, "finance@demo.co.zw", PW).await;
    let (_, q) = f.req("GET", "/api/finance/exceptions", None).await;
    let item = q["items"].as_array().unwrap().iter().find(|e| e["id"] == id.as_str()).unwrap().clone();
    assert_eq!(item["exception_reason"], "Over limit per claim");
    // Exceptions need a note.
    assert_eq!(f.req("POST", &format!("/api/finance/expenses/{id}/decision"), Some(json!({"decision": "approve"}))).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(f.req("POST", &format!("/api/finance/expenses/{id}/decision"), Some(json!({"decision": "approve", "note": "Pre-approved trip"}))).await.0, StatusCode::OK);
    let (_, p) = f.req("GET", "/api/finance/payments?status=pending", None).await;
    assert!(p["items"].as_array().unwrap().iter().any(|x| x["payee"] == "Tariro Ncube"));
}

#[tokio::test]
async fn module_access_adds_and_removes_single_modules() {
    let (app, _, _) = setup().await;
    let (mut admin, _) = Client::login(&app, "admin@demo.co.zw", PW).await;
    let (s, list) = admin.req("GET", "/api/admin/module-access", None).await;
    assert_eq!(s, StatusCode::OK);
    let people = list["people"].as_array().unwrap();
    let id = |email: &str| people.iter().find(|p| p["email"] == email).unwrap()["id"].as_str().unwrap().to_string();
    let modules = list["modules"].as_array().unwrap();
    // Umbrella is not a card; its small modules are.
    assert!(!modules.iter().any(|m| m["key"] == "ops.compliance"));
    let add_loc = modules.iter().find(|m| m["key"] == "ops.loc_add").unwrap();
    assert!(add_loc["members"].as_array().unwrap().iter().any(|m| m["email"] == "compliance@demo.co.zw" && m["groups"][0] == "Compliance Officers"));

    // Give Tariro just the demographic map.
    let (mut tariro, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    assert_eq!(tariro.req("GET", "/api/heatmap", None).await.0, StatusCode::FORBIDDEN);
    let (s, r) = admin.req("POST", "/api/admin/module-access/ops.heatmap/members", Some(json!({"user_id": id("tariro@demo.co.zw")}))).await;
    assert_eq!(s, StatusCode::OK);
    assert!(r["warning"].is_null());
    let (s, heat) = tariro.req("GET", "/api/heatmap", None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(heat["provinces"].as_array().unwrap().len(), 10);
    assert_eq!(tariro.req("GET", "/api/compliance/locations", None).await.0, StatusCode::FORBIDDEN);
    let (_, me) = tariro.req("GET", "/api/me", None).await;
    assert!(nav_paths(&me).contains(&"/e/heatmap".to_string()));

    // Take "Add locations" from one Compliance Officer; the rest of the group stays.
    let cid = id("compliance@demo.co.zw");
    let (s, r) = admin.req("DELETE", &format!("/api/admin/module-access/ops.loc_add/members/{cid}"), None).await;
    assert_eq!(s, StatusCode::OK);
    assert!(r["note"].as_str().unwrap().contains("through a group"));
    let (mut comp, _) = Client::login(&app, "compliance@demo.co.zw", PW).await;
    assert_eq!(comp.req("GET", "/api/compliance/locations", None).await.0, StatusCode::OK);
    assert_eq!(comp.req("POST", "/api/compliance/locations", Some(json!({}))).await.0, StatusCode::FORBIDDEN);
    let (s, _) = comp.req("GET", "/api/compliance/inspections", None).await;
    assert_eq!(s, StatusCode::OK);
    // ...and adding them back lifts the block.
    admin.req("POST", "/api/admin/module-access/ops.loc_add/members", Some(json!({"user_id": cid}))).await;
    let (_, me) = comp.req("GET", "/api/me", None).await;
    assert!(has(&me, "ops.loc_add"));

    // Finance-portal module for a plain employee: added, with a warning that it has no effect yet.
    let (_, r) = admin.req("POST", "/api/admin/module-access/fin.ocr/members", Some(json!({"user_id": id("chipo@demo.co.zw")}))).await;
    assert!(r["warning"].as_str().unwrap().contains("Finance portal"));

    // Non-admins can't see the module-access API at all.
    assert_eq!(tariro.req("GET", "/api/admin/module-access", None).await.0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn ocr_requires_module_and_api_key() {
    let (app, _, _) = setup().await;
    let (mut chipo, _) = Client::login(&app, "chipo@demo.co.zw", PW).await;
    assert_eq!(chipo.req("GET", "/api/ocr/documents", None).await.0, StatusCode::FORBIDDEN);
    let (mut tariro, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    let (s, st) = tariro.req("GET", "/api/ocr/status", None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(st["configured"], false);
    // Finance sees the company-wide view.
    let (mut fin, _) = Client::login(&app, "finance@demo.co.zw", PW).await;
    assert_eq!(fin.req("GET", "/api/ocr/receipts?scope=all", None).await.0, StatusCode::OK);
}
