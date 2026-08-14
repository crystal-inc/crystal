//! Painted reach: how far a shape's paint (stroke outset + effect write-extent +
//! arrowhead/text-stroke reach) extends past its transform box. The ONE shared
//! reach used by BOTH twins (tile indexing + per-tile cull) so the dirty
//! footprint and painted pixels can't drift.
//!
//! PER-SIDE + 3σ (audit BLOK 4 / P3 — a DELIBERATE departure from the engine's
//! `getEffectPadding` formula). Two corrections over the historical
//! engine-parity scalar:
//!
//! * **Blur write-extent is 1.5·radius, not radius.** Our shadow/blur σ is
//!   `radius / 2` (`shadow_sigma`, mainstream-tool-parity goldens) and a Gaussian writes
//!   out to ~3σ — so the painted tail reaches `1.5 × radius` past the
//!   silhouette. Inflating by `radius` under-covered the faint 2σ..3σ band: a
//!   large shadow whose box+radius ended just before a tile boundary was never
//!   indexed into the next tile, and its outer tail was CLIPPED dead at the
//!   tile edge (with effects baking INTO tiles, the twins are the only thing
//!   standing between a far tail and a visible straight cut).
//! * **Per-side, not uniform.** A drop shadow's offset pushes its write extent
//!   to ONE side; padding all four sides by `offset + radius + spread`
//!   over-covered the back side (wasted tiles) while the engine variant
//!   (`radius + spread + max|offset|`) under-covered the front side. The
//!   per-side reach is exact per edge; the scalar [`painted_outset`] folds it
//!   by max for consumers that only need a bound.
//!
//! The engine's TS bounds (`bounds.ts getNodeRotatedVisualBounds`) keep their
//! own formula for hit-test/selection — those care about the PERCEPTIBLE box,
//! not the filter's write extent, so the divergence is intentional and only
//! affects render-core's internal dirty space.

use crate::render::arrows::ARROWHEAD_LENGTH;
use crate::scene::paint_data::{ArrowheadKind, StrokePosition};

use super::registry::{reach_contribution, wraps_subtree, ReachContribution};
use crate::scene::shape::{Kind, Shape};

/// A Gaussian blur's write extent past the silhouette: 3σ at σ = radius/2 (see
/// `shadow_sigma` — kept in lockstep by the `blur_write_reach_is_three_sigma`
/// test so the two can't drift).
#[inline]
fn blur_write_reach(radius: f32) -> f32 {
    radius * 1.5
}

/// Per-side painted reach in LOCAL units — `[left, top, right, bottom]`: how far
/// this shape's paint extends past each edge of its transform box.
///
/// * **stroke outset** — inside → 0, center → w/2, outside → w, max over
///   visible strokes; uniform (a stroke band rings the silhouette).
/// * **drop shadow** — per side: `grow = spread + 1.5·radius` (the dilate +
///   Gaussian write extent), then `left = max(0, −off.x + grow)`,
///   `right = max(0, off.x + grow)`, same for top/bottom with `off.y`; max
///   over visible drop shadows. The offset is LOCAL (it rides inside the
///   node's matrix scope), so callers inflate the LOCAL rect BEFORE mapping
///   to a world AABB — under rotation the shadow rotates with the node.
/// * **layer blur** — symmetric `1.5·radius` on every side (it wraps the
///   node's whole scope).
/// * **inner shadow / backgroundBlur** — 0 outward: an inner shadow is
///   SrcIn-clipped to the silhouette, and a backdrop filter draws only inside
///   it. A backdrop filter READS past the box, but reach is a WRITE-extent
///   budget — its read is covered by the tile bleed margin instead.
/// * **stroke + shadow SUM** (not max): a stroke-ring's shadow lands
///   `stroke_outset + shadow reach` past the box.
/// * **text-stroke / arrowhead reach** — uniform, folded by max (see
///   [`painted_outset`]'s doc).
///
/// KNOWN v1 LIMIT (unchanged): the reach is PER-NODE. A layer blur on a
/// container pads the container's own box only — a child protruding far
/// outside a blurred non-clipping frame can bleed its blur past the padded
/// bounds.
pub fn painted_outset_per_side(shape: &Shape) -> [f32; 4] {
    painted_outset_per_side_where(shape, |_| true, true)
}

/// Reach belonging to the node's own body. Effects that wrap the whole subtree
/// are excluded because their reach is applied after descendant bounds are
/// unioned by subtree-isolation consumers.
pub fn body_painted_outset_per_side(shape: &Shape) -> [f32; 4] {
    painted_outset_per_side_where(shape, |effect| !wraps_subtree(effect), true)
}

/// Reach contributed by effects that wrap the complete subtree, without the
/// node's stroke/body reach. Apply this once to the union of body + descendants.
pub fn subtree_effect_outset_per_side(shape: &Shape) -> [f32; 4] {
    painted_outset_per_side_where(shape, wraps_subtree, false)
}

fn painted_outset_per_side_where(
    shape: &Shape,
    include_effect: impl Fn(&crate::scene::paint_data::Effect) -> bool,
    include_body_reach: bool,
) -> [f32; 4] {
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

    // [left, top, right, bottom] effect write-extent, max over visible effects.
    let mut fx = [0.0_f32; 4];
    for effect in shape
        .effects
        .iter()
        .filter(|effect| effect.visible && include_effect(effect))
    {
        match reach_contribution(effect) {
            // Displaced per side by the effect's local offset, so a shadow
            // pushed right reaches further right and less far left.
            ReachContribution::OffsetShadowTail => {
                let grow = effect.spread + blur_write_reach(effect.radius);
                let (dx, dy) = effect.offset;
                fx[0] = fx[0].max((-dx + grow).max(0.0));
                fx[1] = fx[1].max((-dy + grow).max(0.0));
                fx[2] = fx[2].max((dx + grow).max(0.0));
                fx[3] = fx[3].max((dy + grow).max(0.0));
            }
            ReachContribution::UniformBlurTail => {
                let reach = blur_write_reach(effect.radius);
                for side in &mut fx {
                    *side = side.max(reach);
                }
            }
            // Confined to the silhouette: an inner shadow is clipped into it and
            // a backdrop filter draws only inside it. A backdrop filter READS
            // past the box, but reach is a WRITE-extent budget — its read is
            // covered by the tile bleed margin instead.
            ReachContribution::None => {}
        }
    }

    // SUM stroke + effect per side: the shadow of a stroke ring lands
    // `stroke_outset + write extent` past the box.
    let body_stroke_outset = if include_body_reach {
        stroke_outset
    } else {
        0.0
    };
    let mut reach = fx.map(|side| body_stroke_outset + side);

    // Text strokes (B.9) paint a stroked foreground over the glyphs, reaching
    // ~stroke width outside the glyph edges on every side — an extra uniform
    // term maxed against the base (it isn't a `getNodeStrokeOutset` path).
    if include_body_reach && matches!(shape.kind, Kind::Text) {
        let text_stroke_reach = shape
            .strokes
            .iter()
            .filter(|s| s.visible)
            .map(|s| s.width)
            .fold(0.0_f32, f32::max);
        for side in &mut reach {
            *side = side.max(text_stroke_reach);
        }
    }

    // Arrowheads draw past the polyline bbox (wings reach `ARROWHEAD_LENGTH`
    // back from the tip at ±30°; circle dots r = length/2) — a conservative
    // uniform term maxed against the base: heads are excluded from shadow
    // geometry in v1 (they cast no shadow), so their reach never needs to
    // stack on the effect extent.
    if include_body_reach && has_paintable_stroke {
        if let Some(points) = &shape.points {
            if points.start_arrowhead != ArrowheadKind::None
                || points.end_arrowhead != ArrowheadKind::None
            {
                for side in &mut reach {
                    *side = side.max(ARROWHEAD_LENGTH);
                }
            }
        }
    }

    reach
}

/// Scalar painted reach: the max over [`painted_outset_per_side`]'s four sides.
/// The uniform bound for consumers that don't need per-edge precision — the
/// sub-pixel cull, eviction interest classification, variant overlap, font
/// visibility, and the content-invalidation regions (which operate on an
/// ALREADY-MAPPED world AABB, where a per-side inflate would be wrong under
/// rotation anyway). The load-bearing twins (tile indexing + per-tile cull)
/// use the per-side variant on the LOCAL rect instead.
pub fn painted_outset(shape: &Shape) -> f32 {
    let [l, t, r, b] = painted_outset_per_side(shape);
    l.max(t).max(r).max(b)
}
