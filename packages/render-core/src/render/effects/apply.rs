//! Applying a node's effects at one point in the paint walk.
//!
//! The walk says WHEN ("I am about to paint the body", "I have finished the
//! children"); the registry says which effects belong there. Nothing here names
//! a kind to decide placement — that lives in `registry::definitions` — so
//! giving a new effect a different position is a one-word change there rather
//! than an edit to the recursive paint walk.

use skia_safe::{Canvas, Rect};

use crate::scene::modifiers::EffectiveLocal;
use crate::scene::paint_data::EffectKind;
use crate::scene::shape::Shape;

use super::backdrop::push_background_blur;
use super::blur::push_layer_blurs;
use super::drop_shadow::draw_drop_shadows;
use super::inner_shadow::draw_inner_shadows;
use super::registry::{definition_for_kind, EffectApplication, EffectScope};

/// Every kind, so a scope pass can ask each whether it belongs here. Tied to the
/// exhaustive registry match, which is what refuses to compile for a new variant.
const ALL_KINDS: [EffectKind; 4] = [
    EffectKind::DropShadow,
    EffectKind::InnerShadow,
    EffectKind::Blur,
    EffectKind::BackgroundBlur,
];

fn acts_here(
    shape: &Shape,
    kind: EffectKind,
    scope: EffectScope,
    application: EffectApplication,
) -> bool {
    let definition = definition_for_kind(kind);
    definition.scope == scope
        && definition.application == application
        && shape.effects.iter().any(|e| e.visible && e.kind == kind)
}

/// Paint the DRAWN effects that act at `scope`.
///
/// Each painter still walks the shape's own effect array and filters to its
/// kind, which is what preserves authored stacking order within a kind — and
/// lets an inner shadow build its silhouette once for all of its effects
/// instead of once per effect.
pub fn draw_effects_at(
    canvas: &Canvas,
    shape: &Shape,
    eff: &EffectiveLocal,
    scope: EffectScope,
    world_opacity: f32,
) {
    for kind in ALL_KINDS {
        if !acts_here(shape, kind, scope, EffectApplication::Draw) {
            continue;
        }
        match kind {
            EffectKind::DropShadow => draw_drop_shadows(canvas, shape, eff, world_opacity),
            EffectKind::InnerShadow => draw_inner_shadows(canvas, shape, eff, world_opacity),
            // Layered kinds never reach here — `acts_here` filtered on the
            // application axis — but the arm is spelled out so a kind that
            // changes axis cannot slip through silently.
            EffectKind::Blur | EffectKind::BackgroundBlur => {}
        }
    }
}

/// Open the LAYERED effects that act at `scope`, returning how many canvas saves
/// the caller must restore when that scope closes.
pub fn push_effect_layers_at(
    canvas: &Canvas,
    shape: &Shape,
    eff: &EffectiveLocal,
    scope: EffectScope,
    sigma_cap: f32,
    bounds: Option<Rect>,
) -> usize {
    let mut pushed = 0;
    for kind in ALL_KINDS {
        if !acts_here(shape, kind, scope, EffectApplication::Layer) {
            continue;
        }
        pushed += match kind {
            EffectKind::Blur => push_layer_blurs(canvas, shape, sigma_cap, bounds),
            EffectKind::BackgroundBlur => push_background_blur(canvas, shape, eff, sigma_cap),
            EffectKind::DropShadow | EffectKind::InnerShadow => 0,
        };
    }
    pushed
}
