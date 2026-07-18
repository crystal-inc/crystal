//! The image-asset input seam: a dependency-inverted resolver from an interned
//! asset id to straight-alpha RGBA8 bytes, so the emitter never sees the asset
//! store (the same inversion as `ImageProvider` on the raster side).

/// Resolves an interned image asset id to straight-alpha RGBA8 bytes + pixel
/// dimensions. The production wiring (`RenderState::export_node_pdf`) reads the
/// retained CPU raster the raster export already materializes; tests pass a
/// static resolver. Keeps the emitter free of the asset-store type (the same
/// inversion as `ImageProvider` on the raster side).
pub trait PdfImageResolver {
    fn resolve(&self, asset_id: u32) -> Option<(Vec<u8>, u32, u32)>;
}

/// A resolver that never resolves — the default when a subtree has no images.
pub struct NoImages;

impl PdfImageResolver for NoImages {
    fn resolve(&self, _asset_id: u32) -> Option<(Vec<u8>, u32, u32)> {
        None
    }
}
