//! HTTP endpoints, one folder per area of the app.

/// The signed-in person: who am I, profile and settings, search, stat-card history.
pub mod account;
/// Company Admin: users, departments, groups, policies, module access, audit, settings.
pub mod admin;
/// Employee portal: expenses, receipts, requests, petty cash, meals, assets.
pub mod employee;
/// Finance portal: dashboard, approvals, payments, reports, department dashboards and budgets.
pub mod finance;
/// Operations: booths and branches, compliance, fleet, maps.
pub mod operations;
/// Kitchen: portal, daily meals, lunch sheets, food orders.
pub mod kitchen;
/// IT: asset register and company phones (MDM).
pub mod it;
/// Garage: job cards and invoices.
pub mod garage;
/// Operator console (platform Super Admin): companies, their admins, staff, audit.
pub mod platform;
/// Receipt scanner (OCR) and Finance receipt review.
pub mod receipts;
