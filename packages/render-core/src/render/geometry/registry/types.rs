//! Capability vocabulary for shape silhouette geometry.
//!
//! Ownership says whether a live box override owns local geometry. Builder says
//! which silhouette path constructs the shape. These remain separate so the
//! registry records both the model owner and the one dispatch implementation.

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
    /// Parametric polygon/star derived from validated `Shape::radial` data.
    Radial,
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
