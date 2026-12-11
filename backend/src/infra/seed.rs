//! First-run bootstrap (Super Admin) and optional demo data for local use.

use chrono::{Datelike, Duration, Utc};
use serde_json::{Map, Value, json};
use sqlx::PgPool;

use crate::{
    auth::{self, Realm},
    routes::operations::TEMPLATE,
    state::AppState,
    util::*,
};

type G = (&'static str, &'static str, &'static [(&'static str, &'static [&'static str])], &'static [&'static str], bool);

const ALL_EMP: &[(&str, &[&str])] = &[
    ("emp.expenses", &["view", "create", "submit"]),
    ("emp.receipts", &["view", "create"]),
    ("emp.ocr", &["view", "create"]),
    ("emp.requests", &["view", "create", "submit"]),
    ("emp.petty_cash", &["view", "create", "submit"]),
    ("emp.meals", &["view", "create"]),
    ("emp.assets", &["view"]),
];

pub static DEFAULT_GROUPS: &[G] = &[
    ("General Employees", "Everyday employee features: expenses, receipts, requests, petty cash, meals and assigned devices.", ALL_EMP, &["employee"], false),
    ("Finance Team", "Finance portal: exceptions, approvals, payments, reports and Finance Stats.", &[
        ("fin.dashboard", &["view"]), ("fin.exceptions", &["view", "approve"]), ("fin.expenses", &["view", "approve"]),
        ("fin.receipts", &["view", "verify"]), ("fin.payments", &["view", "manage"]), ("fin.petty_cash", &["view", "approve"]),
        ("fin.garage_invoices", &["view", "approve"]), ("fin.reports", &["view"]), ("fin.stats", &["view"]), ("fin.ocr", &["view", "approve"]), ("fin.budgets", &["view", "manage"]), ("emp.ocr", &["view", "create"]),
    ], &["finance", "employee"], false),
    ("Fleet Managers", "Fleet vehicles and service records.", &[("ops.fleet", &["view", "create", "edit"])], &["employee"], false),
    ("Compliance Officers", "Provincial Managers: Booths and Branches, location capture and checklists.", &[("ops.compliance", &["view", "create", "edit"])], &["employee"], false),
    ("Kitchen Staff", "Daily meal marking, monthly summary and Excel downloads.", &[("ops.kitchen", &["view", "create", "manage"])], &["employee"], false),
    ("IT Asset Managers", "IT Assets Registry and managed phones (MDM), including lost-phone tracking.", &[("ops.it_assets", &["view", "create", "edit", "manage"]),
        ("ops.devices", &["view", "manage"]), ("ops.devices_track", &["view", "manage"]), ("ops.devices_wipe", &["manage"])], &["employee"], false),
    ("Garage Staff", "Garage portal: jobs, vehicles and invoices.", &[("gar.jobs", &["view", "create", "edit"]), ("gar.vehicles", &["view"]), ("gar.invoices", &["view", "create", "submit"])], &["garage"], false),
    ("Guests", "Time-limited access. Access ends automatically on the expiry date.", &[("emp.expenses", &["view", "create", "submit"]), ("emp.receipts", &["view", "create"])], &["employee"], true),
];

pub async fn default_groups(db: &PgPool, tenant: &str) -> sqlx::Result<()> {
    for (name, desc, perms, portals, guest) in DEFAULT_GROUPS {
        let gid = new_id();
        crate::db::query("INSERT INTO groups (id, tenant_id, name, description, is_guest, guest_days, created_at) VALUES (?,?,?,?,?,?,?)")
            .bind(&gid).bind(tenant).bind(name).bind(desc).bind(*guest as i64).bind(guest.then_some(14)).bind(now())
            .execute(db).await?;
        for (f, acts) in *perms {
            for a in *acts {
                crate::db::query("INSERT INTO group_permissions (group_id, tenant_id, feature, action) VALUES (?,?,?,?)")
                    .bind(&gid).bind(tenant).bind(f).bind(a).execute(db).await?;
            }
        }
        for p in *portals {
            crate::db::query("INSERT INTO group_portals (group_id, tenant_id, portal) VALUES (?,?,?)").bind(&gid).bind(tenant).bind(p).execute(db).await?;
        }
        if *name == "General Employees" {
            crate::db::query("INSERT INTO group_policies (group_id, tenant_id, limit_per_claim, monthly_limit, auto_approve_up_to, receipt_required_above) VALUES (?,?,?,?,?,?)")
                .bind(&gid).bind(tenant).bind(50000).bind(150000).bind(5000).bind(2000).execute(db).await?;
        }
    }
    kitchen_roles(db, tenant).await?;
    Ok(())
}

/// Kitchen roles: (role key, group name, description, permissions, portals).
/// "Kitchen Staff" already exists (meal marking); it becomes the Staff role.
pub static KITCHEN_ROLES: &[(&str, &str, &str, &[(&str, &[&str])], &[&str])] = &[
    ("manager", "Kitchen Manager", "Runs the kitchen: dashboard, kitchen staff and roles, kitchen settings, meal marking.",
        &[("kit.dashboard", &["view"]), ("kit.staff", &["view", "manage"]), ("kit.settings", &["view", "manage"]), ("ops.kitchen", &["view", "create", "manage"])], &["kitchen", "employee"]),
    ("supervisor", "Kitchen Supervisor", "Supervises daily service: dashboard, kitchen staff list and settings (view), meal marking.",
        &[("kit.dashboard", &["view"]), ("kit.staff", &["view"]), ("kit.settings", &["view"]), ("ops.kitchen", &["view", "create"])], &["kitchen", "employee"]),
    ("staff", "Kitchen Staff", "Daily meal marking, monthly summary and Excel downloads.",
        &[("kit.dashboard", &["view"]), ("ops.kitchen", &["view", "create", "manage"])], &["kitchen", "employee"]),
    ("inventory", "Kitchen Inventory Officer", "Kitchen dashboard now; stock and receiving when Inventory is delivered.",
        &[("kit.dashboard", &["view"])], &["kitchen"]),
    ("procurement", "Kitchen Procurement Officer", "Kitchen dashboard now; suppliers and purchasing when Procurement is delivered.",
        &[("kit.dashboard", &["view"])], &["kitchen"]),
];

/// Creates (or completes) the kitchen role groups of a company. Safe to run more than once.
pub async fn kitchen_roles(db: &PgPool, tenant: &str) -> sqlx::Result<()> {
    for (key, name, desc, perms, portals) in KITCHEN_ROLES {
        let gid: String = match crate::db::query_scalar("SELECT id FROM groups WHERE tenant_id = ? AND name = ?").bind(tenant).bind(name).fetch_optional(db).await? {
            Some(id) => id,
            None => {
                let id = new_id();
                crate::db::query("INSERT INTO groups (id, tenant_id, name, description, created_at) VALUES (?,?,?,?,?)")
                    .bind(&id).bind(tenant).bind(name).bind(desc).bind(now()).execute(db).await?;
                id
            }
        };
        for (f, acts) in *perms {
            for a in *acts {
                crate::db::query("INSERT INTO group_permissions (group_id, tenant_id, feature, action) VALUES (?,?,?,?) ON CONFLICT DO NOTHING")
                    .bind(&gid).bind(tenant).bind(f).bind(a).execute(db).await?;
            }
        }
        for p in *portals {
            crate::db::query("INSERT INTO group_portals (group_id, tenant_id, portal) VALUES (?,?,?) ON CONFLICT DO NOTHING").bind(&gid).bind(tenant).bind(p).execute(db).await?;
        }
        crate::db::query("INSERT INTO kitchen_roles (group_id, tenant_id, role_key) VALUES (?,?,?) ON CONFLICT DO NOTHING").bind(&gid).bind(tenant).bind(key).execute(db).await?;
    }
    Ok(())
}

/// Demo kitchen: the Head Cook runs the kitchen (Kitchen Manager), with a canteen and meal times.
/// Only for the demo company; does nothing if it already has meal types.
pub async fn demo_kitchen(db: &PgPool, tenant: &str) -> sqlx::Result<()> {
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM kitchen_meal_types WHERE tenant_id = ?").bind(tenant).fetch_one(db).await?;
    if n > 0 { return Ok(()); }
    let cook: Option<String> = crate::db::query_scalar("SELECT id FROM users WHERE tenant_id = ? AND email = 'kitchen@demo.co.zw'").bind(tenant).fetch_optional(db).await?;
    let Some(cook) = cook else { return Ok(()) };
    let mgr: Option<String> = crate::db::query_scalar("SELECT group_id FROM kitchen_roles WHERE tenant_id = ? AND role_key = 'manager'").bind(tenant).fetch_optional(db).await?;
    if let Some(g) = mgr {
        crate::db::query("INSERT INTO group_members (group_id, user_id, tenant_id) VALUES (?,?,?) ON CONFLICT DO NOTHING").bind(&g).bind(&cook).bind(tenant).execute(db).await?;
    }
    crate::db::query("INSERT INTO kitchen_locations (id, tenant_id, name, description, created_at) VALUES (?,?, 'Head office canteen', 'Ground floor, Samora Machel Ave', ?) ON CONFLICT DO NOTHING")
        .bind(new_id()).bind(tenant).bind(now()).execute(db).await?;
    for (i, (name, s, e, q)) in [("Breakfast", "07:00", "08:30", 6), ("Lunch", "12:30", "14:00", 10)].iter().enumerate() {
        crate::db::query("INSERT INTO kitchen_meal_types (id, tenant_id, name, starts_at, ends_at, expected_qty, sort, created_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING")
            .bind(new_id()).bind(tenant).bind(name).bind(s).bind(e).bind(q).bind(i as i64).bind(now()).execute(db).await?;
    }
    crate::db::query("UPDATE tenants SET perm_version = perm_version + 1 WHERE id = ?").bind(tenant).execute(db).await?;
    Ok(())
}

/// Demo data for My Vehicle: drivers, vehicle details, readings and one reported issue.
/// Only for the demo company; does nothing if it already has vehicle assignments.
pub async fn demo_vehicles(db: &PgPool, tenant: &str) -> sqlx::Result<()> {
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM vehicle_assignments WHERE tenant_id = ?").bind(tenant).fetch_one(db).await?;
    if n > 0 { return Ok(()); }
    let uid = |e: &'static str| crate::db::query_scalar::<_, String>("SELECT id FROM users WHERE tenant_id = ? AND email = ?").bind(tenant).bind(e).fetch_optional(db);
    let (Some(tariro), Some(nyasha), Some(fleet)) = (uid("tariro@demo.co.zw").await?, uid("compliance@demo.co.zw").await?, uid("fleet@demo.co.zw").await?) else { return Ok(()) };
    let vid = |r: &'static str| crate::db::query_scalar::<_, String>("SELECT id FROM vehicles WHERE tenant_id = ? AND registration = ?").bind(tenant).bind(r).fetch_optional(db);
    let (Some(hilux), Some(corolla), Some(np200)) = (vid("AEZ 4512").await?, vid("AFB 1023").await?, vid("AGC 3301").await?) else { return Ok(()) };
    let day = |d: i64| (Utc::now() + Duration::days(d)).format("%Y-%m-%d").to_string();
    let contact = "Tendai Sibanda · fleet@demo.co.zw · +263 77 123 4567";
    for (v, colour, vin, fuel, engine, km_int, months, last_d, last_km, ins, lic, insp) in [
        (&hilux, "White", "AHTFR22G406012345", "Diesel", "2.4 GD-6", 10000, 6, day(-58), 60000, day(140), day(21), day(95)),
        (&corolla, "Silver", "JTDBR32E720056789", "Petrol", "1.8 VVT-i", 10000, 12, day(-200), 30500, day(60), day(200), day(-5)),
        (&np200, "Red", "ADNHFAB12345678", "Petrol", "1.6", 15000, 12, day(-90), 20000, day(300), day(180), day(120)),
    ] {
        crate::db::query("UPDATE vehicles SET colour = ?, vin = ?, fuel_type = ?, engine = ?, service_interval_km = ?, service_interval_months = ?, last_service_date = ?, last_service_km = ?,
                     insurance_expiry = ?, licence_expiry = ?, inspection_expiry = ?, fleet_contact = ? WHERE id = ?")
            .bind(colour).bind(vin).bind(fuel).bind(engine).bind(km_int).bind(months).bind(last_d).bind(last_km).bind(ins).bind(lic).bind(insp).bind(contact).bind(v)
            .execute(db).await?;
    }
    crate::db::query("UPDATE garage_jobs SET mileage_at_service = 60000, work_summary = 'Engine oil and oil filter replaced, air filter cleaned, brakes and tyres checked.',
                 parts_replaced = 'Oil filter, 7 L engine oil 15W-40', recommendations = 'Front tyres at 4 mm — replace at next service.' WHERE vehicle_id = ? AND job_type = 'Service'")
        .bind(&hilux).execute(db).await?;
    for (v, u, ago) in [(&hilux, &tariro, 120), (&corolla, &tariro, 30), (&np200, &nyasha, 75)] {
        crate::db::query("INSERT INTO vehicle_assignments (id, tenant_id, vehicle_id, user_id, assigned_by, assigned_at) VALUES (?,?,?,?,?,?)")
            .bind(new_id()).bind(tenant).bind(v).bind(u).bind(&fleet).bind(in_future(Duration::days(-ago))).execute(db).await?;
    }
    // Weekly readings for the Hilux up to today's odometer.
    let mut prev: Option<i64> = None;
    for (i, km) in [58600i64, 59100, 59580, 60020, 60490, 60850, 61200].iter().enumerate() {
        let d = day(-42 + 7 * i as i64);
        crate::db::query("INSERT INTO vehicle_mileage_logs (id, tenant_id, vehicle_id, user_id, reading, previous, recorded_on, status, created_at) VALUES (?,?,?,?,?,?,?, 'Accepted', ?)")
            .bind(new_id()).bind(tenant).bind(&hilux).bind(&tariro).bind(km).bind(prev).bind(&d).bind(format!("{d}T08:00:00Z")).execute(db).await?;
        prev = Some(*km);
    }
    let issue = new_id();
    let at = in_future(Duration::days(-3));
    crate::db::query("INSERT INTO vehicle_issues (id, tenant_id, reference, vehicle_id, user_id, category, severity, title, description, safety_risk, drivable, mileage, location, status, created_at, updated_at)
                 VALUES (?,?, 'VI-0001', ?,?, 'Warning light', 'Medium', 'Engine warning light at idle', 'The check-engine light comes on after a few minutes at idle and goes off when driving.', 0, 1, 61150, 'Mutare', 'Under review', ?, ?)")
        .bind(&issue).bind(tenant).bind(&hilux).bind(&tariro).bind(&at).bind(&at).execute(db).await?;
    crate::db::query("INSERT INTO vehicle_issue_updates (id, tenant_id, issue_id, author_id, author_name, status, message, internal, created_at) VALUES (?,?,?,?, 'Tendai Sibanda', 'Under review', 'Thanks — we will book a diagnostic scan this week. Keep driving normally unless the light flashes.', 0, ?)")
        .bind(new_id()).bind(tenant).bind(&issue).bind(&fleet).bind(in_future(Duration::days(-2))).execute(db).await?;
    Ok(())
}

async fn group_id(db: &PgPool, tenant: &str, name: &str) -> sqlx::Result<String> {
    crate::db::query_scalar("SELECT id FROM groups WHERE tenant_id = ? AND name = ?").bind(tenant).bind(name).fetch_one(db).await
}

/// Creates the first Super Admin if none exists. They receive a set-password email (local inbox).
pub async fn bootstrap(st: &AppState, email: &str) -> anyhow::Result<()> {
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM platform_users").fetch_one(&st.db).await?;
    if n > 0 {
        return Ok(());
    }
    let id = new_id();
    let email = normalize_email(email);
    crate::db::query("INSERT INTO platform_users (id, email, name, status, created_at) VALUES (?,?, 'Platform Super Admin', 'invited', ?)")
        .bind(&id).bind(&email).bind(now()).execute(&st.db).await?;
    auth::issue_password_link(st, Realm::Platform, &id, &email, "Platform Super Admin", "Vantora Platform", true)
        .await
        .map_err(|e| anyhow::anyhow!("{e:?}"))?;
    let link: Option<String> = crate::db::query_scalar("SELECT link FROM outbox_emails WHERE to_addr = ? ORDER BY created_at DESC LIMIT 1")
        .bind(&email).fetch_optional(&st.db).await?.flatten();
    tracing::info!("==========================================================");
    tracing::info!("Super Admin created: {}", crate::infra::privacy::mask_email(&email));
    tracing::info!("Set the Super Admin password here: {}", link.unwrap_or_default());
    tracing::info!("==========================================================");
    Ok(())
}

pub const DEMO_PASSWORD: &str = "Vantora2026!";

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn pick<'a, T>(&mut self, v: &'a [T]) -> &'a T {
        &v[(self.next() % v.len() as u64) as usize]
    }
    fn range(&mut self, a: i64, b: i64) -> i64 {
        a + (self.next() % (b - a) as u64) as i64
    }
}

pub async fn demo(st: &AppState) -> anyhow::Result<()> {
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM tenants").fetch_one(&st.db).await?;
    if n > 0 {
        return Ok(());
    }
    let db = &st.db;
    let pw = hash_password(DEMO_PASSWORD).map_err(|e| anyhow::anyhow!("{e:?}"))?;

    // ---------------------------------------------------------------- tenant 1
    let t = new_id();
    crate::db::query("INSERT INTO tenants (id, name, email_domain, plan, currency, created_at) VALUES (?, 'Demo Holdings', 'demo.co.zw', 'enterprise', 'USD', ?)")
        .bind(&t).bind(now()).execute(db).await?;
    for m in ["compliance", "kitchen", "fleet_garage", "it_assets"] {
        crate::db::query("INSERT INTO tenant_modules (tenant_id, module, enabled_at) VALUES (?,?,?)").bind(&t).bind(m).bind(now()).execute(db).await?;
    }
    default_groups(db, &t).await?;
    let mut depts = vec![];
    for (name, code) in [("Finance", "FIN"), ("Operations", "OPS"), ("Sales", "SAL"), ("Information Technology", "IT"), ("Human Resources", "HR")] {
        let id = new_id();
        crate::db::query("INSERT INTO departments (id, tenant_id, name, code, created_at) VALUES (?,?,?,?,?)").bind(&id).bind(&t).bind(name).bind(code).bind(now()).execute(db).await?;
        depts.push(id);
    }
    // (email, name, number, dept idx, title, role, groups, has password)
    let people: &[(&str, &str, &str, usize, &str, &str, &[&str], bool)] = &[
        ("admin@demo.co.zw", "Rudo Moyo", "E001", 4, "HR & Systems Administrator", "company_admin", &["General Employees"], true),
        ("tariro@demo.co.zw", "Tariro Ncube", "E002", 2, "Sales Representative", "employee", &["General Employees"], true),
        ("finance@demo.co.zw", "Farai Chikwanha", "E003", 0, "Finance Officer", "finance", &["Finance Team", "General Employees"], true),
        ("fleet@demo.co.zw", "Tendai Sibanda", "E004", 1, "Fleet Manager", "employee", &["General Employees", "Fleet Managers"], true),
        ("compliance@demo.co.zw", "Nyasha Mutasa", "E005", 1, "Provincial Manager — Manicaland", "employee", &["General Employees", "Compliance Officers"], true),
        ("compliance2@demo.co.zw", "Blessing Dube", "E006", 1, "Provincial Manager — Harare", "employee", &["General Employees", "Compliance Officers"], true),
        ("kitchen@demo.co.zw", "Grace Mapfumo", "E007", 1, "Head Cook", "employee", &["Kitchen Staff"], true),
        ("garage@demo.co.zw", "Kuda Banda", "G001", 1, "Workshop Technician", "garage", &["Garage Staff"], true),
        ("it@demo.co.zw", "Simba Zhou", "E008", 3, "IT Support", "employee", &["General Employees", "IT Asset Managers"], true),
        ("chipo@demo.co.zw", "Chipo Marufu", "E009", 2, "Sales Representative", "employee", &["General Employees"], true),
        ("finance2@demo.co.zw", "Rumbidzai Chari", "E011", 0, "Accounts Clerk", "finance", &["Finance Team", "General Employees"], true),
        ("new.starter@demo.co.zw", "Tapiwa Gumbo", "E010", 2, "Sales Trainee", "employee", &["General Employees"], false),
        ("auditor@demo.co.zw", "External Auditor", "X001", 0, "Visiting auditor", "employee", &["Guests"], true),
    ];
    let mut ids = std::collections::HashMap::new();
    for (email, name, num, d, title, role, groups, has_pw) in people {
        let id = new_id();
        let guest = groups.contains(&"Guests").then(|| in_future(Duration::days(14)));
        crate::db::query("INSERT INTO users (id, tenant_id, email, name, employee_number, department_id, job_title, role, status, password_hash, guest_expires_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
            .bind(&id).bind(&t).bind(email).bind(name).bind(num).bind(&depts[*d]).bind(title).bind(role)
            .bind(if *has_pw { "active" } else { "invited" }).bind(has_pw.then(|| pw.clone())).bind(guest).bind(now())
            .execute(db).await?;
        for g in *groups {
            let gid = group_id(db, &t, g).await?;
            crate::db::query("INSERT INTO group_members (group_id, user_id, tenant_id) VALUES (?,?,?)").bind(gid).bind(&id).bind(&t).execute(db).await?;
        }
        ids.insert(*email, id);
    }
    // Small modules given to single people (shown as "Direct" in Company Admin → Module access).
    for (email, feature, actions) in [
        ("admin@demo.co.zw", "emp.ocr", &["view", "create"][..]),
        ("tariro@demo.co.zw", "emp.ocr", &["view", "create"][..]),
    ] {
        for a in actions {
            crate::db::query("INSERT INTO user_overrides (tenant_id, user_id, feature, action, effect) VALUES (?,?,?,?, 'allow')")
                .bind(&t).bind(&ids[email]).bind(feature).bind(a).execute(db).await?;
        }
    }
    // Cartoon avatars for the demo people, and heads of department.
    crate::db::query("UPDATE users SET avatar = 'cartoon:' || ((ascii(substr(id, 1, 1)) * 7 + ascii(substr(id, 3, 1)) * 3 + ascii(substr(id, 6, 1))) % 24) WHERE tenant_id = ? AND avatar IS NULL")
        .bind(&t).execute(db).await?;
    for (code, email) in [("FIN", "finance@demo.co.zw"), ("OPS", "fleet@demo.co.zw"), ("SAL", "tariro@demo.co.zw"), ("IT", "it@demo.co.zw"), ("HR", "admin@demo.co.zw")] {
        crate::db::query("UPDATE departments SET head_user_id = (SELECT id FROM users WHERE tenant_id = ? AND email = ?) WHERE tenant_id = ? AND code = ?")
            .bind(&t).bind(email).bind(&t).bind(code).execute(db).await?;
    }
    let starter = &ids["new.starter@demo.co.zw"];
    auth::issue_password_link(st, Realm::User, starter, "new.starter@demo.co.zw", "Tapiwa Gumbo", "Demo Holdings", true)
        .await.map_err(|e| anyhow::anyhow!("{e:?}"))?;

    // ---------------------------------------------------------------- expenses
    let mut rng = Rng(0x9E3779B97F4A7C15);
    let claimants = ["tariro@demo.co.zw", "chipo@demo.co.zw", "fleet@demo.co.zw", "compliance@demo.co.zw", "compliance2@demo.co.zw", "it@demo.co.zw", "finance@demo.co.zw"];
    let merchants = [("OK Zimbabwe", "Meals"), ("Zuva Petroleum", "Fuel"), ("Total Energies", "Fuel"), ("Meikles Hotel", "Accommodation"), ("Pick n Pay Borrowdale", "Meals"), ("Econet Shop", "Communication"), ("Kingdom Stationers", "Office supplies"), ("Vaya Africa", "Transport"), ("Rainbow Towers", "Accommodation"), ("Bon Marche", "Meals")];
    let finance_id = ids["finance@demo.co.zw"].clone();
    let today_d = Utc::now().date_naive();
    for i in 0..70 {
        let who = rng.pick(&claimants);
        let uid = &ids[who];
        let (merchant, cat) = rng.pick(&merchants);
        let days_ago = rng.range(1, 150);
        let date = (today_d - Duration::days(days_ago)).format("%Y-%m-%d").to_string();
        let amount = match *cat { "Accommodation" => rng.range(8000, 32000), "Fuel" => rng.range(2000, 9000), _ => rng.range(500, 6000) };
        let roll = rng.range(0, 100);
        let (status, processing, reason) = if days_ago > 20 {
            if roll < 45 { ("Paid", "Auto", None) } else if roll < 80 { ("Paid", "Manual", if roll < 60 { Some("Missing receipt") } else { None }) } else if roll < 92 { ("Approved", "Manual", None) } else { ("Rejected", "Manual", Some("Over limit per claim")) }
        } else if roll < 35 {
            ("Auto-approved", "Auto", None)
        } else if roll < 70 {
            ("Pending approval", "Manual", Some(*rng.pick(&["Missing receipt", "Over limit per claim", "Possible duplicate", "Over monthly limit"])))
        } else {
            ("Pending approval", "Manual", None)
        };
        let id = new_id();
        let created = format!("{date}T{:02}:{:02}:00Z", rng.range(7, 18), rng.range(0, 59));
        let decided = matches!(status, "Paid" | "Approved" | "Rejected") && processing == "Manual";
        crate::db::query("INSERT INTO expenses (id, tenant_id, user_id, reference, merchant, expense_date, category, amount, currency, tax, description, status, processing, exception_reason, decided_by, decided_at, decision_note, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?, 'USD', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .bind(&id).bind(&t).bind(uid).bind(format!("EXP-{:05}", 1001 + i)).bind(merchant).bind(&date).bind(cat).bind(amount)
            .bind(amount * 15 / 115).bind(format!("{cat} — client visit")).bind(status).bind(processing).bind(reason)
            .bind(decided.then(|| finance_id.clone())).bind(decided.then(|| created.clone()))
            .bind(if status == "Rejected" { Some("Above the per-claim limit without prior approval.") } else if decided && reason.is_some() { Some("Approved as exception — receipt confirmed by email.") } else { None })
            .bind(&created).bind(&created).execute(db).await?;
        let name: String = crate::db::query_scalar("SELECT name FROM users WHERE id = ?").bind(uid).fetch_one(db).await?;
        ev(db, &t, "expense", &id, "Submitted", &name, None, &created).await?;
        match status {
            "Auto-approved" | "Paid" if processing == "Auto" => ev(db, &t, "expense", &id, "Auto-approved within policy", "Vantora", None, &created).await?,
            "Pending approval" => ev(db, &t, "expense", &id, if reason.is_some() { "Sent to Finance exceptions" } else { "Waiting for Finance approval" }, "Vantora", reason, &created).await?,
            "Rejected" => ev(db, &t, "expense", &id, "Rejected by Finance", "Farai Chikwanha", Some("Above the per-claim limit without prior approval."), &created).await?,
            _ => ev(db, &t, "expense", &id, "Approved by Finance", "Farai Chikwanha", None, &created).await?,
        }
        if matches!(status, "Paid" | "Approved" | "Auto-approved") {
            let paid = status == "Paid";
            crate::db::query("INSERT INTO payments (id, tenant_id, source_type, source_id, payee, amount, currency, status, reference, paid_at, created_at) VALUES (?,?, 'expense', ?, ?, ?, 'USD', ?, ?, ?, ?)")
                .bind(new_id()).bind(&t).bind(&id).bind(&name).bind(amount).bind(if paid { "Paid" } else { "Scheduled" })
                .bind(paid.then(|| format!("PAY-{:05}", 5000 + i))).bind(paid.then(|| created.clone())).bind(&created).execute(db).await?;
            if paid { ev(db, &t, "expense", &id, "Paid", "Farai Chikwanha", None, &created).await?; }
        }
    }

    // ---------------------------------------------------------------- requests & petty cash
    let reqs: &[(&str, &str, &str, &str, i64, &str)] = &[
        ("tariro@demo.co.zw", "general", "Travel", "Bulawayo client visit — bus fare and lodging", 18000, "Pending approval"),
        ("chipo@demo.co.zw", "general", "Purchase", "Replacement laptop charger", 4500, "Approved"),
        ("fleet@demo.co.zw", "general", "Vehicle service", "Service for AEZ 4512 at 60,000 km", 32000, "Pending approval"),
        ("tariro@demo.co.zw", "petty_cash", "Petty cash", "Office refreshments for client meeting", 4000, "Pending approval"),
        ("compliance@demo.co.zw", "petty_cash", "Petty cash", "Mutare branch signage repair", 12000, "Fulfilled"),
        ("chipo@demo.co.zw", "petty_cash", "Petty cash", "Courier fees for contracts", 2500, "Approved"),
    ];
    for (i, (who, kind, rt, title, amt, status)) in reqs.iter().enumerate() {
        let id = new_id();
        let created = in_future(Duration::days(-(i as i64 * 3 + 1)));
        let prefix = if *kind == "petty_cash" { "PC" } else { "REQ" };
        crate::db::query("INSERT INTO requests (id, tenant_id, user_id, reference, kind, req_type, title, description, needed_by, amount, currency, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?, 'USD', ?, ?, ?)")
            .bind(&id).bind(&t).bind(&ids[who]).bind(format!("{prefix}-{:05}", 1001 + i)).bind(kind).bind(rt).bind(title).bind("")
            .bind((today_d + Duration::days(7)).format("%Y-%m-%d").to_string()).bind(amt).bind(status).bind(&created).bind(&created).execute(db).await?;
        let name: String = crate::db::query_scalar("SELECT name FROM users WHERE id = ?").bind(&ids[who]).fetch_one(db).await?;
        ev(db, &t, "request", &id, "Submitted", &name, None, &created).await?;
        if *status != "Pending approval" { ev(db, &t, "request", &id, "Approved by Finance", "Farai Chikwanha", None, &created).await?; }
        if *status == "Fulfilled" { ev(db, &t, "request", &id, "Float issued", "Farai Chikwanha", None, &created).await?; }
        if *kind == "petty_cash" && *status != "Pending approval" {
            crate::db::query("INSERT INTO payments (id, tenant_id, source_type, source_id, payee, amount, currency, status, paid_at, created_at) VALUES (?,?, 'petty_cash', ?, ?, ?, 'USD', ?, ?, ?)")
                .bind(new_id()).bind(&t).bind(&id).bind(&name).bind(amt).bind(if *status == "Fulfilled" { "Paid" } else { "Scheduled" })
                .bind((*status == "Fulfilled").then(|| created.clone())).bind(&created).execute(db).await?;
        }
    }

    // ---------------------------------------------------------------- compliance locations
    let pm1 = &ids["compliance@demo.co.zw"];
    let pm2 = &ids["compliance2@demo.co.zw"];
    let all_yes = |no: &[&str], na: &[&str]| -> Map<String, Value> {
        let mut m = Map::new();
        for (_, items) in TEMPLATE {
            for (k, _) in *items {
                let a = if no.contains(k) { "No" } else if na.contains(k) { "N/A" } else { "Yes" };
                m.insert(k.to_string(), json!({"answer": a}));
            }
        }
        m
    };
    // HUKUNCHIPS 1ST from the brief (directional sign treated as N/A until clarified).
    let mut huku = all_yes(&["rate_board", "cameras", "alarm", "panic", "guard", "safe_bolted"], &["directional_sign"]);
    for k in ["aml", "cft", "cpf"] {
        huku.insert(k.into(), json!({"answer": "Yes", "note": "Training done for staff members"}));
    }
    let locs: Vec<(&str, &str, &str, &str, Option<&str>, f64, f64, &str, Vec<&String>, Vec<(&str, bool)>, Map<String, Value>)> = vec![
        ("HUKUNCHIPS 1ST", "Lite Branch", "Manicaland", "Third-Party Partner", Some("Hukunchips Retail"), -18.9707, 32.6709, "Device GPS", vec![pm1], vec![("Teller 1", true), ("Teller 2", false)], huku),
        ("Mutare Main Branch", "Branch", "Manicaland", "Stand-alone", None, -18.9750, 32.6500, "Map pin", vec![pm1], vec![("Rufaro Chari", true), ("Joseph Nyoni", false), ("Ellen Mazvita", false), ("Peter Chiweshe", false)], all_yes(&[], &["solar"])),
        ("Sakubva Booth", "Booth", "Manicaland", "Stand-alone", None, -18.9900, 32.6350, "Typed coordinates", vec![pm1], vec![("Agnes Moyo", true)], all_yes(&["solar", "guard", "rate_board"], &["safe_bolted"])),
        ("Harare CBD Branch", "Branch", "Harare", "Stand-alone", None, -17.8292, 31.0522, "Device GPS", vec![pm2, pm1], vec![("Lovemore Tembo", true), ("Sarah Phiri", false), ("Tinashe Mhlanga", false)], all_yes(&[], &[])),
        ("Avondale Booth", "Booth", "Harare", "Third-Party Partner", Some("Avondale Pharmacy"), -17.8000, 31.0390, "Map pin", vec![pm2], vec![("Memory Ndlovu", true)], all_yes(&["cameras", "alarm"], &["solar"])),
        ("Mbare Lite Branch", "Lite Branch", "Harare", "Third-Party Partner", Some("Mbare Traders Co-op"), -17.8580, 31.0400, "Map pin", vec![pm2], vec![("Kudzai Moyo", true), ("Shingai Dube", false)], all_yes(&["cameras", "alarm", "panic", "guard", "safe_bolted", "rate_board", "aml", "cft", "cpf", "compliance_pack"], &[])),
        ("Bulawayo City Branch", "Branch", "Bulawayo", "Stand-alone", None, -20.1500, 28.5833, "Device GPS", vec![pm2], vec![("Thabo Ncube", true), ("Nomsa Khumalo", false)], all_yes(&["solar"], &[])),
        ("Gweru Booth", "Booth", "Midlands", "Stand-alone", None, -19.4500, 29.8167, "Typed coordinates", vec![pm1], vec![("Precious Hove", true)], all_yes(&["guard", "panic", "rate_board"], &[])),
        ("Masvingo Lite Branch", "Lite Branch", "Masvingo", "Third-Party Partner", Some("Great Zim Stores"), -20.0744, 30.8328, "Map pin", vec![pm1], vec![("Fadzai Mutema", true), ("Owen Chirwa", false)], all_yes(&["directional_sign"], &["solar"])),
    ];
    for (name, lt, prov, partner, pname, lat, lng, method, mgrs, tellers, answers) in locs {
        let id = new_id();
        let (mut y, mut n) = (0, 0);
        let mut na = 0;
        for v in answers.values() {
            match v["answer"].as_str() { Some("Yes") => y += 1, Some("No") => n += 1, _ => na += 1 }
        }
        let score = ((y as f64 / (y + n) as f64) * 100.0).round() as i64;
        let creator = mgrs[0];
        crate::db::query("INSERT INTO locations (id, tenant_id, name, loc_type, province, partner_status, partner_name, lat, lng, position_method, gps_verified, score, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
            .bind(&id).bind(&t).bind(name).bind(lt).bind(prov).bind(partner).bind(pname).bind(lat).bind(lng).bind(method)
            .bind((method == "Device GPS") as i64).bind(score).bind(creator).bind(now()).bind(now()).execute(db).await?;
        for (i, m) in mgrs.iter().enumerate() {
            crate::db::query("INSERT INTO location_managers (location_id, user_id, tenant_id, is_primary) VALUES (?,?,?,?)").bind(&id).bind(*m).bind(&t).bind((i == 0) as i64).execute(db).await?;
        }
        for (i, (tn, head)) in tellers.iter().enumerate() {
            crate::db::query("INSERT INTO tellers (id, location_id, tenant_id, name, is_head, position) VALUES (?,?,?,?,?,?)").bind(new_id()).bind(&id).bind(&t).bind(*tn).bind(*head as i64).bind(i as i64).execute(db).await?;
        }
        // A previous inspection 40 days earlier (slightly lower score) to give a trend.
        let prev = (score - 10).max(0);
        crate::db::query("INSERT INTO inspections (id, tenant_id, location_id, submitted_by, score, yes_count, no_count, na_count, answers, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
            .bind(new_id()).bind(&t).bind(&id).bind(creator).bind(prev).bind(y - 2).bind(n + 2).bind(na).bind(Value::Object(answers.clone()).to_string()).bind(in_future(Duration::days(-40))).execute(db).await?;
        crate::db::query("INSERT INTO inspections (id, tenant_id, location_id, submitted_by, score, yes_count, no_count, na_count, answers, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
            .bind(new_id()).bind(&t).bind(&id).bind(creator).bind(score).bind(y).bind(n).bind(na).bind(Value::Object(answers).to_string()).bind(in_future(Duration::days(-3))).execute(db).await?;
    }

    // ---------------------------------------------------------------- fleet & garage
    let vehicles = [("AEZ 4512", "Toyota", "Hilux", 2019, "Pickup", 61200), ("AFB 1023", "Toyota", "Corolla", 2021, "Car", 38900), ("AEK 7780", "Isuzu", "D-Max", 2018, "Pickup", 102300), ("AGC 3301", "Nissan", "NP200", 2022, "Pickup", 21000), ("ADX 9087", "Mazda", "BT-50", 2017, "Pickup", 143800)];
    let mut vids = vec![];
    for (reg, make, model, year, vt, km) in vehicles {
        let id = new_id();
        crate::db::query("INSERT INTO vehicles (id, tenant_id, registration, make, model, year, vtype, department, mileage, next_service, created_at) VALUES (?,?,?,?,?,?,?, 'Operations', ?, ?, ?)")
            .bind(&id).bind(&t).bind(reg).bind(make).bind(model).bind(year).bind(vt).bind(km)
            .bind((today_d + Duration::days(rng.range(-10, 60))).format("%Y-%m-%d").to_string()).bind(now()).execute(db).await?;
        vids.push(id);
    }
    let jobs: &[(usize, &str, &str, &str, i64, i64, Option<&str>, i64)] = &[
        (0, "Service", "60,000 km service, oil and filters", "Completed", 14500, 8000, Some("Paid"), 60),
        (2, "Repair", "Front brake pads and discs worn", "Completed", 22000, 9500, Some("Submitted"), 12),
        (4, "Repair", "Clutch slipping under load", "In progress", 0, 0, None, 4),
        (1, "Inspection", "Pre-trip roadworthiness inspection", "Open", 0, 0, None, 1),
        (3, "Service", "First service at 20,000 km", "Completed", 6000, 4500, Some("Approved"), 20),
        (2, "Accident", "Rear bumper damage — minor collision", "Waiting for parts", 0, 6000, None, 6),
    ];
    for (i, (v, jt, desc, status, parts, labour, inv, ago)) in jobs.iter().enumerate() {
        let id = new_id();
        let opened = in_future(Duration::days(-ago));
        crate::db::query("INSERT INTO garage_jobs (id, tenant_id, job_number, vehicle_id, job_type, description, status, technician, parts_total, labour_total, invoice_status, opened_at, due_at, completed_at) VALUES (?,?,?,?,?,?,?, 'Kuda Banda', ?,?,?,?,?,?)")
            .bind(&id).bind(&t).bind(format!("JOB-{:04}", 101 + i)).bind(&vids[*v]).bind(jt).bind(desc).bind(status).bind(parts).bind(labour).bind(inv)
            .bind(&opened).bind((today_d + Duration::days(3)).format("%Y-%m-%d").to_string()).bind((*status == "Completed").then(|| in_future(Duration::days(-ago + 2))))
            .execute(db).await?;
        if matches!(*inv, Some("Paid") | Some("Approved")) {
            crate::db::query("INSERT INTO payments (id, tenant_id, source_type, source_id, payee, amount, currency, status, paid_at, created_at) VALUES (?,?, 'garage_invoice', ?, ?, ?, 'USD', ?, ?, ?)")
                .bind(new_id()).bind(&t).bind(&id).bind(format!("Garage JOB-{:04}", 101 + i)).bind(parts + labour)
                .bind(if *inv == Some("Paid") { "Paid" } else { "Scheduled" }).bind((*inv == Some("Paid")).then(now)).bind(&opened).execute(db).await?;
        }
    }

    demo_vehicles(db, &t).await?;
    demo_fleet_history(db, &t).await?;
    demo_kitchen(db, &t).await?;
    // ---------------------------------------------------------------- IT assets
    let assets: &[(&str, &str, &str, &str, Option<&str>)] = &[
        ("Laptop", "Dell", "Latitude 5440", "DL5440-ZW-0193", Some("tariro@demo.co.zw")),
        ("Laptop", "HP", "ProBook 450 G10", "HP450-5CD3301", Some("finance@demo.co.zw")),
        ("Phone", "Samsung", "Galaxy A55", "R58W30ABCD1", Some("compliance@demo.co.zw")),
        ("Phone", "Samsung", "Galaxy A35", "R58W30ABCD2", Some("compliance2@demo.co.zw")),
        ("Desktop", "Lenovo", "ThinkCentre M70q", "MJ0K3XYZ", None),
        ("Printer", "HP", "LaserJet M404dn", "PHBBK12345", None),
        ("Tablet", "Lenovo", "Tab M10", "HA1KX9AB", Some("kitchen@demo.co.zw")),
        ("Laptop", "Dell", "Latitude 3540", "DL3540-ZW-0021", Some("chipo@demo.co.zw")),
    ];
    for (i, (dt, make, model, serial, who)) in assets.iter().enumerate() {
        crate::db::query("INSERT INTO it_assets (id, tenant_id, asset_tag, device_type, make, model, serial, status, assigned_to, purchase_date, cost, currency, warranty_end, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?, 'USD', ?, ?)")
            .bind(new_id()).bind(&t).bind(format!("AST-{:05}", i + 1)).bind(dt).bind(make).bind(model).bind(serial)
            .bind(if who.is_some() { "Assigned" } else { "In stock" }).bind(who.map(|w| ids[w].clone()))
            .bind((today_d - Duration::days(200 + i as i64 * 30)).format("%Y-%m-%d").to_string()).bind(rng.range(30000, 140000))
            .bind((today_d + Duration::days(365 - i as i64 * 40)).format("%Y-%m-%d").to_string()).bind(now()).execute(db).await?;
    }

    // ---------------------------------------------------------------- meals (this month up to today)
    let kitchen = &ids["kitchen@demo.co.zw"];
    let eaters: Vec<&String> = ids.iter().filter(|(e, _)| !["garage@demo.co.zw", "new.starter@demo.co.zw", "auditor@demo.co.zw"].contains(e)).map(|(_, v)| v).collect();
    for d in 1..=today_d.day() {
        let date = today_d.with_day(d).unwrap();
        if date.weekday().number_from_monday() > 5 { continue; }
        for uid in &eaters {
            if rng.range(0, 100) < 78 {
                crate::db::query("INSERT INTO meal_entries (tenant_id, user_id, meal_date, marked_by, created_at) VALUES (?,?,?,?,?)")
                    .bind(&t).bind(*uid).bind(date.format("%Y-%m-%d").to_string()).bind(kitchen).bind(now()).execute(db).await?;
            }
        }
    }

    tracing::info!("Demo data created. Demo password for demo users: {DEMO_PASSWORD}");
    Ok(())
}

async fn ev(db: &PgPool, t: &str, et: &str, id: &str, event: &str, actor: &str, comment: Option<&str>, at: &str) -> sqlx::Result<()> {
    crate::db::query("INSERT INTO entity_events (tenant_id, entity_type, entity_id, event, actor_name, comment, created_at) VALUES (?,?,?,?,?,?,?)")
        .bind(t).bind(et).bind(id).bind(event).bind(actor).bind(comment).bind(at).execute(db).await?;
    Ok(())
}

/// Gives every existing account the access that matches it again — after data was cleared:
/// the standard groups (and kitchen roles), the departments, and for each person their department,
/// job title and groups, by their account (email). Nothing else is created; existing groups,
/// memberships and settings are kept; safe to run more than once.
pub async fn restore_access(db: &PgPool) -> anyhow::Result<()> {
    // (email, department code, title, groups)
    const ACCOUNTS: &[(&str, &str, &str, &[&str])] = &[
        ("admin@demo.co.zw", "HR", "HR & Systems Administrator", &["General Employees"]),
        ("tariro@demo.co.zw", "SAL", "Sales Representative", &["General Employees"]),
        ("finance@demo.co.zw", "FIN", "Finance Officer", &["Finance Team", "General Employees"]),
        ("finance2@demo.co.zw", "FIN", "Accounts Clerk", &["Finance Team", "General Employees"]),
        ("fleet@demo.co.zw", "OPS", "Fleet Manager", &["General Employees", "Fleet Managers"]),
        ("compliance@demo.co.zw", "OPS", "Provincial Manager — Manicaland", &["General Employees", "Compliance Officers"]),
        ("compliance2@demo.co.zw", "OPS", "Provincial Manager — Harare", &["General Employees", "Compliance Officers"]),
        ("kitchen@demo.co.zw", "OPS", "Head Cook", &["General Employees", "Kitchen Manager"]),
        ("garage@demo.co.zw", "OPS", "Workshop Technician", &["Garage Staff"]),
        ("it@demo.co.zw", "IT", "IT Support", &["General Employees", "IT Asset Managers"]),
        ("chipo@demo.co.zw", "SAL", "Sales Representative", &["General Employees"]),
        ("new.starter@demo.co.zw", "SAL", "Sales Trainee", &["General Employees"]),
        ("auditor@demo.co.zw", "FIN", "Visiting auditor", &["Guests"]),
    ];
    const DEPTS: &[(&str, &str, &str)] = &[
        ("Finance", "FIN", "finance@demo.co.zw"), ("Operations", "OPS", "fleet@demo.co.zw"), ("Sales", "SAL", "tariro@demo.co.zw"),
        ("Information Technology", "IT", "it@demo.co.zw"), ("Human Resources", "HR", "admin@demo.co.zw"),
    ];
    // Groups each department gives to people who choose it (Finance and IT are assigned by an admin).
    const DEPT_GROUPS: &[(&str, &[&str], bool)] = &[
        ("FIN", &["General Employees", "Finance Team"], false), ("OPS", &["General Employees"], true), ("SAL", &["General Employees"], true),
        ("IT", &["General Employees", "IT Asset Managers"], false), ("HR", &["General Employees"], true),
    ];
    let tenants: Vec<String> = crate::db::query_scalar("SELECT id FROM tenants WHERE status = 'active'").fetch_all(db).await?;
    for t in tenants {
        // Standard groups that are missing (by name), with their permissions and portals.
        for (name, desc, perms, portals, guest) in DEFAULT_GROUPS {
            let have: Option<String> = crate::db::query_scalar("SELECT id FROM groups WHERE tenant_id = ? AND name = ?").bind(&t).bind(name).fetch_optional(db).await?;
            if have.is_some() { continue; }
            let gid = new_id();
            crate::db::query("INSERT INTO groups (id, tenant_id, name, description, is_guest, guest_days, created_at) VALUES (?,?,?,?,?,?,?)")
                .bind(&gid).bind(&t).bind(name).bind(desc).bind(*guest as i64).bind(guest.then_some(14)).bind(now()).execute(db).await?;
            for (f, acts) in *perms {
                for a in *acts {
                    crate::db::query("INSERT INTO group_permissions (group_id, tenant_id, feature, action) VALUES (?,?,?,?) ON CONFLICT DO NOTHING").bind(&gid).bind(&t).bind(f).bind(a).execute(db).await?;
                }
            }
            for p in *portals {
                crate::db::query("INSERT INTO group_portals (group_id, tenant_id, portal) VALUES (?,?,?) ON CONFLICT DO NOTHING").bind(&gid).bind(&t).bind(p).execute(db).await?;
            }
            if *name == "General Employees" {
                crate::db::query("INSERT INTO group_policies (group_id, tenant_id, limit_per_claim, monthly_limit, auto_approve_up_to, receipt_required_above) VALUES (?,?,?,?,?,?) ON CONFLICT DO NOTHING")
                    .bind(&gid).bind(&t).bind(50000).bind(150000).bind(5000).bind(2000).execute(db).await?;
            }
        }
        kitchen_roles(db, &t).await?;
        // Departments that are missing (by code).
        for (name, code, _) in DEPTS {
            crate::db::query("INSERT INTO departments (id, tenant_id, name, code, created_at) SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM departments WHERE tenant_id = ? AND code = ?)")
                .bind(new_id()).bind(&t).bind(name).bind(code).bind(now()).bind(&t).bind(code).execute(db).await?;
        }
        // Each account: department (if none), job title (if none) and its groups.
        for (email, code, title, groups) in ACCOUNTS {
            let uid: Option<String> = crate::db::query_scalar("SELECT id FROM users WHERE tenant_id = ? AND email = ? AND status <> 'deleted'").bind(&t).bind(email).fetch_optional(db).await?;
            let Some(uid) = uid else { continue };
            crate::db::query("UPDATE users SET department_id = COALESCE(department_id, (SELECT id FROM departments WHERE tenant_id = ? AND code = ?)), job_title = COALESCE(job_title, ?) WHERE id = ?")
                .bind(&t).bind(code).bind(title).bind(&uid).execute(db).await?;
            for g in *groups {
                crate::db::query("INSERT INTO group_members (group_id, user_id, tenant_id) SELECT id, ?, tenant_id FROM groups WHERE tenant_id = ? AND name = ? ON CONFLICT DO NOTHING")
                    .bind(&uid).bind(&t).bind(g).execute(db).await?;
            }
        }
        // Anyone else with no group at all gets the everyday employee group.
        crate::db::query("INSERT INTO group_members (group_id, user_id, tenant_id)
                     SELECT g.id, u.id, u.tenant_id FROM users u JOIN groups g ON g.tenant_id = u.tenant_id AND g.name = 'General Employees'
                     WHERE u.tenant_id = ? AND u.status <> 'deleted' AND u.role IN ('employee', 'finance', 'company_admin')
                       AND NOT EXISTS (SELECT 1 FROM group_members m WHERE m.user_id = u.id) ON CONFLICT DO NOTHING").bind(&t).execute(db).await?;
        for (code, groups, choosable) in DEPT_GROUPS {
            for g in *groups {
                crate::db::query("INSERT INTO department_groups (department_id, group_id, tenant_id)
                             SELECT d.id, g.id, d.tenant_id FROM departments d JOIN groups g ON g.tenant_id = d.tenant_id AND g.name = ? WHERE d.tenant_id = ? AND d.code = ? ON CONFLICT DO NOTHING")
                    .bind(g).bind(&t).bind(code).execute(db).await?;
            }
            crate::db::query("UPDATE departments SET self_select = ? WHERE tenant_id = ? AND code = ?").bind(*choosable as i64).bind(&t).bind(code).execute(db).await?;
        }
        for (_, code, head) in DEPTS {
            crate::db::query("UPDATE departments SET head_user_id = COALESCE(head_user_id, (SELECT id FROM users WHERE tenant_id = ? AND email = ? AND status <> 'deleted')) WHERE tenant_id = ? AND code = ?")
                .bind(&t).bind(head).bind(&t).bind(code).execute(db).await?;
        }
        crate::db::query("UPDATE tenants SET perm_version = perm_version + 1 WHERE id = ?").bind(&t).execute(db).await?;
    }
    Ok(())
}

/// Demo fleet with years of history, so Vehicle monitoring has something to learn from:
/// vehicles (with purchase price), drivers, services every interval with the parts fitted,
/// wear parts and repairs, driver reports, two garages, and fuel fill-ups with odometer readings.
/// Adds vehicles the demo company is missing; does nothing if part history already exists.
pub async fn demo_fleet_history(db: &PgPool, tenant: &str) -> sqlx::Result<()> {
    let parts: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM garage_job_parts WHERE tenant_id = ?").bind(tenant).fetch_one(db).await?;
    if parts > 0 { return Ok(()); }
    let module: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM tenant_modules WHERE tenant_id = ? AND module = 'fleet_garage'").bind(tenant).fetch_one(db).await?;
    if module == 0 { return Ok(()); }
    let uid = |e: &'static str| crate::db::query_scalar::<_, String>("SELECT id FROM users WHERE tenant_id = ? AND email = ? AND status = 'active'").bind(tenant).bind(e).fetch_optional(db);
    let Some(fleet) = uid("fleet@demo.co.zw").await?.or(uid("admin@demo.co.zw").await?) else { return Ok(()) };
    let mut drivers = vec![];
    for e in ["tariro@demo.co.zw", "chipo@demo.co.zw", "compliance2@demo.co.zw", "it@demo.co.zw", "kitchen@demo.co.zw", "fleet@demo.co.zw"] {
        if let Some(id) = uid(e).await? { drivers.push(id); }
    }
    if drivers.is_empty() { drivers.push(fleet.clone()); }
    let garage_user = uid("garage@demo.co.zw").await?;

    // Two garages: the main workshop (the demo garage account) and an outside one.
    let mut garages = vec![];
    for (name, phone, addr) in [("Main workshop", "+263 20 206 1100", "12 Herbert Chitepo St, Mutare"), ("Mutare Auto Centre", "+263 77 410 2290", "5 Simon Mazorodze Rd, Mutare")] {
        crate::db::query("INSERT INTO garage_partners (id, tenant_id, name, phone, address, created_by, created_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT DO NOTHING")
            .bind(new_id()).bind(tenant).bind(name).bind(phone).bind(addr).bind(&fleet).bind(now()).execute(db).await?;
        garages.push(crate::db::query_scalar::<_, String>("SELECT id FROM garage_partners WHERE tenant_id = ? AND name = ?").bind(tenant).bind(name).fetch_one(db).await?);
    }
    if let Some(g) = &garage_user {
        crate::db::query("UPDATE users SET garage_id = ? WHERE id = ? AND garage_id IS NULL").bind(&garages[0]).bind(g).execute(db).await?;
    }

    // (registration, make, model, year, type, odometer today, price USD, fuel, km per litre, service every km, brake wear, colour)
    let fleet_list: &[(&str, &str, &str, i32, &str, i64, i64, &str, f64, i64, f64, &str)] = &[
        ("AEZ 4512", "Toyota", "Hilux", 2019, "Pickup", 61_200, 38_000, "Diesel", 10.2, 10_000, 1.0, "White"),
        ("AFB 1023", "Toyota", "Corolla", 2021, "Car", 38_900, 24_000, "Petrol", 14.1, 10_000, 0.9, "Silver"),
        ("AEK 7780", "Isuzu", "D-Max", 2018, "Pickup", 102_300, 33_000, "Diesel", 9.6, 10_000, 1.15, "Grey"),
        ("AGC 3301", "Nissan", "NP200", 2022, "Pickup", 21_000, 16_000, "Petrol", 13.0, 15_000, 1.0, "Red"),
        ("ADX 9087", "Mazda", "BT-50", 2017, "Pickup", 143_800, 31_000, "Diesel", 8.4, 10_000, 1.3, "Blue"),
        ("AHM 5521", "Ford", "Ranger", 2020, "Pickup", 87_400, 41_000, "Diesel", 9.4, 15_000, 1.1, "Black"),
    ];
    let today = Utc::now().date_naive();
    let mut rng = Rng(0x2545F4914F6CDD1D);
    let mut job_no: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM garage_jobs WHERE tenant_id = ?").bind(tenant).fetch_one(db).await?;
    let mut issue_no: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM vehicle_issues WHERE tenant_id = ?").bind(tenant).fetch_one(db).await?;

    for (vi, &(reg, make, model, year, vtype, odo, price, fuel, kmpl, interval, wear, colour)) in fleet_list.iter().enumerate() {
        let bought = chrono::NaiveDate::from_ymd_opt(year, 3, 1).unwrap_or(today);
        let days = (today - bought).num_days().max(30);
        let per_day = odo as f64 / days as f64;
        let date_at = |km: i64| bought + Duration::days((km as f64 / per_day) as i64);
        let driver = drivers[vi % drivers.len()].clone();
        // The vehicle (added if missing), with its details and purchase.
        let vid: String = match crate::db::query_scalar::<_, String>("SELECT id FROM vehicles WHERE tenant_id = ? AND registration = ?").bind(tenant).bind(reg).fetch_optional(db).await? {
            Some(id) => id,
            None => {
                let id = new_id();
                crate::db::query("INSERT INTO vehicles (id, tenant_id, registration, make, model, year, vtype, department, mileage, created_at) VALUES (?,?,?,?,?,?,?, 'Operations', ?, ?)")
                    .bind(&id).bind(tenant).bind(reg).bind(make).bind(model).bind(year).bind(vtype).bind(odo).bind(format!("{bought}T08:00:00Z")).execute(db).await?;
                id
            }
        };
        let day = |d: i64| (today + Duration::days(d)).to_string();
        crate::db::query("UPDATE vehicles SET mileage = GREATEST(COALESCE(mileage,0), ?), colour = COALESCE(colour, ?), fuel_type = COALESCE(fuel_type, ?), service_interval_km = ?, service_interval_months = 12,
                     purchase_price = COALESCE(purchase_price, ?), purchase_date = COALESCE(purchase_date, ?),
                     insurance_expiry = COALESCE(insurance_expiry, ?), licence_expiry = COALESCE(licence_expiry, ?), inspection_expiry = COALESCE(inspection_expiry, ?),
                     fleet_contact = COALESCE(fleet_contact, 'Tendai Sibanda · fleet@demo.co.zw · +263 77 123 4567') WHERE id = ?")
            .bind(odo).bind(colour).bind(fuel).bind(interval).bind(price * 100).bind(bought.to_string())
            .bind(day(rng.range(-10, 300))).bind(day(rng.range(15, 330))).bind(day(rng.range(-5, 200))).bind(&vid).execute(db).await?;
        let assigned: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM vehicle_assignments WHERE vehicle_id = ? AND ended_at IS NULL").bind(&vid).fetch_one(db).await?;
        if assigned == 0 {
            crate::db::query("INSERT INTO vehicle_assignments (id, tenant_id, vehicle_id, user_id, assigned_by, assigned_at) VALUES (?,?,?,?,?,?)")
                .bind(new_id()).bind(tenant).bind(&vid).bind(&driver).bind(&fleet).bind(format!("{}T08:00:00Z", day(-rng.range(60, 400)))).execute(db).await?;
        }

        // Every garage visit: (km, job type, reported, work done, parts (part, category, action, unit cost USD, qty)).
        type Part = (&'static str, &'static str, &'static str, i64, f64);
        let mut visits: Vec<(i64, &str, String, String, Vec<Part>)> = vec![];
        // The D-Max is left overdue; the Corolla nearly due.
        let last_ok = if reg == "AEK 7780" { odo - 12_300 } else { odo };
        let mut n = 1;
        while n * interval <= last_ok {
            let km = n * interval + rng.range(-300, 400);
            let mut p: Vec<Part> = vec![("Engine oil and oil filter", "Engine oil and filter", "Replaced", if fuel == "Diesel" { 65 } else { 45 }, 1.0)];
            if n % 2 == 0 { p.push(("Air filter", "Air filter", "Replaced", 22, 1.0)); }
            if n % 4 == 0 { p.push(("Fuel filter", "Fuel filter", "Replaced", 35, 1.0)); }
            if n % 4 == 0 && fuel == "Petrol" { p.push(("Spark plugs", "Spark plugs", "Replaced", 12, 4.0)); }
            if n % 3 == 0 { p.push(("Wiper blades", "Wiper blades", "Replaced", 9, 2.0)); }
            visits.push((km, "Service", format!("{} km service", crate::util::thousands(n * interval)), "Engine oil and filter changed, fluids topped up, brakes, tyres, lights and belts checked.".into(), p));
            n += 1;
        }
        // Wear parts: brakes, tyres, battery, shocks, clutch, timing belt.
        let mut wear_part = |every: f64, name: &'static str, cat: &'static str, cost: i64, qty: f64, kind: &'static str, issue: &'static str, visits: &mut Vec<(i64, &str, String, String, Vec<Part>)>| {
            let mut at = every * (0.85 + (rng.next() % 30) as f64 / 100.0);
            while (at as i64) < odo {
                visits.push((at as i64, kind, issue.to_string(), format!("{name} replaced."), vec![(name, cat, "Replaced", cost, qty)]));
                at += every * (0.85 + (rng.next() % 30) as f64 / 100.0);
            }
        };
        wear_part(38_000.0 / wear, "Front brake pads", "Brake pads", 48, 1.0, "Repair", "Brakes squealing, pads worn", &mut visits);
        wear_part(80_000.0 / wear, "Front brake discs", "Brake discs", 95, 2.0, "Repair", "Brake pedal vibrates when braking", &mut visits);
        wear_part(48_000.0 / wear, "Tyres", "Tyres", 135, 4.0, "Repair", "Tyres worn to the limit", &mut visits);
        wear_part(per_day * 365.0 * 3.0, "Battery", "Battery", 120, 1.0, "Repair", "Slow to start in the morning", &mut visits);
        wear_part(85_000.0 / wear, "Shock absorbers", "Shock absorbers", 85, 2.0, "Repair", "Bouncy ride, shocks leaking", &mut visits);
        if vtype == "Pickup" { wear_part(110_000.0 / wear, "Clutch kit", "Clutch", 420, 1.0, "Repair", "Clutch slipping under load", &mut visits); }
        if reg == "ADX 9087" { wear_part(100_000.0, "Timing belt kit", "Timing belt", 260, 1.0, "Service", "Timing belt due", &mut visits); }
        visits.sort_by_key(|v| v.0);

        for (km, kind, reported, work, plist) in visits {
            let at = date_at(km).min(today - Duration::days(1));
            job_no += 1;
            let job = new_id();
            let parts_total: i64 = plist.iter().map(|p| (p.3 as f64 * p.4 * 100.0) as i64).sum();
            let labour = if kind == "Service" { 4_000 + rng.range(0, 3_000) } else { 2_500 + rng.range(0, 6_000) };
            let garage = &garages[if rng.range(0, 10) < 7 { 0 } else { 1 }];
            let parts_txt = plist.iter().map(|p| p.0).collect::<Vec<_>>().join(", ");
            let ts = format!("{at}T09:00:00Z");
            let done = format!("{at}T16:30:00Z");
            let inv = if (today - at).num_days() > 30 { "Paid" } else { "Submitted" };
            crate::db::query("INSERT INTO garage_jobs (id, tenant_id, job_number, vehicle_id, job_type, description, status, technician, parts_total, labour_total, invoice_status,
                         opened_at, completed_at, mileage_at_service, work_summary, parts_replaced, garage_id, next_service_km)
                         VALUES (?,?,?,?,?,?, 'Completed', 'Kuda Banda', ?,?,?,?,?,?,?,?,?,?)")
                .bind(&job).bind(tenant).bind(format!("JOB-{:04}", 100 + job_no)).bind(&vid).bind(kind).bind(&reported).bind(parts_total).bind(labour).bind(inv)
                .bind(&ts).bind(&done).bind(km).bind(&work).bind(&parts_txt).bind(garage)
                .bind((kind == "Service" && reported.ends_with("service")).then_some(km + interval)).execute(db).await?;
            for (name, cat, action, cost, qty) in plist {
                crate::db::query("INSERT INTO garage_job_parts (id, tenant_id, job_id, vehicle_id, part, category, action, quantity, unit_cost, mileage, fitted_on, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
                    .bind(new_id()).bind(tenant).bind(&job).bind(&vid).bind(name).bind(cat).bind(action).bind(qty).bind(cost * 100).bind(km).bind(at.to_string()).bind(&done)
                    .execute(db).await?;
            }
            // Repairs mostly started with a driver's report.
            if kind == "Repair" && rng.range(0, 10) < 6 {
                issue_no += 1;
                let category = match parts_txt.as_str() {
                    s if s.contains("brake") => "Brakes", s if s.contains("Tyres") => "Tyres", s if s.contains("Battery") => "Electrical", _ => "Mechanical",
                };
                let reported_at = format!("{}T07:30:00Z", at - Duration::days(rng.range(1, 6)));
                crate::db::query("INSERT INTO vehicle_issues (id, tenant_id, reference, vehicle_id, user_id, category, severity, title, description, safety_risk, drivable, mileage, status, garage_job_id, created_at, updated_at)
                             VALUES (?,?,?,?,?,?, 'Medium', ?, ?, ?, 1, ?, 'Resolved', ?, ?, ?)")
                    .bind(new_id()).bind(tenant).bind(format!("VI-{:04}", issue_no)).bind(&vid).bind(&driver).bind(category).bind(&reported).bind(&reported)
                    .bind((category == "Brakes") as i64).bind(km - 50).bind(&job).bind(&reported_at).bind(&done).execute(db).await?;
            }
        }
        // Where the last service leaves the schedule.
        crate::db::query("UPDATE vehicles SET last_service_km = (SELECT MAX(mileage_at_service) FROM garage_jobs WHERE vehicle_id = ? AND job_type = 'Service' AND description ILIKE '% km service'),
                     last_service_date = (SELECT substr(MAX(completed_at),1,10) FROM garage_jobs WHERE vehicle_id = ? AND job_type = 'Service' AND description ILIKE '% km service'), next_service = NULL WHERE id = ?")
            .bind(&vid).bind(&vid).bind(&vid).execute(db).await?;

        // Fuel for the last 14 months: a fill-up every 450–700 km, with the odometer reading.
        let start_km = ((odo as f64) - per_day * 425.0).max(0.0) as i64;
        let mut km = start_km;
        let mut prev = None;
        let price_l = if fuel == "Diesel" { 1.52 } else { 1.58 };
        loop {
            km += rng.range(450, 700);
            if km > odo { break; }
            let at = date_at(km).min(today);
            // Older vehicles and the rough months (rains) use a little more.
            let season = if matches!(at.month(), 12 | 1 | 2) { 0.93 } else { 1.0 };
            let litres = ((km - prev.unwrap_or(km - 560)) as f64 / (kmpl * season * (0.94 + (rng.next() % 12) as f64 / 100.0)) * 10.0).round() / 10.0;
            let log = new_id();
            let d = at.to_string();
            crate::db::query("INSERT INTO vehicle_mileage_logs (id, tenant_id, vehicle_id, user_id, reading, previous, recorded_on, note, status, created_at) VALUES (?,?,?,?,?,?,?, 'Fuel stop', 'Accepted', ?)")
                .bind(&log).bind(tenant).bind(&vid).bind(&driver).bind(km).bind(prev).bind(&d).bind(format!("{d}T12:00:00Z")).execute(db).await?;
            crate::db::query("INSERT INTO vehicle_fuel_logs (id, tenant_id, vehicle_id, user_id, mileage_log_id, reading, litres, amount, currency, station, filled_on, created_at, product, unit_price)
                         VALUES (?,?,?,?,?,?,?,?, 'USD', ?, ?, ?, ?, ?)")
                .bind(new_id()).bind(tenant).bind(&vid).bind(&driver).bind(&log).bind(km).bind(litres).bind((litres * price_l * 100.0).round() as i64)
                .bind(*rng.pick(&["Puma Mutare", "Total Energies Chikanga", "Zuva Sakubva", "Engen Main St"])).bind(&d).bind(format!("{d}T12:00:00Z"))
                .bind(fuel).bind(price_l).execute(db).await?;
            prev = Some(km);
        }
    }
    Ok(())
}
