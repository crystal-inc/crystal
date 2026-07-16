// Direct vector-PDF emitter (Task 5.3): walks the render-core scene mirror and
// emits a resolution-independent PDF via krilla, sharing the raster export's
// traversal + geometry helpers (no display-list wire).
pub mod emitter;
// Font embedding (Task 5.4): reassembles each laid-out run's Skia face into an
// embeddable krilla `Font` so text is subset-EMBEDDED (not filled outlines), with
// honest hard errors for faces that can't / may not be embedded.
pub mod font_embed;

pub use emitter::{
    effect_disposition, effect_island_geometry, emit_pdf, Degradation, DegradationCode,
    DegradationStatus, EffectDisposition, EffectIslandGeometry, ExportReport, NoEffects, NoImages,
    PdfEffectRasterizer, PdfExportError, PdfImageResolver, RasterIsland, MAX_EFFECT_ISLAND_PX,
};
pub use font_embed::{
    fs_type_prohibits_embedding, reconstruct_sfnt, FontEmbedError, PdfFontEmbedder,
    SkiaTypefaceEmbedder,
};
