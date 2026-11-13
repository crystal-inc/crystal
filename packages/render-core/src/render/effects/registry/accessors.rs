//! Focused readers over the effect registry.
//!
//! Callers ask a question ("does this shape claim a bleed margin?") rather than
//! naming kinds. Mirrors `@repo/engine`'s `typeConfig/accessors` — the point is
//! that adding a kind changes the registry and nothing else.

use crate::scene::paint_data::{Effect, EffectKind};

use super::definitions::definition_of;
use super::types::{
    BleedContribution, EffectDefinition, EffectInput, EffectScope, LodGate, PdfEmission,
    ReachContribution, SnapshotFidelity,
};

/// The definition for a kind, for callers holding no effect instance.
#[inline]
pub fn definition_for_kind(kind: EffectKind) -> &'static EffectDefinition {
    definition_of(kind)
}

/// Whether any visible effect on `shape` reads or writes past the tile edge, and
/// so obliges the bake to carry a bleed margin.
pub fn claims_bleed_margin(effect: &Effect) -> bool {
    matches!(
        definition_of(effect.kind).bleed,
        BleedContribution::BlurExtent
    )
}

/// Whether `effect` is dropped when the shadow level-of-detail gate is off.
pub fn hidden_without_shadows(effect: &Effect) -> bool {
    matches!(definition_of(effect.kind).lod, LodGate::WithShadows)
}

/// Whether `effect` forces the layered blur route.
pub fn blocks_blur_fusion(effect: &Effect) -> bool {
    definition_of(effect.kind).blocks_blur_fusion
}

/// Whether a text node's glyphs cast `effect`.
pub fn shadows_text_glyphs(effect: &Effect) -> bool {
    definition_of(effect.kind).shadows_text_glyphs
}

/// How `effect` reaches outside the node's transform box.
pub fn reach_contribution(effect: &Effect) -> ReachContribution {
    definition_of(effect.kind).reach
}

/// Whether `effect` wraps the node's body and descendants as one filtered layer.
pub fn wraps_subtree(effect: &Effect) -> bool {
    matches!(definition_of(effect.kind).scope, EffectScope::AroundSubtree)
}

/// Whether `effect` reads content behind its node, so baking it into an isolated
/// snapshot surface would sample transparency instead of the page.
///
/// The component-instance snapshot asks this before promoting a variant: a
/// variant carrying such an effect stays on the inline paint path, where the
/// real backdrop exists. No amount of surface padding substitutes for it.
pub fn requires_live_backdrop(effect: &Effect) -> bool {
    matches!(
        definition_of(effect.kind).snapshot,
        SnapshotFidelity::RequiresLiveBackdrop
    )
}

/// Whether a variant carrying `effect` may be baked into an instance snapshot
/// at all. An effect that reads the live backdrop, or that changes from frame
/// to frame on its own, keeps its variant on the inline paint path.
pub fn bakes_into_snapshot(effect: &Effect) -> bool {
    matches!(
        definition_of(effect.kind).snapshot,
        SnapshotFidelity::Bakeable
    )
}

/// Whether `effect` is drawn from an offscreen image of its node's subtree
/// rather than from the canvas — the walk then draws the effect from that
/// image instead of painting the subtree.
pub fn reads_node_image(effect: &Effect) -> bool {
    matches!(definition_of(effect.kind).input, EffectInput::NodeImage)
}

/// Whether a node carrying `effect` must be raster-isolated for vector PDF.
pub fn requires_pdf_raster(effect: &Effect) -> bool {
    matches!(definition_of(effect.kind).pdf, PdfEmission::Rasterize)
}

/// Whether a vector PDF emit loses `effect` outright, so the emitter reports a
/// degradation instead of pretending the export is faithful.
pub fn degrades_in_pdf(effect: &Effect) -> bool {
    matches!(
        definition_of(effect.kind).pdf,
        PdfEmission::VectorWithoutEffect
    )
}
