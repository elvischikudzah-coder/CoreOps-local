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
    setup_with(true).await
}

/// `demo`: fill the database with the demo companies (as SEED_DEMO=true does), or start empty.
async fn setup_with(demo: bool) -> (Router, Router, AppState) {
    let _ = tracing_subscriber::fmt().with_test_writer().with_env_filter(tracing_subscriber::EnvFilter::try_from_env("TEST_LOG").unwrap_or_else(|_| "warn".into())).try_init();
    let dir = std::env::temp_dir().join(format!("vantora-test-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let pool = db::connect(&fresh_database().await).await.unwrap();
    let st = AppState {
        db: pool,
        cfg: Config {
            app_url: "http://localhost:8080".into(),
            phone_url: Some("http://192.168.1.20:8080".into()),
            console_url: "http://localhost:8090".into(),
            data_dir: dir.clone(),
            web_dir: dir.clone(),
            email: None,
            secure_cookies: false,
            two_step: false, // on in its own test
            google_maps_key: None,
            ocr: None,
        },
        files: crate::infra::files::Files::folder(&dir.join("files")).unwrap(),
    };
    if demo { seed::demo(&st).await.unwrap(); }
    seed::bootstrap(&st, "superadmin@vantora.local").await.unwrap();
    (app_router(st.clone()), console_router(st.clone()), st)
}

/// A new, empty database on the test Postgres server (TEST_DATABASE_URL, by default the one
/// `docker compose up -d db` starts). Databases left by earlier test runs are removed first.
async fn fresh_database() -> String {
    static CLEANED: tokio::sync::OnceCell<()> = tokio::sync::OnceCell::const_new();
    let base = std::env::var("TEST_DATABASE_URL").unwrap_or_else(|_| "postgres://vantora:vantora@localhost:5432/postgres".into());
    let admin = sqlx::PgPool::connect(&base).await.expect("Postgres for tests: run `docker compose up -d db` first");
    let run = format!("vantora_test_{}_", std::process::id());
    CLEANED.get_or_init(|| async {
        let old: Vec<String> = sqlx::query_scalar("SELECT datname FROM pg_database WHERE datname LIKE 'vantora\\_test\\_%' AND datname NOT LIKE $1")
            .bind(format!("{run}%")).fetch_all(&admin).await.unwrap();
        for d in old { let _ = sqlx::query(sqlx::AssertSqlSafe(format!("DROP DATABASE IF EXISTS {d} WITH (FORCE)"))).execute(&admin).await; }
    }).await;
    let name = format!("{run}{}", uuid::Uuid::new_v4().simple());
    sqlx::query(sqlx::AssertSqlSafe(format!("CREATE DATABASE {name}"))).execute(&admin).await.unwrap();
    admin.close().await;
    format!("{}/{name}", &base[..base.rfind('/').unwrap()])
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
        // Kept like a browser does: the session and the "known device" cookie.
        for sc in res.headers().get_all(header::SET_COOKIE) {
            let kv = sc.to_str().unwrap().split(';').next().unwrap().to_string();
            if kv.ends_with('=') { continue; }
            let name = kv.split('=').next().unwrap().to_string();
            let mut all: Vec<String> = self.cookie.iter().flat_map(|c| c.split("; ")).filter(|c| c.split('=').next() != Some(name.as_str())).map(String::from).collect();
            all.push(kv);
            self.cookie = Some(all.join("; "));
        }
        let status = res.status();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        let v = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        (status, v)
    }
    /// A change with an Idempotency-Key header (how the offline app sends its outbox).
    async fn req_key(&mut self, method: &str, path: &str, body: Value, key: &str) -> (StatusCode, Value) {
        let mut b = Request::builder().method(method).uri(path).header("idempotency-key", key).header(header::CONTENT_TYPE, "application/json");
        if let Some(c) = &self.cookie { b = b.header(header::COOKIE, c); }
        let res = self.app.clone().oneshot(b.body(Body::from(body.to_string())).unwrap()).await.unwrap();
        let status = res.status();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }
    async fn login(app: &Router, email: &str, pw: &str) -> (Self, StatusCode) {
        let mut c = Client::new(app);
        let (mut s, r) = c.req("POST", "/api/auth/login", Some(json!({"email": email, "password": pw}))).await;
        // Garage accounts sign in on the garage page.
        if r["message"].as_str() == Some(crate::security::auth::GARAGE_PAGE_ONLY) {
            s = c.req("POST", "/api/auth/login", Some(json!({"email": email, "password": pw, "garage": true}))).await.0;
        }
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
    let link: String = crate::db::query_scalar("SELECT link FROM outbox_emails WHERE to_addr = ? ORDER BY seq DESC LIMIT 1")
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
    assert!(!nav_paths(&me).iter().any(|p| p.starts_with("/finance/") || p.starts_with("/admin/") || p.starts_with("/garage/")));
    assert_eq!(c.req("GET", "/api/finance/dashboard", None).await.0, StatusCode::FORBIDDEN);
    assert_eq!(c.req("GET", "/api/fleet/vehicles", None).await.0, StatusCode::FORBIDDEN);

    // Finance Team
    let (mut c, _) = Client::login(&app, "finance@demo.co.zw", PW).await;
    let (_, me) = c.req("GET", "/api/me", None).await;
    assert!(has(&me, "fin.dashboard") && has(&me, "fin.payments"));
    assert!(!has(&me, "ops.fleet") && !has(&me, "adm.users"));
    assert!(nav_paths(&me).contains(&"/finance/dashboard".to_string()));
    assert_eq!(c.req("GET", "/api/finance/dashboard", None).await.0, StatusCode::OK);

    // Fleet Managers
    let (mut c, _) = Client::login(&app, "fleet@demo.co.zw", PW).await;
    let (_, me) = c.req("GET", "/api/me", None).await;
    assert!(has(&me, "ops.fleet"));
    assert!(!has(&me, "fin.dashboard") && !has(&me, "ops.compliance"));
    assert!(nav_paths(&me).contains(&"/fleet".to_string()));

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
    assert!(!nav_paths(&me).contains(&"/fleet".to_string()));
    assert_eq!(fleet.req("GET", "/api/fleet/vehicles", None).await.0, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn per_person_deny_wins_over_group() {
    let (app, _, st) = setup().await;
    let chipo: String = crate::db::query_scalar("SELECT id FROM users WHERE email = 'chipo@demo.co.zw'").fetch_one(&st.db).await.unwrap();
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
    assert_eq!(adm.req("GET", "/api/console/company", None).await.0, StatusCode::NOT_FOUND);
    assert_eq!(adm.req("POST", "/api/console/auth/login", Some(json!({"email": "x@y.z", "password": "x"}))).await.0, StatusCode::NOT_FOUND);
    // A company session cookie means nothing to the console.
    let mut c = Client::new(&console);
    c.cookie = adm.cookie.clone();
    assert_eq!(c.req("GET", "/api/console/company", None).await.0, StatusCode::UNAUTHORIZED);
    // A group can never grant Company Admin features or the admin portal.
    let (_, groups) = adm.req("GET", "/api/admin/groups", None).await;
    let gid = groups["items"][0]["id"].as_str().unwrap().to_string();
    let (s, _) = adm.req("PUT", &format!("/api/admin/groups/{gid}"), Some(json!({"name": "X", "permissions": [{"feature": "adm.users", "action": "view"}]}))).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, _) = adm.req("PUT", &format!("/api/admin/groups/{gid}"), Some(json!({"name": "X", "portals": ["admin"]}))).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn invite_email_link_sets_password_once() {
    let (app, _, st) = setup().await;
    let (mut admin, _) = Client::login(&app, "admin@demo.co.zw", PW).await;
    // Must be a company email.
    let (s, _) = admin.req("POST", "/api/admin/users", Some(json!({"name": "Outsider", "email": "someone@gmail.com"}))).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    // Every detail is required, and an employee number belongs to one person.
    let dept: String = crate::db::query_scalar("SELECT id FROM departments ORDER BY name LIMIT 1").fetch_one(&st.db).await.unwrap();
    let full = json!({"name": "New Person", "email": "New.Person@demo.co.zw", "employee_number": "EMP-9001", "job_title": "Clerk", "department_id": dept, "group_ids": []});
    for k in ["name", "email", "employee_number", "job_title", "department_id"] {
        let mut part = full.clone();
        part[k] = json!(" ");
        assert_eq!(admin.req("POST", "/api/admin/users", Some(part)).await.0, StatusCode::BAD_REQUEST, "{k}");
    }
    let (s, e) = admin.req("POST", "/api/admin/users", Some(full.clone())).await;
    assert_eq!(s, StatusCode::OK, "{e}");
    let mut same = full.clone();
    same["email"] = json!("someone.else@demo.co.zw");
    same["employee_number"] = json!("emp-9001");
    assert_eq!(admin.req("POST", "/api/admin/users", Some(same)).await.0, StatusCode::BAD_REQUEST);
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
    let uid: String = crate::db::query_scalar("SELECT id FROM users WHERE email = 'chipo@demo.co.zw'").fetch_one(&st.db).await.unwrap();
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
    crate::db::query("UPDATE users SET guest_expires_at = '2000-01-01T00:00:00Z' WHERE email = 'auditor@demo.co.zw'").execute(&st.db).await.unwrap();
    assert_eq!(g.req("GET", "/api/me", None).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(Client::login(&app, "auditor@demo.co.zw", PW).await.1, StatusCode::UNAUTHORIZED);

    let uid: String = crate::db::query_scalar("SELECT id FROM users WHERE email = 'tariro@demo.co.zw'").fetch_one(&st.db).await.unwrap();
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
    let (app, _, st) = setup().await;
    let (mut t, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    // Small claim: auto-approved (the employee has already paid; nothing goes to Payments).
    let (s, r) = t.req("POST", "/api/expenses", Some(json!({"merchant": "Test Cafe", "expense_date": "2026-11-20", "category": "Meals", "amount": 12.5, "currency": "USD"}))).await;
    assert_eq!(s, StatusCode::OK);
    // No receipt: Finance looks at it first. Once it has its receipt it is approved automatically.
    assert!(r["message"].as_str().unwrap().contains("Missing receipt"), "{r}");
    let cafe_id = r["id"].as_str().unwrap().to_string();
    crate::db::query("UPDATE expenses SET status = 'Auto-approved', processing = 'Auto', exception_reason = NULL WHERE id = ?").bind(&cafe_id).execute(&st.db).await.unwrap();
    // Large claim without receipt: exception for Finance.
    let (_, r) = t.req("POST", "/api/expenses", Some(json!({"merchant": "Big Hotel", "expense_date": "2026-11-20", "category": "Accommodation", "amount": 600, "currency": "USD"}))).await;
    let id = r["id"].as_str().unwrap().to_string();
    // The employee cannot approve.
    assert_eq!(t.req("POST", &format!("/api/finance/expenses/{id}/decision"), Some(json!({"decision": "approve", "note": "x"}))).await.0, StatusCode::FORBIDDEN);
    let (mut f, _) = Client::login(&app, "finance@demo.co.zw", PW).await;
    let (_, q) = f.req("GET", "/api/finance/exceptions", None).await;
    let item = q["items"].as_array().unwrap().iter().find(|e| e["id"] == id.as_str()).unwrap().clone();
    assert_eq!(item["exception_reason"], "Missing receipt");
    // Exceptions need a note.
    assert_eq!(f.req("POST", &format!("/api/finance/expenses/{id}/decision"), Some(json!({"decision": "approve"}))).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(f.req("POST", &format!("/api/finance/expenses/{id}/decision"), Some(json!({"decision": "approve", "note": "Pre-approved trip"}))).await.0, StatusCode::OK);
    let (_, p) = f.req("GET", "/api/finance/payments", None).await;
    assert!(!p["items"].as_array().unwrap().iter().any(|x| x["source_type"] == "expense"), "claims are not paid from Payments: {p}");
    // The automatic approval names nobody until a Finance person confirms it themselves, once.
    let find = |v: &Value| v["items"].as_array().unwrap().iter().find(|e| e["merchant"] == "Test Cafe").unwrap().clone();
    let (_, all) = f.req("GET", "/api/finance/expenses", None).await;
    let cafe = find(&all);
    assert_eq!((cafe["status"].as_str(), cafe["decided_by"].is_null()), (Some("Auto-approved"), true));
    let confirm = format!("/api/finance/expenses/{}/confirm", cafe["id"].as_str().unwrap());
    assert_eq!(t.req("POST", &confirm, None).await.0, StatusCode::FORBIDDEN);
    assert_eq!(f.req("POST", &confirm, None).await.0, StatusCode::OK);
    assert_eq!(f.req("POST", &confirm, None).await.0, StatusCode::CONFLICT);
    let (_, after) = f.req("GET", "/api/finance/expenses", None).await;
    let cafe = find(&after);
    assert_eq!(cafe["status"], "Auto-approved");
    assert!(cafe["decided_by"].is_string(), "{cafe}");
    assert_eq!(after["unconfirmed"].as_i64().unwrap(), all["unconfirmed"].as_i64().unwrap() - 1);
    // Only automatic approvals are confirmed this way.
    assert_eq!(f.req("POST", &format!("/api/finance/expenses/{id}/confirm"), None).await.0, StatusCode::NOT_FOUND);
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

    // Give Tariro just the locations map.
    let (mut tariro, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    assert_eq!(tariro.req("GET", "/api/compliance/locations", None).await.0, StatusCode::FORBIDDEN);
    let (s, r) = admin.req("POST", "/api/admin/module-access/ops.map/members", Some(json!({"user_id": id("tariro@demo.co.zw")}))).await;
    assert_eq!(s, StatusCode::OK);
    assert!(r["warning"].is_null());
    assert_eq!(tariro.req("GET", "/api/compliance/locations", None).await.0, StatusCode::OK);
    assert_ne!(tariro.req("POST", "/api/compliance/locations/import", Some(json!({"items": [{"name": "x"}]}))).await.0, StatusCode::OK);
    let (_, me) = tariro.req("GET", "/api/me", None).await;
    assert!(nav_paths(&me).contains(&"/compliance".to_string()));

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
    // Anyone with Receipts can bulk-upload and check their own receipts.
    assert_eq!(chipo.req("GET", "/api/ocr/documents", None).await.0, StatusCode::OK);
    let (mut tariro, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    let (s, st) = tariro.req("GET", "/api/ocr/status", None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(st["configured"], false);
    // Finance sees the company-wide view.
    let (mut fin, _) = Client::login(&app, "finance@demo.co.zw", PW).await;
    assert_eq!(fin.req("GET", "/api/ocr/receipts?scope=all", None).await.0, StatusCode::OK);
}

#[tokio::test]
async fn my_vehicle_is_driver_only_and_server_checked() {
    let (app, _, _st) = setup().await;
    // Tariro drives two vehicles (demo); Chipo drives none.
    let (mut t, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    let (_, me) = t.req("GET", "/api/me", None).await;
    assert!(has(&me, "emp.vehicle") && nav_paths(&me).contains(&"/my-vehicle".to_string()));
    let (s, mine) = t.req("GET", "/api/my-vehicle", None).await;
    assert_eq!(s, StatusCode::OK);
    let items = mine["items"].as_array().unwrap();
    assert_eq!(items.len(), 2);
    assert!(items.iter().all(|v| v.get("service_cost").is_none()));
    let hilux = items.iter().find(|v| v["registration"] == "AEZ 4512").unwrap()["id"].as_str().unwrap().to_string();

    let (mut c, _) = Client::login(&app, "chipo@demo.co.zw", PW).await;
    let (_, me) = c.req("GET", "/api/me", None).await;
    assert!(!has(&me, "emp.vehicle") && !nav_paths(&me).contains(&"/my-vehicle".to_string()));
    assert_eq!(c.req("GET", &format!("/api/my-vehicle/{hilux}"), None).await.0, StatusCode::FORBIDDEN);

    // Another driver's vehicle looks like it doesn't exist.
    let (mut n, _) = Client::login(&app, "compliance@demo.co.zw", PW).await;
    assert_eq!(n.req("GET", &format!("/api/my-vehicle/{hilux}"), None).await.0, StatusCode::NOT_FOUND);
    assert_eq!(n.req("POST", &format!("/api/my-vehicle/{hilux}/mileage"), Some(json!({"reading": 70000}))).await.0, StatusCode::NOT_FOUND);
    // Drivers can't reach Fleet Manager endpoints.
    assert_eq!(t.req("GET", "/api/fleet/issues", None).await.0, StatusCode::FORBIDDEN);

    // Mileage can't go down; a normal reading is accepted; a big jump is held for review.
    let (s, _) = t.req("POST", &format!("/api/my-vehicle/{hilux}/mileage"), Some(json!({"reading": 61000}))).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (_, r) = t.req("POST", &format!("/api/my-vehicle/{hilux}/mileage"), Some(json!({"reading": 61300}))).await;
    assert_eq!(r["status"], "Accepted");
    let (_, r) = t.req("POST", &format!("/api/my-vehicle/{hilux}/mileage"), Some(json!({"reading": 95000}))).await;
    assert_eq!(r["status"], "Flagged");
    let (_, d) = t.req("GET", &format!("/api/my-vehicle/{hilux}"), None).await;
    assert_eq!(d["vehicle"]["mileage"], 61300);

    // Report an issue: the fleet manager is notified and answers; the driver sees the reply only.
    let (s, r) = t.req("POST", &format!("/api/my-vehicle/{hilux}/issues"), Some(json!({
        "category": "Brakes", "severity": "High", "title": "Brakes squeal", "description": "Loud squeal when braking.", "safety_risk": true
    }))).await;
    assert_eq!(s, StatusCode::OK);
    let iid = r["id"].as_str().unwrap().to_string();
    let (mut f, _) = Client::login(&app, "fleet@demo.co.zw", PW).await;
    let (_, notes) = f.req("GET", "/api/notifications", None).await;
    assert!(notes["items"].as_array().unwrap().iter().any(|x| x["kind"] == "vehicle.issue_reported"));
    let (s, _) = f.req("POST", &format!("/api/fleet/issues/{iid}"), Some(json!({"message": "Check pads first", "internal": true}))).await;
    assert_eq!(s, StatusCode::OK);
    let (s, _) = f.req("POST", &format!("/api/fleet/issues/{iid}"), Some(json!({"status": "Scheduled", "message": "Booked for Thursday", "create_job": true}))).await;
    assert_eq!(s, StatusCode::OK);
    let (_, issue) = t.req("GET", &format!("/api/my-vehicle/issues/{iid}"), None).await;
    assert_eq!(issue["status"], "Scheduled");
    assert!(issue["updates"].as_array().unwrap().iter().all(|u| u["internal"] == 0));
    assert!(issue.get("garage_job_id").is_none());
    let (_, tn) = t.req("GET", "/api/notifications", None).await;
    assert!(tn["items"].as_array().unwrap().iter().any(|x| x["kind"] == "vehicle.issue_update"));

    // Unassigning removes access straight away.
    let (_, v) = f.req("GET", &format!("/api/fleet/vehicles/{hilux}"), None).await;
    let tariro = v["drivers"].as_array().unwrap().iter().find(|d| d["email"] == "tariro@demo.co.zw").unwrap()["user_id"].as_str().unwrap().to_string();
    assert_eq!(f.req("DELETE", &format!("/api/fleet/vehicles/{hilux}/drivers/{tariro}"), None).await.0, StatusCode::OK);
    assert_eq!(t.req("GET", &format!("/api/my-vehicle/{hilux}"), None).await.0, StatusCode::NOT_FOUND);
    assert_eq!(t.req("GET", "/api/my-vehicle", None).await.1["items"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn kitchen_portal_and_company_module_switch() {
    let (app, _, _st) = setup().await;
    // Demo: the Head Cook is Kitchen Manager.
    let (mut k, _) = Client::login(&app, "kitchen@demo.co.zw", PW).await;
    let (_, me) = k.req("GET", "/api/me", None).await;
    assert!(has(&me, "kit.dashboard") && nav_paths(&me).contains(&"/kitchen/dashboard".to_string()) && nav_paths(&me).contains(&"/kitchen/settings".to_string()));
    assert_eq!(k.req("GET", "/api/kitchen/dashboard", None).await.0, StatusCode::OK);
    // An ordinary employee has no Kitchen portal.
    let (mut c, _) = Client::login(&app, "chipo@demo.co.zw", PW).await;
    assert_eq!(c.req("GET", "/api/kitchen/dashboard", None).await.0, StatusCode::FORBIDDEN);

    // Kitchen staff are managed by the Company Admin (Groups), not in the kitchen portal.
    assert!(!nav_paths(&me).contains(&"/kitchen/staff".to_string()));
    assert_eq!(k.req("GET", "/api/kitchen/staff", None).await.0, StatusCode::NOT_FOUND);
    let (mut a, _) = Client::login(&app, "admin@demo.co.zw", PW).await;
    let chipo: String = crate::db::query_scalar("SELECT id FROM users WHERE email = 'chipo@demo.co.zw'").fetch_one(&_st.db).await.unwrap();
    let group: String = crate::db::query_scalar("SELECT group_id FROM kitchen_roles WHERE role_key = 'staff'").fetch_one(&_st.db).await.unwrap();
    let (_, g) = a.req("GET", &format!("/api/admin/groups/{group}"), None).await;
    let mut members: Vec<String> = g["members"].as_array().unwrap().iter().map(|m| m["id"].as_str().unwrap().to_string()).collect();
    members.push(chipo.clone());
    let (s, e) = a.req("PUT", &format!("/api/admin/groups/{group}"), Some(json!({"name": g["name"], "description": g["description"], "member_ids": members}))).await;
    assert_eq!(s, StatusCode::OK, "{e}");
    // Chipo is now Kitchen Staff: dashboard yes, settings no.
    assert_eq!(c.req("GET", "/api/kitchen/dashboard", None).await.0, StatusCode::OK);
    assert_eq!(c.req("PUT", "/api/kitchen/settings", Some(json!({"kitchen_name": "X", "registration_cutoff": "10:00"}))).await.0, StatusCode::FORBIDDEN);

    // Settings are validated and saved.
    let (s, _) = k.req("PUT", "/api/kitchen/settings", Some(json!({"kitchen_name": "Head office canteen", "registration_cutoff": "09:30", "max_meals_per_day": 1}))).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(k.req("PUT", "/api/kitchen/settings", Some(json!({"kitchen_name": "Y", "registration_cutoff": "9:30"}))).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(k.req("POST", "/api/kitchen/meal-types", Some(json!({"name": "Supper", "starts_at": "19:00", "ends_at": "18:00"}))).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(k.req("POST", "/api/kitchen/meal-types", Some(json!({"name": "Supper", "starts_at": "18:00", "ends_at": "19:30", "expected_qty": 5}))).await.0, StatusCode::OK);
    // Company Admin switches the module off: menus and API go, data stays.
    assert_eq!(a.req("PUT", "/api/admin/modules/kitchen", Some(json!({"in_use": false}))).await.0, StatusCode::OK);
    let (_, me) = k.req("GET", "/api/me", None).await;
    assert!(!has(&me, "kit.dashboard") && !has(&me, "ops.kitchen"));
    assert_eq!(k.req("GET", "/api/kitchen/settings", None).await.0, StatusCode::FORBIDDEN);
    assert_eq!(a.req("PUT", "/api/admin/modules/kitchen", Some(json!({"in_use": true}))).await.0, StatusCode::OK);
    let (_, s) = k.req("GET", "/api/kitchen/settings", None).await;
    assert_eq!(s["settings"]["kitchen_name"], "Head office canteen");
    // Only the Company Admin can switch modules (the admin API is hidden from everyone else).
    assert_eq!(k.req("PUT", "/api/admin/modules/kitchen", Some(json!({"in_use": false}))).await.0, StatusCode::NOT_FOUND);
}

/// The phone's side of the API: bearer token, no cookie.
async fn phone_req(app: &Router, method: &str, path: &str, token: Option<&str>, body: Value) -> (StatusCode, Value) {
    let mut b = Request::builder().method(method).uri(path).header(header::CONTENT_TYPE, "application/json");
    if let Some(t) = token { b = b.header(header::AUTHORIZATION, format!("Bearer {t}")); }
    let res = app.clone().oneshot(b.body(Body::from(body.to_string())).unwrap()).await.unwrap();
    let s = res.status();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    (s, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

#[tokio::test]
async fn mdm_enroll_then_track_only_when_lost() {
    let (app, _, st) = setup().await;
    let apk = st.cfg.data_dir.join("vantora-device.apk");
    std::fs::write(&apk, b"PK fake apk for tests").unwrap();
    unsafe { std::env::set_var("DEVICE_APK", &apk); }

    // IT creates an enrollment QR code.
    let (mut it, _) = Client::login(&app, "it@demo.co.zw", PW).await;
    let (s, code) = it.req("POST", "/api/devices/enrollment", Some(json!({"label": "Head office", "days": 7, "server_url": "http://10.0.2.2:8080"}))).await;
    assert_eq!(s, StatusCode::OK, "{code}");
    assert!(code["qr_svg"].as_str().unwrap().starts_with("<?xml") || code["qr_svg"].as_str().unwrap().contains("<svg"));
    let c = code["code"].as_str().unwrap().to_string();
    assert_eq!(code["payload"]["android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE"]["code"], c.as_str());

    // A bad code is refused; the registered Galaxy A55 (serial R58W30ABCD1) enrolls and is matched.
    assert_eq!(phone_req(&app, "POST", "/api/device/enroll", None, json!({"code": "nope", "serial": "X"})).await.0, StatusCode::BAD_REQUEST);
    let (s, e) = phone_req(&app, "POST", "/api/device/enroll", None, json!({"code": c, "serial": "R58W30ABCD1", "imei": "356000000000001",
        "manufacturer": "samsung", "model": "SM-A556E", "android_version": "15", "sdk_int": 35, "app_version": "1.0", "device_owner": true, "method": "QR"})).await;
    assert_eq!(s, StatusCode::OK, "{e}");
    assert_eq!(e["state"], "Enrolled");
    let token = e["token"].as_str().unwrap().to_string();
    let device = e["device_id"].as_str().unwrap().to_string();

    // Not lost: check-in carries no tracking, and locations are refused (not stored).
    let (_, ci) = phone_req(&app, "POST", "/api/device/checkin", Some(&token), json!({"battery": 80})).await;
    assert_eq!(ci["tracking"], false);
    let (_, l) = phone_req(&app, "POST", "/api/device/locations", Some(&token), json!({"points": [{"lat": -18.97, "lng": 32.67}]})).await;
    assert_eq!(l["accepted"], 0);
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM device_locations").fetch_one(&st.db).await.unwrap();
    assert_eq!(n, 0);
    assert_eq!(phone_req(&app, "POST", "/api/device/checkin", Some("wrong"), json!({})).await.0, StatusCode::UNAUTHORIZED);

    // Another employee can't report this phone; its owner can. Employees can't see lost reports.
    let (mut chipo, _) = Client::login(&app, "chipo@demo.co.zw", PW).await;
    let asset: String = crate::db::query_scalar("SELECT id FROM it_assets WHERE serial = 'R58W30ABCD1'").fetch_one(&st.db).await.unwrap();
    assert_eq!(chipo.req("POST", "/api/devices/lost", Some(json!({"asset_id": asset}))).await.0, StatusCode::NOT_FOUND);
    let (mut owner, _) = Client::login(&app, "compliance@demo.co.zw", PW).await;
    let (s, rep) = owner.req("POST", "/api/devices/lost", Some(json!({"asset_id": asset, "last_place": "Mutare bus terminus", "circumstances": "Left on a bus"}))).await;
    assert_eq!(s, StatusCode::OK, "{rep}");
    let rid = rep["id"].as_str().unwrap().to_string();
    assert_eq!(owner.req("GET", "/api/devices/lost", None).await.0, StatusCode::FORBIDDEN);
    assert_eq!(owner.req("GET", &format!("/api/devices/lost/{rid}"), None).await.0, StatusCode::FORBIDDEN);
    let (_, notes) = it.req("GET", "/api/notifications", None).await;
    assert!(notes["items"].as_array().unwrap().iter().any(|x| x["kind"] == "device.lost"));

    // Reported is not tracked yet: still no location accepted.
    let (_, ci) = phone_req(&app, "POST", "/api/device/checkin", Some(&token), json!({})).await;
    assert_eq!(ci["lost"], true);
    assert_eq!(ci["tracking"], false);
    assert_eq!(phone_req(&app, "POST", "/api/device/locations", Some(&token), json!({"points": [{"lat": -18.97, "lng": 32.67}]})).await.1["accepted"], 0);

    // IT starts tracking (reason required) → the phone gets a lock command and tracking; points are stored.
    assert_eq!(it.req("POST", &format!("/api/devices/lost/{rid}/track"), Some(json!({}))).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(it.req("POST", &format!("/api/devices/lost/{rid}/track"), Some(json!({"reason": "Employee reported loss on a bus"}))).await.0, StatusCode::OK);
    let (_, ci) = phone_req(&app, "POST", "/api/device/checkin", Some(&token), json!({})).await;
    assert_eq!(ci["tracking"], true);
    let lock = ci["commands"].as_array().unwrap().iter().find(|c| c["kind"] == "lock").unwrap()["id"].as_str().unwrap().to_string();
    assert_eq!(phone_req(&app, "POST", &format!("/api/device/commands/{lock}"), Some(&token), json!({"ok": true})).await.0, StatusCode::OK);
    let (_, l) = phone_req(&app, "POST", "/api/device/locations", Some(&token), json!({"points": [
        {"lat": -18.9707, "lng": 32.6709, "accuracy": 12.0, "recorded_at": "2026-11-24T08:00:00Z"},
        {"lat": -18.9712, "lng": 32.6720, "accuracy": 9.0, "recorded_at": "2026-11-24T08:01:00Z"}]})).await;
    assert_eq!(l["accepted"], 2);
    let (_, r) = it.req("GET", &format!("/api/devices/lost/{rid}"), None).await;
    assert_eq!(r["trail"].as_array().unwrap().len(), 2);
    assert!((r["report"]["last_lat"].as_f64().unwrap() + 18.9712).abs() < 1e-6);

    // Wipe needs its own permission and the typed name.
    let (_, d) = it.req("GET", &format!("/api/devices/{device}"), None).await;
    let tag = d["device"]["asset_tag"].as_str().unwrap().to_string();
    assert_eq!(it.req("POST", &format!("/api/devices/{device}/commands"), Some(json!({"kind": "wipe", "confirm": "nope"}))).await.0, StatusCode::BAD_REQUEST);
    let (mut fleet, _) = Client::login(&app, "fleet@demo.co.zw", PW).await;
    assert_eq!(fleet.req("POST", &format!("/api/devices/{device}/commands"), Some(json!({"kind": "wipe", "confirm": tag}))).await.0, StatusCode::FORBIDDEN);
    assert_eq!(it.req("POST", &format!("/api/devices/{device}/commands"), Some(json!({"kind": "ring"}))).await.0, StatusCode::OK);

    // Found → tracking stops; locations are refused again; the owner is told.
    assert_eq!(it.req("POST", &format!("/api/devices/lost/{rid}/close"), Some(json!({"outcome": "Found", "note": "Handed in at the depot"}))).await.0, StatusCode::OK);
    let (_, ci) = phone_req(&app, "POST", "/api/device/checkin", Some(&token), json!({})).await;
    assert_eq!(ci["tracking"], false);
    assert_eq!(ci["lost"], false);
    assert_eq!(phone_req(&app, "POST", "/api/device/locations", Some(&token), json!({"points": [{"lat": -18.0, "lng": 31.0}]})).await.1["accepted"], 0);
    let (_, on) = owner.req("GET", "/api/notifications", None).await;
    assert!(on["items"].as_array().unwrap().iter().any(|x| x["kind"] == "device.tracking"));

    // Factory reset → same serial enrolls again: reset detected, same device and asset kept; old secret stops working.
    let (_, e2) = phone_req(&app, "POST", "/api/device/enroll", None, json!({"code": c, "serial": "R58W30ABCD1", "device_owner": true})).await;
    assert_eq!(e2["device_id"], device.as_str());
    assert_eq!(e2["state"], "Enrolled");
    assert_eq!(phone_req(&app, "POST", "/api/device/checkin", Some(&token), json!({})).await.0, StatusCode::UNAUTHORIZED);
    let reset: i64 = crate::db::query_scalar("SELECT reset_detected FROM device_enrollments WHERE device_id = ? ORDER BY seq DESC LIMIT 1").bind(&device).fetch_one(&st.db).await.unwrap();
    assert_eq!(reset, 1);

    // An unknown phone waits for IT to verify it.
    let (_, e3) = phone_req(&app, "POST", "/api/device/enroll", None, json!({"code": c, "serial": "UNREGISTERED-9"})).await;
    assert_eq!(e3["state"], "Needs verification");
}


#[tokio::test]
async fn it_adds_a_phone_on_the_portal_and_the_app_links_it_in_the_background() {
    let (app, _, st) = setup().await;
    let (mut it, _) = Client::login(&app, "it@demo.co.zw", PW).await;
    let chipo_id: String = crate::db::query_scalar("SELECT id FROM users WHERE email = 'chipo@demo.co.zw'").fetch_one(&st.db).await.unwrap();

    // Chipo's app, signed in, asks in the background: nothing added for her yet.
    let (mut chipo, _) = Client::login(&app, "chipo@demo.co.zw", PW).await;
    let (_, code) = chipo.req("POST", "/api/me/app-code", Some(json!({}))).await;
    let (_, r) = phone_req(&app, "POST", "/api/mobile/signin", None, json!({"code": code["code"], "device_name": "Pixel"})).await;
    let session = r["token"].as_str().unwrap().to_string();
    let who = json!({"serial": "AID-1234abcd", "manufacturer": "samsung", "model": "SM-S918B", "android_version": "16", "device_owner": false, "method": "Invite"});
    let (s, none) = phone_req(&app, "POST", "/api/device/link", Some(&session), who.clone()).await;
    assert_eq!(s, StatusCode::OK, "{none}");
    assert_eq!(none["invited"], false);

    // Employees can't add phones; IT can, for Chipo.
    assert_eq!(chipo.req("POST", "/api/devices/invites", Some(json!({"user_id": chipo_id}))).await.0, StatusCode::FORBIDDEN);
    let (s, inv) = it.req("POST", "/api/devices/invites", Some(json!({"user_id": chipo_id}))).await;
    assert_eq!(s, StatusCode::OK, "{inv}");
    let (_, list) = it.req("GET", "/api/devices/invites", None).await;
    assert!(list["items"].as_array().unwrap().iter().any(|i| i["user_id"] == chipo_id.as_str() && i["used_at"].is_null()));

    // Someone else's app gets nothing; Chipo's app links: a new IT asset assigned to her, enrolled.
    let (s, l) = phone_req(&app, "POST", "/api/device/link", Some(&session), who.clone()).await;
    assert_eq!(s, StatusCode::OK, "{l}");
    assert_eq!(l["state"], "Enrolled");
    let token = l["token"].as_str().unwrap().to_string();
    let device = l["device_id"].as_str().unwrap().to_string();
    let (assigned, serial): (Option<String>, String) = crate::db::query_as("SELECT a.assigned_to, a.serial FROM devices d JOIN it_assets a ON a.id = d.asset_id WHERE d.id = ?")
        .bind(&device).fetch_one(&st.db).await.unwrap();
    assert_eq!(assigned.as_deref(), Some(chipo_id.as_str()));
    assert_eq!(serial, "AID-1234abcd");
    // The invite is used up: opening the app again doesn't link a second time.
    let (_, again) = phone_req(&app, "POST", "/api/device/link", Some(&session), who).await;
    assert_eq!(again["invited"], false);

    // Check-ins report what Android allowed; IT sees it.
    phone_req(&app, "POST", "/api/device/checkin", Some(&token), json!({"battery": 64, "can_lock": true, "can_locate": false})).await;
    let (_, d) = it.req("GET", &format!("/api/devices/{device}"), None).await;
    assert_eq!(d["device"]["can_lock"], 1);
    assert_eq!(d["device"]["can_locate"], 0);

    // Not fully managed: ring and lock are sent; wipe and lock-screen messages are refused.
    assert_eq!(it.req("POST", &format!("/api/devices/{device}/commands"), Some(json!({"kind": "ring"}))).await.0, StatusCode::OK);
    assert_eq!(it.req("POST", &format!("/api/devices/{device}/commands"), Some(json!({"kind": "lock"}))).await.0, StatusCode::OK);
    let tag = d["device"]["asset_tag"].as_str().unwrap().to_string();
    assert_eq!(it.req("POST", &format!("/api/devices/{device}/commands"), Some(json!({"kind": "wipe", "confirm": tag}))).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(it.req("POST", &format!("/api/devices/{device}/commands"), Some(json!({"kind": "message", "message": "hi"}))).await.0, StatusCode::BAD_REQUEST);
    let (_, ci) = phone_req(&app, "POST", "/api/device/checkin", Some(&token), json!({})).await;
    assert_eq!(ci["commands"].as_array().unwrap().len(), 2);

    // A waiting phone can be cancelled; then the app links nothing.
    let (_, inv2) = it.req("POST", "/api/devices/invites", Some(json!({"user_id": chipo_id}))).await;
    assert_eq!(it.req("DELETE", &format!("/api/devices/invites/{}", inv2["id"].as_str().unwrap()), None).await.0, StatusCode::OK);
    let open: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM device_invites WHERE used_at IS NULL AND cancelled_at IS NULL").fetch_one(&st.db).await.unwrap();
    assert_eq!(open, 0);
}

/// The phone says which phone it is: an employee must not be able to take over a colleague's.
#[tokio::test]
async fn a_phone_cannot_claim_to_be_a_colleagues_phone() {
    let (app, _, st) = setup().await;
    let (mut it, _) = Client::login(&app, "it@demo.co.zw", PW).await;
    let id = |e: &'static str| { let db = st.db.clone(); async move { crate::db::query_scalar::<_, String>("SELECT id FROM users WHERE email = ?").bind(e).fetch_one(&db).await.unwrap() } };
    let (chipo, tariro) = (id("chipo@demo.co.zw").await, id("tariro@demo.co.zw").await);
    let session = |email: &'static str| { let app = app.clone(); async move {
        phone_req(&app, "POST", "/api/mobile/login", None, json!({"email": email, "password": PW})).await.1["token"].as_str().unwrap().to_string()
    } };
    let (chipo_s, tariro_s) = (session("chipo@demo.co.zw").await, session("tariro@demo.co.zw").await);

    it.req("POST", "/api/devices/invites", Some(json!({"user_id": chipo}))).await;
    let (_, l) = phone_req(&app, "POST", "/api/device/link", Some(&chipo_s), json!({"serial": "AID-chipo", "imei": "350000000000001", "model": "A"})).await;
    let (device, token) = (l["device_id"].as_str().unwrap().to_string(), l["token"].as_str().unwrap().to_string());

    // Tariro was added too, but her app claims Chipo's serial (any case), IMEI, or a registered phone's serial.
    for fake in [json!({"serial": "aid-CHIPO"}), json!({"serial": "AID-x", "imei": "350000000000001"}), json!({"serial": "R58W30ABCD1"})] {
        it.req("POST", "/api/devices/invites", Some(json!({"user_id": tariro}))).await;
        let (s, r) = phone_req(&app, "POST", "/api/device/link", Some(&tariro_s), fake.clone()).await;
        assert_eq!(s, StatusCode::OK);
        assert!(r["token"].is_null(), "{fake} {r}");
    }
    // Chipo's phone still works and is still hers; IT was told.
    assert_eq!(phone_req(&app, "POST", "/api/device/checkin", Some(&token), json!({})).await.0, StatusCode::OK);
    let owner: String = crate::db::query_scalar("SELECT a.assigned_to FROM devices d JOIN it_assets a ON a.id = d.asset_id WHERE d.id = ?").bind(&device).fetch_one(&st.db).await.unwrap();
    assert_eq!(owner, chipo);
    let (_, notes) = it.req("GET", "/api/notifications", None).await;
    assert!(notes["items"].as_array().unwrap().iter().any(|x| x["kind"] == "device.link_refused"));

    // Her own phone links, and Chipo can link the same phone again after a reinstall.
    it.req("POST", "/api/devices/invites", Some(json!({"user_id": tariro}))).await;
    assert!(phone_req(&app, "POST", "/api/device/link", Some(&tariro_s), json!({"serial": "AID-tariro"})).await.1["token"].is_string());
    it.req("POST", "/api/devices/invites", Some(json!({"user_id": chipo}))).await;
    assert_eq!(phone_req(&app, "POST", "/api/device/link", Some(&chipo_s), json!({"serial": "AID-chipo"})).await.1["device_id"], device.as_str());
}

#[tokio::test]
async fn two_step_sign_in_for_admins_finance_and_operators() {
    use crate::security::two_step;
    let (_, _, mut st) = setup().await;
    st.cfg.two_step = true;
    let (app, console) = (app_router(st.clone()), console_router(st.clone()));
    const A: &str = "admin@demo.co.zw";
    let body = |otp: &str| json!({"email": A, "password": PW, "otp": otp});

    // Employees sign in as before. A wrong password says nothing about two-step.
    let (mut chipo, _) = Client::login(&app, "chipo@demo.co.zw", PW).await;
    assert_eq!(chipo.req("GET", "/api/me", None).await.0, StatusCode::OK);
    let (s, r) = Client::new(&app).req("POST", "/api/auth/login", Some(json!({"email": A, "password": "wrong-password-1"}))).await;
    assert_eq!((s, r["two_step"].is_null()), (StatusCode::UNAUTHORIZED, true));

    // The phone app can't skip it. On the web: a QR code, and no session until the code is right.
    assert_eq!(phone_req(&app, "POST", "/api/mobile/login", None, json!({"email": A, "password": PW})).await.0, StatusCode::BAD_REQUEST);
    let mut c = Client::new(&app);
    let (_, r) = c.req("POST", "/api/auth/login", Some(body(""))).await;
    assert_eq!(r["two_step"], "setup");
    assert!(r["qr_svg"].as_str().unwrap().contains("<svg"));
    assert_eq!(c.req("GET", "/api/me", None).await.0, StatusCode::UNAUTHORIZED);
    let secret = r["secret"].as_str().unwrap().to_string();
    assert_eq!(c.req("POST", "/api/auth/login", Some(body(""))).await.1["secret"], secret.as_str(), "a reload shows the same QR code");
    assert_eq!(c.req("POST", "/api/auth/login", Some(body("000000"))).await.0, StatusCode::UNAUTHORIZED);
    let code = two_step::code_now(&secret);
    let (_, r) = c.req("POST", "/api/auth/login", Some(body(&code))).await;
    assert_eq!(r["ok"], true, "{r}");
    let recovery: Vec<String> = r["recovery_codes"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
    assert_eq!(recovery.len(), 8);
    assert_eq!(c.req("GET", "/api/me", None).await.0, StatusCode::OK);

    // From now on: the password alone isn't enough, a used code is refused, a recovery code works once.
    let mut d = Client::new(&app);
    let (_, r) = d.req("POST", "/api/auth/login", Some(body(""))).await;
    assert_eq!((r["two_step"].as_str(), r["secret"].is_null()), (Some("code"), true));
    assert_eq!(phone_req(&app, "POST", "/api/mobile/login", None, json!({"email": A, "password": PW})).await.1["two_step"], "code");
    assert_eq!(d.req("POST", "/api/auth/login", Some(body(&code))).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(d.req("POST", "/api/auth/login", Some(body(&recovery[0].to_lowercase()))).await.1["ok"], true);
    assert_eq!(Client::new(&app).req("POST", "/api/auth/login", Some(body(&recovery[0]))).await.0, StatusCode::UNAUTHORIZED);

    // Wrong codes lock like wrong passwords, also with the right password in between.
    let mut e = Client::new(&app);
    for _ in 0..5 { e.req("POST", "/api/auth/login", Some(body("000000"))).await; e.req("POST", "/api/auth/login", Some(body(""))).await; }
    assert_eq!(e.req("POST", "/api/auth/login", Some(body(&recovery[1]))).await.0, StatusCode::UNAUTHORIZED);

    // Nobody but another Company Admin (or maintenance) resets it; not even for yourself.
    let admin_id: String = crate::db::query_scalar("SELECT id FROM users WHERE email = ?").bind(A).fetch_one(&st.db).await.unwrap();
    let path = format!("/api/admin/users/{admin_id}/reset-two-step");
    assert_eq!(chipo.req("POST", &path, None).await.0, StatusCode::NOT_FOUND);
    assert_eq!(c.req("POST", &path, None).await.0, StatusCode::BAD_REQUEST);

    // The operator console asks too.
    crate::db::query("UPDATE platform_users SET password_hash = ?, status = 'active'").bind(crate::util::hash_password(PW).unwrap()).execute(&st.db).await.unwrap();
    let (_, r) = Client::new(&console).req("POST", "/api/console/auth/login", Some(json!({"email": "superadmin@vantora.local", "password": PW}))).await;
    assert_eq!(r["two_step"], "setup");
}

/// Guessing at someone's account must not lock them out on the browser they always use.
#[tokio::test]
async fn a_stranger_cannot_lock_the_owner_out() {
    let (app, _, _) = setup().await;
    let body = |pw: &str| Some(json!({"email": "chipo@demo.co.zw", "password": pw}));
    let (mut own, _) = Client::login(&app, "chipo@demo.co.zw", PW).await;
    let mut stranger = Client::new(&app);
    for _ in 0..5 { stranger.req("POST", "/api/auth/login", body("guess-number-1")).await; }
    assert_eq!(stranger.req("POST", "/api/auth/login", body(PW)).await.0, StatusCode::UNAUTHORIZED, "locked for strangers");
    assert_eq!(own.req("POST", "/api/auth/login", body(PW)).await.0, StatusCode::OK, "but not on the owner's browser");
    // The mark is only worth its own five tries, and only for that person.
    for _ in 0..5 { own.req("POST", "/api/auth/login", body("guess-number-1")).await; }
    assert_eq!(own.req("POST", "/api/auth/login", body(PW)).await.0, StatusCode::UNAUTHORIZED);
    let (mut other, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    assert_eq!(other.req("POST", "/api/auth/login", body(PW)).await.0, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn mobile_app_signs_in_once_with_a_code() {
    let (app, _, _st) = setup().await;
    let (mut c, _) = Client::login(&app, "chipo@demo.co.zw", PW).await;
    let (s, code) = c.req("POST", "/api/me/app-code", Some(json!({}))).await;
    assert_eq!(s, StatusCode::OK);
    assert!(code["qr_svg"].as_str().unwrap().contains("<svg"));
    let typed = code["code"].as_str().unwrap().to_lowercase(); // case and dash don't matter
    let (s, r) = phone_req(&app, "POST", "/api/mobile/signin", None, json!({"code": typed, "device_name": "Pixel"})).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    let token = r["token"].as_str().unwrap().to_string();
    assert!(token.starts_with("app_"));
    // The app's session works like the web one, with the same permissions.
    let me = app.clone().oneshot(Request::builder().uri("/api/me").header(header::AUTHORIZATION, format!("Bearer {token}")).body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(me.status(), StatusCode::OK);
    let fin = app.clone().oneshot(Request::builder().uri("/api/finance/dashboard").header(header::AUTHORIZATION, format!("Bearer {token}")).body(Body::empty()).unwrap()).await.unwrap();
    assert!(fin.status() == StatusCode::FORBIDDEN || fin.status() == StatusCode::NOT_FOUND);
    // A code works once.
    assert_eq!(phone_req(&app, "POST", "/api/mobile/signin", None, json!({"code": typed})).await.0, StatusCode::BAD_REQUEST);
    // Only the Company Admin creates codes for other people.
    let (_, me) = c.req("GET", "/api/me", None).await;
    let chipo = me["user"]["id"].as_str().unwrap().to_string();
    assert_eq!(c.req("POST", &format!("/api/admin/users/{chipo}/app-code"), Some(json!({}))).await.0, StatusCode::FORBIDDEN);
    let (mut a, _) = Client::login(&app, "admin@demo.co.zw", PW).await;
    let (s, r) = a.req("POST", &format!("/api/admin/users/{chipo}/app-code"), Some(json!({}))).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(phone_req(&app, "POST", "/api/mobile/signin", None, json!({"code": r["code"]})).await.0, StatusCode::OK);
}

#[tokio::test]
async fn lunch_today_only_marked_automatically_and_on_the_sheet() {
    let (app, _, st) = setup().await;
    // The kitchen manager keeps today's orders open for the test and puts two dishes on the menu.
    let (mut k, _) = Client::login(&app, "kitchen@demo.co.zw", PW).await;
    let (s, r) = k.req("PUT", "/api/kitchen/settings", Some(json!({"kitchen_name": "Canteen", "registration_cutoff": "23:59", "max_meals_per_day": 1}))).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    let (mut t, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    let (s0, o0) = t.req("GET", "/api/meals/orders", None).await;
    assert_eq!(s0, StatusCode::OK, "{o0}");
    let today = o0["today"].as_str().unwrap().to_string();
    let tomorrow = (chrono::NaiveDate::parse_from_str(&today, "%Y-%m-%d").unwrap() + chrono::Duration::days(1)).to_string();
    let (s, d1) = k.req("POST", "/api/kitchen/dishes", Some(json!({"date": today, "name": "Sadza and beef stew"}))).await;
    assert_eq!(s, StatusCode::OK, "{d1}");
    let stew = d1["id"].as_str().unwrap().to_string();
    assert_eq!(k.req("POST", "/api/kitchen/dishes", Some(json!({"date": today, "name": "Rice and chicken", "description": "With greens"}))).await.0, StatusCode::OK);

    // First visit: dietary needs not set yet; only known options are kept.
    let (_, o) = t.req("GET", "/api/meals/orders", None).await;
    assert_eq!(o["dietary_set"], false);
    assert_eq!(o["dishes"].as_array().unwrap().len(), 2);
    assert_eq!(t.req("PUT", "/api/meals/dietary", Some(json!({"items": ["Halal", "Made up"], "note": "No chilli"}))).await.0, StatusCode::OK);
    let (_, diet) = t.req("GET", "/api/meals/dietary", None).await;
    assert_eq!(diet["set"], true);
    assert_eq!(diet["items"], json!(["Halal"]));

    // Lunch for today only; one per person.
    assert_eq!(t.req("POST", "/api/meals/orders", Some(json!({"date": tomorrow, "for": "self"}))).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(t.req("POST", "/api/meals/orders", Some(json!({"for": "self", "dish_id": stew}))).await.0, StatusCode::OK);
    assert_eq!(t.req("POST", "/api/meals/orders", Some(json!({"for": "self"}))).await.0, StatusCode::BAD_REQUEST);
    // Colleagues in the same department only; guests allowed.
    let chipo = o["colleagues"].as_array().unwrap().iter().find(|p| p["name"] == "Chipo Marufu").expect("same department")["id"].as_str().unwrap().to_string();
    assert_eq!(t.req("POST", "/api/meals/orders", Some(json!({"for": "colleague", "user_id": chipo}))).await.0, StatusCode::OK);
    let (mut a, _) = Client::login(&app, "admin@demo.co.zw", PW).await;
    let (_, users) = a.req("GET", "/api/admin/users", None).await;
    let farai = users["items"].as_array().unwrap().iter().find(|u| u["email"] == "finance@demo.co.zw").unwrap()["id"].as_str().unwrap().to_string();
    assert_eq!(t.req("POST", "/api/meals/orders", Some(json!({"for": "colleague", "user_id": farai}))).await.0, StatusCode::BAD_REQUEST);
    // Only the kitchen orders on behalf of anyone.
    assert_eq!(t.req("POST", "/api/meals/orders", Some(json!({"for": "employee", "user_id": farai}))).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(t.req("POST", "/api/meals/orders", Some(json!({"for": "guest", "guest_name": "Mr Dube", "guest_company": "Client Ltd"}))).await.0, StatusCode::OK);

    // Marked automatically: on the employee side straight away.
    let (_, mine) = t.req("GET", "/api/meals/mine", None).await;
    assert!(mine["days"].as_array().unwrap().iter().any(|d| d == &json!(today)) || today[..7] != chrono::Utc::now().format("%Y-%m").to_string());
    // Chipo was told, sees it and cancels: the mark goes too.
    let (mut c, _) = Client::login(&app, "chipo@demo.co.zw", PW).await;
    let (_, n) = c.req("GET", "/api/notifications", None).await;
    assert!(n["items"].as_array().unwrap().iter().any(|x| x["kind"] == "meal.ordered"));
    let (_, co) = c.req("GET", "/api/meals/orders", None).await;
    let cid = co["orders"][0]["id"].as_str().unwrap().to_string();
    assert_eq!(c.req("DELETE", &format!("/api/meals/orders/{cid}"), None).await.0, StatusCode::OK);
    let marked: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM meal_entries WHERE user_id = ? AND meal_date = ?").bind(&chipo).bind(&today).fetch_one(&st.db).await.unwrap();
    assert_eq!(marked, 0);

    // Dishes: today and tomorrow only (no planning the whole week).
    let after = (chrono::NaiveDate::parse_from_str(&today, "%Y-%m-%d").unwrap() + chrono::Duration::days(2)).to_string();
    assert_eq!(k.req("POST", "/api/kitchen/dishes", Some(json!({"date": tomorrow, "name": "Beans and rice"}))).await.0, StatusCode::OK);
    assert_eq!(k.req("POST", "/api/kitchen/dishes", Some(json!({"date": after, "name": "Too early"}))).await.0, StatusCode::BAD_REQUEST);

    // The canteen orders for Farai (another department): a suggestion until Farai accepts it.
    let (s, r) = k.req("POST", "/api/meals/orders", Some(json!({"for": "employee", "user_id": farai}))).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r["suggested"], true);
    let fid = r["id"].as_str().unwrap().to_string();
    let lunches = "SELECT COUNT(*) FROM meal_orders WHERE for_user_id = ? AND order_date = ? AND status IN ('Ordered','Served')";
    let not_yet: i64 = crate::db::query_scalar(lunches).bind(&farai).bind(&today).fetch_one(&st.db).await.unwrap();
    assert_eq!(not_yet, 0);
    let (mut f, _) = Client::login(&app, "finance@demo.co.zw", PW).await;
    let (_, fnots) = f.req("GET", "/api/notifications", None).await;
    assert!(fnots["items"].as_array().unwrap().iter().any(|x| x["kind"] == "meal.suggested"));
    let (_, fo) = f.req("GET", "/api/meals/orders", None).await;
    assert!(fo["orders"].as_array().unwrap().iter().any(|o| o["id"] == json!(fid) && o["status"] == "Suggested"));
    // Only Farai answers; accepted, it is their lunch.
    assert_eq!(t.req("POST", &format!("/api/meals/orders/{fid}/reply"), Some(json!({"accept": true}))).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(f.req("POST", &format!("/api/meals/orders/{fid}/reply"), Some(json!({"accept": true}))).await.0, StatusCode::OK);
    assert_eq!(f.req("POST", &format!("/api/meals/orders/{fid}/reply"), Some(json!({"accept": false}))).await.0, StatusCode::BAD_REQUEST);
    let accepted: i64 = crate::db::query_scalar(lunches).bind(&farai).bind(&today).fetch_one(&st.db).await.unwrap();
    assert_eq!(accepted, 1);
    // Tomorrow's suggestion, rejected: the canteen is told; not two days ahead.
    assert_eq!(k.req("POST", "/api/meals/orders", Some(json!({"for": "employee", "user_id": farai, "date": after}))).await.0, StatusCode::BAD_REQUEST);
    let (s, r2) = k.req("POST", "/api/meals/orders", Some(json!({"for": "employee", "user_id": farai, "date": tomorrow}))).await;
    assert_eq!(s, StatusCode::OK, "{r2}");
    assert_eq!(f.req("POST", &format!("/api/meals/orders/{}/reply", r2["id"].as_str().unwrap()), Some(json!({"accept": false}))).await.0, StatusCode::OK);
    let (_, knots) = k.req("GET", "/api/notifications", None).await;
    assert!(knots["items"].as_array().unwrap().iter().any(|x| x["kind"] == "meal.declined"));
    let (_, tk) = k.req("GET", &format!("/api/kitchen/orders?date={tomorrow}"), None).await;
    assert!(tk["items"].as_array().unwrap().iter().all(|x| x["name"] != "Farai Moyo" || x["status"] != "Declined"));
    let (_, ko) = k.req("GET", &format!("/api/kitchen/orders?date={today}"), None).await;
    let items = ko["items"].as_array().unwrap();
    assert_eq!(items.len(), 3); // Tariro, Mr Dube, Farai
    let tr = items.iter().find(|x| x["name"] == "Tariro Ncube").unwrap();
    assert_eq!(tr["dish"], "Sadza and beef stew");
    assert!(tr["dietary"].as_str().unwrap().contains("Halal"));
    let (_, rq) = k.req("GET", "/api/kitchen/requests?days=7", None).await;
    assert_eq!(rq["days"].as_array().unwrap().last().unwrap()["requests"], 3);

    // A sheet for today (every weekday): employees with their number, the guest as "External".
    let (s, sh) = k.req("POST", "/api/kitchen/sheets", Some(json!({"start": today, "end": today, "weekdays": [0, 1, 2, 3, 4, 5, 6]}))).await;
    assert_eq!(s, StatusCode::OK, "{sh}");
    let (_, g) = k.req("GET", &format!("/api/kitchen/sheets/{}", sh["id"].as_str().unwrap()), None).await;
    let rows = g["rows"].as_array().unwrap();
    let guest = rows.iter().find(|r| r["name"] == "Mr Dube (Client Ltd)").unwrap();
    assert_eq!(guest["number"], "External");
    assert_eq!(guest["marks"], json!([true]));
    assert_eq!(rows.iter().find(|r| r["name"] == "Tariro Ncube").unwrap()["marks"], json!([true]));
    assert_eq!(rows.iter().find(|r| r["name"] == "Chipo Marufu").unwrap()["marks"], json!([false]));
    assert!(g["per_day"][0].as_i64().unwrap() >= 3); // ours plus the demo data's
    // Bad sheets are refused; an employee can't change sheets.
    assert_eq!(k.req("POST", "/api/kitchen/sheets", Some(json!({"start": today, "end": "2000-01-01"}))).await.0, StatusCode::BAD_REQUEST);
    assert_ne!(t.req("POST", "/api/kitchen/sheets", Some(json!({"start": today, "end": today}))).await.0, StatusCode::OK);
    // The workbook builds (one tab per sheet).
    let tenant: String = crate::db::query_scalar("SELECT tenant_id FROM users WHERE email = 'kitchen@demo.co.zw'").fetch_one(&st.db).await.unwrap();
    let bytes = crate::routes::kitchen::lunch::workbook(&st.db, &tenant).await.unwrap();
    assert!(bytes.len() > 1000 && bytes.starts_with(b"PK"));
    // Microsoft 365: validated; the secret is never sent back.
    assert_eq!(k.req("PUT", "/api/kitchen/m365", Some(json!({"directory_id": "nope", "client_id": "x"}))).await.0, StatusCode::BAD_REQUEST);
    let ok = json!({"directory_id": "11111111-2222-3333-4444-555555555555", "client_id": "66666666-7777-8888-9999-000000000000", "client_secret": "s3cret",
                    "target_kind": "sharepoint", "target": "https://demo.sharepoint.com/sites/Kitchen", "folder": "Lunch", "file_name": "Register", "enabled": false});
    assert_eq!(k.req("PUT", "/api/kitchen/m365", Some(ok)).await.0, StatusCode::OK);
    let (_, m) = k.req("GET", "/api/kitchen/m365", None).await;
    assert_eq!(m["has_secret"], true);
    assert!(m.get("client_secret").is_none());
    assert_eq!(m["file_name"], "Register.xlsx");
}

#[tokio::test]
async fn bulk_import_locations_without_inspections() {
    let (app, _, _st) = setup().await;
    let (mut c, _) = Client::login(&app, "compliance@demo.co.zw", PW).await;
    let rows = json!({"items": [
        {"name": "Mukuru Test Branch", "loc_type": "Branch", "province": "Harare", "lat": -17.8292, "lng": 31.0522, "address": "18 Sam Nujoma Street"},
        {"name": "Spar Test", "loc_type": "Booth", "province": "", "partner_name": "Spar", "lat": -17.78, "lng": 31.09},
        {"name": "Outside", "loc_type": "Booth", "province": "Harare", "partner_name": "X", "lat": 51.5, "lng": -0.12},
        {"name": "Bad type", "loc_type": "Kiosk", "province": "Harare", "lat": -17.8, "lng": 31.0}
    ]});
    let (s, r) = c.req("POST", "/api/compliance/locations/import", Some(rows.clone())).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r["added"], 2);
    assert_eq!(r["rejected"], 2);
    assert_eq!(r["problems"].as_array().unwrap().len(), 2);
    assert!(r["problems"].to_string().contains("outside Zimbabwe"), "{r}");
    // Running it again adds nothing new. (The province left empty came from the position.)
    let (_, found) = c.req("GET", "/api/compliance/locations?q=Spar%20Test", None).await;
    assert!(found["items"].as_array().unwrap().iter().any(|l| l["name"] == "Spar Test" && l["province"] == "Harare"), "{found}");
    let (_, again) = c.req("POST", "/api/compliance/locations/import", Some(rows)).await;
    assert_eq!(again["added"], 0);
    assert_eq!(again["skipped"], 2);
    // Imported: no inspection score, position from the address, not GPS-verified, partner set.
    let (_, list) = c.req("GET", "/api/compliance/locations?q=Test", None).await;
    let items = list["items"].as_array().unwrap();
    let b = items.iter().find(|l| l["name"] == "Mukuru Test Branch").unwrap();
    assert!(b["score"].is_null());
    assert_eq!(b["position_method"], "Address lookup");
    assert_eq!(b["gps_verified"], 0);
    assert_eq!(b["address"], "18 Sam Nujoma Street");
    let spar = items.iter().find(|l| l["name"] == "Spar Test").unwrap();
    assert_eq!(spar["partner_status"], "Third-Party Partner");
    // People without the "add location" right cannot import.
    let (mut e, _) = Client::login(&app, "chipo@demo.co.zw", PW).await;
    assert_ne!(e.req("POST", "/api/compliance/locations/import", Some(json!({"items": [{"name": "x"}]}))).await.0, StatusCode::OK);
}

#[tokio::test]
async fn petty_cash_goes_to_the_chosen_approver_then_finance_and_can_be_split_by_department() {
    let (app, _, st) = setup().await;
    let chipo: String = crate::db::query_scalar("SELECT id FROM users WHERE email = 'chipo@demo.co.zw'").fetch_one(&st.db).await.unwrap();
    let (mut tariro, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    // An approver is required, and it can't be yourself.
    let body = |a: &str| json!({"kind": "petty_cash", "title": "Client lunch", "amount": 40, "currency": "USD", "approver_id": a});
    assert_eq!(tariro.req("POST", "/api/requests", Some(body(""))).await.0, StatusCode::BAD_REQUEST);
    let (_, appr) = tariro.req("GET", "/api/requests/approvers", None).await;
    assert!(appr["items"].as_array().unwrap().iter().any(|a| a["id"] == chipo.as_str()));
    let (s, r) = tariro.req("POST", "/api/requests", Some(body(&chipo))).await;
    assert_eq!(s, StatusCode::OK);
    let id = r["id"].as_str().unwrap().to_string();
    // Finance can't decide before the approver.
    let (mut fin, _) = Client::login(&app, "finance@demo.co.zw", PW).await;
    assert_eq!(fin.req("POST", &format!("/api/finance/requests/{id}/decision"), Some(json!({"decision": "approve"}))).await.0, StatusCode::NOT_FOUND);
    // Someone else can't act as the approver.
    assert_eq!(fin.req("POST", &format!("/api/requests/{id}/approver-decision"), Some(json!({"decision": "approve"}))).await.0, StatusCode::NOT_FOUND);
    let (mut c, _) = Client::login(&app, "chipo@demo.co.zw", PW).await;
    let (_, q) = c.req("GET", "/api/requests/to-approve", None).await;
    assert!(q["items"].as_array().unwrap().iter().any(|x| x["id"] == id.as_str() && x["status"] == "Awaiting approver"));
    assert_eq!(c.req("GET", &format!("/api/requests/{id}"), None).await.0, StatusCode::OK);
    assert_eq!(c.req("POST", &format!("/api/requests/{id}/approver-decision"), Some(json!({"decision": "approve"}))).await.0, StatusCode::OK);
    assert_eq!(fin.req("POST", &format!("/api/finance/requests/{id}/decision"), Some(json!({"decision": "approve"}))).await.0, StatusCode::OK);
    let status: String = crate::db::query_scalar("SELECT status FROM requests WHERE id = ?").bind(&id).fetch_one(&st.db).await.unwrap();
    assert_eq!(status, "Approved");

    // Finance gives 600 to a department: split between people (must add up), or one custodian.
    let (_, deps) = fin.req("GET", "/api/finance/petty-cash/departments", None).await;
    let dep = deps["items"].as_array().unwrap().iter().find(|d| d["people"].as_array().unwrap().len() >= 2).unwrap().clone();
    let people: Vec<String> = dep["people"].as_array().unwrap().iter().map(|p| p["id"].as_str().unwrap().to_string()).collect();
    let did = dep["id"].as_str().unwrap();
    let bad = json!({"department_id": did, "purpose": "Field visits", "amount": 600, "mode": "split", "allocations": [{"user_id": people[0], "amount": 300}, {"user_id": people[1], "amount": 200}]});
    assert_eq!(fin.req("POST", "/api/finance/petty-cash/issue", Some(bad)).await.0, StatusCode::BAD_REQUEST);
    let good = json!({"department_id": did, "purpose": "Field visits", "amount": 600, "mode": "split", "allocations": [{"user_id": people[0], "amount": 300}, {"user_id": people[1], "amount": 300}]});
    let (s, r) = fin.req("POST", "/api/finance/petty-cash/issue", Some(good)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(r["references"].as_array().unwrap().len(), 2);
    let queued: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM payments p JOIN requests r ON r.id = p.source_id WHERE r.batch_ref = ?").bind(r["batch"].as_str().unwrap()).fetch_one(&st.db).await.unwrap();
    assert_eq!(queued, 2);
    let whole = json!({"department_id": did, "purpose": "Office float", "amount": 600, "mode": "department", "custodian_id": people[0]});
    let (s, r) = fin.req("POST", "/api/finance/petty-cash/issue", Some(whole)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(r["references"].as_array().unwrap().len(), 1);
    // Employees can't issue.
    assert_eq!(tariro.req("POST", "/api/finance/petty-cash/issue", Some(json!({"department_id": did, "purpose": "x", "amount": 1, "mode": "department", "custodian_id": people[0]}))).await.0, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn provincial_managers_remove_only_their_own_locations() {
    let (app, _, st) = setup().await;
    let nyasha: String = crate::db::query_scalar("SELECT id FROM users WHERE email = 'compliance@demo.co.zw'").fetch_one(&st.db).await.unwrap();
    let mine: String = crate::db::query_scalar("SELECT location_id FROM location_managers WHERE user_id = ? LIMIT 1").bind(&nyasha).fetch_one(&st.db).await.unwrap();
    let other: String = crate::db::query_scalar("SELECT id FROM locations WHERE id NOT IN (SELECT location_id FROM location_managers WHERE user_id = ?) LIMIT 1").bind(&nyasha).fetch_one(&st.db).await.unwrap();
    let (mut c, _) = Client::login(&app, "compliance@demo.co.zw", PW).await;
    // Someone else's location only: refused.
    assert_eq!(c.req("POST", "/api/compliance/locations/remove", Some(json!({"ids": [other]}))).await.0, StatusCode::BAD_REQUEST);
    let (s, r) = c.req("POST", "/api/compliance/locations/remove", Some(json!({"ids": [mine, other], "reason": "Closed"}))).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(r["removed"], 1);
    assert_eq!(r["refused"], 1);
    let (_, list) = c.req("GET", "/api/compliance/locations", None).await;
    assert!(!list["items"].as_array().unwrap().iter().any(|l| l["id"] == mine.as_str()));
    assert!(list["items"].as_array().unwrap().iter().any(|l| l["id"] == other.as_str()));
    assert_eq!(c.req("GET", &format!("/api/compliance/locations/{mine}"), None).await.0, StatusCode::NOT_FOUND);
    // An employee without location rights (and not a head of department) can't remove anything.
    let (mut t, _) = Client::login(&app, "chipo@demo.co.zw", PW).await;
    assert_eq!(t.req("POST", "/api/compliance/locations/remove", Some(json!({"ids": [other]}))).await.0, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn a_new_inspection_is_scored_and_updates_the_location() {
    let (app, _, st) = setup().await;
    let nyasha: String = crate::db::query_scalar("SELECT id FROM users WHERE email = 'compliance@demo.co.zw'").fetch_one(&st.db).await.unwrap();
    let mine: String = crate::db::query_scalar("SELECT location_id FROM location_managers WHERE user_id = ? LIMIT 1").bind(&nyasha).fetch_one(&st.db).await.unwrap();
    let (mut c, _) = Client::login(&app, "compliance@demo.co.zw", PW).await;
    let (_, tpl) = c.req("GET", "/api/compliance/template", None).await;
    let keys: Vec<String> = tpl["categories"].as_array().unwrap().iter().flat_map(|c| c["items"].as_array().unwrap().iter().map(|i| i["key"].as_str().unwrap().to_string())).collect();
    // Every item but one "Yes", one "No": the score is Yes / (Yes + No).
    let mut answers = serde_json::Map::new();
    for (i, k) in keys.iter().enumerate() { answers.insert(k.clone(), json!({"answer": if i == 0 { "No" } else { "Yes" }})); }
    let expect = ((keys.len() as f64 - 1.0) / keys.len() as f64 * 100.0).round() as i64;
    let (s, r) = c.req("POST", &format!("/api/compliance/locations/{mine}/inspections"), Some(json!({"answers": answers}))).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r["score"], expect);
    let (_, loc) = c.req("GET", &format!("/api/compliance/locations/{mine}"), None).await;
    assert_eq!(loc["location"]["score"], expect);
    assert_eq!(loc["inspections"][0]["score"], expect);
    // Incomplete checklist: refused.
    let (s, _) = c.req("POST", &format!("/api/compliance/locations/{mine}/inspections"), Some(json!({"answers": {}}))).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    // Someone without location rights can't inspect.
    let (mut t, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    assert_eq!(t.req("POST", &format!("/api/compliance/locations/{mine}/inspections"), Some(json!({"answers": answers}))).await.0, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn mobile_app_signs_in_with_password_and_signs_out() {
    let (app, _, _) = setup().await;
    // Wrong password: refused, same message as the web.
    let (s, _) = phone_req(&app, "POST", "/api/mobile/login", None, json!({"email": "tariro@demo.co.zw", "password": "nope"})).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    let (s, r) = phone_req(&app, "POST", "/api/mobile/login", None, json!({"email": "tariro@demo.co.zw", "password": PW, "device_name": "test phone"})).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    let token = r["token"].as_str().unwrap().to_string();
    assert!(token.starts_with("app_"));
    // The token works as a bearer session for the whole API.
    let (s, me) = phone_req(&app, "GET", "/api/me", Some(&token), Value::Null).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(me["user"]["email"], "tariro@demo.co.zw");
    // Signing out ends that session on the server.
    assert_eq!(phone_req(&app, "POST", "/api/mobile/logout", Some(&token), json!({})).await.0, StatusCode::OK);
    assert_eq!(phone_req(&app, "GET", "/api/me", Some(&token), Value::Null).await.0, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn people_add_categories_for_the_company_and_claim_with_them() {
    let (app, _, _) = setup().await;
    let (mut t, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    let (s, r) = t.req("POST", "/api/categories", Some(json!({"name": "  training  courses "}))).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r["name"], "Training courses");
    // Same name again (any case): the existing one is used.
    let (_, r2) = t.req("POST", "/api/categories", Some(json!({"name": "TRAINING COURSES"}))).await;
    assert_eq!(r2["added"], false);
    // Everyone in the company sees it; "Other" stays last.
    let (mut c, _) = Client::login(&app, "chipo@demo.co.zw", PW).await;
    let (_, o) = c.req("GET", "/api/options", None).await;
    let cats: Vec<String> = o["categories"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
    assert!(cats.contains(&"Training courses".to_string()));
    assert_eq!(cats.last().unwrap(), "Other");
    // A claim can use it; an unknown category is still refused.
    let ok = json!({"merchant": "Skills Ltd", "expense_date": "2026-01-10", "category": "Training courses", "amount": 20, "currency": "USD", "submit": false});
    assert_eq!(c.req("POST", "/api/expenses", Some(ok)).await.0, StatusCode::OK);
    let bad = json!({"merchant": "X", "expense_date": "2026-01-10", "category": "Made up", "amount": 20, "currency": "USD", "submit": false});
    assert_eq!(c.req("POST", "/api/expenses", Some(bad)).await.0, StatusCode::BAD_REQUEST);
}


#[tokio::test]
async fn offline_outbox_resend_does_not_duplicate() {
    let (app, _, st) = setup().await;
    let (mut c, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    let claim = json!({"merchant": "Offline Cafe", "expense_date": "2026-01-05", "category": "Meals", "amount": 12.5, "currency": "USD", "submit": false});
    let (s1, r1) = c.req_key("POST", "/api/expenses", claim.clone(), "outbox-abc-1").await;
    let (s2, r2) = c.req_key("POST", "/api/expenses", claim.clone(), "outbox-abc-1").await;
    assert_eq!(s1, StatusCode::OK);
    assert_eq!(s2, StatusCode::OK);
    assert_eq!(r1["reference"], r2["reference"], "the resend gets the first answer");
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM expenses WHERE merchant = 'Offline Cafe'").fetch_one(&st.db).await.unwrap();
    assert_eq!(n, 1);
    // A new key is a new change; the same key on another endpoint is refused.
    assert_eq!(c.req_key("POST", "/api/expenses", claim.clone(), "outbox-abc-2").await.0, StatusCode::OK);
    assert_eq!(c.req_key("POST", "/api/requests", json!({}), "outbox-abc-1").await.0, StatusCode::UNPROCESSABLE_ENTITY);
}

/// The app was closed in the middle of sending: the server never finished that change. A resend
/// soon after still waits ("in progress"); once the attempt is clearly abandoned it goes through.
#[tokio::test]
async fn change_cut_off_mid_way_can_be_sent_again() {
    let (app, _, st) = setup().await;
    let (mut c, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    let uid: String = crate::db::query_scalar("SELECT id FROM users WHERE email = 'tariro@demo.co.zw'").fetch_one(&st.db).await.unwrap();
    let claim = json!({"merchant": "Cut Off Cafe", "expense_date": "2026-01-05", "category": "Meals", "amount": 7, "currency": "USD", "submit": false});
    let started = |key: &'static str, at: String| {
        let db = st.db.clone(); let uid = uid.clone();
        async move {
            crate::db::query("INSERT INTO idempotency_keys (user_id, key, scope, status, created_at) VALUES (?,?, 'POST /api/expenses', 0, ?)")
                .bind(&uid).bind(key).bind(at).execute(&db).await.unwrap();
        }
    };
    started("cut-recent", crate::util::now()).await;
    assert_eq!(c.req_key("POST", "/api/expenses", claim.clone(), "cut-recent").await.0, StatusCode::CONFLICT);
    started("cut-old", crate::util::in_future(-chrono::Duration::minutes(5))).await;
    assert_eq!(c.req_key("POST", "/api/expenses", claim.clone(), "cut-old").await.0, StatusCode::OK);
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM expenses WHERE merchant = 'Cut Off Cafe'").fetch_one(&st.db).await.unwrap();
    assert_eq!(n, 1);
}

#[tokio::test]
async fn fuel_fill_up_records_odometer_and_receipt() {
    let (app, _, st) = setup().await;
    let (mut t, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    let (_, mine) = t.req("GET", "/api/my-vehicle", None).await;
    let v = mine["items"].as_array().unwrap().iter().find(|v| v["registration"] == "AEZ 4512").unwrap().clone();
    let id = v["id"].as_str().unwrap().to_string();
    let reading = v["mileage"].as_i64().unwrap_or(0) + 350;
    // A tiny PNG stands in for both photos.
    let png: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0];
    let multipart = |with_receipt: bool| {
        let b = "XyZboundary";
        let mut body = Vec::new();
        for (k, val) in [("reading", reading.to_string()), ("litres", "40".into()), ("amount", "62.50".into()), ("currency", "USD".into())] {
            body.extend(format!("--{b}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{val}\r\n").as_bytes());
        }
        let files: &[&str] = if with_receipt { &["odometer", "receipt"] } else { &["odometer"] };
        for name in files {
            body.extend(format!("--{b}\r\nContent-Disposition: form-data; name=\"{name}\"; filename=\"{name}.png\"\r\nContent-Type: image/png\r\n\r\n").as_bytes());
            body.extend(png);
            body.extend(b"\r\n");
        }
        body.extend(format!("--{b}--\r\n").as_bytes());
        Request::builder().method("POST").uri(format!("/api/my-vehicle/{id}/fuel"))
            .header(header::CONTENT_TYPE, format!("multipart/form-data; boundary={b}"))
            .header(header::COOKIE, t.cookie.clone().unwrap()).body(Body::from(body)).unwrap()
    };
    // The fuel receipt is required.
    let res = app.clone().oneshot(multipart(false)).await.unwrap();
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    let res = app.clone().oneshot(multipart(true)).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    // The odometer is updated, the fill-up is listed, and the receipt is in the driver's Receipts.
    let (_, fuel) = t.req("GET", &format!("/api/my-vehicle/{id}/fuel"), None).await;
    assert_eq!(fuel["items"][0]["reading"], json!(reading));
    assert_eq!(fuel["items"][0]["litres"], json!(40.0));
    let mileage: i64 = crate::db::query_scalar("SELECT mileage FROM vehicles WHERE id = ?").bind(&id).fetch_one(&st.db).await.unwrap();
    assert_eq!(mileage, reading);
    let (_, receipts) = t.req("GET", "/api/receipts", None).await;
    assert_eq!(receipts["items"].as_array().unwrap().len(), 1);
    // Uploaded from a browser (no app header): marked as web.
    assert_eq!(receipts["items"][0]["source"], "web");

    // A receipt on a submitted claim can't be deleted; a draft one can (the fill-up stays).
    let rid = receipts["items"][0]["id"].as_str().unwrap().to_string();
    crate::db::query("INSERT INTO expenses (id, tenant_id, user_id, reference, merchant, expense_date, category, amount, currency, status, receipt_id, created_at, updated_at)
                 SELECT 'exp-del-test', tenant_id, user_id, 'EXP-DEL', 'Fuel', '2026-11-26', 'Fuel', 6250, 'USD', 'Submitted', id, created_at, created_at FROM receipts WHERE id = ?")
        .bind(&rid).execute(&st.db).await.unwrap();
    let (s, _) = t.req("DELETE", &format!("/api/receipts/{rid}"), None).await;
    assert_eq!(s, StatusCode::CONFLICT);
    crate::db::query("UPDATE expenses SET status = 'Draft' WHERE id = 'exp-del-test'").execute(&st.db).await.unwrap();
    let (s, _) = t.req("DELETE", &format!("/api/receipts/{rid}"), None).await;
    assert_eq!(s, StatusCode::OK);
    let (_, receipts) = t.req("GET", "/api/receipts", None).await;
    assert_eq!(receipts["items"].as_array().unwrap().len(), 0);
    let (_, fuel) = t.req("GET", &format!("/api/my-vehicle/{id}/fuel"), None).await;
    assert!(fuel["items"].as_array().unwrap().iter().any(|f| f["reading"] == json!(reading)));
    // Someone else's receipt is never found.
    let (s, _) = t.req("DELETE", "/api/receipts/not-mine", None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn company_admins_dont_see_super_admin_changes() {
    let (app, _console, st) = setup().await;
    let (mut adm, _) = Client::login(&app, "admin@demo.co.zw", PW).await;
    let (_, me) = adm.req("GET", "/api/me", None).await;
    let tenant = me["user"]["tenant_id"].as_str().map(String::from)
        .unwrap_or(crate::db::query_scalar::<_, String>("SELECT tenant_id FROM users WHERE email = 'admin@demo.co.zw'").fetch_one(&st.db).await.unwrap());
    let uid: String = crate::db::query_scalar("SELECT id FROM users WHERE email = 'admin@demo.co.zw'").fetch_one(&st.db).await.unwrap();
    // A Super Admin change about this company and this admin, and a change the company made itself.
    crate::infra::audit::log(&st.db, Some(&tenant), "platform", Some("op-1"), Some("operator@vantora.local"), "tenant.admin_temporary_password_set", Some(&uid), None).await;
    crate::infra::audit::log(&st.db, Some(&tenant), "user", Some(&uid), Some("admin@demo.co.zw"), "group.updated", Some("admin@demo.co.zw"), None).await;

    let (s, log) = adm.req("GET", "/api/admin/audit", None).await;
    assert_eq!(s, StatusCode::OK);
    let text = log.to_string();
    assert!(text.contains("group.updated"), "the company's own changes are listed");
    assert!(!text.contains("tenant.admin_temporary_password_set") && !text.contains("operator@vantora.local"), "Super Admin changes are not");
    let (_, sum) = adm.req("GET", "/api/admin/summary", None).await;
    assert!(!sum.to_string().contains("operator@vantora.local"));
    let (_, user) = adm.req("GET", &format!("/api/admin/users/{uid}"), None).await;
    assert!(!user.to_string().contains("tenant.admin_temporary_password_set"));
    // The platform's own log still has it.
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM audit_log WHERE actor_type = 'platform' AND tenant_id = ?").bind(&tenant).fetch_one(&st.db).await.unwrap();
    assert!(n >= 1);
}

#[tokio::test]
async fn users_are_deleted_only_with_the_code_shown_on_screen() {
    let (app, _console, st) = setup().await;
    let (mut adm, _) = Client::login(&app, "admin@demo.co.zw", PW).await;
    let id = |e: &'static str| { let st = st.clone(); async move { crate::db::query_scalar::<_, String>("SELECT id FROM users WHERE email = ?").bind(e).fetch_one(&st.db).await.unwrap() } };
    let me = id("admin@demo.co.zw").await;
    let chipo = id("chipo@demo.co.zw").await;
    let it = id("it@demo.co.zw").await;

    // Not yourself.
    let (s, _) = adm.req("POST", "/api/admin/users/delete/start", Some(json!({"ids": [me]}))).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    // Two at once: a code comes back; a wrong code deletes nothing.
    let (s, start) = adm.req("POST", "/api/admin/users/delete/start", Some(json!({"ids": [chipo, it]}))).await;
    assert_eq!(s, StatusCode::OK, "{start}");
    assert_eq!(start["count"], 2);
    let code = start["code"].as_str().unwrap().to_string();
    assert_eq!(code.len(), 6);
    let token = start["token"].as_str().unwrap().to_string();
    let (s, _) = adm.req("POST", "/api/admin/users/delete", Some(json!({"token": token, "code": "WRONG1"}))).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM users WHERE id IN (?, ?) AND status <> 'deleted'").bind(&chipo).bind(&it).fetch_one(&st.db).await.unwrap();
    assert_eq!(n, 2);
    // The right code (any case) deletes both.
    let (s, done) = adm.req("POST", "/api/admin/users/delete", Some(json!({"token": token, "code": code.to_lowercase()}))).await;
    assert_eq!(s, StatusCode::OK, "{done}");
    assert_eq!(done["deleted"], 2);
    // Gone from the list, can't sign in, and the code can't be used twice.
    let (_, list) = adm.req("GET", "/api/admin/users", None).await;
    assert!(!list.to_string().contains("chipo@demo.co.zw"));
    let (_, st2) = Client::login(&app, "chipo@demo.co.zw", PW).await;
    assert_ne!(st2, StatusCode::OK);
    let (s, _) = adm.req("POST", "/api/admin/users/delete", Some(json!({"token": token, "code": code}))).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    // History stays readable: a deleted user with records is kept as "(deleted)", others are removed.
    let left: Vec<(String,)> = crate::db::query_as("SELECT name FROM users WHERE id IN (?, ?)").bind(&chipo).bind(&it).fetch_all(&st.db).await.unwrap();
    assert!(left.iter().all(|(n,)| n.ends_with("(deleted)")));
    // The last active Company Admin can't be deleted (the platform can only target admins).
    let admins: Vec<String> = crate::db::query_scalar("SELECT id FROM users WHERE role = 'company_admin' AND status = 'active' AND tenant_id = (SELECT tenant_id FROM users WHERE id = ?) AND id <> ?")
        .bind(&me).bind(&me).fetch_all(&st.db).await.unwrap();
    if !admins.is_empty() {
        let (s, _) = adm.req("POST", "/api/admin/users/delete/start", Some(json!({"ids": admins}))).await;
        assert_eq!(s, StatusCode::OK, "other admins can go while you stay");
    }
}

#[tokio::test]
async fn first_sign_in_asks_for_a_department_and_gives_its_groups() {
    let (app, _console, st) = setup().await;
    let (mut adm, _) = Client::login(&app, "admin@demo.co.zw", PW).await;
    let (_, depts) = adm.req("GET", "/api/admin/departments", None).await;
    let dept = depts["items"][0]["id"].as_str().unwrap().to_string();
    let (_, groups) = adm.req("GET", "/api/admin/groups", None).await;
    let group = groups["items"].as_array().unwrap().iter().find(|g| g["is_guest"] != json!(true) && g["is_guest"] != json!(1)).unwrap()["id"].as_str().unwrap().to_string();
    let (s, _) = adm.req("PUT", &format!("/api/admin/departments/{dept}/settings"), Some(json!({"self_select": true, "group_ids": [group]}))).await;
    assert_eq!(s, StatusCode::OK);
    // A new person without a department.
    crate::db::query("UPDATE users SET department_id = NULL WHERE email = 'chipo@demo.co.zw'").execute(&st.db).await.unwrap();
    crate::db::query("DELETE FROM group_members WHERE user_id = (SELECT id FROM users WHERE email = 'chipo@demo.co.zw')").execute(&st.db).await.unwrap();
    let (mut c, _) = Client::login(&app, "chipo@demo.co.zw", PW).await;
    let (_, me) = c.req("GET", "/api/me", None).await;
    assert_eq!(me["needs_department"], true);
    let (s, _) = c.req("POST", "/api/me/department", Some(json!({"department_id": "nope"}))).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, _) = c.req("POST", "/api/me/department", Some(json!({"department_id": dept}))).await;
    assert_eq!(s, StatusCode::OK);
    let (_, me) = c.req("GET", "/api/me", None).await;
    assert_eq!(me["needs_department"], false);
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM group_members WHERE group_id = ? AND user_id = (SELECT id FROM users WHERE email = 'chipo@demo.co.zw')").bind(&group).fetch_one(&st.db).await.unwrap();
    assert_eq!(n, 1, "the department's group was given");
    // The other details are asked for too, once.
    crate::db::query("UPDATE users SET employee_number = NULL, job_title = '' WHERE email = 'chipo@demo.co.zw'").execute(&st.db).await.unwrap();
    let (_, me) = c.req("GET", "/api/me", None).await;
    assert_eq!(me["needs_details"], json!(["employee_number", "job_title"]));
    assert_eq!(c.req("POST", "/api/me/details", Some(json!({"job_title": "Cashier"}))).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(c.req("POST", "/api/me/details", Some(json!({"job_title": "Cashier", "employee_number": "C-77"}))).await.0, StatusCode::OK);
    let (_, me) = c.req("GET", "/api/me", None).await;
    assert_eq!(me["needs_details"], json!([]));
    assert_eq!(c.req("POST", "/api/me/details", Some(json!({"job_title": "Boss", "employee_number": "C-78"}))).await.0, StatusCode::BAD_REQUEST);
    // Only once: afterwards only an admin can change it.
    let (s, _) = c.req("POST", "/api/me/department", Some(json!({"department_id": dept}))).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn company_wifi_is_recognised_and_runs_once_a_day() {
    let (app, _console, _st) = setup().await;
    let (mut adm, _) = Client::login(&app, "admin@demo.co.zw", PW).await;
    let (s, _) = adm.req("POST", "/api/admin/wifi", Some(json!({"ssid": "Vantora-HQ", "label": "Head office", "auto_lunch": true}))).await;
    assert_eq!(s, StatusCode::OK);
    let (_, list) = adm.req("GET", "/api/admin/wifi", None).await;
    assert_eq!(list["items"].as_array().unwrap().len(), 1);
    let (mut c, _) = Client::login(&app, "chipo@demo.co.zw", PW).await;
    let (s, r) = c.req("POST", "/api/wifi/here", Some(json!({"ssid": "Cafe Free WiFi"}))).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(r["company"], false);
    let (_, r) = c.req("POST", "/api/wifi/here", Some(json!({"ssid": "\"Vantora-HQ\""}))).await;
    assert_eq!(r["company"], true);
    assert_eq!(r["name"], "Head office");
    // Second time today: nothing runs again.
    let (_, r2) = c.req("POST", "/api/wifi/here", Some(json!({"ssid": "Vantora-HQ"}))).await;
    assert!(r2["done"].as_array().unwrap().is_empty());
    // Employees can't change the list.
    let (s, _) = c.req("POST", "/api/admin/wifi", Some(json!({"ssid": "X"}))).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn finance_decision_is_all_or_nothing_and_its_events_go_through_the_outbox() {
    let (app, _console, st) = setup().await;
    let (mut fin, _) = Client::login(&app, "finance@demo.co.zw", PW).await;
    let pending: (String, String) = crate::db::query_as("SELECT e.id, e.user_id FROM expenses e JOIN users u ON u.id = e.user_id WHERE e.status = 'Pending approval' AND u.email <> 'finance@demo.co.zw' AND e.exception_reason IS NULL LIMIT 1")
        .fetch_one(&st.db).await.unwrap();
    let (eid, owner) = pending;
    let before: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM event_outbox").fetch_one(&st.db).await.unwrap();
    let (s, r) = fin.req("POST", &format!("/api/finance/expenses/{eid}/decision"), Some(json!({"decision": "approve"}))).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    // Everything that belongs to the decision is there: notification, outbox events (and no
    // payment: the employee has already paid).
    let pay: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM payments WHERE source_id = ?").bind(&eid).fetch_one(&st.db).await.unwrap();
    assert_eq!(pay, 0);
    let note: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM notifications WHERE user_id = ? AND kind = 'expense.approved'").bind(&owner).fetch_one(&st.db).await.unwrap();
    assert_eq!(note, 1);
    let after: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM event_outbox").fetch_one(&st.db).await.unwrap();
    assert_eq!(after - before, 2, "live updates written with the change");
    // Deciding again is refused (the status guard), and nothing is doubled.
    let (s, _) = fin.req("POST", &format!("/api/finance/expenses/{eid}/decision"), Some(json!({"decision": "reject", "note": "x"}))).await;
    assert_ne!(s, StatusCode::OK);
    let note2: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM notifications WHERE user_id = ?").bind(&owner).fetch_one(&st.db).await.unwrap();
    assert!(note2 >= 1);
    // The dispatcher delivers what's due.
    let n = crate::infra::outbox::dispatch_due(&st).await.unwrap();
    assert!(n >= 2);
    let waiting: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM event_outbox WHERE status = 'pending'").fetch_one(&st.db).await.unwrap();
    assert_eq!(waiting, 0);
}

/// Garages: the Fleet Manager adds a garage and a person with a temporary password; the garage
/// records a service on a new plate (vehicle registered) and on a known plate (parts, next
/// service, ready for collection → the driver is notified); it sees only its own jobs.
/// Vehicle monitoring shows the schedule and the insights; Monitors can be added.
#[tokio::test]
async fn garage_partner_service_and_monitoring() {
    let (app, _, st) = setup().await;
    let (mut fleet, _) = Client::login(&app, "fleet@demo.co.zw", PW).await;
    let (s, g) = fleet.req("POST", "/api/fleet/garages", Some(json!({"name": "Sakubva Motors", "phone": "+263 77 000 1111", "address": "1 Main Rd"}))).await;
    assert_eq!(s, StatusCode::OK, "{g}");
    let gid = g["id"].as_str().unwrap().to_string();
    let (s, p) = fleet.req("POST", &format!("/api/fleet/garages/{gid}/people"), Some(json!({"name": "Farai Moyo", "email": "farai@sakubvamotors.co.zw", "temp_password": "Temp-Pass-2026!"}))).await;
    assert_eq!(s, StatusCode::OK, "{p}");

    // The garage person must change the password first.
    let (mut gar, s) = Client::login(&app, "farai@sakubvamotors.co.zw", "Temp-Pass-2026!").await;
    assert_eq!(s, StatusCode::OK);
    let (_, me) = gar.req("GET", "/api/me", None).await;
    assert_eq!(me["user"]["must_change_password"], json!(true), "{me}");
    crate::db::query("UPDATE users SET must_change_password = 0 WHERE email = 'farai@sakubvamotors.co.zw'").execute(&st.db).await.unwrap();
    let (mut gar, _) = Client::login(&app, "farai@sakubvamotors.co.zw", "Temp-Pass-2026!").await;

    // A new plate: not found, then registered with the service.
    let (_, look) = gar.req("GET", "/api/garage/lookup?plate=zz%209999", None).await;
    assert_eq!(look["found"], json!(false));
    let (s, r) = gar.req("POST", "/api/garage/services", Some(json!({"registration": "zz-9999", "make": "Honda", "model": "Fit", "vtype": "Car",
        "job_type": "Service", "mileage_at_service": 45000, "work_summary": "Oil and filter", "parts": [{"part": "Oil filter", "unit_cost": 8}], "labour": 20, "next_service_km": 50000}))).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r["created_vehicle"], json!(true));
    let (_, look) = gar.req("GET", "/api/garage/lookup?plate=ZZ9999", None).await;
    assert_eq!(look["vehicle"]["registration"], "ZZ 9999");
    assert_eq!(look["vehicle"]["next_service_km"], json!(50000));

    // A known plate with a driver: parts and ready for collection.
    let (s, r) = gar.req("POST", "/api/garage/services", Some(json!({"registration": "aez4512", "job_type": "Repair", "mileage_at_service": 999999,
        "work_summary": "Brake pads replaced", "parts": [{"part": "Front brake pads", "action": "Replaced", "quantity": 1, "unit_cost": 48}, {"part": "Wiper blades", "action": "Added"}],
        "labour": 30, "ready_for_collection": true}))).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert!(r["notified"].as_i64().unwrap() >= 1);
    let cats: Vec<String> = crate::db::query_scalar("SELECT category FROM garage_job_parts WHERE job_id = ? ORDER BY category").bind(r["id"].as_str().unwrap()).fetch_all(&st.db).await.unwrap();
    assert_eq!(cats, vec!["Brake pads", "Wiper blades"]);
    let (mut driver, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    let (_, notes) = driver.req("GET", "/api/notifications", None).await;
    assert!(notes["items"].as_array().unwrap().iter().any(|n| n["kind"] == "vehicle.ready" && n["title"].as_str().unwrap().contains("AEZ 4512")), "{notes}");
    // A lower odometer than an earlier service is refused.
    let (s, _) = gar.req("POST", "/api/garage/services", Some(json!({"registration": "AEZ 4512", "mileage_at_service": 10, "work_summary": "x", "labour": 5}))).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    // The garage only sees its own jobs; another garage's job is not found.
    let (_, jobs) = gar.req("GET", "/api/garage/jobs", None).await;
    assert_eq!(jobs["items"].as_array().unwrap().len(), 2);
    let other: String = crate::db::query_scalar("SELECT id FROM garage_jobs WHERE garage_id IS DISTINCT FROM ? LIMIT 1").bind(&gid).fetch_one(&st.db).await.unwrap();
    let (s, _) = gar.req("POST", &format!("/api/garage/jobs/{other}/ready"), Some(json!({"ready": true}))).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (_, vs) = gar.req("GET", "/api/fleet/vehicles", None).await;
    assert_eq!(vs["items"].as_array().unwrap().len(), 2);

    // Vehicle monitoring.
    let (s, sched) = fleet.req("GET", "/api/fleet/schedule", None).await;
    assert_eq!(s, StatusCode::OK);
    let hilux = sched["items"].as_array().unwrap().iter().find(|v| v["registration"] == "AEZ 4512").unwrap().clone();
    assert!(hilux["owner"].as_str().unwrap().contains("Tariro"));
    assert!(hilux["km_left"].is_i64());
    let vid = hilux["id"].as_str().unwrap();
    let (s, ins) = fleet.req("GET", &format!("/api/fleet/vehicles/{vid}/insights?from=2020-01-01"), None).await;
    assert_eq!(s, StatusCode::OK, "{ins}");
    assert!(ins["fuel"]["months"].as_array().unwrap().len() > 12);
    assert!(ins["fuel"]["totals"]["litres"].as_f64().unwrap() > 0.0);
    assert!(ins["value"]["now"].as_f64().unwrap() > 0.0);
    assert!(!ins["parts"].as_array().unwrap().is_empty());
    assert!(!ins["risks"].as_array().unwrap().is_empty());

    // The driver can't see it until added as a Monitor.
    let (s, _) = driver.req("GET", "/api/fleet/schedule", None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let tariro: String = crate::db::query_scalar("SELECT id FROM users WHERE email = 'tariro@demo.co.zw'").fetch_one(&st.db).await.unwrap();
    let (s, _) = fleet.req("POST", "/api/fleet/monitors", Some(json!({"user_ids": [tariro]}))).await;
    assert_eq!(s, StatusCode::OK);
    let (mut driver, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    let (s, _) = driver.req("GET", "/api/fleet/schedule", None).await;
    assert_eq!(s, StatusCode::OK);
    let (s, _) = driver.req("GET", "/api/fleet/garages", None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
}

/// Every page the apps load answers without a server error, for every kind of demo account
/// (each SQL statement behind them runs on Postgres with the demo data).
#[tokio::test]
async fn every_page_loads_for_every_demo_account() {
    let (app, _, st) = setup().await;
    let first = |sql: &'static str| { let db = st.db.clone(); async move { crate::db::query_scalar::<_, String>(sql).fetch_optional(&db).await.unwrap().unwrap_or_else(|| "none".into()) } };
    let ids = [
        ("department", first("SELECT id FROM departments ORDER BY name LIMIT 1").await),
        ("group", first("SELECT id FROM groups ORDER BY name LIMIT 1").await),
        ("user", first("SELECT id FROM users WHERE email = 'tariro@demo.co.zw'").await),
        ("location", first("SELECT id FROM locations ORDER BY name LIMIT 1").await),
        ("lost", first("SELECT id FROM device_lost_reports LIMIT 1").await),
        ("device", first("SELECT id FROM devices LIMIT 1").await),
        ("expense", first("SELECT id FROM expenses ORDER BY created_at LIMIT 1").await),
        ("issue", first("SELECT id FROM vehicle_issues LIMIT 1").await),
        ("vehicle", first("SELECT id FROM vehicles ORDER BY created_at LIMIT 1").await),
        ("sheet", first("SELECT id FROM kitchen_sheets LIMIT 1").await),
        ("ocr_doc", first("SELECT id FROM ocr_documents LIMIT 1").await),
        ("ocr_receipt", first("SELECT id FROM ocr_receipts LIMIT 1").await),
        ("receipt", first("SELECT id FROM receipts LIMIT 1").await),
        ("request", first("SELECT id FROM requests LIMIT 1").await),
        ("vehicle_file", first("SELECT id FROM vehicle_documents LIMIT 1").await),
    ];
    let id = |k: &str| ids.iter().find(|(n, _)| *n == k).unwrap().1.clone();
    let pages: Vec<String> = [
        "/api/admin/audit", "/api/admin/catalog", "/api/admin/departments", "/api/admin/groups", "/api/admin/module-access", "/api/admin/modules",
        "/api/admin/settings", "/api/admin/summary", "/api/admin/users", "/api/admin/wifi", "/api/compliance/inspections", "/api/compliance/locations",
        "/api/compliance/managers", "/api/compliance/template", "/api/config/maps", "/api/devices", "/api/devices/enrollment", "/api/devices/invites", "/api/devices/lost",
        "/api/devices/settings", "/api/expenses", "/api/expenses/summary", "/api/finance/by-department", "/api/finance/by-employee", "/api/finance/dashboard",
        "/api/finance/exceptions", "/api/finance/expenses", "/api/finance/garage-invoices", "/api/finance/payments", "/api/finance/petty-cash",
        "/api/finance/petty-cash/departments", "/api/finance/receipts", "/api/finance/reports/expenses.xlsx", "/api/finance/stats", "/api/fleet/drivers",
        "/api/fleet/fuel", "/api/fleet/garages", "/api/fleet/issues", "/api/fleet/mileage", "/api/fleet/monitors", "/api/fleet/schedule", "/api/fleet/vehicles",
        "/api/garage/catalog", "/api/garage/jobs", "/api/garage/lookup?plate=AB", "/api/garage/vehicles", "/api/home", "/api/it-assets", "/api/kitchen/daily",
        "/api/kitchen/dashboard", "/api/kitchen/dishes", "/api/kitchen/export.xlsx", "/api/kitchen/m365", "/api/kitchen/orders", "/api/kitchen/people",
        "/api/kitchen/requests", "/api/kitchen/settings", "/api/kitchen/sheets", "/api/kitchen/summary", "/api/kitchen/workbook.xlsx",
        "/api/me", "/api/me/department", "/api/me/profile", "/api/me/sessions", "/api/meals/dietary", "/api/meals/mine", "/api/meals/orders", "/api/my-assets",
        "/api/my-vehicle", "/api/my-vehicle/issues", "/api/notifications", "/api/notifications/activity", "/api/ocr/documents", "/api/ocr/export.xlsx",
        "/api/ocr/receipts", "/api/ocr/review/people", "/api/ocr/status", "/api/options", "/api/profile", "/api/receipts", "/api/requests",
        "/api/requests/approvers", "/api/requests/to-approve", "/api/search?q=de", "/api/stats/history",
    ].iter().map(|s| s.to_string()).chain([
        format!("/api/admin/departments/{}/settings", id("department")), format!("/api/admin/groups/{}", id("group")),
        format!("/api/admin/users/{}", id("user")), format!("/api/avatars/{}", id("user")), format!("/api/compliance/locations/{}", id("location")),
        format!("/api/devices/lost/{}", id("lost")), format!("/api/devices/{}", id("device")), format!("/api/expenses/{}", id("expense")),
        format!("/api/finance/departments/{}", id("department")), format!("/api/finance/departments/{}/chart", id("department")),
        format!("/api/finance/departments/{}/dashboard", id("department")), format!("/api/fleet/issues/{}", id("issue")),
        format!("/api/fleet/vehicles/{}", id("vehicle")), format!("/api/fleet/vehicles/{}/insights", id("vehicle")),
        format!("/api/garage/vehicles/{}", id("vehicle")), format!("/api/kitchen/sheets/{}", id("sheet")), format!("/api/my-vehicle/issues/{}", id("issue")),
        format!("/api/my-vehicle/{}", id("vehicle")), format!("/api/my-vehicle/{}/fuel", id("vehicle")), format!("/api/ocr/documents/{}", id("ocr_doc")),
        format!("/api/ocr/receipts/{}/history", id("ocr_receipt")), format!("/api/ocr/review/people/{}", id("user")),
        format!("/api/receipts/{}/file", id("receipt")), format!("/api/requests/{}", id("request")), format!("/api/vehicle-files/{}", id("vehicle_file")),
    ]).collect();
    let mut broken = vec![];
    for who in ["admin@demo.co.zw", "tariro@demo.co.zw", "finance@demo.co.zw", "fleet@demo.co.zw", "compliance@demo.co.zw", "kitchen@demo.co.zw", "garage@demo.co.zw", "it@demo.co.zw", "auditor@demo.co.zw"] {
        let (mut c, s) = Client::login(&app, who, PW).await;
        assert_eq!(s, StatusCode::OK, "{who} signs in");
        for p in &pages {
            let (s, r) = c.req("GET", p, None).await;
            if s.is_server_error() { broken.push(format!("{who} GET {p} → {s} {r}")); }
        }
    }
    assert!(broken.is_empty(), "server errors:\n{}", broken.join("\n"));
}

/// A new installation without demo data: the Super Admin creates the company and its first
/// Company Admin in the console, and that admin can then sign in to the company app.
#[tokio::test]
async fn new_installation_sets_up_its_company_from_the_console() {
    let (app, console, st) = setup_with(false).await;
    let mut op = Client::new(&console);
    let token = last_link(&st, "superadmin@vantora.local").await;
    assert_eq!(op.req("POST", "/api/console/auth/set-password", Some(json!({"token": token, "password": "Console2026pw"}))).await.0, StatusCode::OK);
    assert_eq!(op.req("POST", "/api/console/auth/login", Some(json!({"email": "superadmin@vantora.local", "password": "Console2026pw"}))).await.0, StatusCode::OK);

    // No company yet: both pages ask for the set-up instead of failing.
    let (s, v) = op.req("GET", "/api/console/company", None).await;
    assert_eq!((s, v["setup"].as_bool()), (StatusCode::OK, Some(true)));
    assert_eq!(op.req("GET", "/api/console/overview", None).await.1["setup"].as_bool(), Some(true));

    let company = |admin: &str| json!({"name": "Acme", "email_domain": "@Acme.co.zw", "currency": "USD", "admin_name": "Ann Moyo", "admin_email": admin});
    // The admin's email must be on the company's domain.
    assert_eq!(op.req("POST", "/api/console/company/setup", Some(company("ann@gmail.com"))).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(op.req("POST", "/api/console/company/setup", Some(company("ann@acme.co.zw"))).await.0, StatusCode::OK);
    // Only once.
    assert_eq!(op.req("POST", "/api/console/company/setup", Some(company("bob@acme.co.zw"))).await.0, StatusCode::BAD_REQUEST);

    let (s, v) = op.req("GET", "/api/console/company", None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!((v["name"].as_str(), v["email_domain"].as_str()), (Some("Acme"), Some("acme.co.zw")));
    assert_eq!(v["modules"].as_array().unwrap().len(), crate::perms::MODULES.len());
    assert_eq!(v["admins"].as_array().unwrap().len(), 1);

    // The admin sets a password from the emailed link and signs in to the company app.
    let token = last_link(&st, "ann@acme.co.zw").await;
    let mut anon = Client::new(&app);
    assert_eq!(anon.req("POST", "/api/auth/set-password", Some(json!({"token": token, "password": "AnnPassw0rd26"}))).await.0, StatusCode::OK);
    let (mut ann, s) = Client::login(&app, "ann@acme.co.zw", "AnnPassw0rd26").await;
    assert_eq!(s, StatusCode::OK);
    let (s, me) = ann.req("GET", "/api/me", None).await;
    assert_eq!(s, StatusCode::OK);
    assert!(nav_paths(&me).iter().any(|p| p.starts_with("/admin")), "the Company Admin gets the admin site");
}

/// Uploads one file to the person's Receipts (as the web page does) and returns its id.
async fn upload_receipt(app: &Router, c: &Client, name: &str, data: &[u8]) -> String {
    let b = "DupBoundary";
    let mut body = format!("--{b}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\nContent-Type: image/png\r\n\r\n").into_bytes();
    body.extend(data);
    body.extend(format!("\r\n--{b}--\r\n").as_bytes());
    let req = Request::builder().method("POST").uri("/api/receipts")
        .header(header::CONTENT_TYPE, format!("multipart/form-data; boundary={b}"))
        .header(header::COOKIE, c.cookie.clone().unwrap()).body(Body::from(body)).unwrap();
    let res = app.clone().oneshot(req).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let v: Value = serde_json::from_slice(&res.into_body().collect().await.unwrap().to_bytes()).unwrap();
    v["items"][0]["id"].as_str().unwrap().to_string()
}

/// A possible duplicate points Finance at the receipt it matches (side by side); the employee is
/// warned but never sees which receipt that is. Finance can clear a flag set by mistake.
#[tokio::test]
async fn duplicate_receipts_point_finance_at_the_match() {
    let (app, _, st) = setup().await;
    let (t, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    let png: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4];
    let first = upload_receipt(&app, &t, "a.png", png).await;
    let again = upload_receipt(&app, &t, "b.png", png).await;

    // The employee: a warning, no reference.
    let mut t = t;
    let (_, mine) = t.req("GET", "/api/receipts", None).await;
    let dup = mine["items"].as_array().unwrap().iter().find(|r| r["id"] == again.as_str()).unwrap().clone();
    assert!(dup["reasons"].as_array().unwrap().iter().any(|r| r == "Possible duplicate"));
    assert!(dup.get("duplicate_of").is_none(), "employees don't see which receipt it matches");
    assert!(t.req("GET", &format!("/api/finance/receipts/{again}/duplicate"), None).await.0.is_client_error());

    // Finance: the match, side by side.
    let (mut fin, _) = Client::login(&app, "finance@demo.co.zw", PW).await;
    let (_, all) = fin.req("GET", "/api/finance/receipts", None).await;
    let row = all["items"].as_array().unwrap().iter().find(|r| r["id"] == again.as_str()).unwrap().clone();
    assert_eq!(row["duplicate_of"], json!(first));
    let (s, cmp) = fin.req("GET", &format!("/api/finance/receipts/{again}/duplicate"), None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!((cmp["receipt"]["id"].as_str(), cmp["original"]["id"].as_str()), (Some(again.as_str()), Some(first.as_str())));

    // Not a duplicate after all: the flag goes, and stays gone.
    assert_eq!(fin.req("POST", &format!("/api/finance/receipts/{again}/not-duplicate"), Some(json!({"note": "Two separate purchases"}))).await.0, StatusCode::OK);
    let (status, of): (String, Option<String>) = crate::db::query_as("SELECT status, duplicate_of FROM receipts WHERE id = ?").bind(&again).fetch_one(&st.db).await.unwrap();
    assert_ne!(status, "Flagged");
    assert!(of.is_none());
    assert_eq!(fin.req("POST", &format!("/api/finance/receipts/{again}/not-duplicate"), Some(json!({}))).await.0, StatusCode::BAD_REQUEST);

    // A second photo of the same slip (different file, same shop, date and total) is caught once read.
    let other = upload_receipt(&app, &t, "c.png", &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 9, 9]).await;
    let (tenant, user): (String, String) = crate::db::query_as("SELECT tenant_id, user_id FROM receipts WHERE id = ?").bind(&first).fetch_one(&st.db).await.unwrap();
    for rid in [&first, &other] {
        let doc = uuid::Uuid::new_v4().to_string();
        crate::db::query("INSERT INTO ocr_documents (id, tenant_id, user_id, file_key, original_name, mime, size, sha256, status, created_at, source_receipt_id) VALUES (?,?,?,'k','x.png','image/png',1,'h','Done',?,?)")
            .bind(&doc).bind(&tenant).bind(&user).bind(crate::util::now()).bind(rid).execute(&st.db).await.unwrap();
        crate::db::query("INSERT INTO ocr_receipts (id, document_id, tenant_id, user_id, seq, shop_name, receipt_date, total, created_at, updated_at) VALUES (?,?,?,?,1,'Choppies ','2026-11-23',7890,?,?)")
            .bind(uuid::Uuid::new_v4().to_string()).bind(&doc).bind(&tenant).bind(&user).bind(crate::util::now()).bind(crate::util::now()).execute(&st.db).await.unwrap();
    }
    crate::routes::employee::hub::flag_if_duplicate(&st, &other).await;
    let (status, of): (String, Option<String>) = crate::db::query_as("SELECT status, duplicate_of FROM receipts WHERE id = ?").bind(&other).fetch_one(&st.db).await.unwrap();
    assert_eq!((status.as_str(), of.as_deref()), ("Flagged", Some(first.as_str())));
}

/// A claim flagged "Possible duplicate" points Finance at the earlier claim; Finance can clear it.
#[tokio::test]
async fn duplicate_claims_point_finance_at_the_earlier_claim() {
    let (app, _, _st) = setup().await;
    let (mut t, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    let claim = json!({"merchant": "Twice Cafe", "expense_date": "2026-01-07", "category": "Meals", "amount": 9, "currency": "USD", "submit": true});
    let (_, a) = t.req("POST", "/api/expenses", Some(claim.clone())).await;
    let (_, b) = t.req("POST", "/api/expenses", Some(claim.clone())).await;
    let (a, b) = (a["id"].as_str().unwrap().to_string(), b["id"].as_str().unwrap().to_string());
    let (_, second) = t.req("GET", &format!("/api/expenses/{b}"), None).await;
    assert_eq!(second["expense"]["exception_reason"], "Possible duplicate");
    assert!(t.req("GET", &format!("/api/finance/expenses/{b}/duplicate"), None).await.0.is_client_error());

    let (mut fin, _) = Client::login(&app, "finance@demo.co.zw", PW).await;
    let (s, cmp) = fin.req("GET", &format!("/api/finance/expenses/{b}/duplicate"), None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!((cmp["receipt"]["expense_id"].as_str(), cmp["original"]["expense_id"].as_str()), (Some(b.as_str()), Some(a.as_str())));
    assert_eq!(fin.req("POST", &format!("/api/finance/expenses/{b}/not-duplicate"), Some(json!({}))).await.0, StatusCode::OK);
    let (_, second) = fin.req("GET", &format!("/api/expenses/{b}"), None).await;
    assert!(second["expense"]["exception_reason"].is_null());
}

/// An outside garage's service record carries its amount, which waits on Finance → Payments:
/// Finance pays it with a reference, or disputes it and the garage sends it again.
#[tokio::test]
async fn garage_service_amount_goes_to_payments() {
    let (app, _, st) = setup().await;
    // Garage people sign in only on the garage page; staff only on the main page.
    let (st1, r1) = Client::new(&app).req("POST", "/api/auth/login", Some(json!({"email": "garage@demo.co.zw", "password": PW}))).await;
    assert_eq!(st1, StatusCode::UNAUTHORIZED, "{r1}");
    let (st2, _) = Client::new(&app).req("POST", "/api/auth/login", Some(json!({"email": "garage@demo.co.zw", "password": PW, "garage": true}))).await;
    assert_eq!(st2, StatusCode::OK);
    let (st3, r3) = Client::new(&app).req("POST", "/api/auth/login", Some(json!({"email": "admin@demo.co.zw", "password": PW, "garage": true}))).await;
    assert_eq!(st3, StatusCode::UNAUTHORIZED, "{r3}");
    let (mut gar, _) = Client::login(&app, "garage@demo.co.zw", PW).await;
    // No amount: refused.
    let (s, _) = gar.req("POST", "/api/garage/services", Some(json!({"registration": "AEZ 4512", "mileage_at_service": 999990, "work_summary": "Check"}))).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, r) = gar.req("POST", "/api/garage/services", Some(json!({"registration": "AEZ 4512", "job_type": "Repair", "mileage_at_service": 999990,
        "work_summary": "Alternator replaced", "parts": [{"part": "Alternator", "unit_cost": 120}], "labour": 40}))).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    let job = r["id"].as_str().unwrap().to_string();
    let (mut fin, _) = Client::login(&app, "finance@demo.co.zw", PW).await;
    let pay_of = |items: &Value| items["items"].as_array().unwrap().iter().find(|p| p["source_id"] == job.as_str()).cloned();
    let (_, p) = fin.req("GET", "/api/finance/payments?status=pending", None).await;
    let pay = pay_of(&p).expect("the garage's invoice waits on Payments");
    assert_eq!(pay["amount"], json!(160.0));
    let pid = pay["id"].as_str().unwrap().to_string();
    // Dispute: needs a reason; the payment comes off and the invoice goes back to the garage.
    assert_eq!(fin.req("POST", &format!("/api/finance/payments/{pid}/dispute"), Some(json!({}))).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(fin.req("POST", &format!("/api/finance/payments/{pid}/dispute"), Some(json!({"note": "Labour is 30"}))).await.0, StatusCode::OK);
    let inv: String = crate::db::query_scalar("SELECT invoice_status FROM garage_jobs WHERE id = ?").bind(&job).fetch_one(&st.db).await.unwrap();
    assert_eq!(inv, "Disputed");
    let (_, p) = fin.req("GET", "/api/finance/payments?status=pending", None).await;
    assert!(pay_of(&p).is_none());
    // Sent again: back on Payments, once; Finance pays it.
    assert_eq!(gar.req("POST", &format!("/api/garage/jobs/{job}/invoice"), Some(json!({}))).await.0, StatusCode::OK);
    let (_, p) = fin.req("GET", "/api/finance/payments?status=pending", None).await;
    let pid = pay_of(&p).expect("sent again").get("id").unwrap().as_str().unwrap().to_string();
    assert_eq!(fin.req("POST", &format!("/api/finance/payments/{pid}/pay"), Some(json!({"reference": "EFT-1"}))).await.0, StatusCode::OK);
    let inv: String = crate::db::query_scalar("SELECT invoice_status FROM garage_jobs WHERE id = ?").bind(&job).fetch_one(&st.db).await.unwrap();
    assert_eq!(inv, "Paid");
}

/// The Company Admin (Admin → Locations), heads of department and people given "Remove locations"
/// can take any location off the map.
#[tokio::test]
async fn admins_heads_and_people_given_the_right_remove_any_location() {
    let (app, _, st) = setup().await;
    let ids: Vec<String> = crate::db::query_scalar("SELECT id FROM locations WHERE removed_at IS NULL ORDER BY id LIMIT 3").fetch_all(&st.db).await.unwrap();
    let (mut admin, _) = Client::login(&app, "admin@demo.co.zw", PW).await;
    let (s, list) = admin.req("GET", "/api/admin/locations", None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(list["can_remove"], json!(true));
    assert!(list["items"].as_array().unwrap().iter().any(|l| l["id"] == ids[0].as_str()));
    let (s, r) = admin.req("POST", "/api/compliance/locations/remove", Some(json!({"ids": [ids[0]], "reason": "Closed"}))).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    let (_, list) = admin.req("GET", "/api/admin/locations", None).await;
    assert!(!list["items"].as_array().unwrap().iter().any(|l| l["id"] == ids[0].as_str()));
    // A head of department (Tariro heads Sales).
    let (mut head, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    assert_eq!(head.req("POST", "/api/compliance/locations/remove", Some(json!({"ids": [ids[1]]}))).await.0, StatusCode::OK);
    // Someone the Company Admin gave the right.
    let (mut chipo, _) = Client::login(&app, "chipo@demo.co.zw", PW).await;
    assert_eq!(chipo.req("GET", "/api/admin/locations", None).await.0, StatusCode::FORBIDDEN);
    assert_eq!(chipo.req("POST", "/api/compliance/locations/remove", Some(json!({"ids": [ids[2]]}))).await.0, StatusCode::FORBIDDEN);
    let cid: String = crate::db::query_scalar("SELECT id FROM users WHERE email = 'chipo@demo.co.zw'").fetch_one(&st.db).await.unwrap();
    let (s, r) = admin.req("PUT", &format!("/api/admin/users/{cid}/overrides"), Some(json!({"overrides": [{"feature": "ops.loc_remove", "action": "manage", "effect": "allow"}]}))).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    let (mut chipo, _) = Client::login(&app, "chipo@demo.co.zw", PW).await;
    assert_eq!(chipo.req("POST", "/api/compliance/locations/remove", Some(json!({"ids": [ids[2]]}))).await.0, StatusCode::OK);
}

/// Importing locations: Excel is converted into rows (titles above the header are skipped), the
/// template reads back empty, and people who can't add locations can't use either.
#[tokio::test]
async fn excel_files_of_locations_are_converted_into_rows() {
    async fn read(app: &Router, c: &Client, name: &str, data: &[u8]) -> (StatusCode, Value) {
        let b = "XlBoundary";
        let mut body = format!("--{b}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\nContent-Type: application/octet-stream\r\n\r\n").into_bytes();
        body.extend(data);
        body.extend(format!("\r\n--{b}--\r\n").as_bytes());
        let req = Request::builder().method("POST").uri("/api/compliance/locations/read-file")
            .header(header::CONTENT_TYPE, format!("multipart/form-data; boundary={b}"))
            .header(header::COOKIE, c.cookie.clone().unwrap()).body(Body::from(body)).unwrap();
        let res = app.clone().oneshot(req).await.unwrap();
        let s = res.status();
        (s, serde_json::from_slice(&res.into_body().collect().await.unwrap().to_bytes()).unwrap_or(Value::Null))
    }
    let (app, _, _) = setup().await;
    let (c, _) = Client::login(&app, "compliance@demo.co.zw", PW).await;

    let mut wb = rust_xlsxwriter::Workbook::new();
    let ws = wb.add_worksheet();
    ws.write(0, 0, "Our booths, December").unwrap();
    for (i, h) in ["Location name", "Type", "Province", "Latitude", "Longitude"].iter().enumerate() { ws.write(2, i as u16, *h).unwrap(); }
    for (i, v) in ["Test Booth", "Booth", "Harare"].iter().enumerate() { ws.write(3, i as u16, *v).unwrap(); }
    ws.write(3, 3, -17.81).unwrap();
    ws.write(3, 4, 31.05).unwrap();
    let file = wb.save_to_buffer().unwrap();
    let (s, r) = read(&app, &c, "booths.xlsx", &file).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r["rows"], json!([{"Location name": "Test Booth", "Type": "Booth", "Province": "Harare", "Latitude": -17.81, "Longitude": 31.05}]));

    // The template, sent back unfilled: its columns and no rows.
    let req = Request::builder().uri("/api/compliance/locations/template.xlsx").header(header::COOKIE, c.cookie.clone().unwrap()).body(Body::empty()).unwrap();
    let res = app.clone().oneshot(req).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let tpl = res.into_body().collect().await.unwrap().to_bytes();
    let (s, r) = read(&app, &c, "template.xlsx", &tpl).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r["headers"][0], "name");
    assert_eq!(r["rows"], json!([]));

    assert_eq!(read(&app, &c, "notes.xlsx", b"not a spreadsheet").await.0, StatusCode::BAD_REQUEST);
    let (t, _) = Client::login(&app, "chipo@demo.co.zw", PW).await;
    assert_eq!(read(&app, &t, "booths.xlsx", &file).await.0, StatusCode::FORBIDDEN);
}

/// Once Finance approves a receipt it is final: the employee and Finance can no longer change it,
/// and the automatic approval of its claim carries that Finance person's name.
#[tokio::test]
async fn approved_receipts_are_final() {
    let (app, _, st) = setup().await;
    let (mut t, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    let (mut f, _) = Client::login(&app, "finance@demo.co.zw", PW).await;
    let (owner, tenant): (String, String) = crate::db::query_as("SELECT id, tenant_id FROM users WHERE email = 'tariro@demo.co.zw'").fetch_one(&st.db).await.unwrap();
    let now = crate::util::now();
    crate::db::query("INSERT INTO receipts (id, tenant_id, user_id, file_key, original_name, mime, size, sha256, status, created_at) VALUES ('rc1', ?, ?, 'k', 'slip.jpg', 'image/jpeg', 1, 'h1', 'Linked', ?)")
        .bind(&tenant).bind(&owner).bind(&now).execute(&st.db).await.unwrap();
    crate::db::query("INSERT INTO ocr_documents (id, tenant_id, user_id, file_key, original_name, mime, size, sha256, status, receipt_count, source_receipt_id, created_at) VALUES ('dc1', ?, ?, 'k', 'slip.jpg', 'image/jpeg', 1, 'h1', 'Done', 1, 'rc1', ?)")
        .bind(&tenant).bind(&owner).bind(&now).execute(&st.db).await.unwrap();
    crate::db::query("INSERT INTO ocr_receipts (id, document_id, tenant_id, user_id, seq, shop_name, receipt_date, currency, total, status, created_at, updated_at) VALUES ('or1', 'dc1', ?, ?, 1, 'Lock Shop', '2026-11-20', 'USD', 900, 'Extracted', ?, ?)")
        .bind(&tenant).bind(&owner).bind(&now).bind(&now).execute(&st.db).await.unwrap();
    crate::db::query("INSERT INTO expenses (id, tenant_id, user_id, reference, merchant, expense_date, category, amount, currency, status, processing, receipt_id, created_at, updated_at) VALUES ('ex1', ?, ?, 'EXP-LOCK', 'Lock Shop', '2026-11-20', 'Meals', 900, 'USD', 'Auto-approved', 'Auto', 'rc1', ?, ?)")
        .bind(&tenant).bind(&owner).bind(&now).bind(&now).execute(&st.db).await.unwrap();

    let mine = |v: &Value| v["items"].as_array().unwrap().iter().find(|r| r["id"] == "rc1").unwrap().clone();
    let r = mine(&t.req("GET", "/api/receipts", None).await.1);
    assert_eq!((r["approved"].as_bool(), r["approved_by"].is_null()), (Some(true), true), "automatic: nobody is named: {r}");

    assert_eq!(f.req("POST", &format!("/api/ocr/review/people/{owner}/start"), Some(json!({}))).await.0, StatusCode::OK);
    let (s, d) = f.req("POST", "/api/ocr/review/receipts/or1", Some(json!({"action": "approve"}))).await;
    assert_eq!(s, StatusCode::OK, "{d}");
    let who: String = crate::db::query_scalar("SELECT name FROM users WHERE email = 'finance@demo.co.zw'").fetch_one(&st.db).await.unwrap();
    let r = mine(&t.req("GET", "/api/receipts", None).await.1);
    assert_eq!(r["approved_by"], who.as_str(), "{r}");
    let claim: Option<String> = crate::db::query_scalar("SELECT u.name FROM expenses e JOIN users u ON u.id = e.decided_by WHERE e.id = 'ex1'").fetch_optional(&st.db).await.unwrap();
    assert_eq!(claim.as_deref(), Some(who.as_str()));

    // Nobody can change, reopen, reject or delete it now.
    for action in ["reopen", "save", "reject", "approve"] {
        let (s, e) = f.req("POST", "/api/ocr/review/receipts/or1", Some(json!({"action": action, "edited": true, "total": 1.0, "note": "x"}))).await;
        assert_eq!(s, StatusCode::CONFLICT, "{action}: {e}");
    }
    let edit = json!({"merchant": "Other", "expense_date": "2026-11-20", "category": "Meals", "amount": 1.0, "currency": "USD"});
    assert_ne!(t.req("POST", "/api/receipts/rc1/review", Some(edit)).await.0, StatusCode::OK);
    assert_ne!(t.req("DELETE", "/api/receipts/rc1", None).await.0, StatusCode::OK);
    let total: i64 = crate::db::query_scalar("SELECT total FROM ocr_receipts WHERE id = 'or1'").fetch_one(&st.db).await.unwrap();
    assert_eq!(total, 900);
}

/// A person adds a receipt for a colleague: it is the colleague's, says who added it, both can see
/// it, and whoever added it can't be the one to approve it. Values changed away from what the
/// receipt says stay visible.
#[tokio::test]
async fn receipts_for_a_colleague_and_changed_values() {
    let (app, _, st) = setup().await;
    let (mut t, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    let (mut f, _) = Client::login(&app, "finance@demo.co.zw", PW).await;
    let user = |e: &'static str| { let db = st.db.clone(); async move { crate::db::query_as::<_, (String, String)>("SELECT id, tenant_id FROM users WHERE email = ?").bind(e).fetch_one(&db).await.unwrap() } };
    let ((owner, tenant), (adder, _)) = (user("tariro@demo.co.zw").await, user("finance@demo.co.zw").await);
    let (_, people) = f.req("GET", "/api/receipts/colleagues", None).await;
    assert!(people["items"].as_array().unwrap().iter().any(|p| p["id"] == owner.as_str()), "{people}");

    let now = crate::util::now();
    crate::db::query("INSERT INTO receipts (id, tenant_id, user_id, uploaded_by, file_key, original_name, mime, size, sha256, status, created_at) VALUES ('rc2', ?, ?, ?, 'k', 'slip.jpg', 'image/jpeg', 1, 'h2', 'Needs your review', ?)")
        .bind(&tenant).bind(&owner).bind(&adder).bind(&now).execute(&st.db).await.unwrap();
    crate::db::query("INSERT INTO ocr_documents (id, tenant_id, user_id, file_key, original_name, mime, size, sha256, status, receipt_count, source_receipt_id, created_at) VALUES ('dc2', ?, ?, 'k', 'slip.jpg', 'image/jpeg', 1, 'h2', 'Done', 1, 'rc2', ?)")
        .bind(&tenant).bind(&owner).bind(&now).execute(&st.db).await.unwrap();
    crate::db::query("INSERT INTO ocr_receipts (id, document_id, tenant_id, user_id, seq, shop_name, receipt_date, currency, total, raw_text, status, created_at, updated_at) VALUES ('or2', 'dc2', ?, ?, 1, 'Corner Shop', '2026-11-20', 'USD', 4321, 'CORNER SHOP TOTAL USD 43.21', 'Extracted', ?, ?)")
        .bind(&tenant).bind(&owner).bind(&now).bind(&now).execute(&st.db).await.unwrap();

    // The person who added it completes it, with another total than the receipt shows.
    let body = json!({"merchant": "Corner Shop", "expense_date": "2026-11-20", "category": "Meals", "amount": 49.69, "currency": "USD", "submit": true});
    let (s, r) = f.req("POST", "/api/receipts/rc2/review", Some(body)).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    let claim = r["expense_id"].as_str().unwrap().to_string();
    let belongs: String = crate::db::query_scalar("SELECT user_id FROM expenses WHERE id = ?").bind(&claim).fetch_one(&st.db).await.unwrap();
    assert_eq!(belongs, owner, "the claim is the colleague's");
    for c in [&mut t, &mut f] {
        let (_, l) = c.req("GET", "/api/receipts", None).await;
        let r = l["items"].as_array().unwrap().iter().find(|r| r["id"] == "rc2").unwrap().clone();
        assert!(r["uploaded_by_name"].is_string(), "{r}");
        assert_eq!(r["check_values"], true, "{r}");
        assert_eq!((r["changes"][0]["read"].as_str(), r["changes"][0]["saved"].as_str(), r["changes"][0]["on_receipt"].as_bool()), (Some("43.21"), Some("49.69"), Some(false)), "{r}");
    }
    assert_eq!(f.req("POST", &format!("/api/finance/expenses/{claim}/confirm"), None).await.0, StatusCode::BAD_REQUEST);
    // Nobody else sees it in their own receipts.
    let (mut other, _) = Client::login(&app, "chipo@demo.co.zw", PW).await;
    let (_, l) = other.req("GET", "/api/receipts", None).await;
    assert!(!l.to_string().contains("rc2"));
}

/// A withdrawn or rejected claim isn't stuck: correcting its receipt reopens it as a draft (the
/// old decision cleared, the history kept) and it can be sent again.
#[tokio::test]
async fn withdrawn_or_rejected_claims_can_be_corrected_and_sent_again() {
    let (app, _, st) = setup().await;
    let (mut t, _) = Client::login(&app, "tariro@demo.co.zw", PW).await;
    let (owner, tenant): (String, String) = crate::db::query_as("SELECT id, tenant_id FROM users WHERE email = 'tariro@demo.co.zw'").fetch_one(&st.db).await.unwrap();
    let now = crate::util::now();
    for (n, status) in [("3", "Pending approval"), ("4", "Rejected")] {
        crate::db::query(&format!("INSERT INTO receipts (id, tenant_id, user_id, file_key, original_name, mime, size, sha256, status, created_at) VALUES ('rc{n}', ?, ?, 'k', 'slip.jpg', 'image/jpeg', 1, 'h{n}', 'Linked', ?)"))
            .bind(&tenant).bind(&owner).bind(&now).execute(&st.db).await.unwrap();
        crate::db::query(&format!("INSERT INTO expenses (id, tenant_id, user_id, reference, merchant, expense_date, category, amount, currency, status, processing, decision_note, receipt_id, created_at, updated_at) VALUES ('ex{n}', ?, ?, 'EXP-R{n}', 'Fix Shop', '2026-11-20', 'Meals', 900, 'USD', ?, 'Manual', 'Wrong total', 'rc{n}', ?, ?)"))
            .bind(&tenant).bind(&owner).bind(status).bind(&now).bind(&now).execute(&st.db).await.unwrap();
    }
    let edit = json!({"merchant": "Fix Shop", "expense_date": "2026-11-20", "category": "Meals", "amount": 12.5, "currency": "USD"});
    // Waiting for Finance: withdraw first.
    assert_ne!(t.req("POST", "/api/receipts/rc3/review", Some(edit.clone())).await.0, StatusCode::OK);
    assert_eq!(t.req("POST", "/api/expenses/ex3/withdraw", Some(json!({}))).await.0, StatusCode::OK);
    for n in ["3", "4"] {
        let (s, r) = t.req("POST", &format!("/api/receipts/rc{n}/review"), Some(edit.clone())).await;
        assert_eq!(s, StatusCode::OK, "{r}");
        let (status, amount, note): (String, i64, Option<String>) = crate::db::query_as("SELECT status, amount, decision_note FROM expenses WHERE id = ?").bind(format!("ex{n}")).fetch_one(&st.db).await.unwrap();
        assert_eq!((status.as_str(), amount, note), ("Draft", 1250, None));
        let events: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM entity_events WHERE entity_id = ? AND event = 'Reopened to correct'").bind(format!("ex{n}")).fetch_one(&st.db).await.unwrap();
        assert_eq!(events, 1);
    }
    let (s, r) = t.req("POST", "/api/receipts/rc4/review", Some(json!({"merchant": "Fix Shop", "expense_date": "2026-11-20", "category": "Meals", "amount": 12.5, "currency": "USD", "submit": true}))).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    let status: String = crate::db::query_scalar("SELECT status FROM expenses WHERE id = 'ex4'").fetch_one(&st.db).await.unwrap();
    assert_ne!(status, "Draft", "sent again");
}

/// The console's local inbox doesn't show company invitations or password links to anyone who
/// isn't signed in (that would let anyone on the PC take over an account) — only the first Super
/// Admin link, while that account has no password yet.
#[tokio::test]
async fn local_inbox_needs_a_sign_in_for_company_emails() {
    let (app, console, st) = setup().await;
    let (mut admin, _) = Client::login(&app, "admin@demo.co.zw", PW).await;
    let dept: String = crate::db::query_scalar("SELECT id FROM departments ORDER BY name LIMIT 1").fetch_one(&st.db).await.unwrap();
    let (s, e) = admin.req("POST", "/api/admin/users", Some(json!({"name": "Inbox Test", "email": "inbox.test@demo.co.zw", "employee_number": "EMP-7001", "job_title": "Clerk", "department_id": dept, "group_ids": []}))).await;
    assert_eq!(s, StatusCode::OK, "{e}");
    let to = |v: &Value| v["items"].as_array().unwrap().iter().map(|i| i["to_addr"].as_str().unwrap().to_string()).collect::<Vec<_>>();

    let mut anon = Client::new(&console);
    let (s, r) = anon.req("GET", "/api/dev/mailbox", None).await;
    assert_eq!(s, StatusCode::OK);
    assert!(!to(&r).is_empty() && to(&r).iter().all(|t| t == "superadmin@vantora.local"), "{r}");

    let mut op = Client::new(&console);
    let token = last_link(&st, "superadmin@vantora.local").await;
    assert_eq!(op.req("POST", "/api/console/auth/set-password", Some(json!({"token": token, "password": "Console2026pw"}))).await.0, StatusCode::OK);
    assert_eq!(op.req("POST", "/api/console/auth/login", Some(json!({"email": "superadmin@vantora.local", "password": "Console2026pw"}))).await.0, StatusCode::OK);
    assert!(to(&anon.req("GET", "/api/dev/mailbox", None).await.1).is_empty(), "nothing once the Super Admin has a password");
    assert!(to(&op.req("GET", "/api/dev/mailbox", None).await.1).contains(&"inbox.test@demo.co.zw".to_string()));
}

/// Signing in never reveals whether an email has an account: an unknown email, a wrong password
/// and a locked account all get the same answer.
#[tokio::test]
async fn sign_in_answers_never_reveal_accounts() {
    let (app, _, _) = setup().await;
    let mut c = Client::new(&app);
    let msg = |v: &Value| v["message"].as_str().unwrap_or_default().to_string();
    let (_, unknown) = c.req("POST", "/api/auth/login", Some(json!({"email": "nobody@demo.co.zw", "password": "Wrong123!"}))).await;
    let (_, wrong) = c.req("POST", "/api/auth/login", Some(json!({"email": "chipo@demo.co.zw", "password": "Wrong123!"}))).await;
    for _ in 0..6 { c.req("POST", "/api/auth/login", Some(json!({"email": "chipo@demo.co.zw", "password": "Wrong123!"}))).await; }
    let (s, locked) = c.req("POST", "/api/auth/login", Some(json!({"email": "chipo@demo.co.zw", "password": PW}))).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED, "locked even with the right password");
    assert_eq!(msg(&unknown), msg(&wrong));
    assert_eq!(msg(&unknown), msg(&locked));
}
