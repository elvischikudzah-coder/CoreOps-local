//! Infrastructure shared by every part of Vantora: configuration and state, the database,
//! errors, small utilities, the audit log, email, live updates and the demo data.

pub mod audit;
pub mod crypt;
pub mod db;
pub mod error;
pub mod files;
pub mod idempotency;
pub mod mail;
pub mod notify;
pub mod outbox;
pub mod privacy;
pub mod realtime;
pub mod resilience;
pub mod seed;
pub mod shield;
pub mod state;
pub mod tls;
pub mod util;
