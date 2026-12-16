//! Component Set wrapper: the editor-only dashed outline of a set holding two
//! or more variants. It paints over the set's own subtree in the content walk,
//! so later siblings cover it like any other layer. Exports never paint it.

use skia_safe::{Canvas, Color, Rect};

use crate::render::primitives::{draw_dashed_rounded_rect, DashedRoundedRect};
use crate::scene::modifiers::EffectiveLocal;

/// `COMPONENT_SELECTION_COLOR` in `packages/renderer/src/config.ts` (ARGB here).
const OUTLINE_COLOR: Color = Color::new(0xFF_97_47_FF);
/// World units: the wrapper scales with the canvas, like the set it wraps.
pub(super) const CORNER_RADIUS_WORLD: f32 = 8.0;
pub(super) const DASH_WORLD: f32 = 8.0;
pub(super) const GAP_WORLD: f32 = 4.0;
pub(super) const STROKE_WORLD: f32 = 1.0;

/// Draw the wrapper in the set's local space, inset by half its stroke so the
/// set's own clip and painted bounds already contain it.
pub(super) fn draw_component_set_outline(
    canvas: &Canvas,
    eff: &EffectiveLocal,
    opacity: f32,
    anti_alias: bool,
) {
    let inset = STROKE_WORLD / 2.0;
    draw_dashed_rounded_rect(
        canvas,
        &DashedRoundedRect {
            rect: Rect::from_wh(eff.w, eff.h).with_inset((inset, inset)),
            corner_radius: CORNER_RADIUS_WORLD - inset,
            dash_length: DASH_WORLD,
            gap_length: GAP_WORLD,
            stroke_width: STROKE_WORLD,
            color: OUTLINE_COLOR,
            opacity,
            anti_alias,
        },
    );
}
