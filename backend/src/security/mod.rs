//! Who is signed in and what they may do: sessions and passwords (`auth`), and the
//! permission engine — features, groups, per-person overrides and the menu (`perms`).

pub mod auth;
pub mod perms;
pub mod two_step;
