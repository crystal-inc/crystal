//! Painted reach: how far a shape's paint (stroke outset + effect padding +
//! arrowhead/text-stroke reach) extends past its transform box. The ONE shared
//! reach used by BOTH twins (tile indexing + per-tile cull) so the dirty
//! footprint and painted pixels can't drift. Engine parity with
//! `bounds.ts getNodeRotatedVisualBounds`.

use crate::render::arrows::ARROWHEAD_LENGTH;
use crate::scene::paint_data::{ArrowheadKind, StrokePosition};
use crate::scene::shape::{Kind, Shape};

/// How far this shape's PAINT reaches outside its transform box, in
/// local/world units (ancestor scale is 1 on the wire). ENGINE PARITY
/// (`bounds.ts getNodeRotatedVisualBounds`): **stroke outset + effect
/// padding, SUMMED** — a stroke-ring shadow reaches
/// `stroke_outset + offset + radius + spread` past the box, so a max of the
/// two categories under-covers it; the engine sums for exactly this reason.
///
/// * **stroke outset** — inside → 0, center → w/2, outside → w, max over
///   visible strokes (engine: `bounds.ts getNodeStrokeOutset`);
/// * **effect padding** — `radius + spread + max(|off.x|, |off.y|)`, max over
///   ALL visible effects, blur included (EXACTLY the engine
///   `getEffectPadding` formula — parity required by matrix §4 / spec §14.7);
/// * **arrowhead reach** — heads draw past the polyline bbox (wings reach
///   `ARROWHEAD_LENGTH` back from the tip at ±30°, lateral ≈ 6: 10·sin 30° =
///   5 off-axis + half the fixed `ARROWHEAD_STROKE_WIDTH` = 2 wing stroke;
///   circle dots r = `ARROWHEAD_LENGTH / 2`), so any present head on a shape
///   with a visible stroke contributes a conservative `ARROWHEAD_LENGTH`.
///   The engine has no arrowhead concept, so this component has no parity
///   anchor — it competes by MAX against the sum: heads are excluded from
///   shadow geometry in v1 (they cast no shadow), so their reach is
///   independent of effects and never needs to stack on the padding.
///
/// This is the ONE shared reach function used by BOTH twins — tile indexing
/// (`wasm_api::update_subtree_tiles`) and the per-tile paint cull
/// (`paint.rs::paint_subtree`) — so the dirty footprint and the painted
/// pixels can't drift apart (closes the KNOWN CULLING GAP, C.1 step 1b).
///
/// KNOWN v1 LIMIT (documented, engine has the same shape): the padding is
/// PER-NODE. A layer blur on a container pads the container's own box only —
/// a child protruding far outside a blurred non-clipping frame can bleed its
/// blur past the padded bounds. Engine parity over completeness.
pub fn painted_outset(shape: &Shape) -> f32 {
    let mut stroke_outset: f32 = 0.0;
    let mut has_paintable_stroke = false;
    for stroke in shape.strokes.iter().filter(|s| s.visible) {
        if stroke.width > 0.0 {
            has_paintable_stroke = true;
        }
        let outset = match stroke.position {
            StrokePosition::Outside => stroke.width,
            StrokePosition::Center => stroke.width * 0.5,
            StrokePosition::Inside => 0.0,
        };
        stroke_outset = stroke_outset.max(outset);
    }

    let mut effect_padding: f32 = 0.0;
    for effect in shape.effects.iter().filter(|e| e.visible) {
        // C.2 DECISION (engine parity): ALL visible effect kinds pad, INCLUDING
        // InnerShadow — the engine's `getEffectPadding` (bounds.ts) iterates
        // every visible effect with no kind filter. An inner shadow never
        // paints OUTSIDE the silhouette (SrcIn-clipped), so this is harmless
        // over-padding: a few extra tiles may be scheduled/cull-passed, but no
        // pixel is missed. We KEEP parity over a micro-optimization so the
        // dirty footprint can't drift from the engine's bounds.
        let offset_reach = effect.offset.0.abs().max(effect.offset.1.abs());
        effect_padding = effect_padding.max(effect.radius + effect.spread + offset_reach);
    }

    // SUM, not max (engine parity — see the doc comment): the shadow of a
    // stroke ring lands `stroke_outset + effect_padding` past the box.
    let mut reach = stroke_outset + effect_padding;

    // Text strokes (B.9) paint a stroked foreground over the glyphs, reaching
    // ~stroke width outside the glyph edges. Fold the max visible stroke width
    // into the reach so a stroked heading's overhang tiles are scheduled dirty
    // (the glyph paint can extend up to stroke.width beyond the transform box
    // on each side). A text stroke isn't a normal `getNodeStrokeOutset` path,
    // so it's an extra reach term maxed against the base (consistent with how
    // arrowhead reach is folded in below).
    let text_stroke_reach = if matches!(shape.kind, Kind::Text) {
        shape
            .strokes
            .iter()
            .filter(|s| s.visible)
            .map(|s| s.width)
            .fold(0.0_f32, f32::max)
    } else {
        0.0
    };
    reach = reach.max(text_stroke_reach);

    if has_paintable_stroke {
        if let Some(points) = &shape.points {
            if points.start_arrowhead != ArrowheadKind::None
                || points.end_arrowhead != ArrowheadKind::None
            {
                reach = reach.max(ARROWHEAD_LENGTH);
            }
        }
    }

    reach
}
