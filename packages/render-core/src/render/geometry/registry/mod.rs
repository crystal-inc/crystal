//! Per-kind geometry capabilities, stated once.
//!
//! Definitions contain the sole exhaustive `Kind` mapping. Silhouette code
//! dispatches on the declared builder and ownership capabilities instead.

mod accessors;
mod definitions;
mod types;

pub use accessors::geometry_definition;
pub use types::{GeometryBuilder, GeometryDefinition, GeometryOwnership};
