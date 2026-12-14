//! Pure-Rust POS domain core.
//!
//! This crate is the caisse (point of sale) slice of the domain logic
//! currently implemented in TypeScript under `src/domain`, ported
//! rule-for-rule so the native Windows desktop application shares the
//! exact same validation, rounding, hash and error-code semantics.
//! See `docs/RUST_DESKTOP_MIGRATION.md` for the migration plan.

pub mod error;
pub mod orders;
pub mod purchasing;
pub mod reports;
pub mod rules;
pub mod types;

pub use error::{DomainError, DomainResult};
pub use orders::*;
pub use purchasing::*;
pub use reports::*;
pub use rules::*;
pub use types::*;
