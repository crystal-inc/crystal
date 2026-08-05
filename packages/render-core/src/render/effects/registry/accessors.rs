//! Focused readers over the effect registry.
//!
//! Callers ask a question ("does this shape claim a bleed margin?") rather than
//! naming kinds. Mirrors `@repo/engine`'s `typeConfig/accessors` — the point is
//! that adding a kind changes the registry and nothing else.

use crate::scene::paint_data::{Effect, EffectKind};
use crate::scene::shape::Shape;

use super::definitions::definition_of;
use super::types::{
    BleedContribution, EffectDefinition, EffectScope, LodGate, PdfEmission, ReachContribution,
    SnapshotFidelity,
};

/// The definition for one effect.
#[inline]
pub fn effect_definition(effect: &Effect) -> &'static EffectDefinition {
    definition_of(effect.kind)
}

/// The definition for a kind, for callers holding no effect instance.
#[inline]
pub fn definition_for_kind(kind: EffectKind) -> &'static EffectDefinition {
    definition_of(kind)
}

/// The visible effects on `shape` that act at `scope`, in array order.
///
/// Array order is the authored stacking order, which the paint sites rely on:
/// the first drop shadow is bottom-most, the last inner shadow top-most.
pub fn effects_in_scope(
    shape: &Shape,
    scope: EffectScope,
) -> impl Iterator<Item = &Effect> + '_ {
    shape
        .effects
        .iter()
        .filter(move |e| e.visible && definition_of(e.kind).scope == scope)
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
