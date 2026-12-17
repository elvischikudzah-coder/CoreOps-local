//! Central permission engine. One place computes a user's effective permissions;
//! the API, the sidebar, dashboards and route guards all use the result.
//!
//! Evaluation order (later steps can only remove, except group grants and allow overrides):
//! 1. Tenant active, user active, guest not expired (checked by the session extractor)
//! 2. Union of group feature permissions
//! 3. Per-person overrides: allow adds, deny removes (deny always wins)
//! 4. Module gate: features of modules the tenant has not enabled are removed
//! 5. Portal gate: features in portals the user may not use are removed
//! 6. Role restrictions: Garage users only keep Garage features; Company Admin features
//!    exist only for the company_admin role and can never be granted through groups.

use std::collections::{BTreeMap, BTreeSet};

use serde::Serialize;
use sqlx::PgPool;

pub const ACTIONS: &[&str] = &["view", "create", "edit", "submit", "approve", "verify", "manage"];

pub const MODULES: &[(&str, &str)] = &[
    ("compliance", "Compliance (Booths and Branches)"),
    ("kitchen", "Kitchen / Canteen"),
    ("fleet_garage", "Fleet and Garage"),
    ("it_assets", "IT Asset Management"),
];

/// Portals. "admin" is never grantable through groups; "platform" is a separate app.
pub const PORTALS: &[(&str, &str)] = &[
    ("employee", "Employee"),
    ("finance", "Finance"),
    ("admin", "Company Admin"),
    ("garage", "Garage"),
    ("kitchen", "Kitchen"),
];
pub const GRANTABLE_PORTALS: &[&str] = &["employee", "finance", "garage", "kitchen"];

/// Features nobody is given through groups: Vantora grants them while a condition holds.
/// `emp.vehicle` (My Vehicle) is on while the person has a vehicle assigned to them.
pub const AUTO_FEATURES: &[&str] = &["emp.vehicle"];

pub struct Feature {
    pub key: &'static str,
    pub label: &'static str,
    pub portal: &'static str,
    pub module: Option<&'static str>,
    pub actions: &'static [&'static str],
}

macro_rules! f {
    ($k:expr, $l:expr, $p:expr, $m:expr, [$($a:expr),*]) => {
        Feature { key: $k, label: $l, portal: $p, module: $m, actions: &[$($a),*] }
    };
}

pub static FEATURES: &[Feature] = &[
    // Employee portal
    f!("emp.expenses", "Receipt claims", "employee", None, ["view", "create", "submit"]),
    f!("emp.receipts", "Receipts", "employee", None, ["view", "create"]),
    f!("emp.requests", "Requests", "employee", None, ["view", "create", "submit"]),
    f!("emp.petty_cash", "Petty Cash", "employee", None, ["view", "create", "submit"]),
    // create = order food (for yourself, a colleague in your department, or a guest).
    f!("emp.meals", "My Meals and food orders", "employee", Some("kitchen"), ["view", "create"]),
    f!("emp.assets", "My Assets", "employee", Some("it_assets"), ["view"]),
    f!("emp.ocr", "Receipt scanner (OCR)", "employee", None, ["view", "create"]),
    // Granted automatically while a vehicle is assigned (see AUTO_FEATURES): view the vehicle,
    // "create" = report issues and submit mileage.
    f!("emp.vehicle", "My Vehicle", "employee", Some("fleet_garage"), ["view", "create"]),
    // Booths and Branches is an umbrella: granting it grants the small modules below
    // (see EXPANDS). Each small module can also be given to — or taken from — one person.
    f!("ops.compliance", "Booths and Branches (all location modules)", "employee", Some("compliance"), ["view", "create", "edit", "manage"]),
    f!("ops.map", "Locations map", "employee", Some("compliance"), ["view"]),
    f!("ops.loc_add", "Add locations", "employee", Some("compliance"), ["create"]),
    f!("ops.loc_edit", "Edit locations", "employee", Some("compliance"), ["edit", "manage"]),
    // Given by the Company Admin to people who may take any location off the map.
    f!("ops.loc_remove", "Remove locations", "employee", Some("compliance"), ["manage"]),
    f!("ops.inspections", "Inspections and checklists", "employee", Some("compliance"), ["view", "create"]),
    f!("ops.kitchen", "Kitchen (meal marking)", "employee", Some("kitchen"), ["view", "create", "manage"]),
    f!("ops.fleet", "Fleet", "employee", Some("fleet_garage"), ["view", "create", "edit"]),
    // Read-only vehicle monitoring: service schedule, fuel use, value and problem predictions.
    // Fleet Managers have it through ops.fleet; the Fleet Manager adds other people (Monitors).
    f!("ops.fleet_insights", "Vehicle monitoring (service schedule, fuel use, predictions)", "employee", Some("fleet_garage"), ["view"]),
    f!("ops.it_assets", "IT Assets Registry", "employee", Some("it_assets"), ["view", "create", "edit", "manage"]),
    // Vantora' own MDM. Tracking (location) is a separate permission and only applies to phones reported lost.
    f!("ops.devices", "Managed phones (MDM): register, enroll, verify, lock", "employee", Some("it_assets"), ["view", "manage"]),
    f!("ops.devices_track", "Lost phones: start tracking, see location, ring, lock-screen message", "employee", Some("it_assets"), ["view", "manage"]),
    f!("ops.devices_wipe", "Wipe managed phones (factory reset)", "employee", Some("it_assets"), ["manage"]),
    // Finance portal
    f!("fin.dashboard", "Finance Dashboard", "finance", None, ["view"]),
    f!("fin.exceptions", "Exceptions", "finance", None, ["view", "approve"]),
    f!("fin.expenses", "All receipt claims", "finance", None, ["view", "approve"]),
    f!("fin.receipts", "All Receipts from All Users", "finance", None, ["view", "verify"]),
    f!("fin.payments", "Payments", "finance", None, ["view", "manage"]),
    f!("fin.petty_cash", "Petty Cash (Finance)", "finance", None, ["view", "approve"]),
    f!("fin.garage_invoices", "Garage Invoices", "finance", Some("fleet_garage"), ["view", "approve"]),
    f!("fin.reports", "Reports", "finance", None, ["view"]),
    f!("fin.stats", "Finance Stats", "finance", None, ["view"]),
    f!("fin.ocr", "OCR results and receipt review", "finance", None, ["view", "approve"]),
    f!("fin.budgets", "Department budgets and allocations", "finance", None, ["view", "manage"]),
    // Garage portal
    f!("gar.jobs", "Garage Jobs", "garage", Some("fleet_garage"), ["view", "create", "edit"]),
    f!("gar.vehicles", "Vehicles and Service Records", "garage", Some("fleet_garage"), ["view"]),
    f!("gar.invoices", "Garage Invoicing", "garage", Some("fleet_garage"), ["view", "create", "submit"]),
    // Kitchen portal (Kitchen module, Phase 1)
    f!("kit.dashboard", "Kitchen dashboard", "kitchen", Some("kitchen"), ["view"]),
    f!("kit.staff", "Kitchen staff and roles", "kitchen", Some("kitchen"), ["view", "manage"]),
    f!("kit.settings", "Kitchen settings (locations, meal types, policies)", "kitchen", Some("kitchen"), ["view", "manage"]),
    // Company Admin portal (role-bound, never granted by groups)
    f!("adm.users", "Users", "admin", None, ["view", "create", "edit", "manage"]),
    f!("adm.departments", "Departments", "admin", None, ["view", "manage"]),
    f!("adm.groups", "Roles and Groups", "admin", None, ["view", "manage"]),
    f!("adm.modules", "Modules and Features", "admin", None, ["view", "manage"]),
    f!("adm.settings", "Company Settings", "admin", None, ["view", "manage"]),
    f!("adm.audit", "Audit Log", "admin", None, ["view"]),
    f!("adm.locations", "Locations", "admin", None, ["view", "manage"]),
];

/// Umbrella grants: (umbrella feature, action) also grants (small module, action).
/// Applied after per-person denies on the umbrella and before per-person denies on
/// the small module, so "Compliance Officers minus Add locations" works.
pub const EXPANDS: &[(&str, &str, &str, &str)] = &[
    ("ops.compliance", "view", "ops.map", "view"),
    ("ops.compliance", "view", "ops.inspections", "view"),
    ("ops.compliance", "create", "ops.loc_add", "create"),
    ("ops.compliance", "create", "ops.inspections", "create"),
    ("ops.compliance", "edit", "ops.loc_edit", "edit"),
    ("ops.compliance", "manage", "ops.loc_edit", "manage"),
    ("ops.fleet", "view", "ops.fleet_insights", "view"),
];

/// Umbrella features are shown in Roles and Groups but not as their own card in
/// Module access (their small modules are listed instead).
pub fn is_umbrella(key: &str) -> bool {
    key != "ops.fleet" && EXPANDS.iter().any(|(u, ..)| *u == key)
}

pub fn feature(key: &str) -> Option<&'static Feature> {
    FEATURES.iter().find(|f| f.key == key)
}

pub fn home_portal(role: &str) -> &'static str {
    match role {
        "finance" => "finance",
        "company_admin" => "admin",
        "garage" => "garage",
        _ => "employee",
    }
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Perms {
    /// feature -> set of actions
    pub features: BTreeMap<String, BTreeSet<String>>,
    pub portals: Vec<String>,
    pub modules: Vec<String>,
}

impl Perms {
    pub fn can(&self, feature: &str, action: &str) -> bool {
        self.features
            .get(feature)
            .map(|a| a.contains(action))
            .unwrap_or(false)
    }
    #[allow(dead_code)]
    pub fn has(&self, feature: &str) -> bool {
        self.features.contains_key(feature)
    }
}

pub async fn effective(
    db: &PgPool,
    tenant_id: &str,
    user_id: &str,
    role: &str,
) -> sqlx::Result<Perms> {
    // Modules the platform made available, minus those the company switched off.
    let modules: Vec<String> = crate::db::query_scalar(
        "SELECT m.module FROM tenant_modules m WHERE m.tenant_id = ?
           AND NOT EXISTS (SELECT 1 FROM tenant_module_settings s WHERE s.tenant_id = m.tenant_id AND s.module = m.module AND s.enabled = 0)",
    )
    .bind(tenant_id)
    .fetch_all(db)
    .await?;

    let grants: Vec<(String, String)> = crate::db::query_as(
        "SELECT gp.feature, gp.action FROM group_permissions gp
         JOIN group_members gm ON gm.group_id = gp.group_id
         WHERE gm.user_id = ? AND gp.tenant_id = ? AND gm.tenant_id = ?",
    )
    .bind(user_id)
    .bind(tenant_id)
    .bind(tenant_id)
    .fetch_all(db)
    .await?;

    let portal_grants: Vec<String> = crate::db::query_scalar(
        "SELECT DISTINCT gpo.portal FROM group_portals gpo
         JOIN group_members gm ON gm.group_id = gpo.group_id
         WHERE gm.user_id = ? AND gpo.tenant_id = ?",
    )
    .bind(user_id)
    .bind(tenant_id)
    .fetch_all(db)
    .await?;

    let overrides: Vec<(String, String, String)> = crate::db::query_as(
        "SELECT feature, action, effect FROM user_overrides WHERE user_id = ? AND tenant_id = ?",
    )
    .bind(user_id)
    .bind(tenant_id)
    .fetch_all(db)
    .await?;

    let has_vehicle: bool = crate::db::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM vehicle_assignments WHERE tenant_id = ? AND user_id = ? AND ended_at IS NULL)",
    )
    .bind(tenant_id)
    .bind(user_id)
    .fetch_one(db)
    .await?;
    let auto: Vec<(String, String)> = if has_vehicle {
        vec![("emp.vehicle".into(), "view".into()), ("emp.vehicle".into(), "create".into())]
    } else {
        vec![]
    };

    let mut p = compute(role, &modules, &grants, &portal_grants, &overrides);
    apply_auto(&mut p, role, &auto, &overrides);
    Ok(p)
}

/// Adds automatic grants (AUTO_FEATURES) after the normal evaluation. They still respect the
/// module gate, the portal gate, the Garage fence and per-person denies.
pub fn apply_auto(p: &mut Perms, role: &str, auto: &[(String, String)], overrides: &[(String, String, String)]) {
    for (fk, a) in auto {
        let Some(f) = feature(fk) else { continue };
        if !AUTO_FEATURES.contains(&f.key) || !f.actions.contains(&a.as_str()) {
            continue;
        }
        if f.module.map(|m| !p.modules.iter().any(|x| x == m)).unwrap_or(false) {
            continue;
        }
        if role == "garage" || !p.portals.iter().any(|x| x == f.portal) {
            continue;
        }
        if overrides.iter().any(|(of, oa, e)| of == fk && oa == a && e == "deny") {
            continue;
        }
        p.features.entry(fk.clone()).or_default().insert(a.clone());
    }
}

/// Pure function so it can be unit tested.
pub fn compute(
    role: &str,
    modules: &[String],
    grants: &[(String, String)],
    portal_grants: &[String],
    overrides: &[(String, String, String)],
) -> Perms {
    let mut set: BTreeSet<(String, String)> = BTreeSet::new();
    for (f, a) in grants {
        if !AUTO_FEATURES.contains(&f.as_str()) {
            set.insert((f.clone(), a.clone()));
        }
    }
    // Role defaults: Company Admin gets the whole admin portal.
    if role == "company_admin" {
        for f in FEATURES.iter().filter(|f| f.portal == "admin") {
            for a in f.actions {
                set.insert((f.key.to_string(), a.to_string()));
            }
        }
    }
    for (f, a, e) in overrides {
        if e == "allow" && !AUTO_FEATURES.contains(&f.as_str()) {
            set.insert((f.clone(), a.clone()));
        }
    }
    let deny = |set: &mut BTreeSet<(String, String)>| {
        for (f, a, e) in overrides {
            if e == "deny" {
                set.remove(&(f.clone(), a.clone()));
            }
        }
    };
    deny(&mut set);
    for (uf, ua, mf, ma) in EXPANDS {
        if set.contains(&(uf.to_string(), ua.to_string())) {
            set.insert((mf.to_string(), ma.to_string()));
        }
    }
    deny(&mut set);

    // Allowed portals.
    let home = home_portal(role);
    let mut portals: BTreeSet<&str> = BTreeSet::new();
    portals.insert(home);
    if role != "garage" {
        for p in portal_grants {
            if let Some(gp) = GRANTABLE_PORTALS.iter().find(|g| **g == p.as_str()) {
                portals.insert(gp);
            }
        }
    }

    let mut out: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for (fk, a) in set {
        let Some(f) = feature(&fk) else { continue };
        if !f.actions.contains(&a.as_str()) {
            continue;
        }
        if let Some(m) = f.module {
            if !modules.iter().any(|x| x == m) {
                continue;
            }
        }
        if !portals.contains(f.portal) {
            continue;
        }
        if f.portal == "admin" && role != "company_admin" {
            continue;
        }
        if role == "garage" && f.portal != "garage" {
            continue;
        }
        out.entry(fk).or_default().insert(a);
    }

    // A portal is only offered if the user has at least one feature in it
    // (the employee portal always has Home and Profile for non-garage roles).
    let final_portals: Vec<String> = PORTALS
        .iter()
        .map(|(k, _)| *k)
        .filter(|p| portals.contains(p))
        .filter(|p| {
            *p == "employee" && role != "garage"
                || out.keys().any(|k| feature(k).map(|f| f.portal == *p).unwrap_or(false))
        })
        .map(String::from)
        .collect();

    Perms {
        features: out,
        portals: final_portals,
        modules: modules.to_vec(),
    }
}

// ---------------------------------------------------------------- navigation

#[derive(Serialize, Clone)]
pub struct NavChild {
    pub label: &'static str,
    pub path: &'static str,
}

#[derive(Serialize, Clone)]
pub struct NavItem {
    pub key: &'static str,
    pub label: &'static str,
    pub icon: &'static str,
    pub path: &'static str,
    pub group: &'static str,
    pub children: Vec<NavChild>,
}

#[derive(Serialize)]
pub struct PortalNav {
    pub key: String,
    pub name: &'static str,
    pub home: &'static str,
    pub items: Vec<NavItem>,
}

/// (portal, group label, key, label, icon, base path, required (feature, action) or None = always,
///  children: (label, path, required action on the same feature))
type Child = (&'static str, &'static str, &'static str);
type Def = (
    &'static str,
    &'static str,
    &'static str,
    &'static str,
    &'static str,
    &'static str,
    Option<&'static str>,
    &'static [Child],
);

const V: &str = "view";
const C: &str = "create";

// Menu categories (the group labels): each portal's pages are arranged under these headings.
static NAV: &[Def] = &[
    // ---- Employee
    ("employee", "Overview", "home", "Home", "house", "/home", None, &[]),
    // One receipts page for everything: adding and checking receipts, and the claims they make
    // (waiting, approved, rejected). Id "receipts" is the Vantora app's native receipt tab.
    ("employee", "Money", "receipts", "Receipts", "scan-line", "/ocr", Some("emp.receipts"), &[
        ("Add and check receipts", "/ocr", V), ("My receipts", "/ocr/receipts", V), ("Colleagues' receipts", "/ocr/colleagues", V),
        ("Summary", "/expenses", "emp.expenses:view"), ("Waiting for Finance", "/expenses/pending", "emp.expenses:view"),
        ("Approved", "/expenses/approved", "emp.expenses:view"), ("Rejected", "/expenses/rejected", "emp.expenses:view"),
        ("All claims", "/expenses/all", "emp.expenses:view"), ("Enter a receipt by hand", "/expenses/new", "emp.expenses:create")]),
    ("employee", "Money", "petty", "Petty Cash", "wallet", "/petty-cash", Some("emp.petty_cash"), &[
        ("Overview", "/petty-cash", V), ("Request petty cash", "/petty-cash/new", C),
        ("My petty cash", "/petty-cash/mine", V), ("Approvals", "/petty-cash/approvals", V)]),
    ("employee", "Requests and services", "requests", "Requests", "file-text", "/requests", Some("emp.requests"), &[
        ("Overview", "/requests", V), ("New request", "/requests/new", C),
        ("My requests", "/requests/mine", V)]),
    ("employee", "Requests and services", "meals", "Meals", "utensils", "/meals", Some("emp.meals"), &[
        ("Overview", "/meals", V), ("Order food", "/meals/order", C), ("Monthly summary", "/meals/summary", V)]),
    ("employee", "Requests and services", "myassets", "My Assets", "laptop", "/my-assets", Some("emp.assets"), &[]),
    ("employee", "Fleet and vehicles", "myvehicle", "My Vehicle", "car-front", "/my-vehicle", Some("emp.vehicle"), &[
        ("Overview", "/my-vehicle", V), ("Report an issue", "/my-vehicle/report", C),
        ("My reports", "/my-vehicle/issues", V)]),
    ("employee", "Fleet and vehicles", "fleet", "Fleet", "car", "/fleet", Some("ops.fleet"), &[
        ("Overview", "/fleet", V), ("Vehicles", "/fleet/vehicles", V),
        ("Driver issues", "/fleet/issues", V), ("Mileage review", "/fleet/mileage", "edit"),
        ("Service records", "/fleet/records", V), ("Garages", "/fleet/garages", "edit")]),
    ("employee", "Fleet and vehicles", "monitor", "Vehicle monitoring", "activity", "/monitor", Some("ops.fleet_insights"), &[
        ("Service schedule", "/monitor", V), ("Monitors", "/monitor/people", "ops.fleet:edit")]),
    // Child actions written "feature:action" are checked against that feature instead of the item's.
    ("employee", "Operations", "compliance", "Booths and Branches", "map-pin", "/compliance", Some("ops.map"), &[
        ("Overview (map and list)", "/compliance", V), ("Add location", "/compliance/new", "ops.loc_add:create"),
        ("Checklists", "/compliance/checklists", "ops.inspections:view")]),
    ("employee", "Operations", "kitchen", "Kitchen", "chef-hat", "/meal-marking", Some("ops.kitchen"), &[
        ("Overview", "/meal-marking", V), ("Daily meals", "/meal-marking/daily", C),
        ("Monthly summary", "/meal-marking/summary", V)]),
    ("employee", "Operations", "itassets", "IT Assets", "monitor-smartphone", "/it-assets", Some("ops.it_assets"), &[
        ("Overview", "/it-assets", V), ("Registry", "/it-assets/registry", V),
        ("Managed phones", "/it-assets/phones", "ops.devices:view"), ("Lost phones", "/it-assets/lost", "ops.devices_track:view"),
        ("Enroll a phone", "/it-assets/enroll", "ops.devices:manage"),
        ("Add device", "/it-assets/new", C)]),
    ("employee", "Account", "profile", "Settings", "settings", "/profile", None, &[]),
    // ---- Finance
    ("finance", "Overview", "fdash", "Dashboard", "layout-dashboard", "/finance/dashboard", Some("fin.dashboard"), &[]),
    ("finance", "Overview", "exceptions", "Exceptions", "triangle-alert", "/finance/exceptions", Some("fin.exceptions"), &[
        ("Overview", "/finance/exceptions", V), ("Needs review", "/finance/exceptions/review", V),
        ("Resolved", "/finance/exceptions/resolved", V)]),
    // Finance's receipts in one place: the gallery, the claims, spend by department and person,
    // and the scanner's review queue.
    ("finance", "Spending", "freceipts", "Receipts", "scan-line", "/finance/receipts", Some("fin.receipts"), &[
        ("All receipts", "/finance/receipts", V), ("Summary", "/finance/expenses", "fin.expenses:view"),
        ("All claims", "/finance/expenses/all", "fin.expenses:view"),
        ("By department", "/finance/expenses/by-department", "fin.expenses:view"), ("By employee", "/finance/expenses/by-employee", "fin.expenses:view"),
        ("Review by person", "/finance/ocr/review", "fin.ocr:approve"), ("All scanner results", "/finance/ocr", "fin.ocr:view")]),
    ("finance", "Spending", "fpetty", "Petty Cash", "wallet", "/finance/petty-cash", Some("fin.petty_cash"), &[]),
    ("finance", "Payments", "payments", "Payments", "banknote", "/finance/payments", Some("fin.payments"), &[
        ("Overview", "/finance/payments", V), ("Pending", "/finance/payments/pending", V), ("Paid", "/finance/payments/paid", V)]),
    ("finance", "Payments", "finvoices", "Garage Invoices", "file-check", "/finance/garage-invoices", Some("fin.garage_invoices"), &[]),
    ("finance", "Insights", "reports", "Reports", "file-bar-chart", "/finance/reports", Some("fin.reports"), &[]),
    ("finance", "Insights", "stats", "Finance Stats", "chart-line", "/finance/stats", Some("fin.stats"), &[]),
    // ---- Kitchen
    ("kitchen", "Overview", "kdash", "Dashboard", "layout-dashboard", "/kitchen/dashboard", Some("kit.dashboard"), &[]),
    ("kitchen", "Overview", "korders", "Food orders", "utensils", "/kitchen/orders", Some("kit.dashboard"), &[]),
    ("kitchen", "Overview", "kdishes", "Daily dishes", "chef-hat", "/kitchen/dishes", Some("kit.dashboard"), &[]),
    ("kitchen", "Overview", "ksheets", "Lunch sheets", "calendar", "/kitchen/sheets", Some("kit.dashboard"), &[]),
    ("kitchen", "Administration", "kstaff", "Kitchen staff", "users", "/kitchen/staff", Some("kit.staff"), &[]),
    ("kitchen", "Administration", "ksettings", "Kitchen settings", "settings", "/kitchen/settings", Some("kit.settings"), &[]),
    // ---- Company Admin
    ("admin", "Overview", "adash", "Dashboard", "layout-dashboard", "/admin/dashboard", Some("adm.users"), &[]),
    ("admin", "People and access", "users", "Users", "users", "/admin/users", Some("adm.users"), &[
        ("All users", "/admin/users", V), ("Invite user", "/admin/users/invite", C), ("Guests", "/admin/users/guests", V)]),
    ("admin", "People and access", "departments", "Departments", "building-2", "/admin/departments", Some("adm.departments"), &[]),
    ("admin", "People and access", "groups", "Roles and Groups", "shield-check", "/admin/groups", Some("adm.groups"), &[
        ("Groups", "/admin/groups", V), ("Cross-portal access", "/admin/groups/portals", V)]),
    ("admin", "People and access", "access", "Module access", "blocks", "/admin/access", Some("adm.groups"), &[]),
    ("admin", "Configuration", "modules", "Modules and Features", "puzzle", "/admin/modules", Some("adm.modules"), &[]),
    ("admin", "Configuration", "settings", "Company Settings", "settings", "/admin/settings", Some("adm.settings"), &[]),
    ("admin", "Oversight", "alocations", "Locations", "map-pin", "/admin/locations", Some("adm.locations"), &[]),
    ("admin", "Oversight", "audit", "Audit log", "history", "/admin/audit", Some("adm.audit"), &[]),
    // ---- Garage
    ("garage", "Workshop", "gservice", "Record a service", "clipboard-plus", "/garage/service", Some("gar.jobs"), &[]),
    ("garage", "Workshop", "jobs", "Jobs", "wrench", "/garage/jobs", Some("gar.jobs"), &[
        ("Overview", "/garage/jobs", V), ("Open", "/garage/jobs/open", V), ("In progress", "/garage/jobs/in-progress", V),
        ("Completed", "/garage/jobs/completed", V)]),
    ("garage", "Records", "gvehicles", "Vehicles and Service Records", "car", "/garage/vehicles", Some("gar.vehicles"), &[]),
    ("garage", "Records", "ginvoices", "Invoices", "file-text", "/garage/invoices", Some("gar.invoices"), &[]),
];

pub fn build_nav(p: &Perms) -> Vec<PortalNav> {
    let mut out = Vec::new();
    for (pk, pname) in PORTALS {
        if !p.portals.iter().any(|x| x == pk) {
            continue;
        }
        let mut items = Vec::new();
        for (portal, group, key, label, icon, path, req, children) in NAV.iter() {
            if portal != pk {
                continue;
            }
            let child_ok = |act: &str| match act.split_once(':') {
                Some((f, a)) => p.can(f, a),
                None => req.map(|fk| p.can(fk, act)).unwrap_or(true),
            };
            let kids: Vec<NavChild> = children
                .iter()
                .filter(|(_, _, act)| child_ok(act))
                .map(|(l, path, _)| NavChild { label: l, path })
                .collect();
            let own = req.map(|fk| p.can(fk, "view")).unwrap_or(true);
            // An item is shown if the person can open it, or any of its small modules.
            if !own && kids.is_empty() {
                continue;
            }
            items.push(NavItem {
                key,
                label,
                icon,
                path: if own { path } else { kids[0].path },
                group,
                children: kids,
            });
        }
        if items.is_empty() {
            continue;
        }
        let home = items[0].path;
        out.push(PortalNav {
            key: pk.to_string(),
            name: pname,
            home,
            items,
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn g(v: &[(&str, &str)]) -> Vec<(String, String)> {
        v.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect()
    }

    #[test]
    fn deny_override_wins() {
        let p = compute(
            "employee",
            &[],
            &g(&[("emp.expenses", "view")]),
            &[],
            &[("emp.expenses".into(), "view".into(), "deny".into())],
        );
        assert!(!p.has("emp.expenses"));
    }

    #[test]
    fn admin_features_never_granted_by_groups() {
        let p = compute("employee", &[], &g(&[("adm.users", "view")]), &["admin".into()], &[]);
        assert!(!p.has("adm.users"));
        assert!(!p.portals.contains(&"admin".to_string()));
    }

    #[test]
    fn garage_role_is_fenced() {
        let p = compute(
            "garage",
            &["fleet_garage".into()],
            &g(&[("gar.jobs", "view"), ("fin.dashboard", "view"), ("emp.expenses", "view")]),
            &["finance".into(), "employee".into()],
            &[],
        );
        assert!(p.has("gar.jobs"));
        assert!(!p.has("fin.dashboard"));
        assert!(!p.has("emp.expenses"));
        assert_eq!(p.portals, vec!["garage".to_string()]);
    }

    #[test]
    fn module_gate_removes_features() {
        let p = compute("employee", &[], &g(&[("ops.kitchen", "view")]), &[], &[]);
        assert!(!p.has("ops.kitchen"));
        let p = compute("employee", &["kitchen".into()], &g(&[("ops.kitchen", "view")]), &[], &[]);
        assert!(p.has("ops.kitchen"));
    }

    #[test]
    fn umbrella_expands_into_small_modules() {
        let mods = ["compliance".to_string()];
        let p = compute("employee", &mods, &g(&[("ops.compliance", "view"), ("ops.compliance", "create")]), &[], &[]);
        assert!(p.can("ops.map", "view") && p.can("ops.loc_add", "create") && p.can("ops.inspections", "create"));
        assert!(!p.has("ops.loc_edit"));
    }

    #[test]
    fn small_module_deny_beats_umbrella() {
        let mods = ["compliance".to_string()];
        let p = compute(
            "employee",
            &mods,
            &g(&[("ops.compliance", "view"), ("ops.compliance", "create")]),
            &[],
            &[("ops.loc_add".into(), "create".into(), "deny".into())],
        );
        assert!(p.can("ops.map", "view"));
        assert!(!p.has("ops.loc_add"));
        // Nav keeps the item but drops the "Add location" child.
        let nav = build_nav(&p);
        let item = nav[0].items.iter().find(|i| i.key == "compliance").unwrap();
        assert!(!item.children.iter().any(|c| c.path == "/compliance/new"));
    }

    #[test]
    fn umbrella_deny_removes_its_modules() {
        let mods = ["compliance".to_string()];
        let p = compute("employee", &mods, &g(&[("ops.compliance", "view")]), &[], &[("ops.compliance".into(), "view".into(), "deny".into())]);
        assert!(!p.has("ops.map"));
    }

    #[test]
    fn single_small_module_by_person() {
        let mods = ["compliance".to_string()];
        let p = compute("employee", &mods, &[], &[], &[("ops.map".into(), "view".into(), "allow".into())]);
        assert!(p.can("ops.map", "view") && !p.has("ops.loc_add") && !p.has("ops.loc_edit"));
        let nav = build_nav(&p);
        assert!(nav[0].items.iter().any(|i| i.path == "/compliance"));
    }

    #[test]
    fn vehicle_feature_is_automatic_only() {
        let mods = ["fleet_garage".to_string()];
        // A group or an allow override can't give it…
        let p = compute("employee", &mods, &g(&[("emp.vehicle", "view")]), &[], &[("emp.vehicle".into(), "create".into(), "allow".into())]);
        assert!(!p.has("emp.vehicle"));
        // …an assignment does, while the module is on and the person isn't denied it.
        let auto = g(&[("emp.vehicle", "view"), ("emp.vehicle", "create")]);
        let mut p = compute("employee", &mods, &[], &[], &[]);
        apply_auto(&mut p, "employee", &auto, &[]);
        assert!(p.can("emp.vehicle", "create"));
        assert!(build_nav(&p)[0].items.iter().any(|i| i.path == "/my-vehicle"));
        let mut p = compute("employee", &[], &[], &[], &[]);
        apply_auto(&mut p, "employee", &auto, &[]);
        assert!(!p.has("emp.vehicle"));
        let deny = [("emp.vehicle".to_string(), "create".to_string(), "deny".to_string())];
        let mut p = compute("employee", &mods, &[], &[], &deny);
        apply_auto(&mut p, "employee", &auto, &deny);
        assert!(p.can("emp.vehicle", "view") && !p.can("emp.vehicle", "create"));
        let mut p = compute("garage", &mods, &[], &[], &[]);
        apply_auto(&mut p, "garage", &auto, &[]);
        assert!(!p.has("emp.vehicle"));
    }

    #[test]
    fn kitchen_portal_needs_module_and_link() {
        let k = g(&[("kit.dashboard", "view")]);
        let p = compute("employee", &["kitchen".into()], &k, &[], &[]);
        assert!(!p.has("kit.dashboard"));
        let p = compute("employee", &["kitchen".into()], &k, &["kitchen".into()], &[]);
        assert!(p.has("kit.dashboard") && p.portals.contains(&"kitchen".to_string()));
        let p = compute("employee", &[], &k, &["kitchen".into()], &[]);
        assert!(!p.has("kit.dashboard") && !p.portals.contains(&"kitchen".to_string()));
    }

    #[test]
    fn finance_portal_needs_link_for_employee() {
        let p = compute("employee", &[], &g(&[("fin.dashboard", "view")]), &[], &[]);
        assert!(!p.has("fin.dashboard"));
        let p = compute("employee", &[], &g(&[("fin.dashboard", "view")]), &["finance".into()], &[]);
        assert!(p.has("fin.dashboard"));
    }
}
