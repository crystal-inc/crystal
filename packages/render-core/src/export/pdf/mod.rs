// Direct vector-PDF emitter (Task 5.3): walks the render-core scene mirror and
// emits a resolution-independent PDF via krilla, sharing the raster export's
// traversal + geometry helpers (no display-list wire).
pub mod emitter;

pub use emitter::{
    emit_pdf, Degradation, DegradationCode, ExportReport, NoImages, PdfExportError,
    PdfImageResolver,
};
