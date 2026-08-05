//! Per-effect behaviour, stated once.
//!
//! See `types.rs` for the questions each kind answers and `definitions.rs` for
//! the answers. Callers go through `accessors.rs`.

mod accessors;
mod definitions;
mod types;

pub use accessors::{
    blocks_blur_fusion, claims_bleed_margin, definition_for_kind, degrades_in_pdf,
    effect_definition, effects_in_scope, hidden_without_shadows, reach_contribution,
    requires_live_backdrop, requires_pdf_raster, shadows_text_glyphs,
};
pub use types::{
    BleedContribution, EffectApplication, EffectDefinition, EffectScope, LodGate, PdfEmission,
    ReachContribution, SnapshotFidelity,
};
