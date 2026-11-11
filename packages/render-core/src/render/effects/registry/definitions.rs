//! The per-kind effect registry — one entry per `EffectKind`, exhaustive.
//!
//! Adding a kind means adding its row here, and the compiler will not let that
//! be skipped: `definition_of` matches without a fallback arm, so a new variant
//! fails to compile until every question below has an answer.

use crate::scene::paint_data::EffectKind;

use super::types::{
    BleedContribution, EffectApplication, EffectDefinition, EffectScope, LodGate, PdfEmission,
    ReachContribution, SnapshotFidelity,
};

/// A shadow cast onto whatever is behind the node: it sits below the body, casts
/// past the silhouette, and is a geometric filter, so it needs painted bounds
/// but no bleed margin. Cannot be expressed as vector in PDF.
const DROP_SHADOW: EffectDefinition = EffectDefinition {
    application: EffectApplication::Draw,
    scope: EffectScope::UnderBody,
    reach: ReachContribution::OffsetShadowTail,
    bleed: BleedContribution::None,
    lod: LodGate::WithShadows,
    blocks_blur_fusion: true,
    shadows_text_glyphs: true,
    snapshot: SnapshotFidelity::Bakeable,
    pdf: PdfEmission::Rasterize,
};

/// The inverse: clipped INTO the silhouette, so it never leaves the box.
///
/// `OverSubtree` rather than the CSS `OverBody` — see the note on that variant.
const INNER_SHADOW: EffectDefinition = EffectDefinition {
    application: EffectApplication::Draw,
    scope: EffectScope::OverSubtree,
    reach: ReachContribution::None,
    bleed: BleedContribution::None,
    lod: LodGate::WithShadows,
    blocks_blur_fusion: true,
    shadows_text_glyphs: false,
    snapshot: SnapshotFidelity::Bakeable,
    pdf: PdfEmission::Rasterize,
};

/// Blurs the node together with its descendants, so it wraps the whole subtree
/// and writes its tail outside the box. Not LOD-gated: unlike a shadow it
/// changes the shape's own appearance, so dropping it would misrepresent the
/// document rather than merely simplify it.
const LAYER_BLUR: EffectDefinition = EffectDefinition {
    application: EffectApplication::Layer,
    scope: EffectScope::AroundSubtree,
    reach: ReachContribution::UniformBlurTail,
    bleed: BleedContribution::BlurExtent,
    lod: LodGate::Always,
    blocks_blur_fusion: false,
    shadows_text_glyphs: false,
    snapshot: SnapshotFidelity::Bakeable,
    pdf: PdfEmission::Rasterize,
};

/// Blurs what is BEHIND the node and lets the body paint over the result, so it
/// draws only inside the silhouette (no outward reach) while reading well past
/// it (a bleed margin).
///
/// Emitted as plain vector in PDF: a backdrop filter has no vector equivalent
/// there, and raster isolation cannot supply one either, because an island bakes
/// the node's OWN subtree and the backdrop is by definition everything outside
/// it. Rasterizing would trade the node's vector fidelity for a blur of an empty
/// backdrop. The body is emitted and the lost frosting is reported as a
/// structured degradation instead.
const BACKGROUND_BLUR: EffectDefinition = EffectDefinition {
    application: EffectApplication::Layer,
    scope: EffectScope::BehindBody,
    reach: ReachContribution::None,
    bleed: BleedContribution::BlurExtent,
    lod: LodGate::Always,
    blocks_blur_fusion: true,
    shadows_text_glyphs: false,
    snapshot: SnapshotFidelity::RequiresLiveBackdrop,
    pdf: PdfEmission::VectorWithoutEffect,
};

/// A user-authored program effect. INERT until the program store lands (a later
/// P3 task sets real values): no reach, no bleed, nothing painted.
const PROGRAM: EffectDefinition = EffectDefinition {
    application: EffectApplication::Draw,
    scope: EffectScope::OverSubtree,
    reach: ReachContribution::None,
    bleed: BleedContribution::None,
    lod: LodGate::Always,
    blocks_blur_fusion: false,
    shadows_text_glyphs: false,
    snapshot: SnapshotFidelity::Bakeable,
    pdf: PdfEmission::VectorWithoutEffect,
};

/// The registry. Exhaustive by construction — a new `EffectKind` variant does
/// not compile until it is given a row.
pub const fn definition_of(kind: EffectKind) -> &'static EffectDefinition {
    match kind {
        EffectKind::DropShadow => &DROP_SHADOW,
        EffectKind::InnerShadow => &INNER_SHADOW,
        EffectKind::Blur => &LAYER_BLUR,
        EffectKind::BackgroundBlur => &BACKGROUND_BLUR,
        EffectKind::Program => &PROGRAM,
    }
}
