//! Garage module: job cards and invoices.

/// Job cards and invoices.
mod jobs;

use axum::Router;

use crate::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new().merge(jobs::routes())
}
