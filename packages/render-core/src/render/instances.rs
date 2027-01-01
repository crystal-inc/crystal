// Instance rendering (C.7, spec §14.5; ZOOM-STEPPED in 8d.3): a component
// instance paints a SNAPSHOT of its active variant's subtree, rendered ONCE to an
// offscreen SkSurface and shared across every instance of that variant.
//
// TS parity source: the former TS renderer's `InstanceRenderer`.
//   * snapshot: the variant subtree is rasterized to ONE texture per variant,
//     cached and shared across instances of that variant.
//   * placement (the variant image is drawn at the instance's ORIGIN, at the
//     variant's NATURAL size) NOT stretched to the instance box. The instance's
//     own world matrix (already on the canvas) carries placement, so the variant
//     content shows top-left-aligned inside the instance, 1:1.
//   * invalidation: the variant texture is regenerated when the variant OR any
//     descendant is dirty. The render cache mirrors this: a touched variant
//     subtree drops the cached snapshot so the next render pre-pass re-snapshots.
//
// RESOLUTION. The snapshot is baked at the factor its instances are drawn at (the
// settled `bake_scale × dpr`, zoomed in or out), so it holds one texel for every
// device pixel. Only an aligned translation can copy those samples. Other
// placements use the same live walk as a component with no cached image.
//
// CTX OWNERSHIP, like `render/images.rs`, the per-tile DRAW here never builds a
// surface: it takes an already-rendered `Option<(&Image, local rect)>` (None → paint
// nothing). The render engine owns the unified `SnapshotPool` and the snapshot
// pre-pass (which DOES need a surface factory: GPU on the device, raster in
// tests), threading a read-only `InstanceProvider` into the paint walk. This keeps
// the per-tile draw pure + unit-testable without the cache/ctx.
//
// COORDINATE SPACE: like every other body painter, the DRAW works in LOCAL space
// `(0, 0)`; the canvas matrix already carries the instance's world placement.

use std::collections::HashSet;

use skia_safe::{
    sampling_options::FilterMode, Canvas, Image, Matrix, Paint, Rect, SamplingOptions,
};

use crate::render::effects::painted_outset_per_side;
use crate::render::snapshot_cache::MAX_SNAPSHOT_TEXTURE_PX;
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::{ShapeSource, ShapesPool};

/// The largest snapshot surface dimension (device px); see `snapshot_factor_stepped`.
/// Equal to the unified snapshot pool's GPU texture cap (`MAX_SNAPSHOT_TEXTURE_PX`,
/// 4096) so an instance snapshot never exceeds the same texture limit the effect
/// cache respects.
pub const MAX_SNAPSHOT_PX: i32 = MAX_SNAPSHOT_TEXTURE_PX as i32;

#[cfg(feature = "blood")]
#[derive(Default)]
#[repr(C)]
struct SnapshotSize {
    factor: f32,
    width: i32,
    height: i32,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_resource_snapshot_exact(
        x: f32,
        y: f32,
        factor: f32,
        width: f32,
        height: f32,
        tex_w: f32,
        tex_h: f32,
        out: *mut [f32; 2],
    ) -> bool;
    fn crystal_resource_snapshot_size(
        w: f32,
        h: f32,
        step: f32,
        cap: f32,
        out: *mut SnapshotSize,
    ) -> bool;
}

/// A read-only lookup from an interned variant id to its rendered subtree
/// snapshot AND the LOCAL rect that snapshot occupies. The render pre-pass bakes
/// each variant into the unified `SnapshotPool` (8d.3) at a zoom-stepped
/// resolution; the unit tests implement it over a tiny in-memory map. Threaded
/// into the paint walk so a `Kind::Instance` node can resolve its variant image
/// without the renderer ever owning the cache.
///
/// A local RECT rather than a size, for two reasons that both matter. The
/// snapshot is baked at a zoom-stepped factor (8d.3), so its PIXEL dimensions
/// are the local extent × step, not the local extent itself. And the surface
/// covers `snapshot_bake_bounds` (the variant box GROWN by the reach its
/// effects paint outside it) so it starts at a negative offset. Carrying the
/// rect keeps both facts in one value the blit can use directly.
pub trait InstanceProvider {
    /// The rendered snapshot for the RESOLVED instance `(variant_id, props_hash)`
    /// plus the LOCAL rect it occupies, or `None` when no snapshot exists
    /// (missing/unserializable variant, a below-threshold variant that paints
    /// inline, an override group not baked yet, or a failed alloc): the caller
    /// then falls back to the inline paint (or paints nothing).
    ///
    /// B.1a: `props_hash == 0` is the ZERO-OVERRIDE key; the shared-per-variant
    /// snapshot (today's fast path, common case). A non-zero `props_hash`
    /// identifies one distinct override group so instances with DIFFERENT
    /// component-property values don't share a texture, while instances with
    /// IDENTICAL values still share one bake.
    fn resolved_instance_snapshot(
        &self,
        variant_id: u32,
        props_hash: u64,
    ) -> Option<(&Image, Rect)>;

    /// The `props_hash` the pre-pass computed for INSTANCE node `instance_id`: the
    /// second half of its `resolved_instance_snapshot` key. Computed ONCE in the
    /// snapshot pre-pass (a stable digest of the referenced-only value subset) and
    /// read back here so the walk's lookup key matches the bake key exactly.
    /// Default `0` (the zero-override key): providers that never carry overrides
    /// (tests, `EmptyInstanceProvider`) need not implement it.
    fn props_hash(&self, _instance_id: u32) -> u64 {
        0
    }
}

/// An `InstanceProvider` with no snapshots: every lookup misses. Used by
/// paint-walk callers (and tests) that never reference an instance, so they
/// always get nothing. Cheaper than threading an empty map.
pub struct EmptyInstanceProvider;

impl InstanceProvider for EmptyInstanceProvider {
    fn resolved_instance_snapshot(
        &self,
        _variant_id: u32,
        _props_hash: u64,
    ) -> Option<(&Image, Rect)> {
        None
    }
}

#[cfg(not(feature = "blood"))]
pub(crate) fn aligned_origin(x: f32, y: f32, factor: f32) -> bool {
    (x * factor).fract() == 0. && (y * factor).fract() == 0.
}

/// A shared raster has just one pixel phase. Scaling it to a rounded-up
/// extent softens its contents. Snapping a fractional occurrence instead
/// shifts the artwork. Both, and any rotation, need the live tile walk.
pub(crate) fn exact_copy<'a>(
    (image, dst): (&'a Image, Rect),
    world: &Matrix,
    factor: f32,
) -> Option<(&'a Image, Rect)> {
    if world.skew_x() != 0.
        || world.skew_y() != 0.
        || world.scale_x() != 1.
        || world.scale_y() != 1.
        || !factor.is_finite()
        || factor <= 0.
    {
        return None;
    }
    let origin = world.map_point((dst.left, dst.top));
    #[cfg(not(feature = "blood"))]
    {
        if !aligned_origin(origin.x, origin.y, factor) {
            return None;
        }
        let (w, h) = (image.width() as f32, image.height() as f32);
        if w != (dst.width() * factor).ceil() || h != (dst.height() * factor).ceil() {
            return None;
        }
        Some((
            image,
            Rect::from_xywh(dst.left, dst.top, w / factor, h / factor),
        ))
    }
    #[cfg(feature = "blood")]
    {
        let mut out = [0.; 2];
        let exact = crate::blood::checked(|| unsafe {
            crystal_resource_snapshot_exact(
                origin.x,
                origin.y,
                factor,
                dst.width(),
                dst.height(),
                image.width() as f32,
                image.height() as f32,
                &mut out,
            )
        });
        exact.then(|| (image, Rect::from_xywh(dst.left, dst.top, out[0], out[1])))
    }
}

/// Copy a prepared snapshot in local space at its natural resolution.
/// The walk has already checked its placement with `exact_copy`.
pub fn draw_instance(
    canvas: &Canvas,
    variant_snapshot: Option<(&Image, Rect)>,
    world_opacity: f32,
) {
    let Some((image, dst)) = variant_snapshot else {
        return;
    };
    let mut paint = Paint::default();
    paint.set_alpha_f(world_opacity);
    canvas.draw_image_rect_with_sampling_options(
        image,
        None,
        dst,
        SamplingOptions::from(FilterMode::Nearest),
        &paint,
    );
}

/// The variant-parent-space box a snapshot must cover: the variant's own box
/// grown by the reach its strokes and effects paint OUTSIDE that box.
///
/// The surface has to hold everything the variant paints, not merely the
/// variant. A drop shadow lands wholly outside the box, and a layer blur only
/// softens the EDGES of a solid fill, so a surface cut at the box would lose
/// the shadow entirely and hand back a hard-edged body whose interior, which the
/// blur never changes, looks untouched.
///
/// The reach is rounded UP to whole local units, so that at 100% the body keeps the
/// pixel grid it has unpadded: a fractional left/top pad would bake every interior
/// edge between two texels. Standard shadow presets produce exactly such pads (the
/// tail is `1.5 × radius`, so an odd radius lands on `.5`).
///
/// Bounds of the root body alone. A reusable instance texture also contains
/// the visible descendants included by `variant_bake_bounds`.
pub fn snapshot_bake_bounds(variant: &Shape) -> Rect {
    let [l, t, r, b] = painted_outset_per_side(variant).map(f32::ceil);
    Rect::new(
        variant.x - l,
        variant.y - t,
        variant.x + variant.w + r,
        variant.y + variant.h + b,
    )
}

/// Source-space rectangle used for both allocating and placing a variant image.
/// Round the margin outwards so padding never shifts the original pixel grid.
pub(crate) fn variant_bake_bounds(
    pool: &dyn ShapeSource,
    variant: &Shape,
    occurrence: Option<&Shape>,
    modifiers: &crate::scene::modifiers::Modifiers,
    layouts: &dyn crate::render::text::TextLayoutProvider,
) -> Rect {
    let owner = occurrence
        .filter(|shape| {
            shape.instance_appearance_overrides != 0
                || shape
                    .instance_overrides
                    .as_ref()
                    .is_some_and(|overrides| !overrides.records.is_empty())
                || shape
                    .component_props
                    .as_ref()
                    .is_some_and(|values| !values.is_empty())
        })
        .map(|shape| shape.id);
    let local = layouts.instance_bounds(
        (pool.scene_revision(), modifiers.revision()),
        variant.id,
        owner,
        &|| {
            crate::render::subtree_paint_bounds::instance_content_bounds(
                pool, variant.id, owner, modifiers, layouts,
            )
        },
    );
    let mut bounds = snapshot_bake_bounds(variant);
    if let Some(local) = local {
        bounds.join(Rect::new(
            variant.x + local.x.floor(),
            variant.y + local.y.floor(),
            variant.x + (local.x + local.w).ceil(),
            variant.y + (local.y + local.h).ceil(),
        ));
    }
    bounds
}

/// `painted_outset_per_side`, resolved THROUGH an instance to the variant it
/// draws.
///
/// An inheriting instance carries no effects of its own, the appearance lives on
/// the variant, while the snapshot it blits covers that variant's reach. Reading
/// only the instance's own bag would report a node that paints nothing outside
/// its box, so the tiles holding its shadow would neither be scheduled nor
/// dirtied, and the shadow would stop at the first tile boundary it crosses.
///
/// The per-side MAX of the two: an instance carrying an appearance override has
/// its own effects applied to the variant root, and the variant's descendants
/// still reach on their own.
pub(crate) fn subtree_painted_outset_per_side(
    shapes: &dyn ShapeSource,
    shape: &Shape,
    modifiers: &crate::scene::modifiers::Modifiers,
    layouts: &dyn crate::render::text::TextLayoutProvider,
) -> [f32; 4] {
    let own = painted_outset_per_side(shape);
    let Some(footprint) = instance_variant_footprint(shapes, shape, modifiers, layouts) else {
        return own;
    };
    // Callers add this reach to the live occurrence box. Its natural-sized
    // variant stays anchored at the origin when the resize handle moves.
    let (w, h) = modifiers.effective_size(shape);
    [
        own[0].max(-footprint.left),
        own[1].max(-footprint.top),
        own[2].max(footprint.right - w),
        own[3].max(footprint.bottom - h),
    ]
}

/// The resolved source subtree in the occurrence's local coordinates. An
/// instance paints its variant at natural size, even during an instance resize.
pub(crate) fn instance_variant_footprint(
    shapes: &dyn ShapeSource,
    shape: &Shape,
    modifiers: &crate::scene::modifiers::Modifiers,
    layouts: &dyn crate::render::text::TextLayoutProvider,
) -> Option<Rect> {
    let variant = shape
        .instance_variant
        .filter(|_| matches!(shape.kind, Kind::Instance))
        .and_then(|id| shapes.get(id))?;
    let bake = variant_bake_bounds(shapes, variant, Some(shape), modifiers, layouts);
    Some(snapshot_blit_rect(variant, bake))
}

/// The root's own reach, including appearance inherited from its variant.
pub fn resolved_painted_outset_per_side(pool: &dyn ShapeSource, shape: &Shape) -> [f32; 4] {
    let own = painted_outset_per_side(shape);
    let Some(variant) = shape
        .instance_variant
        .filter(|_| matches!(shape.kind, Kind::Instance))
        .and_then(|id| pool.get(id))
    else {
        return own;
    };
    let source = painted_outset_per_side(variant);
    std::array::from_fn(|side| own[side].max(source[side]))
}

/// Contents-only export frames the root appearance and clips overflowing children.
pub fn resolved_painted_outset(pool: &dyn ShapeSource, shape: &Shape) -> f32 {
    resolved_painted_outset_per_side(pool, shape)
        .into_iter()
        .fold(0., f32::max)
}

/// The scalar counterpart of `subtree_painted_outset_per_side`, for the callers
/// that inflate a world AABB uniformly rather than per side.
pub(crate) fn subtree_painted_outset(
    shapes: &dyn ShapeSource,
    shape: &Shape,
    modifiers: &crate::scene::modifiers::Modifiers,
    layouts: &dyn crate::render::text::TextLayoutProvider,
) -> f32 {
    subtree_painted_outset_per_side(shapes, shape, modifiers, layouts)
        .into_iter()
        .fold(0.0_f32, f32::max)
}

/// Where a snapshot baked over `bake_bounds` lands in an INSTANCE's local space.
/// The variant's own box sits at the instance origin, so the padded surface
/// starts at the negative reach: the offset is what keeps a shadow on the side
/// it was authored on instead of shifting the whole body.
pub fn snapshot_blit_rect(variant: &Shape, bake_bounds: Rect) -> Rect {
    Rect::from_xywh(
        bake_bounds.left - variant.x,
        bake_bounds.top - variant.y,
        bake_bounds.width(),
        bake_bounds.height(),
    )
}

/// The FLAT (factor-1.0, capped) device factor + surface size for a variant of
/// LOCAL size `(w, h)`. Factor is 1.0 unless the variant exceeds `MAX_SNAPSHOT_PX`
/// in either axis, in which case it's scaled down uniformly to fit the cap.
/// Returns `(factor, surface_w, surface_h)`; `None` when the variant box is
/// degenerate (≤ 0 in either axis). Used by tests + the diagnostic VRAM estimate;
/// the production bake uses `snapshot_factor_stepped` (zoom-stepped, 8d.3).
pub fn snapshot_factor(w: f32, h: f32) -> Option<(f32, i32, i32)> {
    snapshot_factor_stepped(w, h, 1.0)
}

/// The device factor + surface size for snapshotting a variant of LOCAL size `(w, h)`
/// at the requested `step`. The factor is `step` unless `box × step` would exceed
/// `MAX_SNAPSHOT_PX` in either axis, in which case it is reduced uniformly to fit; the
/// caller then paints the variant inline, since a snapshot below its step is a
/// stretched picture. Returns `(factor, surface_w, surface_h)`; `None` when the
/// variant box or the step is degenerate: nothing to snapshot.
#[cfg(not(feature = "blood"))]
pub fn snapshot_factor_stepped(w: f32, h: f32, step: f32) -> Option<(f32, i32, i32)> {
    let usable = |value: f32| value.is_finite() && value > 0.0;
    if !usable(w) || !usable(h) || !usable(step) {
        return None;
    }
    // `cap / w` / `cap / h` is the largest factor that keeps each axis within the cap.
    let cap = MAX_SNAPSHOT_PX as f32;
    let factor = (cap / w).min(cap / h).min(step);
    let surface_w = (w * factor).ceil().max(1.0) as i32;
    let surface_h = (h * factor).ceil().max(1.0) as i32;
    Some((factor, surface_w, surface_h))
}

#[cfg(feature = "blood")]
pub fn snapshot_factor_stepped(w: f32, h: f32, step: f32) -> Option<(f32, i32, i32)> {
    let mut out = SnapshotSize::default();
    let valid = crate::blood::checked(|| unsafe {
        crystal_resource_snapshot_size(w, h, step, MAX_SNAPSHOT_PX as f32, &mut out)
    });
    valid.then_some((out.factor, out.width, out.height))
}

/// Overflow may grow a shared texture only while the variant's root keeps
/// the resolution it would get on its own, including the normal texture cap.
pub(crate) fn variant_snapshot_size(
    variant: &Shape,
    bake: Rect,
    step: f32,
) -> Option<(f32, i32, i32)> {
    let root = snapshot_bake_bounds(variant);
    let (root_factor, _, _) = snapshot_factor_stepped(root.width(), root.height(), step)?;
    let size = snapshot_factor_stepped(bake.width(), bake.height(), step)?;
    (size.0 >= root_factor).then_some(size)
}

/// The set of variant ids referenced by every `Kind::Instance` node in `pool`
/// (C.7). This is the cache key set the snapshot pre-pass bakes: distinct
/// instances pointing at the SAME variant collapse to ONE id, so one snapshot is
/// shared across them (TS parity: one texture per variant). Ctx-agnostic so the
/// `wasm_api` snapshot pre-pass and unit tests share the same collection logic.
pub fn referenced_variant_ids(pool: &ShapesPool) -> HashSet<u32> {
    // Iterate ONLY the instance-node bucket (O(nodes-per-kind), not O(scene)): the working set is
    // the scene's instances, never the whole pool.
    pool.instance_ids()
        .filter_map(|id| pool.get(id))
        .filter_map(|s| s.instance_variant)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::shape::{Kind, Shape};
    use skia_safe::{surfaces, Color, Surface};

    fn paint_to_surface(
        surf_w: i32,
        surf_h: i32,
        snapshot: Option<(&Image, Rect)>,
        world_opacity: f32,
    ) -> Surface {
        let mut surface = surfaces::raster_n32_premul((surf_w, surf_h)).expect("raster surface");
        surface.canvas().clear(Color::WHITE);
        draw_instance(surface.canvas(), snapshot, world_opacity);
        surface
    }

    fn read_px(surface: &mut Surface, x: i32, y: i32) -> [u8; 4] {
        let image = surface.image_snapshot();
        let info = skia_safe::ImageInfo::new(
            (1, 1),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let mut px = [0u8; 4];
        assert!(image.read_pixels(
            &info,
            &mut px,
            4,
            (x, y),
            skia_safe::image::CachingHint::Allow
        ));
        px
    }

    fn assert_close(got: [u8; 4], want: [u8; 4], tol: i16, ctx: &str) {
        for (i, (&g, &w)) in got.iter().zip(want.iter()).enumerate() {
            let d = (g as i16 - w as i16).abs();
            assert!(d <= tol, "{ctx}: channel {i} got {got:?} want {want:?}");
        }
    }

    /// A solid `w`×`h` snapshot of one RGB color (stands in for a rendered
    /// variant subtree).
    fn solid_snapshot(w: i32, h: i32, color: Color) -> Image {
        let mut surface = surfaces::raster_n32_premul((w, h)).expect("raster snapshot");
        surface.canvas().clear(color);
        surface.image_snapshot()
    }

    #[test]
    fn instance_paints_the_variant_snapshot_at_the_origin() {
        // A 60×40 green snapshot drawn into a larger 100×100 surface lands at the
        // ORIGIN at its NATURAL size: pixels inside [0,60)×[0,40) are green, and
        // a pixel outside that box (but inside the surface) stays the white clear
        // (NOT stretched to fill the surface). TS parity: Sprite at (0,0) scale 1.
        let snap = solid_snapshot(60, 40, Color::from_rgb(0, 200, 0));
        let mut surface = paint_to_surface(100, 100, Some((&snap, Rect::from_wh(60.0, 40.0))), 1.0);
        assert_close(
            read_px(&mut surface, 30, 20),
            [0, 200, 0, 255],
            4,
            "snapshot interior",
        );
        assert_close(
            read_px(&mut surface, 80, 80),
            [255, 255, 255, 255],
            4,
            "outside the natural box stays clear",
        );
    }

    #[test]
    fn missing_variant_paints_nothing() {
        // No snapshot → the instance paints nothing (the surface stays its white
        // clear everywhere). No panic, no placeholder.
        let mut surface = paint_to_surface(50, 50, None, 1.0);
        assert_close(
            read_px(&mut surface, 25, 25),
            [255, 255, 255, 255],
            0,
            "no snapshot → untouched",
        );
    }

    #[test]
    fn world_opacity_fades_the_snapshot() {
        // Green snapshot at opacity 0.5 over white composites to ~[128,228,128].
        let snap = solid_snapshot(50, 50, Color::from_rgb(0, 200, 0));
        let mut surface = paint_to_surface(50, 50, Some((&snap, Rect::from_wh(50.0, 50.0))), 0.5);
        let px = read_px(&mut surface, 25, 25);
        assert!(px[0] > 100 && px[0] < 160, "opacity-blended R, got {px:?}");
        assert!(px[1] > 200, "green still high, got {px:?}");
    }

    /// A variant frame with one visible drop shadow pushed down-right.
    fn variant_with_drop_shadow() -> Shape {
        let mut s = frame(1, 0, 20.0, 20.0, 240.0, 140.0);
        s.effects = vec![crate::scene::paint_data::Effect {
            program: None,
            kind: crate::scene::paint_data::EffectKind::DropShadow,
            blend_mode: crate::scene::paint_data::BlendMode::Normal,
            visible: true,
            rgba: 0x000000FF,
            offset: (3.0, 6.0),
            radius: 10.0,
            spread: 3.0,
        }];
        s
    }

    #[test]
    fn a_variants_bake_bounds_carry_its_effect_reach() {
        // Asserted against `painted_outset_per_side` rather than against numbers
        // derived from the shadow by hand: the two must agree by construction, so
        // retuning what an effect reaches can never leave the bake behind. A
        // hand-computed expectation would pass a stale value straight through.
        let variant = variant_with_drop_shadow();
        let [l, t, r, b] = painted_outset_per_side(&variant).map(f32::ceil);
        assert!(
            r > 0.0 && b > 0.0,
            "a down-right shadow reaches right and down"
        );

        let bounds = snapshot_bake_bounds(&variant);
        assert_eq!(bounds.left, variant.x - l);
        assert_eq!(bounds.top, variant.y - t);
        assert_eq!(bounds.width(), variant.w + l + r);
        assert_eq!(bounds.height(), variant.h + t + b);
    }

    #[test]
    fn the_blit_rect_lands_on_whole_units_for_a_fractional_reach() {
        // A shadow's tail is `1.5 x radius`, so an odd radius reaches a half unit.
        // Left unrounded, the blit rect would start at a fraction and the linear
        // sampler would resample the ENTIRE body: every interior edge softens,
        // not just the margin, and only on displays where the fraction does not
        // land on a whole device pixel.
        let mut variant = frame(1, 0, 20.0, 20.0, 240.0, 140.0);
        variant.effects = vec![crate::scene::paint_data::Effect {
            program: None,
            kind: crate::scene::paint_data::EffectKind::DropShadow,
            blend_mode: crate::scene::paint_data::BlendMode::Normal,
            visible: true,
            rgba: 0x000000FF,
            offset: (0.0, 0.0),
            radius: 5.0, // → 7.5 per side before rounding
            spread: 0.0,
        }];
        let raw = painted_outset_per_side(&variant);
        assert!(
            raw.iter().any(|side| side.fract() != 0.0),
            "the fixture reach is fractional"
        );

        let dst = snapshot_blit_rect(&variant, snapshot_bake_bounds(&variant));
        for edge in [dst.left, dst.top, dst.right, dst.bottom] {
            assert_eq!(
                edge.fract(),
                0.0,
                "every blit edge is a whole unit: {dst:?}"
            );
        }
    }

    #[test]
    fn an_effect_free_variant_bakes_exactly_its_box() {
        // The common case must stay byte-identical: no effects, no strokes → no
        // padding, so a library of plain components pays nothing for the fix.
        let variant = frame(1, 0, 20.0, 20.0, 240.0, 140.0);

        let bounds = snapshot_bake_bounds(&variant);
        assert_eq!(
            (bounds.left, bounds.top, bounds.width(), bounds.height()),
            (variant.x, variant.y, variant.w, variant.h),
        );
        assert_eq!(
            snapshot_blit_rect(&variant, bounds),
            Rect::from_wh(variant.w, variant.h),
            "an unpadded snapshot still lands at the instance origin",
        );
    }

    #[test]
    fn the_blit_rect_keeps_the_variant_box_at_the_instance_origin() {
        // The padding must move the SURFACE, not the body: the variant's own box
        // has to stay at the instance origin, or every instance of a shadowed
        // component would visibly shift by the shadow's reach.
        let variant = variant_with_drop_shadow();
        let [l, t, ..] = painted_outset_per_side(&variant).map(f32::ceil);
        let dst = snapshot_blit_rect(&variant, snapshot_bake_bounds(&variant));

        assert_eq!(
            dst.left, -l,
            "the surface starts at the negative left reach"
        );
        assert_eq!(dst.top, -t, "the surface starts at the negative top reach");
        assert_eq!(
            dst.left + l,
            0.0,
            "the variant box still begins at the origin"
        );
    }

    #[test]
    fn snapshot_factor_is_one_below_the_cap() {
        // A modest 200×150 variant snapshots 1:1 at the flat (step-1) factor.
        let (factor, w, h) = snapshot_factor(200.0, 150.0).expect("factor");
        assert_eq!(factor, 1.0);
        assert_eq!((w, h), (200, 150));
    }

    #[test]
    fn snapshot_factor_caps_an_oversized_variant() {
        // An 8192×2048 variant exceeds the 4096 cap on the wide axis → factor
        // 4096/8192 = 0.5, surface 4096×1024.
        let (factor, w, h) = snapshot_factor(8192.0, 2048.0).expect("factor");
        assert!((factor - 0.5).abs() < 1e-6, "factor {factor}");
        assert_eq!((w, h), (4096, 1024));
    }

    #[test]
    fn snapshot_factor_rejects_a_degenerate_variant() {
        assert!(snapshot_factor(0.0, 100.0).is_none());
        assert!(snapshot_factor(100.0, -1.0).is_none());
    }

    #[test]
    fn stepped_factor_bakes_sharper_at_a_higher_band() {
        // A 200×150 variant at step 2 bakes at factor 2 → a 400×300 surface (2× the
        // pixels of the flat bake), so an instance zoomed to that band is sharp.
        let (factor, w, h) = snapshot_factor_stepped(200.0, 150.0, 2.0).expect("factor");
        assert_eq!(factor, 2.0);
        assert_eq!((w, h), (400, 300));
    }

    #[test]
    fn stepped_factor_reduces_step_to_fit_the_cap() {
        // A 3000×1000 variant at step 2 would be 6000 device px wide (over the 4096
        // cap) → the factor is reduced to 4096/3000 ≈ 1.365 so the wide axis fits.
        let (factor, w, h) = snapshot_factor_stepped(3000.0, 1000.0, 2.0).expect("factor");
        let expected = (MAX_SNAPSHOT_PX as f32) / 3000.0;
        assert!(
            (factor - expected).abs() < 1e-4,
            "factor {factor} want {expected}"
        );
        assert!(
            w <= MAX_SNAPSHOT_PX && h <= MAX_SNAPSHOT_PX,
            "fits cap: {w}×{h}"
        );
    }

    #[test]
    fn stepped_factor_follows_a_zoom_out() {
        // A larger picture would be thinned out when drawn, not copied.
        let (factor, w, h) = snapshot_factor_stepped(200.0, 150.0, 0.5).expect("factor");
        assert_eq!((factor, w, h), (0.5, 100, 75));
    }

    // ── cache-key collection + invalidation (ctx-agnostic, wasm_api twins) ────

    fn frame(id: u32, parent: u32, x: f32, y: f32, w: f32, h: f32) -> Shape {
        Shape {
            id,
            parent,
            kind: Kind::Frame,
            x,
            y,
            w,
            h,
            ..Shape::default()
        }
    }

    fn instance(id: u32, parent: u32, variant: Option<u32>) -> Shape {
        Shape {
            id,
            parent,
            kind: Kind::Instance,
            w: 50.0,
            h: 50.0,
            instance_variant: variant,
            ..Shape::default()
        }
    }

    #[test]
    fn two_instances_of_one_variant_share_a_single_cache_key() {
        // A variant (10) with a child, plus TWO instances both pointing at it.
        // The referenced-variant set has exactly ONE entry → one shared snapshot
        // (TS parity: one texture per variant, not per instance).
        let mut pool = ShapesPool::new();
        pool.upsert(frame(10, 0, 0.0, 0.0, 80.0, 80.0)); // variant
        pool.upsert(frame(11, 10, 5.0, 5.0, 20.0, 20.0)); // variant child
        pool.upsert(instance(20, 0, Some(10)));
        pool.upsert(instance(21, 0, Some(10)));

        let refs = referenced_variant_ids(&pool);
        assert_eq!(
            refs.len(),
            1,
            "two instances of one variant → one cache key"
        );
        assert!(refs.contains(&10));
    }

    #[test]
    fn an_instance_with_no_variant_contributes_no_cache_key() {
        let mut pool = ShapesPool::new();
        pool.upsert(instance(20, 0, None));
        assert!(referenced_variant_ids(&pool).is_empty());
    }

    // ── full integration: snapshot_variant → draw_instance shows variant pixels ─

    use crate::render::paint::{paint_tile, snapshot_variant};
    use crate::render::{EmptyImageProvider, Viewport};
    use crate::scene::modifiers::Modifiers;
    use crate::scene::paint_data::{BlendMode, Fill, Paint as PaintData};

    /// A `HashMap`-backed `InstanceProvider` for the integration test (the render
    /// engine's snapshot-pool role, minus the GPU surfaces; here raster). Stores
    /// the local rect alongside the image, as the production provider does (the
    /// bake is zoom-stepped, so the pixel size differs from that rect).
    struct MapInstances(std::collections::HashMap<(u32, u64), (Image, Rect)>);
    impl InstanceProvider for MapInstances {
        fn resolved_instance_snapshot(
            &self,
            variant_id: u32,
            props_hash: u64,
        ) -> Option<(&Image, Rect)> {
            self.0
                .get(&(variant_id, props_hash))
                .map(|(img, local)| (img, *local))
        }
    }

    fn solid_fill(rgba: u32) -> Vec<Fill> {
        vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: PaintData::Solid { rgba },
        }]
    }

    #[test]
    fn instance_renders_the_variant_pixels_through_the_full_walk() {
        // A variant subtree (a green box) is snapshotted via `snapshot_variant`
        // into a raster surface (the ctx-agnostic snapshot path the wasm_api GPU
        // pre-pass mirrors). An instance placed ELSEWHERE references it; painting
        // the tile through `paint_tile` + the `InstanceProvider` must show the
        // variant's GREEN pixels inside the instance box at the instance's world
        // position, proving the wire variant id → snapshot → draw_instance path.
        let mut pool = ShapesPool::new();
        // Variant frame at (0,0) 60×60, solid green, with NO own fill needed:
        // give it a green fill so the snapshot has recognizable content.
        let mut variant = frame(10, 0, 0.0, 0.0, 60.0, 60.0);
        variant.fills = solid_fill(0x33CC66FF);
        pool.upsert(variant.clone());
        // The instance at world (200,100) 60×60.
        pool.upsert(instance(20, 0, Some(10)));
        // Move the instance to (200,100): instance() defaults x/y to 0; set them.
        if let Some(s) = pool.get(20) {
            let mut moved = s.clone();
            moved.x = 200.0;
            moved.y = 100.0;
            moved.w = 60.0;
            moved.h = 60.0;
            pool.upsert(moved);
        }

        // Snapshot the variant subtree into a 60×60 raster surface (factor 1).
        let (factor, sw, sh) = snapshot_factor(60.0, 60.0).expect("factor");
        let mut snap_surface = surfaces::raster_n32_premul((sw, sh)).expect("snap surface");
        snapshot_variant(
            snap_surface.canvas(),
            &pool,
            &Modifiers::new(),
            &EmptyImageProvider,
            10,
            variant.x,
            variant.y,
            factor,
            None, // no per-instance overrides
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::programs::NoPrograms,
        );
        let snap_image = snap_surface.image_snapshot();
        let mut map = std::collections::HashMap::new();
        // Local box 60×60 (the variant's natural size) carried alongside the image.
        // Keyed by (variant, props_hash). This variant has no overrides → hash 0.
        map.insert((10u32, 0u64), (snap_image, Rect::from_wh(60.0, 60.0)));
        let instances = MapInstances(map);

        // Paint tile (0,0): the instance at (200,100) lands in it at scale 1.
        let vp = Viewport {
            tx: 0.0,
            ty: 0.0,
            scale: 1.0,
            dpr: 1.0,
            surface_w: 512.0,
            surface_h: 512.0,
        };
        // `paint_tile` clears the tile to TRANSPARENT itself (the compose blit
        // composites it over the screen), so the tile background is [0,0,0,0].
        let mut surface = surfaces::raster_n32_premul((512, 512)).expect("tile surface");
        paint_tile(
            surface.canvas(),
            (0, 0),
            0,
            &pool,
            &Modifiers::new(),
            &vp,
            &EmptyImageProvider,
            &instances,
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::programs::NoPrograms,
            // Full detail at scale 1.0 (no hysteresis on the test seed).
            crate::render::lod::lod_flags_for(vp.scale),
            false, // fast_mode off: full fidelity
            None,
        );

        // Inside the instance box (world 200..260, 100..160) → variant green.
        assert_close(
            read_px(&mut surface, 230, 130),
            [0x33, 0xCC, 0x66, 255],
            4,
            "instance shows variant green",
        );
        // Outside the instance box → transparent (variant content didn't leak).
        assert_close(
            read_px(&mut surface, 100, 100),
            [0, 0, 0, 0],
            4,
            "outside instance stays clear",
        );
    }

    #[test]
    fn zoom_stepped_snapshot_fills_the_variant_box_at_a_nonzero_scene_position() {
        // Regression for the real component fixture: the variant lives at (20,20)
        // inside its component set and the native Retina renderer bakes it at 2×.
        // The snapshot must cancel that scene position AND apply the bake factor
        // to the canvas, otherwise only an unscaled 240×140 island is painted into
        // the 480×280 texture and instances display it at half size with padding.
        let mut pool = ShapesPool::new();
        let mut variant = frame(10, 0, 20.0, 20.0, 240.0, 140.0);
        variant.fills = solid_fill(0x33CC66FF);
        pool.upsert(variant.clone());

        let (factor, sw, sh) = snapshot_factor_stepped(variant.w, variant.h, 2.0).expect("factor");
        assert_eq!((factor, sw, sh), (2.0, 480, 280));
        let mut surface = surfaces::raster_n32_premul((sw, sh)).expect("snapshot surface");
        snapshot_variant(
            surface.canvas(),
            &pool,
            &Modifiers::new(),
            &EmptyImageProvider,
            variant.id,
            variant.x,
            variant.y,
            factor,
            None,
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::programs::NoPrograms,
        );

        assert_close(
            read_px(&mut surface, 8, 8),
            [0x33, 0xCC, 0x66, 255],
            4,
            "snapshot top-left fills the variant box",
        );
        assert_close(
            read_px(&mut surface, sw - 9, sh - 9),
            [0x33, 0xCC, 0x66, 255],
            4,
            "snapshot bottom-right fills the variant box",
        );
    }

    /// A visible `backgroundBlur` effect: the one kind that reads the content
    /// already painted beneath the node rather than the node's own paint.
    fn background_blur(radius: f32) -> crate::scene::paint_data::Effect {
        crate::scene::paint_data::Effect {
            program: None,
            kind: crate::scene::paint_data::EffectKind::BackgroundBlur,
            blend_mode: BlendMode::Normal,
            visible: true,
            rgba: 0,
            offset: (0.0, 0.0),
            radius,
            spread: 0.0,
        }
    }

    /// Paint tile (0,0) at scale 1 with no baked snapshots, so every instance
    /// takes the INLINE variant-subtree fallback. Shared by the backgroundBlur
    /// regressions below; `instance_renders_the_variant_pixels_through_the_full_walk`
    /// is their blur-free control.
    fn paint_inline_tile(pool: &ShapesPool) -> skia_safe::Surface {
        paint_inline_tile_at(pool, (0, 0))
    }

    fn paint_inline_tile_at(pool: &ShapesPool, tile: (i32, i32)) -> skia_safe::Surface {
        let vp = Viewport {
            tx: 0.0,
            ty: 0.0,
            scale: 1.0,
            dpr: 1.0,
            surface_w: 512.0,
            surface_h: 512.0,
        };
        let mut surface = surfaces::raster_n32_premul((512, 512)).expect("tile surface");
        paint_tile(
            surface.canvas(),
            tile,
            0,
            pool,
            &Modifiers::new(),
            &vp,
            &EmptyImageProvider,
            &EmptyInstanceProvider,
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::programs::NoPrograms,
            crate::render::lod::lod_flags_for(vp.scale),
            false,
            None,
        );
        surface
    }

    /// Variant (10) at the origin with a green body, plus one instance (20) of it
    /// at world (200, 100). The instance box is world 200..260 × 100..160.
    fn green_variant_and_instance() -> (ShapesPool, Shape) {
        let mut pool = ShapesPool::new();
        let mut variant = frame(10, 0, 0.0, 0.0, 60.0, 60.0);
        variant.fills = solid_fill(0x33CC66FF);
        pool.upsert(variant.clone());
        let mut inst = instance(20, 0, Some(10));
        inst.x = 200.0;
        inst.y = 100.0;
        inst.w = 60.0;
        inst.h = 60.0;
        pool.upsert(inst);
        (pool, variant)
    }

    #[test]
    fn an_instance_of_a_background_blur_variant_still_paints_the_variant_body() {
        // A frosted variant must still paint its body wherever an instance puts
        // it. The failure this pins is a walk that treats a backdrop node as
        // something other than ordinary tile content: the frosted region lands
        // somewhere the instance is not, and the instance itself renders as an
        // empty hole while its model stays perfectly correct.
        let (mut pool, mut variant) = green_variant_and_instance();
        variant.effects = vec![background_blur(7.0)];
        pool.upsert(variant);

        let mut surface = paint_inline_tile(&pool);

        assert_close(
            read_px(&mut surface, 230, 130),
            [0x33, 0xCC, 0x66, 255],
            4,
            "instance of a backgroundBlur variant still shows the variant body",
        );
    }

    #[test]
    fn an_instance_overriding_effects_with_a_background_blur_still_paints_its_body() {
        // Same rule reached through an instance appearance override: the effects
        // collection lives on the INSTANCE and is applied to the resolved variant
        // root by the paint-time lens, so the resulting backdrop node is even
        // further from anything the screen-space pass can repaint.
        let (mut pool, _variant) = green_variant_and_instance();
        let mut inst = pool.get(20).expect("instance").clone();
        inst.effects = vec![background_blur(7.0)];
        inst.instance_appearance_overrides = crate::delta::generated_layout_v2::SECTION_BIT_EFFECTS;
        pool.upsert(inst);

        let mut surface = paint_inline_tile(&pool);

        assert_close(
            read_px(&mut surface, 230, 130),
            [0x33, 0xCC, 0x66, 255],
            4,
            "instance with a backgroundBlur effects override still shows its body",
        );
    }

    #[test]
    fn an_inheriting_instances_shadow_paints_in_a_tile_its_box_never_touches() {
        // The per-tile cull sizes a node by what it paints outside its box. An
        // inheriting instance carries no effects of its own, so a cull reading
        // only its own bag prunes it from every tile the box does not cover, and
        // the shadow stops dead at that edge. TILE_SIZE is 512 at scale 1, so a
        // reach wider than one tile is what makes the crossing certain rather
        // than a function of where the instance happens to sit.
        let mut pool = ShapesPool::new();
        let mut variant = frame(10, 0, 0.0, 0.0, 60.0, 60.0);
        variant.fills = solid_fill(0x33CC66FF);
        variant.effects = vec![crate::scene::paint_data::Effect {
            program: None,
            kind: crate::scene::paint_data::EffectKind::DropShadow,
            blend_mode: crate::scene::paint_data::BlendMode::Normal,
            visible: true,
            rgba: 0x000000FF,
            offset: (400.0, 0.0), // pushed a full tile to the right
            radius: 60.0,
            spread: 40.0,
        }];
        pool.upsert(variant);
        // Instance box sits wholly inside tile (0,0); its shadow lands in (1,0).
        let mut instance = frame(20, 0, 300.0, 200.0, 60.0, 60.0);
        instance.kind = Kind::Instance;
        instance.instance_variant = Some(10);
        pool.upsert(instance);

        let mut neighbour = paint_inline_tile_at(&pool, (1, 0));
        // Tile-local x: world 700 is 188 into tile (1,0), inside the shadow's
        // core (box right edge 360 + offset 400 = 760, minus spread/blur).
        let px = read_px(&mut neighbour, 188, 232);
        assert!(
            px[3] > 0,
            "the shadow reaches the neighbouring tile, so the instance must not be culled from it: {px:?}",
        );
    }

    #[test]
    fn an_inheriting_instance_reports_its_variants_reach() {
        // The tile index and the per-tile cull both size a node by this. An
        // inheriting instance carries no effects of its own, so reading only its
        // own bag would promise the tiles nothing outside its box, and the
        // shadow the snapshot does contain would stop at the first tile edge.
        let mut pool = ShapesPool::new();
        let mut variant = frame(10, 0, 0.0, 0.0, 60.0, 60.0);
        variant.effects = variant_with_drop_shadow().effects;
        pool.upsert(variant.clone());
        let mut instance = frame(20, 0, 200.0, 0.0, 60.0, 60.0);
        instance.kind = Kind::Instance;
        instance.instance_variant = Some(10);
        pool.upsert(instance.clone());

        assert_eq!(
            painted_outset_per_side(&instance),
            [0.0; 4],
            "its own bag is empty"
        );
        assert_eq!(
            subtree_painted_outset_per_side(
                &pool,
                &instance,
                &Default::default(),
                &crate::render::text::EmptyTextLayoutProvider
            ),
            painted_outset_per_side(&variant),
            "an inheriting instance reaches exactly as far as the variant it draws",
        );
    }

    #[test]
    fn an_instance_reach_never_shrinks_below_its_own() {
        // An appearance override puts effects on the instance itself. Resolving
        // through the variant must not lose them: the two are combined, not
        // swapped.
        let mut pool = ShapesPool::new();
        pool.upsert(frame(10, 0, 0.0, 0.0, 60.0, 60.0)); // variant: no effects
        let mut instance = frame(20, 0, 200.0, 0.0, 60.0, 60.0);
        instance.kind = Kind::Instance;
        instance.instance_variant = Some(10);
        instance.effects = variant_with_drop_shadow().effects;
        pool.upsert(instance.clone());

        assert_eq!(
            subtree_painted_outset_per_side(
                &pool,
                &instance,
                &Default::default(),
                &crate::render::text::EmptyTextLayoutProvider
            ),
            painted_outset_per_side(&instance),
        );
    }

    #[test]
    fn a_non_instance_reach_is_unchanged_by_resolution() {
        // Every other node type must take the identical path it always did.
        let mut pool = ShapesPool::new();
        let shape = variant_with_drop_shadow();
        pool.upsert(shape.clone());

        assert_eq!(
            subtree_painted_outset_per_side(
                &pool,
                &shape,
                &Default::default(),
                &crate::render::text::EmptyTextLayoutProvider
            ),
            painted_outset_per_side(&shape),
        );
    }

    #[test]
    fn a_shadowed_variant_bakes_its_shadow_beside_its_box() {
        // The defect this pins: the bake surface used to be exactly the variant
        // box, so a drop shadow, which falls entirely OUTSIDE that box, was
        // clipped away and every instance of a shadowed component rendered as a
        // bare rectangle. The margin sampled below did not exist at all before
        // the surface started covering `snapshot_bake_bounds`.
        let mut pool = ShapesPool::new();
        let mut variant = frame(10, 0, 0.0, 0.0, 60.0, 60.0);
        variant.fills = solid_fill(0x33CC66FF);
        variant.effects = variant_with_drop_shadow().effects;
        pool.upsert(variant.clone());

        let bake = snapshot_bake_bounds(&variant);
        let [pad_l, pad_t, pad_r, _] = painted_outset_per_side(&variant).map(f32::ceil);
        assert!(pad_r > 0.0, "the fixture shadow reaches right");

        let (factor, sw, sh) = snapshot_factor(bake.width(), bake.height()).expect("factor");
        let mut surface = surfaces::raster_n32_premul((sw, sh)).expect("snapshot surface");
        snapshot_variant(
            surface.canvas(),
            &pool,
            &Modifiers::new(),
            &EmptyImageProvider,
            variant.id,
            bake.left,
            bake.top,
            factor,
            None,
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::programs::NoPrograms,
        );

        // Just past the box's right edge, vertically centred: inside the padded
        // margin, outside the body. Derived from the outset rather than written
        // as a number so retuning what a shadow reaches cannot silently move the
        // sample off the shadow.
        let x = (pad_l + variant.w + pad_r * 0.5).round() as i32;
        let y = (pad_t + variant.h * 0.5).round() as i32;
        let px = read_px(&mut surface, x, y);
        assert!(
            px[3] > 0,
            "the shadow paints in the padded margin, got {px:?}"
        );

        // The body still starts where the instance origin is, not shifted by the
        // padding: the whole point of carrying an offset blit rect.
        assert_close(
            read_px(&mut surface, (pad_l + variant.w * 0.5) as i32, y),
            [0x33, 0xCC, 0x66, 255],
            4,
            "the variant body sits inside the padded surface, unmoved",
        );
    }

    #[test]
    fn a_background_blur_variant_bakes_a_non_empty_snapshot() {
        // The promoted path: a snapshot surface is an offscreen intermediate with
        // no composited backdrop and no screen-space pass over it, so a deferred
        // body bakes a fully transparent texture that every instance then blits.
        let mut pool = ShapesPool::new();
        let mut variant = frame(10, 0, 0.0, 0.0, 60.0, 60.0);
        variant.fills = solid_fill(0x33CC66FF);
        variant.effects = vec![background_blur(7.0)];
        pool.upsert(variant.clone());

        let (factor, sw, sh) = snapshot_factor(60.0, 60.0).expect("factor");
        let mut surface = surfaces::raster_n32_premul((sw, sh)).expect("snapshot surface");
        snapshot_variant(
            surface.canvas(),
            &pool,
            &Modifiers::new(),
            &EmptyImageProvider,
            variant.id,
            variant.x,
            variant.y,
            factor,
            None,
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::programs::NoPrograms,
        );

        assert_close(
            read_px(&mut surface, sw / 2, sh / 2),
            [0x33, 0xCC, 0x66, 255],
            4,
            "a backgroundBlur variant bakes its body into the snapshot",
        );
    }

    #[test]
    fn instance_with_a_missing_snapshot_paints_nothing_no_panic() {
        // An instance whose variant has no snapshot in the provider → the tile
        // shows only the white clear where the instance is (no panic, no
        // placeholder).
        let provider = EmptyInstanceProvider;
        assert!(provider.resolved_instance_snapshot(0, 0).is_none());
        assert!(provider.resolved_instance_snapshot(42, 0).is_none());
        assert!(provider.resolved_instance_snapshot(42, 777).is_none());
        assert_eq!(provider.props_hash(42), 0);

        let mut pool = ShapesPool::new();
        let mut inst = instance(20, 0, Some(99)); // variant 99 never snapshotted
        inst.x = 100.0;
        inst.y = 100.0;
        pool.upsert(inst);

        let vp = Viewport {
            tx: 0.0,
            ty: 0.0,
            scale: 1.0,
            dpr: 1.0,
            surface_w: 512.0,
            surface_h: 512.0,
        };
        // `paint_tile` clears to transparent; a missing snapshot paints nothing,
        // so the instance's box stays transparent (no panic, no placeholder).
        let mut surface = surfaces::raster_n32_premul((512, 512)).expect("tile surface");
        paint_tile(
            surface.canvas(),
            (0, 0),
            0,
            &pool,
            &Modifiers::new(),
            &vp,
            &EmptyImageProvider,
            &provider,
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::programs::NoPrograms,
            // Full detail at scale 1.0 (no hysteresis on the test seed).
            crate::render::lod::lod_flags_for(vp.scale),
            false, // fast_mode off: full fidelity
            None,
        );
        assert_close(
            read_px(&mut surface, 130, 130),
            [0, 0, 0, 0],
            0,
            "missing snapshot → nothing painted",
        );
    }

    // ── zoom-stepped sharpness (8d.3) ────────────────────────────────────────

    /// A variant subtree with a SHARP internal edge: a 40×40 green box with a
    /// 20×20 magenta sub-box in its bottom-right quadrant. The magenta/green seam
    /// is the high-frequency feature that blurs when a flat-1.0 snapshot is
    /// upscaled but stays crisp when the snapshot was baked at the zoomed band.
    fn detailed_variant() -> (ShapesPool, Shape) {
        let mut pool = ShapesPool::new();
        let mut variant = frame(10, 0, 0.0, 0.0, 40.0, 40.0);
        variant.fills = solid_fill(0x33CC66FF); // green body
        pool.upsert(variant.clone());
        // Keep the seam off the 1× pixel grid. An integer-aligned rect is
        // losslessly representable even in a flat snapshot, so it cannot prove
        // that the higher-resolution bake preserves additional edge detail.
        let mut sub = frame(11, 10, 20.25, 20.25, 19.75, 19.75);
        sub.fills = solid_fill(0xCC33CCFF); // magenta sub-box (sub-pixel seam)
        pool.upsert(sub);
        (pool, variant)
    }

    /// Bake the variant subtree at `step` into a `40·step × 40·step` raster
    /// snapshot (the ctx-agnostic snapshot path the engine's GPU pre-pass mirrors).
    fn bake_variant(pool: &ShapesPool, variant: &Shape, step: f32) -> Image {
        let (factor, sw, sh) = snapshot_factor_stepped(40.0, 40.0, step).expect("factor");
        let mut surf = surfaces::raster_n32_premul((sw, sh)).expect("snap surface");
        snapshot_variant(
            surf.canvas(),
            pool,
            &Modifiers::new(),
            &EmptyImageProvider,
            variant.id,
            variant.x,
            variant.y,
            factor,
            None, // no per-instance overrides
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::programs::NoPrograms,
        );
        surf.image_snapshot()
    }

    /// Draw a baked variant snapshot into a 2×-device target (the local 40×40 box
    /// drawn under a 2× canvas scale: the on-screen state of an instance zoomed to
    /// the 2× band), returning the 80×80 raster.
    fn blit_at_2x(snapshot: &Image) -> Surface {
        let mut out = surfaces::raster_n32_premul((80, 80)).expect("out surface");
        out.canvas().clear(Color::WHITE);
        out.canvas().scale((2.0, 2.0)); // the instance is zoomed to 2×
        draw_instance(
            out.canvas(),
            Some((snapshot, Rect::from_wh(40.0, 40.0))),
            1.0,
        );
        out
    }

    /// Sum of per-channel abs error across a vertical strip straddling the sharp
    /// magenta/green seam (local x=20 → device x=40 at 2×), vs the reference.
    fn seam_error(got: &mut Surface, reference: &mut Surface) -> i64 {
        let mut total = 0i64;
        for y in 0..80 {
            for x in 38..43 {
                let g = read_px(got, x, y);
                let r = read_px(reference, x, y);
                for i in 0..4 {
                    total += (g[i] as i64 - r[i] as i64).abs();
                }
            }
        }
        total
    }

    #[test]
    fn zoom_stepped_snapshot_is_sharper_than_flat_when_zoomed_in() {
        // The 8d.3 quality fix: an instance zoomed to the 2× band, drawn from a
        // snapshot baked at step 2, matches the directly-rendered variant at 2×
        // MUCH more tightly than one drawn from a flat-1.0 snapshot upscaled to 2×.
        let (pool, variant) = detailed_variant();

        // REFERENCE: the variant rendered DIRECTLY at the 2× device factor (no
        // snapshot round-trip); what a perfectly-sharp instance would look like.
        let mut reference = {
            let snap = bake_variant(&pool, &variant, 2.0);
            // Draw the step-2 snapshot 1:1 (its 80×80 pixels are exactly the 2×
            // device image), so this is the crispest achievable target.
            let mut out = surfaces::raster_n32_premul((80, 80)).expect("ref surface");
            out.canvas().clear(Color::WHITE);
            out.canvas()
                .draw_image(&snap, (0, 0), Some(&Paint::default()));
            out
        };

        // FLAT baseline (C.7): bake at 1.0, then blit upscaled to the 2× band.
        let flat_snap = bake_variant(&pool, &variant, 1.0);
        let mut flat = blit_at_2x(&flat_snap);

        // ZOOM-STEPPED (8d.3): bake at 2.0, blit at the 2× band; 1:1, sharp.
        let stepped_snap = bake_variant(&pool, &variant, 2.0);
        let mut stepped = blit_at_2x(&stepped_snap);

        let flat_err = seam_error(&mut flat, &mut reference);
        let stepped_err = seam_error(&mut stepped, &mut reference);

        // The stepped bake must match the sharp reference far more tightly than the
        // upscaled flat bake, i.e. it's measurably SHARPER at the high-frequency seam.
        assert!(
            stepped_err < flat_err,
            "zoom-stepped seam error {stepped_err} must be < flat-upscale error {flat_err}"
        );
    }
}
