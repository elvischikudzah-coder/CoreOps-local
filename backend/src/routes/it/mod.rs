//! IT module: asset register and CoreOps' own MDM for company phones.

/// CoreOps' own MDM: managed phones, enrollment, lost-phone tracking.
pub mod devices;
/// Asset register (laptops, screens…) and assignments.
mod assets;

use axum::Router;

use crate::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new().merge(devices::routes()).merge(assets::routes())
}
