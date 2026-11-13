//! Per-effect behaviour, stated once.
//!
//! See `types.rs` for the questions each kind answers and `definitions.rs` for
//! the answers. Callers go through `accessors.rs`.

mod accessors;
mod definitions;
mod types;

pub use accessors::{
    bakes_into_snapshot, blocks_blur_fusion, claims_bleed_margin, definition_for_kind,
    degrades_in_pdf, hidden_without_shadows, reach_contribution, reads_node_image,
    requires_live_backdrop, requires_pdf_raster, shadows_text_glyphs, wraps_subtree,
};
pub use types::{
    BleedContribution, EffectApplication, EffectDefinition, EffectInput, EffectScope, LodGate,
    PdfEmission, ReachContribution, SnapshotFidelity,
};
