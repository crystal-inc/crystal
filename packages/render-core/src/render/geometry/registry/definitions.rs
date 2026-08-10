//! One exhaustive geometry definition for every Rust scene kind.
//!
//! This table copies the frozen baseline behavior. In particular polygon/star
//! still consume transported PATH data and refit it, authored path stays
//! unscaled, line/arrow retain exact refit, and instance keeps its inert generic
//! rounded-box silhouette while its real body remains variant-backed.

use crate::scene::shape::Kind;

use super::types::{GeometryBuilder, GeometryDefinition, GeometryOwnership};

const ROUNDED_BOX: GeometryDefinition = GeometryDefinition {
    ownership: GeometryOwnership::BoxDerived,
    builder: GeometryBuilder::RoundedBox,
    supports_lod: false,
};

const ELLIPSE: GeometryDefinition = GeometryDefinition {
    ownership: GeometryOwnership::BoxDerived,
    builder: GeometryBuilder::Ellipse,
    supports_lod: false,
};

const POLYLINE: GeometryDefinition = GeometryDefinition {
    ownership: GeometryOwnership::BoxDerived,
    builder: GeometryBuilder::Polyline,
    supports_lod: false,
};

const BOX_DERIVED_PATH: GeometryDefinition = GeometryDefinition {
    ownership: GeometryOwnership::BoxDerived,
    builder: GeometryBuilder::Path,
    supports_lod: true,
};

const AUTHORED_PATH: GeometryDefinition = GeometryDefinition {
    ownership: GeometryOwnership::Authored,
    builder: GeometryBuilder::Path,
    supports_lod: true,
};

const SLICE: GeometryDefinition = GeometryDefinition {
    ownership: GeometryOwnership::Special,
    builder: GeometryBuilder::Slice,
    supports_lod: false,
};

const NON_GEOMETRIC: GeometryDefinition = GeometryDefinition {
    ownership: GeometryOwnership::NonGeometric,
    builder: GeometryBuilder::None,
    supports_lod: false,
};

const INSTANCE: GeometryDefinition = GeometryDefinition {
    ownership: GeometryOwnership::Special,
    builder: GeometryBuilder::RoundedBox,
    supports_lod: false,
};

/// The registry's only exhaustive `Kind` dispatch. A new variant cannot
/// compile until its ownership, builder, and LOD capability are all declared.
pub(super) const fn definition_of(kind: &Kind) -> &'static GeometryDefinition {
    match kind {
        Kind::Rect | Kind::Frame | Kind::Section | Kind::Image => &ROUNDED_BOX,
        Kind::Ellipse => &ELLIPSE,
        Kind::Line | Kind::Arrow => &POLYLINE,
        Kind::Path => &AUTHORED_PATH,
        Kind::Slice => &SLICE,
        Kind::Instance => &INSTANCE,
        Kind::Text | Kind::Group => &NON_GEOMETRIC,
        Kind::Polygon | Kind::Star => &BOX_DERIVED_PATH,
    }
}
