//! Painted reach: how far a shape's paint (stroke outset + effect write-extent +
//! arrowhead/text-stroke reach) extends past its transform box. The ONE shared
//! reach used by BOTH twins (tile indexing + per-tile cull) so the dirty
//! footprint and painted pixels can't drift.
//!
//! PER-SIDE + 3σ (audit BLOK 4 / P3: a DELIBERATE departure from the engine's
//! `getEffectPadding` formula). Two corrections over the historical
//! engine-parity scalar:
//!
//! * **Blur write-extent is 1.5·radius, not radius.** Our shadow/blur σ is
//!   `radius / 2` (`shadow_sigma`, mainstream-tool-parity goldens) and a Gaussian writes
//!   out to ~3σ, so the painted tail reaches `1.5 × radius` past the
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
//! own formula for hit-test/selection. Those care about the PERCEPTIBLE box,
//! not the filter's write extent, so the divergence is intentional and only
//! affects render-core's internal dirty space.

use crate::render::arrows::ARROWHEAD_LENGTH;
use crate::scene::paint_data::{Effect, EndpointKind, PointsData, Stroke, StrokePosition};

use super::registry::{
    claims_bleed_margin, reach_contribution, reads_node_image, shadows_text_glyphs, wraps_subtree,
    ReachContribution,
};
use crate::scene::shape::{Kind, Shape};

/// A Gaussian blur's write extent past the silhouette: 3σ at σ = radius/2 (see
/// `shadow_sigma`: kept in lockstep by the `blur_write_reach_is_three_sigma`
/// test so the two can't drift).
#[cfg(not(feature = "blood"))]
#[inline]
fn blur_write_reach(radius: f32) -> f32 {
    radius * 1.5
}

/// Per-side painted reach in LOCAL units; `[left, top, right, bottom]`: how far
/// this shape's paint extends past each edge of its transform box.
///
/// * **stroke outset**: inside → 0, center → w/2, outside → w, max over
///   visible strokes; uniform (a stroke band rings the silhouette).
/// * **drop shadow**, per side: `grow = spread + 1.5·radius` (the dilate +
///   Gaussian write extent), then `left = max(0, −off.x + grow)`,
///   `right = max(0, off.x + grow)`, same for top/bottom with `off.y`; max
///   over visible drop shadows. The offset is LOCAL (it rides inside the
///   node's matrix scope), so callers inflate the LOCAL rect BEFORE mapping
///   to a world AABB: under rotation the shadow rotates with the node.
/// * **layer blur**: symmetric `1.5·radius` on every side, summed over
///   sequential filters and added after the complete body reach (it wraps the
///   node's whole scope).
/// * **inner shadow / backgroundBlur** (0 outward): an inner shadow is
///   SrcIn-clipped to the silhouette, and a backdrop filter draws only inside
///   it. A backdrop filter READS past the box, but reach is a WRITE-extent
///   budget: its read is covered by the tile bleed margin instead.
/// * **stroke + shadow SUM** (not max): a stroke-ring's shadow lands
///   `stroke_outset + shadow reach` past the box.
/// * **text-stroke / arrowhead reach**: uniform, folded by max (see
///   [`painted_outset`]'s doc).
///
/// This is the shape's own LOCAL reach. Hierarchical indexing adds the
/// transformed ancestor filter support to every descendant's painted bounds;
/// callers must not use this value alone for a complete subtree footprint.
pub fn painted_outset_per_side(shape: &Shape) -> [f32; 4] {
    painted_outset_per_side_where(&PaintReach::from(shape), |_| true, true)
}

/// Reach belonging to the node's own body. Effects that wrap the whole subtree
/// are excluded because their reach is applied after descendant bounds are
/// unioned by subtree-isolation consumers.
pub fn body_painted_outset_per_side(shape: &Shape) -> [f32; 4] {
    PaintReach::from(shape).body()
}

/// Reach contributed by effects that wrap the complete subtree, without the
/// node's stroke/body reach. Apply this once to the union of body + descendants.
pub fn subtree_effect_outset_per_side(shape: &Shape) -> [f32; 4] {
    PaintReach::from(shape).subtree()
}

/// The subtree effects that SAMPLE neighbouring tile pixels: what the tile
/// scratch margin must hold. An effect drawn from a node-local image of the
/// subtree samples its own image, so it reads no tile margin; it still widens
/// where its descendants' output may land (`subtree_effect_outset_per_side`).
pub fn subtree_sample_outset_per_side(shape: &Shape) -> [f32; 4] {
    painted_outset_per_side_where(
        &PaintReach::from(shape),
        |e| wraps_subtree(e) && !reads_node_image(e),
        false,
    )
}

/// What a node paints outside its box BEFORE its node-image effects: the
/// extent of the image those effects read (its own strokes and canvas
/// effects; descendants are added by the caller).
pub fn content_outset_per_side(shape: &Shape) -> [f32; 4] {
    painted_outset_per_side_where(&PaintReach::from(shape), |e| !reads_node_image(e), true)
}

/// Sample support for the node's filter chain, in local units. Subtree filters
/// compose sequentially; backdrop filters select their widest radius and then
/// feed that same subtree chain. The tile scratch covers output and input
/// support (6σ), twice the Gaussian's write support.
pub(crate) fn filter_sample_reach(shape: &Shape) -> f32 {
    let subtree = 2.0 * subtree_sample_outset_per_side(shape)[0];
    let backdrop = shape
        .effects
        .iter()
        .filter(|effect| effect.visible && claims_bleed_margin(effect) && !wraps_subtree(effect))
        .map(|effect| 2.0 * blur_write_reach(effect.radius.max(0.0)))
        .fold(0.0_f32, f32::max);
    subtree + backdrop
}

/// Borrow the paint geometry of an occurrence directly from its source or overrides.
pub(crate) struct PaintReach<'a> {
    pub kind: &'a Kind,
    pub strokes: &'a [Stroke],
    pub effects: &'a [Effect],
    pub points: Option<&'a PointsData>,
}

impl<'a> From<&'a Shape> for PaintReach<'a> {
    fn from(shape: &'a Shape) -> Self {
        Self {
            kind: &shape.kind,
            strokes: &shape.strokes,
            effects: &shape.effects,
            points: shape.points.as_ref(),
        }
    }
}

impl PaintReach<'_> {
    pub(crate) fn body(&self) -> [f32; 4] {
        painted_outset_per_side_where(self, |effect| !wraps_subtree(effect), true)
    }
    pub(crate) fn subtree(&self) -> [f32; 4] {
        painted_outset_per_side_where(self, wraps_subtree, false)
    }
}

#[cfg(not(feature = "blood"))]
fn painted_outset_per_side_where(
    shape: &PaintReach,
    include_effect: impl Fn(&Effect) -> bool,
    include_body_reach: bool,
) -> [f32; 4] {
    // An unpainted stroke/arrowhead and absent effects cannot extend the body.
    // Avoid running the per-side effect calculation for ordinary solid shapes.
    if shape.strokes.is_empty() && shape.effects.is_empty() {
        return [0.0; 4];
    }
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

    // Shadows are independent paint branches: union their support. Layer
    // filters compose sequentially around that union, so their support adds.
    let mut fx = [0.0_f32; 4];
    let mut filter_reach = 0.0;
    // A program effect's output covers what the node paints (box, strokes,
    // canvas effects) grown by its declared bleed: it adds to every side.
    let mut declared: f32 = 0.0;
    for effect in shape
        .effects
        .iter()
        .filter(|effect| effect.visible && include_effect(effect))
    {
        match reach_contribution(effect) {
            // Displaced per side by the effect's local offset, so a shadow
            // pushed right reaches further right and less far left.
            ReachContribution::OffsetShadowTail => {
                // Text shadows filter the glyph mask with blur and offset.
                // Only shape silhouettes apply the authored spread to the source.
                let spread = if matches!(shape.kind, Kind::Text) && shadows_text_glyphs(effect) {
                    0.0
                } else {
                    effect.spread
                };
                let grow = spread + blur_write_reach(effect.radius);
                let (dx, dy) = effect.offset;
                fx[0] = fx[0].max((-dx + grow).max(0.0));
                fx[1] = fx[1].max((-dy + grow).max(0.0));
                fx[2] = fx[2].max((dx + grow).max(0.0));
                fx[3] = fx[3].max((dy + grow).max(0.0));
            }
            ReachContribution::UniformBlurTail => {
                filter_reach += blur_write_reach(effect.radius.max(0.0));
            }
            ReachContribution::DeclaredBleed => {
                let bleed = effect.program.as_ref().map_or(0.0, |p| p.bleed);
                if bleed.is_finite() {
                    declared = declared.max(bleed.max(0.0));
                }
            }
            // Confined to the silhouette: an inner shadow is clipped into it and
            // a backdrop filter draws only inside it. A backdrop filter READS
            // past the box, but reach is a WRITE-extent budget: its read is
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
    // ~stroke width outside the glyph edges on every side: an extra uniform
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
    // back from the tip at ±30°; circle dots r = length/2); a conservative
    // uniform term maxed against the base: heads are excluded from shadow
    // geometry in v1 (they cast no shadow), so their reach never needs to
    // stack on the effect extent.
    if include_body_reach && has_paintable_stroke {
        if let Some(points) = shape.points {
            if points.start_endpoint != EndpointKind::None
                || points.end_endpoint != EndpointKind::None
            {
                for side in &mut reach {
                    *side = side.max(ARROWHEAD_LENGTH);
                }
            }
        }
    }

    reach.map(|side| side + filter_reach + declared)
}

/// Scalar painted reach: the max over [`painted_outset_per_side`]'s four sides.
/// The uniform bound for consumers that don't need per-edge precision: the
/// sub-pixel cull, eviction interest classification, variant overlap, font
/// visibility, and the content-invalidation regions (which operate on an
/// ALREADY-MAPPED world AABB, where a per-side inflate would be wrong under
/// rotation anyway). The load-bearing twins (tile indexing + per-tile cull)
/// use the per-side variant on the LOCAL rect instead.
pub fn painted_outset(shape: &Shape) -> f32 {
    let [l, t, r, b] = painted_outset_per_side(shape);
    l.max(t).max(r).max(b)
}

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodReachStroke {
    width: f32,
    position: u8,
}

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodReachEffect {
    radius: f32,
    spread: f32,
    x: f32,
    y: f32,
    bleed: f32,
    contribution: u8,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_effect_blur_reach(radius: f32) -> f32;
    fn crystal_paint_effect_reach(
        strokes: *const BloodReachStroke,
        strokes_len: usize,
        effects: *const BloodReachEffect,
        effects_len: usize,
        include_body: bool,
        is_text: bool,
        arrowhead_reach: f32,
        result: *mut f32,
        result_len: usize,
    );
}

#[cfg(feature = "blood")]
fn blur_write_reach(radius: f32) -> f32 {
    // SAFETY: this export accepts only a scalar.
    crate::blood::checked(|| unsafe { crystal_paint_effect_blur_reach(radius) })
}

#[cfg(feature = "blood")]
fn painted_outset_per_side_where(
    shape: &PaintReach,
    include_effect: impl Fn(&Effect) -> bool,
    include_body_reach: bool,
) -> [f32; 4] {
    if shape.strokes.is_empty() && shape.effects.is_empty() {
        return [0.0; 4];
    }
    let strokes: Vec<_> = shape
        .strokes
        .iter()
        .filter(|s| s.visible)
        .map(|s| BloodReachStroke {
            width: s.width,
            position: match s.position {
                StrokePosition::Inside => 0,
                StrokePosition::Center => 1,
                StrokePosition::Outside => 2,
            },
        })
        .collect();
    let is_text = matches!(shape.kind, Kind::Text);
    let effects: Vec<_> = shape
        .effects
        .iter()
        .filter(|e| e.visible && include_effect(e))
        .map(|e| {
            let spread = if is_text && shadows_text_glyphs(e) {
                0.0
            } else {
                e.spread
            };
            BloodReachEffect {
                radius: e.radius,
                spread,
                x: e.offset.0,
                y: e.offset.1,
                bleed: e.program.as_ref().map_or(0.0, |p| p.bleed),
                contribution: match reach_contribution(e) {
                    ReachContribution::None => 0,
                    ReachContribution::OffsetShadowTail => 1,
                    ReachContribution::UniformBlurTail => 2,
                    ReachContribution::DeclaredBleed => 3,
                },
            }
        })
        .collect();
    let arrowhead_reach = if shape.points.is_some_and(|p| {
        p.start_endpoint != EndpointKind::None || p.end_endpoint != EndpointKind::None
    }) {
        ARROWHEAD_LENGTH
    } else {
        0.0
    };
    let mut result = [0.0; 4];
    // SAFETY: each buffer is live and initialized for its length, and result is exclusive.
    crate::blood::checked(|| unsafe {
        crystal_paint_effect_reach(
            strokes.as_ptr(),
            strokes.len(),
            effects.as_ptr(),
            effects.len(),
            include_body_reach,
            is_text,
            arrowhead_reach,
            result.as_mut_ptr(),
            result.len(),
        )
    });
    result
}

#[cfg(test)]
mod support_tests {
    use super::*;
    use crate::scene::paint_data::{BlendMode, Effect, EffectKind};

    fn effect(kind: EffectKind, radius: f32, offset: (f32, f32)) -> Effect {
        Effect {
            program: None,
            kind,
            visible: true,
            blend_mode: BlendMode::Normal,
            rgba: 0,
            offset,
            radius,
            spread: 0.0,
        }
    }

    #[test]
    fn sequential_blurs_add_support_after_the_union_of_body_effects() {
        let shape = Shape {
            effects: vec![
                effect(EffectKind::Blur, 10.0, (0.0, 0.0)),
                effect(EffectKind::DropShadow, 4.0, (50.0, -7.0)),
                effect(EffectKind::Blur, 20.0, (0.0, 0.0)),
                effect(EffectKind::DropShadow, 2.0, (-8.0, 10.0)),
            ],
            ..Shape::default()
        };
        assert_eq!(
            body_painted_outset_per_side(&shape),
            [11.0, 13.0, 56.0, 13.0]
        );
        assert_eq!(subtree_effect_outset_per_side(&shape), [45.0; 4]);
        assert_eq!(painted_outset_per_side(&shape), [56.0, 58.0, 101.0, 58.0]);
        assert_eq!(filter_sample_reach(&shape), 90.0);
    }

    #[test]
    fn hidden_and_zero_blurs_have_no_support() {
        let mut hidden = effect(EffectKind::Blur, 100.0, (0.0, 0.0));
        hidden.visible = false;
        let shape = Shape {
            effects: vec![
                hidden,
                effect(EffectKind::Blur, 0.0, (0.0, 0.0)),
                effect(EffectKind::Blur, 8.0, (0.0, 0.0)),
            ],
            ..Shape::default()
        };
        assert_eq!(subtree_effect_outset_per_side(&shape), [12.0; 4]);
    }

    #[test]
    fn backdrop_support_feeds_the_subtree_filters_without_stacking_backdrops() {
        let shape = Shape {
            effects: vec![
                effect(EffectKind::BackgroundBlur, 8.0, (0.0, 0.0)),
                effect(EffectKind::BackgroundBlur, 12.0, (0.0, 0.0)),
                effect(EffectKind::Blur, 12.0, (0.0, 0.0)),
            ],
            ..Shape::default()
        };
        assert_eq!(filter_sample_reach(&shape), 72.0);
        assert_eq!(painted_outset_per_side(&shape), [18.0; 4]);
    }

    #[test]
    fn layer_blur_wraps_the_entire_text_stroke_support() {
        use crate::scene::paint_data::{Paint, Stroke, StrokeCap};
        let shape = Shape {
            kind: Kind::Text,
            strokes: vec![Stroke {
                visible: true,
                blend_mode: BlendMode::Normal,
                position: StrokePosition::Center,
                cap: StrokeCap::Butt,
                opacity: 1.0,
                width: 8.0,
                dash: vec![],
                dash_phase: 0.0,
                paint: Paint::Solid { rgba: 0xFFFFFFFF },
                border_contour: None,
            }],
            effects: vec![effect(EffectKind::Blur, 10.0, (0.0, 0.0))],
            ..Shape::default()
        };
        assert_eq!(body_painted_outset_per_side(&shape), [8.0; 4]);
        assert_eq!(painted_outset_per_side(&shape), [23.0; 4]);
    }
}
