#![cfg(all(feature = "metal", not(target_os = "emscripten")))]

use render_core::export::pdf::{PdfExportError, PdfExportFailure};
use render_core::native_api::PdfExportOutcome;

#[test]
fn native_pdf_outcome_preserves_every_typed_terminal_failure() {
    for error in [
        PdfExportError::SceneWalkLimit,
        PdfExportError::SceneCycle,
        PdfExportError::ResourceBytes,
        PdfExportError::UnknownNode,
        PdfExportError::HiddenRoot,
        PdfExportError::EmptyBounds,
        PdfExportError::Unsupported("font-bytes-unavailable"),
        PdfExportError::Serialization,
    ] {
        assert_eq!(
            PdfExportOutcome::from(Err(PdfExportFailure::from(error))),
            PdfExportOutcome::Failed(PdfExportFailure::from(error)),
        );
    }
}
