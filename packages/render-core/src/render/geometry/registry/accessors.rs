//! Focused access to the geometry capability registry.

use crate::scene::shape::Kind;

use super::definitions::definition_of;
use super::types::GeometryDefinition;

/// Return the complete geometry capability definition for `kind`.
#[inline]
pub fn geometry_definition(kind: &Kind) -> &'static GeometryDefinition {
    definition_of(kind)
}
