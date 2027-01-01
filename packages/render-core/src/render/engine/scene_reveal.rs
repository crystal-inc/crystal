//! A screen-only replacement for the pixels changed by a scene reveal.
//! Canonical tiles still contain the final document, including the revealed nodes.
use skia_safe::{
    ClipOp, Color, FilterMode, IRect, Paint, Rect, RoundOut, SamplingOptions, Surface,
};

use super::compose::{blit_visible, current_tiles_cover_view};
use super::paint_bounds::{ContextMemo, PaintBoundsWalk};
use super::providers::{DecodedAssets, RenderedInstances};
use super::snapshot_variants::{InstancePropsHashes, ResolvedSnapshots};
use super::{alloc_render_target, RenderState};
use crate::render::paint::{
    paint_viewport, relevant_ids_for_tile, SceneRevealPlan, ViewportPaintPlan,
};
use crate::render::{LodFlags, Viewport};
use crate::scene::chrome_state::ChromeSceneReveal;
use crate::scene::shape::Kind;
use crate::scene::shapes_pool::ShapeSource;
use crate::tiles::grid::{bounds_overlap, world_to_tiles, Bounds};

/// The experiment showed a clear win below a quarter of the screen. Larger
/// regions can spend more time on the extra composition than the draw it saves.
const MAX_VIEWPORT_SHARE: f32 = 0.25;
const MAX_REGION_EDGE: i32 = 2048;
const MAX_SUBTREE_NODES: usize = 1024;
const MAX_PLAN_CANDIDATES: usize = 4096;
// The output includes one device pixel of AA past the scene's ink bounds,
// plus room for linear sampling when the pixel grid moves by a fractional pan.
const INK_GUARD_PX: f32 = 2.;
const SAMPLE_GUARD_PX: i32 = 2;

#[derive(Default)]
pub(super) struct SceneRevealRegion {
    prepared: Option<PreparedRegion>,
}

struct PreparedRegion {
    ids: Vec<u32>,
    scene: u64,
    viewport: [f32; 4],
    regions: Option<Vec<Region>>,
}

struct Region {
    output: IRect,
    raster: IRect,
    viewport: Viewport,
    plan: ViewportPaintPlan,
    instances: Vec<(u32, u32)>,
    pixels: Option<Pixels>,
}

struct Pixels {
    surface: Surface,
    pose: Vec<ChromeSceneReveal>,
    lod: LodFlags,
    fast_mode: bool,
}

impl SceneRevealRegion {
    pub(super) fn clear(&mut self) {
        self.prepared = None;
    }

    /// Returns true once the canonical tiles and the reveal region have been
    /// composed. A failed preparation leaves the screen ready for direct paint.
    pub(super) fn compose(
        &mut self,
        state: &mut RenderState,
        images: &ResolvedSnapshots,
        hashes: &InstancePropsHashes,
        fast_mode: bool,
        canonical_tiles_ready: bool,
    ) -> bool {
        if !canonical_tiles_ready || !can_reuse_canonical_tiles(state) {
            return false;
        }
        let vp = state.viewport;
        let bake = state.bake_viewport();
        let viewport = [bake.scale, bake.dpr, vp.surface_w, vp.surface_h];
        let scene = state.pool.scene_revision();
        if self.prepared.as_ref().is_none_or(|prepared| {
            prepared.scene != scene
                || prepared.viewport != viewport
                || !prepared.ids.iter().copied().eq(state
                    .animation_player
                    .growth
                    .reveals(&state.chrome.scene_reveals)
                    .iter()
                    .map(|reveal| reveal.id))
        }) {
            self.clear();
            let ids: Vec<_> = state
                .animation_player
                .growth
                .reveals(&state.chrome.scene_reveals)
                .iter()
                .map(|reveal| reveal.id)
                .collect();
            self.prepared = Some(PreparedRegion {
                regions: prepare_regions(state, &ids),
                ids,
                scene,
                viewport,
            });
        }
        let Some(regions) = self.prepared.as_mut().and_then(|p| p.regions.as_mut()) else {
            return false;
        };
        // Use exactly the canonical tiles' sampling grid during continuous zoom.
        // All outputs are prepared before the screen clip changes so failure can
        // always fall back to the complete ordered draw.
        let scale = vp.factor() / bake.factor();
        let pan = super::tile_space::device_pan(bake.factor(), &vp);
        let project = |r: IRect| {
            Rect::new(
                r.left as f32 * scale + pan.0,
                r.top as f32 * scale + pan.1,
                r.right as f32 * scale + pan.0,
                r.bottom as f32 * scale + pan.1,
            )
        };
        let screen = Rect::from_wh(vp.surface_w, vp.surface_h);
        let visible = |region: &Region| project(region.output).intersects(screen);
        let mut reveal = None;
        for region in regions.iter_mut().filter(|r| visible(r)) {
            // Rotated paths and clips inside an inline variant can depend on
            // the raster target origin. A baked instance samples a fixed image.
            if !region.instances.iter().all(|&(id, variant)| {
                images.contains_key(&(variant, hashes.get(&id).copied().unwrap_or(0)))
            }) {
                return false;
            }
            let Some(tile_fast_mode) = region.tile_fast_mode(state) else {
                return false;
            };
            if !region.rasterize(state, images, hashes, tile_fast_mode, &mut reveal) {
                return false;
            }
        }
        state.screen.canvas().save();
        for region in regions.iter().filter(|r| visible(r)) {
            state
                .screen
                .canvas()
                .clip_irect(project(region.output).round(), ClipOp::Difference);
        }
        blit_visible(state, images, hashes, fast_mode);
        let canvas = state.screen.canvas();
        canvas.restore();
        for region in regions.iter_mut().filter(|r| visible(r)) {
            canvas.save();
            canvas.clip_irect(project(region.output).round(), ClipOp::Intersect);
            let image = region.pixels.as_mut().unwrap().surface.image_snapshot();
            // Canonical tile edges clamp their linear sampler. A continuous
            // patch crossing a tile would otherwise blend through that edge
            // during a fractional pan or zoom.
            let tile_size = crate::tiles::grid::TILE_SIZE as i32;
            let raster = region.raster;
            let paint = Paint::default();
            let sampling = SamplingOptions::from(FilterMode::Linear);
            for row in raster.top.div_euclid(tile_size)..=(raster.bottom - 1).div_euclid(tile_size)
            {
                for col in
                    raster.left.div_euclid(tile_size)..=(raster.right - 1).div_euclid(tile_size)
                {
                    let tile =
                        IRect::from_xywh(col * tile_size, row * tile_size, tile_size, tile_size);
                    let part = IRect::intersect(&raster, &tile).unwrap();
                    let src = Rect::from(part.with_offset((-raster.left, -raster.top)));
                    canvas.draw_image_rect_with_sampling_options(
                        &image,
                        Some((&src, skia_safe::canvas::SrcRectConstraint::Strict)),
                        project(part),
                        sampling,
                        &paint,
                    );
                }
            }
            canvas.restore();
        }
        true
    }
}

fn can_reuse_canonical_tiles(state: &RenderState) -> bool {
    if !state.modifiers.is_empty()
        || state.direct_modifier_paint
        || state.compositor_translation.is_some()
        // A slice's screen-sized border can reach into the crop from outside
        // its indexed bounds.
        || state.pool.has_slice_guides()
        || state.pool.has_backdrop_or_spatial_filter()
        || state.program_users.nodes().next().is_some()
        || !state.retained_prev.generations().is_empty()
    {
        return false;
    }
    // At live density the blitter already removes superseded levels.
    if current_tiles_cover_view(state) {
        return true;
    }
    let bake = state.bake_viewport();
    let factor = bake.factor();
    // Mixed generations have different sampling grids. Only use a complete,
    // uniform visible level. The caller verifies current scene-content readiness.
    factor.is_finite()
        && factor > 0.
        && state.viewport.factor().is_finite()
        && state.viewport.factor() > 0.
        && state.bake_factors.values().all(|&f| f == factor)
        && world_to_tiles(
            &super::tile_space::screen_world_rect(&bake),
            bake.scale,
            bake.dpr,
        )
        .tiles()
        .all(|tile| state.textures.contains(tile))
}

fn prepare_regions(state: &RenderState, ids: &[u32]) -> Option<Vec<Region>> {
    // A source reveal can change a remote instance (including swaps). This
    // compositor only replaces the authored subtrees' physical bounds.
    if !state.pool.revealed_variants(ids.iter().copied()).is_empty() {
        return None;
    }
    let vp = state.bake_viewport();
    let mut outputs = Vec::new();
    let mut remaining = MAX_SUBTREE_NODES;
    for &id in ids {
        let output = reveal_bounds(state, id, &mut remaining)?;
        #[cfg(feature = "blood")]
        outputs.push(output);
        #[cfg(not(feature = "blood"))]
        {
            // Merge touching crops; the combined paint preserves authored order.
            let mut merged = output;
            let mut i = 0;
            while i < outputs.len() {
                if IRect::intersects(&merged.with_outset((1, 1)), &outputs[i]) {
                    merged = IRect::join(&merged, &outputs.swap_remove(i));
                    i = 0;
                } else {
                    i += 1;
                }
            }
            outputs.push(merged);
        }
    }
    let max_area = MAX_VIEWPORT_SHARE
        * (vp.surface_w * vp.surface_h).min(state.viewport.surface_w * state.viewport.surface_h);
    #[cfg(feature = "blood")]
    {
        unsafe extern "C" {
            fn crystal_reveal_crops(
                crops: *mut IRect,
                len: usize,
                guard_px: i32,
                max_edge: i32,
                max_area: f32,
            ) -> usize;
        }
        // SAFETY: Skia's repr(C) IRect and RevealCrop both store four i32
        // edges in LTRB order. The entire buffer is borrowed exclusively.
        let count = crate::blood::checked(|| unsafe {
            crystal_reveal_crops(
                outputs.as_mut_ptr(),
                outputs.len(),
                SAMPLE_GUARD_PX,
                MAX_REGION_EDGE,
                max_area,
            )
        });
        if count == usize::MAX {
            return None;
        }
        outputs.truncate(count);
    }
    #[cfg(not(feature = "blood"))]
    let mut area = 0.;
    let mut regions = Vec::with_capacity(outputs.len());
    let mut remaining_candidates = MAX_PLAN_CANDIDATES;
    for output in outputs {
        let raster = output.with_outset((SAMPLE_GUARD_PX, SAMPLE_GUARD_PX));
        #[cfg(not(feature = "blood"))]
        {
            if raster.width() <= 0
                || raster.height() <= 0
                || raster.width() > MAX_REGION_EDGE
                || raster.height() > MAX_REGION_EDGE
            {
                return None;
            }
            area += (raster.width() * raster.height()) as f32;
            if area > max_area {
                return None;
            }
        }
        regions.push(Region::new(
            state,
            output,
            raster,
            &mut remaining_candidates,
        )?);
    }
    Some(regions)
}

fn reveal_bounds(state: &RenderState, id: u32, remaining: &mut usize) -> Option<IRect> {
    let vp = state.bake_viewport();
    let factor = vp.factor();
    let mut ink = Rect::default();
    for node in PaintBoundsWalk::new(&state.pool, &state.modifiers, &[id]) {
        *remaining = remaining.checked_sub(1)?;
        let b = super::tiles::projected_paint_bounds(state, &node, &state.modifiers);
        let rect = Rect::from_xywh(b.x * factor, b.y * factor, b.w * factor, b.h * factor);
        if !rect.is_finite() {
            return None;
        }
        ink.join(rect.with_outset((INK_GUARD_PX, INK_GUARD_PX)));
    }
    // At larger coordinates f32 cannot represent the guard pixels.
    if ink.is_empty()
        || [ink.left, ink.top, ink.right, ink.bottom]
            .into_iter()
            .any(|coordinate| coordinate.abs() >= 8_388_608.)
    {
        return None;
    }
    Some(ink.round_out())
}

impl Region {
    fn new(
        state: &RenderState,
        output: IRect,
        raster: IRect,
        remaining_candidates: &mut usize,
    ) -> Option<Self> {
        let vp = state.bake_viewport();
        let factor = vp.factor();
        let world = Bounds {
            x: raster.left as f32 / factor,
            y: raster.top as f32 / factor,
            w: raster.width() as f32 / factor,
            h: raster.height() as f32 / factor,
        };
        let mut candidates = state.grid.ids_in_world(&world);
        *remaining_candidates = remaining_candidates.checked_sub(candidates.len())?;
        // The grid admits whole canonical cells. On a 2× viewport a small
        // region may share a cell with much of the screen. Intersect the ink
        // before closing over ancestors to keep those siblings out of the walk.
        let mut contexts = ContextMemo::new(&state.pool, &state.modifiers);
        candidates.retain(|&id| {
            contexts.projected_node(id).is_some_and(|node| {
                bounds_overlap(
                    &world,
                    &super::tiles::projected_paint_bounds(state, &node, &state.modifiers),
                )
            })
        });
        let relevant = relevant_ids_for_tile(&candidates, &state.pool);
        if relevant.iter().any(|&id| {
            let Some(shape) = state.pool.get(id) else {
                return false;
            };
            let clips_children = matches!(shape.kind, Kind::Frame) && shape.clip_content;
            if !clips_children && !shape.corner_radius.iter().any(|&radius| radius > 0.) {
                return false;
            }
            // Skia's coverage for transformed rounded paths and path clips
            // changes with the cropped render target's origin.
            contexts.context(id).is_none_or(|context| {
                let (xx, xy) = context.world.map_vector(1., 0.);
                let (yx, yy) = context.world.map_vector(0., 1.);
                !((xy == 0. && yx == 0.) || (xx == 0. && yy == 0.))
            })
        }) {
            return None;
        }
        Some(Self {
            output,
            raster,
            viewport: Viewport {
                tx: -world.x,
                ty: -world.y,
                surface_w: raster.width() as f32,
                surface_h: raster.height() as f32,
                ..vp
            },
            instances: relevant
                .iter()
                .filter_map(|&id| {
                    let shape = state.pool.get(id)?;
                    matches!(shape.kind, Kind::Instance).then_some((id, shape.instance_variant?))
                })
                .collect(),
            plan: ViewportPaintPlan::new(&relevant, &state.pool),
            pixels: None,
        })
    }

    /// Replacement pixels match the quality of the surrounding tiles. This
    /// can differ from the current input mode, particularly when a pan starts
    /// with warm full-quality tiles. A mixed boundary needs the direct painter.
    fn tile_fast_mode(&self, state: &RenderState) -> Option<bool> {
        if state.fast_baked_tiles.is_empty() {
            return Some(false);
        }
        let vp = state.bake_viewport();
        use super::tile_space::screen_world_rect;
        let region = screen_world_rect(&self.viewport);
        let screen = screen_world_rect(&vp);
        let visible = world_to_tiles(&region, vp.scale, vp.dpr)
            .intersection(&world_to_tiles(&screen, vp.scale, vp.dpr));
        let mut modes = visible
            .tiles()
            .map(|tile| state.fast_baked_tiles.contains(&tile));
        let first = modes.next()?;
        modes.all(|mode| mode == first).then_some(first)
    }

    fn rasterize(
        &mut self,
        state: &mut RenderState,
        images: &ResolvedSnapshots,
        hashes: &InstancePropsHashes,
        fast_mode: bool,
        reveal: &mut Option<SceneRevealPlan>,
    ) -> bool {
        let lod = state.lod_flags;
        let pose = state
            .animation_player
            .growth
            .reveals(&state.chrome.scene_reveals);
        if let Some(pixels) = &self.pixels {
            if pixels.pose == pose && pixels.lod == lod && pixels.fast_mode == fast_mode {
                return true;
            }
        } else {
            let (w, h) = (self.raster.width(), self.raster.height());
            if !state.budget.admits_gpu_allocation(
                state.ctx.resource_cache_usage().resource_bytes,
                state.ctx.resource_cache_purgeable_bytes(),
                (w as usize) * (h as usize) * 4,
            ) {
                return false;
            }
            let Some(surface) = alloc_render_target(&mut state.ctx, w, h) else {
                return false;
            };
            self.pixels = Some(Pixels {
                surface,
                pose: Vec::new(),
                lod,
                fast_mode,
            });
        }
        let pixels = self.pixels.as_mut().unwrap();
        let canvas = pixels.surface.canvas();
        canvas.clear(Color::TRANSPARENT);
        paint_viewport(
            canvas,
            &state.pool,
            &state.modifiers,
            &self.viewport,
            &DecodedAssets(&state.assets),
            &RenderedInstances(images, hashes.as_ref()),
            &state.text_layouts(),
            &crate::render::programs::NoPrograms,
            lod,
            fast_mode,
            &self.plan,
            Some(reveal.get_or_insert_with(|| SceneRevealPlan::new(&state.pool, pose))),
        );
        pose.clone_into(&mut pixels.pose);
        pixels.lod = lod;
        pixels.fast_mode = fast_mode;
        true
    }
}

#[cfg(all(test, target_os = "macos", feature = "metal"))]
mod tests {
    use super::*;
    use crate::metrics::{frame_metrics, reset_frame_metrics};
    use crate::render::InstantClock;
    use crate::scene::paint_data::{
        BlendMode, Effect, EffectKind, Fill, ImageRef, Paint as ShapePaint,
    };
    use crate::scene::shape::{Kind, Shape};

    const SIZE: (i32, i32) = (1024, 768);

    pub(super) fn rect(id: u32, parent: u32, x: f32, y: f32, w: f32, h: f32, rgba: u32) -> Shape {
        Shape {
            id,
            parent,
            x,
            y,
            w,
            h,
            fills: vec![Fill {
                visible: true,
                blend_mode: BlendMode::Normal,
                opacity: 1.,
                paint: ShapePaint::Solid { rgba },
            }],
            ..Shape::default()
        }
    }

    fn scene(dpr: f32) -> RenderState {
        let (ctx, surface) = crate::platform::metal::offscreen_pair(SIZE.0, SIZE.1).unwrap();
        let mut state = RenderState::new(
            ctx,
            surface,
            Viewport {
                dpr,
                surface_w: SIZE.0 as f32,
                surface_h: SIZE.1 as f32,
                ..Viewport::default()
            },
        );
        crate::testing::configure_test_background(&mut state);
        state
            .pool
            .upsert(rect(1, 0, 60., 40., 860., 640., 0xAD674AB0));
        let mut frame = rect(2, 0, 240., 120., 54., 80., 0x4422FFFF);
        frame.kind = Kind::Frame;
        state.pool.upsert(frame);
        state
            .pool
            .upsert(rect(3, 2, 24., 24., 64., 64., 0xFFAE00AF));
        state
            .pool
            .upsert(rect(4, 0, 254., 151., 74., 52., 0x62CE0980));
        for i in 0..300 {
            let x = 370. + (i % 20) as f32 * 27.;
            let y = 240. + (i / 20) as f32 * 15.;
            state
                .pool
                .upsert(rect(10 + i, 0, x, y, 20., 10., 0xABCDEF90));
        }
        super::super::tiles::reindex_grid(&mut state);
        warm(&mut state);
        state
    }

    fn warm(state: &mut RenderState) {
        for _ in 0..12 {
            state.render(100., &InstantClock::default());
        }
    }

    fn compose(state: &mut RenderState, ready: bool) -> u32 {
        compose_with_mode(state, ready, false)
    }

    fn compose_with_mode(state: &mut RenderState, ready: bool, fast_mode: bool) -> u32 {
        reset_frame_metrics();
        super::super::compose::time_compose_passes(
            state,
            &ResolvedSnapshots::new(),
            &InstancePropsHashes::default(),
            fast_mode,
            if ready {
                super::super::compose::VisibleRaster::Ready
            } else {
                super::super::compose::VisibleRaster::Incomplete
            },
        );
        frame_metrics().paint_walk_nodes
    }

    fn reveal(state: &mut RenderState, id: u32, clip: f32, opacity: f32) {
        state.chrome.scene_reveals = vec![ChromeSceneReveal { id, clip, opacity }];
    }

    fn pixels(state: &mut RenderState) -> Vec<u8> {
        state.sample_pixels(0, 0, SIZE.0, SIZE.1)
    }

    fn assert_matches(actual: &[u8], expected: &[u8], scenario: &str) {
        let mut worst = 0;
        let mut outside_rounding = 0;
        let mut worst_at = 0;
        for (i, (a, b)) in actual.iter().zip(expected).enumerate() {
            let delta = a.abs_diff(*b);
            if delta > worst {
                worst = delta;
                worst_at = i / 4;
            }
            outside_rounding += usize::from(delta > 1);
        }
        assert_eq!(
            outside_rounding, 0,
            "{scenario}: max delta {worst} at ({}, {}), {outside_rounding} channels outside RGBA8 rounding",
            worst_at % SIZE.0 as usize, worst_at / SIZE.0 as usize,
        );
    }

    #[test]
    fn same_pixels_as_direct_paint_with_fewer_visits_and_no_paint_on_a_held_pan() {
        for dpr in [1., 2.] {
            let mut state = scene(dpr);
            assert!(can_reuse_canonical_tiles(&state));
            for (clip, opacity) in [(1., 0.), (1., 0.45), (0.4, 1.), (1., 1.)] {
                reveal(&mut state, 2, clip, opacity);
                let local_visits = compose(&mut state, true);
                let local = pixels(&mut state);
                let direct_visits = compose(&mut state, false);
                assert_matches(
                    &local,
                    &pixels(&mut state),
                    &format!("dpr={dpr} clip={clip} alpha={opacity}"),
                );
                assert!(
                    local_visits < direct_visits,
                    "local {local_visits}, direct {direct_visits}"
                );
                state.viewport.tx = -18. / dpr;
                assert_eq!(
                    compose(&mut state, true),
                    0,
                    "a pan should compose the held image"
                );
                let local = pixels(&mut state);
                compose(&mut state, false);
                assert_matches(
                    &local,
                    &pixels(&mut state),
                    &format!("held pan with dpr={dpr}"),
                );
                state.viewport.tx = 0.;
            }
            assert!(state.set_chrome(&[]));
            assert!(state.scene_reveal_region.prepared.is_none());
            assert_eq!(compose(&mut state, true), 0);
        }
    }

    #[test]
    fn fractional_pan_uses_the_canonical_sampling_grid_across_the_patch_edge() {
        let mut state = scene(2.);
        state.viewport.tx = -5.625;
        state.viewport.ty = -0.875;
        compose(&mut state, true);
        let canonical = pixels(&mut state);
        reveal(&mut state, 2, 1., 1.);
        compose(&mut state, true);
        let composed = pixels(&mut state);
        let worst = canonical
            .iter()
            .zip(composed)
            .map(|(a, b)| a.abs_diff(b))
            .max()
            .unwrap();
        assert!(worst <= 1, "pixel discrepancy {worst} at neutral reveal");
        reveal(&mut state, 2, 1., 0.);
        compose(&mut state, true);
        assert_eq!(compose(&mut state, true), 0);
    }

    #[test]
    fn asset_arrival_refreshes_a_held_reveal_and_cancellation_restores_final_tiles() {
        let mut state = scene(1.);
        let mut image = rect(5, 0, 245., 125., 50., 50., 0);
        image.fills[0].paint = ShapePaint::Image {
            image: ImageRef {
                asset_id: 77,
                ..ImageRef::default()
            },
        };
        state.pool.upsert(image);
        super::super::tiles::reindex_grid(&mut state);
        warm(&mut state);
        reveal(&mut state, 2, 1., 0.);
        assert!(compose(&mut state, true) > 0);
        let placeholder = pixels(&mut state);
        assert_eq!(compose(&mut state, true), 0);

        state.register_asset_rgba(77, vec![22, 145, 230, 255], 1, 1);
        assert!(state.scene_reveal_region.prepared.is_none());
        warm(&mut state);
        let with_image = pixels(&mut state);
        assert_ne!(with_image, placeholder);
        compose(&mut state, false);
        assert_matches(
            &with_image,
            &pixels(&mut state),
            "asset arrived during reveal",
        );

        assert!(state.set_chrome(&[]));
        compose(&mut state, true);
        let after_cancel = pixels(&mut state);
        assert_ne!(after_cancel, with_image);
        assert!(state.scene_reveal_region.prepared.is_none());
    }

    #[test]
    fn reveal_matches_warm_tile_antialiasing_at_the_start_of_pan() {
        let mut state = scene(1.);
        let mut diagonal = rect(6, 0, 202., 121., 152., 18., 0x140C26FF);
        diagonal.rotation = 31.;
        state.pool.upsert(diagonal);
        super::super::tiles::reindex_grid(&mut state);
        warm(&mut state);

        state.viewport.tx = -8.;
        compose_with_mode(&mut state, true, true);
        let canonical = pixels(&mut state);
        // A neutral pose exposes the change in sampling from the patch alone.
        reveal(&mut state, 2, 1., 1.);
        compose_with_mode(&mut state, true, true);
        assert_matches(
            &pixels(&mut state),
            &canonical,
            "same edges across a held reveal at pan start",
        );
    }

    #[test]
    fn reveal_crossing_tiles_of_mixed_quality_uses_direct_paint() {
        let mut state = scene(1.);
        let mut frame = state.pool.get(2).unwrap().clone();
        frame.x = 470.;
        state.pool.upsert(frame);
        super::super::tiles::reindex_grid(&mut state);
        warm(&mut state);

        state.set_fast_mode(true);
        state.grid.mark_tile_dirty((1, 0));
        warm(&mut state);
        assert!(state.fast_baked_tiles.contains(&(1, 0)));
        assert!(!state.fast_baked_tiles.contains(&(0, 0)));

        reveal(&mut state, 2, 1., 0.4);
        let actual = compose_with_mode(&mut state, true, true);
        let expected = compose_with_mode(&mut state, false, true);
        assert!(expected > 200);
        assert_eq!(actual, expected);
    }

    #[test]
    fn span_blends_keep_the_page_backdrop_during_an_unrelated_reveal() {
        use crate::render::test_fixtures::single_text;
        use crate::scene::paint_data::TextDecoration;

        let mut state = scene(1.);
        let mut node = rect(5, 0, 9., 6., 240., 36., 0);
        node.kind = Kind::Text;
        node.fills.clear();
        let mut text = single_text("Difference", 0, "inter-400-normal", 26., 0xFFFFFFFF);
        let span = &mut text.paragraphs[0].spans[0];
        span.fills[0].blend_mode = BlendMode::Difference;
        span.decoration = TextDecoration::Underline;
        span.decoration_offset = 3.;
        span.decoration_thickness = 3.;
        node.text = Some(text);
        state.pool.upsert(node);
        super::super::tiles::reindex_grid(&mut state);
        warm(&mut state);

        reveal(&mut state, 2, 1., 0.4);
        compose(&mut state, true);
        let rendered = pixels(&mut state);
        state.direct_paint_plan = None;
        compose(&mut state, false);
        let direct = pixels(&mut state);
        assert_matches(&rendered, &direct, "the text span reads the page backdrop");
        assert!(!can_reuse_canonical_tiles(&state));
        compose(&mut state, true);
        assert_matches(
            &pixels(&mut state),
            &direct,
            "the retained draw keeps the live backdrop",
        );
    }

    #[test]
    fn dpr_change_never_composites_old_tiles_below_a_ready_reveal() {
        let mut state = scene(1.);
        for id in state.pool.roots().to_vec() {
            let mut shape = state.pool.get(id).unwrap().clone();
            shape.x += 1024.;
            state.pool.upsert(shape);
        }
        state.set_viewport(-1024., 0., 1., SIZE.0 as f32, SIZE.1 as f32, 1.);
        state.set_fast_mode(false);
        super::super::tiles::reindex_grid(&mut state);
        warm(&mut state);
        assert_eq!(state.bake_factors.get(&(2, 0)), Some(&1.));

        reveal(&mut state, 2, 1., 0.35);
        state.set_viewport(-1024., 0., 1., SIZE.0 as f32, SIZE.1 as f32, 2.);
        state.render(1000., &InstantClock::default());
        let first_frame = pixels(&mut state);
        let stale = frame_metrics().stale_tiles_blitted;
        assert_eq!(state.bake_factors.get(&(4, 0)), Some(&2.));
        assert!(
            frame_metrics().ghosts_pruned > 0,
            "the fixture must have old-scale tiles at compose"
        );
        state.direct_paint_plan = None;
        compose(&mut state, false);
        let expected = pixels(&mut state);
        assert_matches(
            &first_frame,
            &expected,
            &format!("first frame after DPR change; {stale} stale tiles"),
        );

        // Exercise the same transition when both sets are still live at
        // compose time, after the new scale has complete visible coverage.
        let mut old = alloc_render_target(&mut state.ctx, 512, 512).unwrap();
        old.canvas().clear(Color::from_argb(96, 0, 0, 0));
        state.textures.insert_directly((2, 0), old);
        state.bake_factors.insert((2, 0), 1.);
        assert!(can_reuse_canonical_tiles(&state));
        compose(&mut state, true);
        assert_matches(
            &pixels(&mut state),
            &expected,
            "current tiles already cover the view",
        );
        assert_eq!(frame_metrics().stale_tiles_blitted, 0);

        // The same tile compositor draws the ordinary canvas and must still
        // bridge a gap when current coverage is incomplete.
        assert!(state.set_chrome(&[]));
        compose(&mut state, true);
        let ordinary_with_old = pixels(&mut state);
        assert_eq!(frame_metrics().stale_tiles_blitted, 0);
        super::super::tiles::drop_tile(&mut state, (4, 0));
        compose(&mut state, false);
        assert!(
            frame_metrics().stale_tiles_blitted > 0,
            "old tiles bridge missed coverage"
        );
        super::super::tiles::drop_tile(&mut state, (2, 0));
        warm(&mut state);
        assert_matches(
            &ordinary_with_old,
            &pixels(&mut state),
            "ordinary canvas without old-scale underlay",
        );
    }

    #[test]
    fn slice_guide_outside_the_crop_keeps_its_screen_width_stroke() {
        let mut state = scene(8.);
        let mut slice = rect(5, 0, 10., 10., 29.4375, 50., 0);
        slice.kind = Kind::Slice;
        slice.fills.clear();
        state.pool.upsert(slice);
        state
            .pool
            .upsert(rect(6, 0, 40., 24., 10., 22., 0xE60020FF));
        super::super::tiles::reindex_grid(&mut state);
        warm(&mut state);

        reveal(&mut state, 6, 1., 0.);
        compose(&mut state, true);
        let regional = pixels(&mut state);
        state.direct_paint_plan = None;
        compose(&mut state, false);
        assert_matches(
            &regional,
            &pixels(&mut state),
            "external slice guide paints into the reveal crop",
        );

        state.pool.remove(5);
        super::super::tiles::reindex_grid(&mut state);
        warm(&mut state);
        assert!(can_reuse_canonical_tiles(&state));
    }

    #[test]
    fn glyph_shadow_cast_from_outside_a_reveal_region_keeps_its_halo() {
        let mut state = scene(1.);
        let mut background = state.pool.get(1).unwrap().clone();
        background.fills[0].paint = ShapePaint::Solid { rgba: 0xAD674AFF };
        state.pool.upsert(background);
        let mut title = rect(5, 0, 130., 119., 95., 35., 0);
        title.kind = Kind::Text;
        title.fills.clear();
        title.text = Some(crate::render::test_fixtures::single_text(
            "Text",
            0,
            "inter-400-normal",
            32.,
            0x292D32FF,
        ));
        title.effects.push(Effect {
            kind: EffectKind::DropShadow,
            visible: true,
            blend_mode: BlendMode::Normal,
            rgba: 0x000000FF,
            offset: (111., 12.),
            radius: 39.,
            spread: 0.,
            program: None,
        });
        state.pool.upsert(title);
        super::super::tiles::reindex_grid(&mut state);
        warm(&mut state);

        reveal(&mut state, 2, 1., 0.35);
        compose(&mut state, true);
        let regional = pixels(&mut state);

        state.direct_paint_plan = None;
        compose(&mut state, false);
        assert_matches(
            &regional,
            &pixels(&mut state),
            "glyph shadow starting outside the region",
        );
    }

    #[test]
    fn hiding_text_also_removes_its_offset_shadow_with_negative_spread() {
        // The offset shadow can share the glyph's tile or reach into the next.
        for x in [12., 420.] {
            let mut state = scene(1.);
            let mut title = rect(5, 0, x, 12., 75., 35., 0);
            title.kind = Kind::Text;
            title.fills.clear();
            title.text = Some(crate::render::test_fixtures::single_text(
                "Text",
                0,
                "inter-400-normal",
                32.,
                0x292D32FF,
            ));
            title.effects.push(Effect {
                kind: EffectKind::DropShadow,
                visible: true,
                blend_mode: BlendMode::Normal,
                rgba: 0x000000FF,
                offset: (120., 0.),
                radius: 0.,
                spread: -120.,
                program: None,
            });
            state.pool.upsert(title);
            super::super::tiles::reindex_grid(&mut state);
            warm(&mut state);
            let visible = pixels(&mut state);

            // Neutral chrome forces the direct oracle on the same visible text.
            reveal(&mut state, 5, 1., 1.);
            compose(&mut state, false);
            assert_matches(
                &visible,
                &pixels(&mut state),
                "canonical tiles include the whole visible shadow",
            );

            reveal(&mut state, 5, 1., 0.);
            compose(&mut state, true);
            let regional = pixels(&mut state);
            state.direct_paint_plan = None;
            compose(&mut state, false);
            let direct = pixels(&mut state);
            assert_ne!(visible, direct);
            assert_matches(
                &regional,
                &direct,
                "the offset glyph shadow is hidden with its text",
            );
        }
    }

    #[test]
    fn nested_reveals_keep_clipping_and_shadows_when_crossing_a_tile_boundary() {
        for (dpr, rotation) in [(1., 0.), (1., 17.), (2., 0.), (2., 17.)] {
            let mut state = scene(dpr);
            let mut frame = state.pool.get(2).unwrap().clone();
            frame.x = 470. / dpr;
            frame.rotation = rotation;
            frame.clip_content = true;
            frame.corner_radius = [10.; 4];
            state.pool.upsert(frame);
            let mut child = state.pool.get(3).unwrap().clone();
            child.skew = 9.;
            child.effects.push(Effect {
                kind: EffectKind::DropShadow,
                visible: true,
                blend_mode: BlendMode::Normal,
                rgba: 0x000000B0,
                offset: (9., 4.),
                radius: 11.,
                spread: 3.,
                program: None,
            });
            state.pool.upsert(child);
            super::super::tiles::reindex_grid(&mut state);
            warm(&mut state);
            for (clip, opacity) in [(0.4, 0.), (0.6, 0.4), (1., 1.)] {
                state.chrome.scene_reveals = vec![
                    ChromeSceneReveal {
                        id: 2,
                        clip,
                        opacity: 1.,
                    },
                    ChromeSceneReveal {
                        id: 3,
                        clip: 1.,
                        opacity,
                    },
                ];
                let region_visits = compose(&mut state, true);
                let region_pixels = pixels(&mut state);
                state.direct_paint_plan = None;
                let direct_visits = compose(&mut state, false);
                if rotation == 0. {
                    assert!(region_visits < direct_visits, "expected region paint");
                } else {
                    assert_eq!(region_visits, direct_visits, "expected direct paint");
                }
                assert_matches(
                    &region_pixels,
                    &pixels(&mut state),
                    &format!("dpr={dpr} rotation={rotation} clip={clip} opacity={opacity}"),
                );
            }
        }
    }

    #[test]
    fn animated_pixels_keep_the_canonical_sampler_at_tile_boundaries() {
        let mut state = scene(1.);
        state
            .pool
            .upsert(rect(400, 0, 487., 24., 50., 50., 0xFFBB44FF));
        // A sharp color edge at the exact tile join. The front strips must stay
        // identical while the larger shape behind them fades.
        state
            .pool
            .upsert(rect(401, 0, 490., 30., 22., 32., 0xFF0000FF));
        state
            .pool
            .upsert(rect(402, 0, 512., 30., 22., 32., 0x0011FFFF));
        super::super::tiles::reindex_grid(&mut state);
        warm(&mut state);
        for (scale, tx) in [(1., -0.25), (1.06, -0.75)] {
            state.viewport.scale = scale;
            state.viewport.tx = tx;
            state.chrome.scene_reveals.clear();
            compose(&mut state, true);
            let reference = pixels(&mut state);
            reveal(&mut state, 400, 1., 0.5);
            let visits = compose(&mut state, true);
            assert!(visits < 12);
            let animated = pixels(&mut state);
            let x = ((512. + tx) * scale) as usize;
            let y = (40. * scale) as usize;
            let start = (y * SIZE.0 as usize + x - 3) * 4;
            assert_eq!(&reference[start..start + 24], &animated[start..start + 24]);
            assert_ne!(reference, animated, "the reveal below the strips must fade");
        }
    }

    #[test]
    fn distant_reveals_share_warm_tiles_across_pan_and_zoom_in_a_component_scene() {
        let mut state = scene(1.);
        let mut control = scene(1.);
        for s in [&mut state, &mut control] {
            let mut source = rect(401, 0, 1300., 30., 80., 60., 0xFFAA44FF);
            source.kind = Kind::Frame;
            s.pool.upsert(source);
            s.pool.upsert(rect(402, 401, 8., 8., 32., 16., 0x1188AAFF));
            let mut instance = rect(403, 0, 681., 407., 80., 60., 0);
            instance.kind = Kind::Instance;
            instance.instance_variant = Some(401);
            s.pool.upsert(instance);
            s.pool.upsert(rect(404, 0, 7., 8., 20., 18., 0x1133FFDF));
            s.pool
                .upsert(rect(405, 0, 922., 660., 32., 34., 0xEECC8890));
            super::super::tiles::reindex_grid(s);
            warm(s);
        }
        for opacity in [0., 0.5, 1.] {
            state.chrome.scene_reveals = [404, 405]
                .map(|id| ChromeSceneReveal {
                    id,
                    clip: 1.,
                    opacity,
                })
                .to_vec();
            for id in [404, 405] {
                let mut shape = control.pool.get(id).unwrap().clone();
                shape.opacity = opacity;
                control.pool.upsert(shape);
            }
            super::super::tiles::reindex_grid(&mut control);
            control.viewport.scale = 1.;
            warm(&mut control);
            for (scale, tx, ty) in [(1., 0., 0.), (1.05, -3.5, -1.25), (1.12, -12.25, -5.)] {
                for s in [&mut state, &mut control] {
                    s.viewport.scale = scale;
                    s.viewport.tx = tx;
                    s.viewport.ty = ty;
                }
                let visits = compose(&mut state, true);
                assert!(visits < 12, "unrelated scene was repainted: {visits}");
                assert_eq!(compose(&mut state, true), 0);
                compose(&mut control, true);
                assert_matches(
                    &pixels(&mut state),
                    &pixels(&mut control),
                    &format!("separate outputs opacity={opacity}, scale={scale}"),
                );
            }
        }
        state.viewport = Viewport {
            scale: 1.,
            tx: 0.,
            ty: 0.,
            ..state.viewport
        };
        reveal(&mut state, 402, 1., 0.);
        let visits = compose(&mut state, true);
        let source_reveal = pixels(&mut state);
        assert!(visits > 200, "source must also animate the remote instance");
        compose(&mut state, false);
        assert_matches(
            &source_reveal,
            &pixels(&mut state),
            "remote source during animation",
        );
    }

    #[test]
    fn unsafe_or_large_regions_use_direct_paint_and_recover_after_updates() {
        let mut state = scene(1.);
        reveal(&mut state, 1, 1., 0.);
        assert!(compose(&mut state, true) > 200, "large reveal");
        reveal(&mut state, 2, 1., 0.);
        state.viewport.scale = 1.05;
        // A neighboring live generation may overlap the animation's tiles at
        // another sample density. The ordered painter owns that transition.
        let old = alloc_render_target(&mut state.ctx, 512, 512).unwrap();
        state.textures.insert_directly((20, 20), old);
        state.bake_factors.insert((20, 20), 0.5);
        assert!(compose(&mut state, true) > 200, "mixed bake scales");
        super::super::tiles::drop_tile(&mut state, (20, 20));
        state.viewport.scale = 1.;
        super::super::tiles::drop_tile(&mut state, (0, 0));
        assert!(compose(&mut state, true) > 200, "missing tile");
        warm(&mut state);
        assert_eq!(compose(&mut state, true), 0);
        let hidden = pixels(&mut state);

        let mut edited = state.pool.get(1).unwrap().clone();
        edited.fills[0].paint = ShapePaint::Solid { rgba: 0x2288EEFF };
        state.pool.upsert(edited.clone());
        super::super::tiles::reindex_grid(&mut state);
        warm(&mut state);
        let refreshed = pixels(&mut state);
        assert_ne!(refreshed, hidden);
        compose(&mut state, false);
        assert_matches(&refreshed, &pixels(&mut state), "after canonical update");

        edited.fills[0].blend_mode = BlendMode::Multiply;
        state.pool.upsert(edited);
        super::super::tiles::reindex_grid(&mut state);
        warm(&mut state);
        assert!(compose(&mut state, true) > 200, "backdrop blend");
    }
}

#[cfg(all(test, target_os = "macos", feature = "metal"))]
#[path = "scene_reveal/frame_growth_tests.rs"]
mod frame_growth_metal_tests;
