//! Capability vocabulary for shape silhouette geometry.
//!
//! Ownership says whether a live box override is allowed to refit baked local
//! geometry. Builder says which existing silhouette path constructs the shape.
//! These are deliberately separate: polygon/star and authored path share the
//! same path builder, but only the box-derived contours follow a box override.

/// Which model value owns a shape's main silhouette.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GeometryOwnership {
    /// The box owns the contour, whether it is built analytically or arrives as
    /// baked vertices that must be refitted to the effective box.
    BoxDerived,
    /// Authored vertices own the contour independently of box overrides.
    Authored,
    /// The kind has no generic body silhouette.
    NonGeometric,
    /// Geometry is painted by a dedicated path outside ordinary body dispatch.
    Special,
}

/// The existing silhouette builder selected for a shape kind.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GeometryBuilder {
    RoundedBox,
    Ellipse,
    Polyline,
    Path,
    /// The slice's generic outline remains a box, but the distinct capability
    /// records that its visible marker is painted by the dedicated slice pass.
    Slice,
    None,
}

/// Every geometry capability needed by generic silhouette dispatch.
#[derive(Clone, Copy, Debug)]
pub struct GeometryDefinition {
    pub ownership: GeometryOwnership,
    pub builder: GeometryBuilder,
    pub supports_lod: bool,
}
