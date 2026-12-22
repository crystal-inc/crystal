//! Executable installation policy for the provider CLIs, Node and ACP agents.
//! Office parsers share the same transfer engine and disk reservation pool.
pub use crate::managed_downloads::{admission, disk, locks, transfer, Progress, Source};
pub mod retention;
pub mod signature;
pub mod verified;
