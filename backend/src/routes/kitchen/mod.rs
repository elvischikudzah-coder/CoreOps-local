//! Kitchen module: portal (dashboard, staff, settings), daily meal marking, lunch (dishes, sheets,
//! Microsoft 365 workbook) and food orders.

/// Kitchen portal: dashboard, staff and roles, settings.
pub mod portal;
/// Dishes, attendance sheets and the Microsoft 365 workbook.
pub mod lunch;
/// Food orders (for yourself, colleagues in your department, guests).
pub mod orders;
/// Daily meal marking, monthly summary and export.
mod daily;

use axum::Router;

use crate::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new().merge(portal::routes()).merge(lunch::routes()).merge(orders::routes()).merge(daily::routes())
}
