// Direct vector-PDF emitter (Task 5.3): walks the render-core scene mirror and
// emits a resolution-independent PDF via krilla, sharing the raster export's
// traversal + geometry helpers (no display-list wire).
pub mod emitter;
// Font embedding (Task 5.4): reassembles each laid-out run's Skia face into an
// embeddable krilla `Font` so text is subset-EMBEDDED (not filled outlines), with
// honest hard errors for faces that can't / may not be embedded.
pub mod font_embed;

// Focused pieces of the emitter, mirroring `render/paint/` (a shared read-only
// pass struct — `EmitCtx` here — held in `mod.rs`, DFS in `walk`, paint helpers in
// `paint`, tests standalone). Private modules; the public surface is re-exported
// below so `export::pdf::…` resolves byte-for-byte as before the split.
mod convert;
mod effects;
mod image;
mod paint;
mod report;
mod text;
mod walk;

use std::collections::HashMap;

use crate::export::framing::ExportFraming;
use crate::render::text::CachedText;
use crate::scene::modifiers::Modifiers;
use crate::scene::shapes_pool::ShapesPool;

pub use effects::{
    effect_disposition, effect_island_geometry, effect_subtree_island_geometry, EffectDisposition,
    EffectIslandGeometry, EffectSubtreeBoundsPlan, EffectSubtreeLimitations,
    EffectSubtreeProjection, NoEffects, PdfEffectRasterizer, RasterIsland, MAX_EFFECT_ISLAND_PX,
};
pub(crate) use effects::{
    paint_payload_bytes, path_payload_header_bytes, prop_value_payload_bytes,
    sub_path_payload_bytes,
    text_paragraph_payload_header_bytes, text_payload_header_bytes, text_span_payload_bytes,
    vec_storage,
};
pub use emitter::{emit_pdf, emit_slice_region_pdf};
pub(crate) use emitter::{
    emit_pdf_with_resource_limits, emit_slice_region_pdf_with_resource_limits,
};
pub(crate) use image::PdfImageMemoryBudget;
pub use image::{NoImages, PdfImageResolution, PdfImageResolver};
pub use report::{
    Degradation, DegradationCode, DegradationStatus, ExportReport, PdfExportError,
    PdfExportFailure, PdfTerminalStatus,
};

pub use font_embed::{
    fs_type_prohibits_embedding, reconstruct_sfnt, FontEmbedError, PdfFontEmbedder,
    SkiaTypefaceEmbedder,
};

/// Shared walk state. `text_layouts` + `report` are the mutable slots (disjoint
/// fields, so a text node can read its `&mut CachedText` and record a degradation
/// in the same visit). Mirrors the raster `PaintPass` role without Skia-canvas
/// coupling. Lives here (the parent) so every child pass module reads its private
/// fields, exactly how `render/paint/mod.rs` holds `PaintPass` for its `walk` /
/// `fills` children.
struct EmitCtx<'a> {
    pool: &'a ShapesPool,
    modifiers: &'a Modifiers,
    images: &'a dyn PdfImageResolver,
    /// Per-export materialization cache. A document may draw the same registered
    /// asset thousands of times; splitting, hashing and compressing its RGBA is
    /// asset work, not node work.
    image_cache: HashMap<u32, image::PdfImageMaterialization>,
    effects: &'a dyn PdfEffectRasterizer,
    text_layouts: &'a mut HashMap<u32, CachedText>,
    embedder: &'a mut dyn PdfFontEmbedder,
    report: &'a mut ExportReport,
    /// Typed framing owns guide paintability and region composition policy.
    framing: ExportFraming,
    /// Set the moment a face proves unembeddable — the walk stops emitting body
    /// content and `emit_pdf` returns this error instead of serializing.
    hard_error: Option<PdfExportError>,
}

#[cfg(test)]
mod tests;
