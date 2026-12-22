//! Use retired, fully painted regions of the document to fill gaps during zoom.
use super::tile_space::{tile_device_rect, tile_on_screen, viewport_center_tile};
use super::RenderState;
use crate::native_api::CameraPose;
#[cfg(target_os = "macos")]
use crate::platform::metal::zoom_overview::{
    make_overview, overview_allocation_bytes, ZoomOverview,
};
use crate::render::Viewport;
use crate::tiles::grid::{Tile, TileRange};
use crate::tiles::pool::TILE_BYTES;
#[cfg(target_os = "macos")]
use objc2::runtime::ProtocolObject;
#[cfg(target_os = "macos")]
use objc2_metal::{MTLDevice, MTLResource};
use skia_safe::{
    ClipOp, Color, Contains, FilterMode, Image, Paint, QuickReject, Rect, SamplingOptions, Surface,
};
use std::cmp::Reverse;
use std::collections::HashMap;
use std::sync::{Arc, Weak};

// Metal shares its texture with a second thread. For a Skia-only presenter
// the image stays on the render thread, so only its pose needs a lease.
#[cfg(not(target_os = "macos"))]
type ZoomOverview = CameraPose;

struct WideView {
    image: Image,
    overview: Arc<ZoomOverview>,
}

impl WideView {
    fn rect(&self, view: &Viewport) -> Option<Rect> {
        let [scale, x, y] = self.overview.projection(CameraPose::from_viewport(*view))?;
        Some(Rect::from_xywh(
            -x / scale,
            -y / scale,
            view.surface_w / scale,
            view.surface_h / scale,
        ))
    }

    fn keep_for(&self, view: &Viewport) -> bool {
        self.rect(view).is_some_and(|rect| {
            rect.width() >= view.surface_w
                && rect.contains(skia_safe::Point::new(
                    view.surface_w * 0.5,
                    view.surface_h * 0.5,
                ))
        })
    }
}
const MAX_TILES: usize = 48;

fn preview_budget(tile_pool_bytes: usize) -> usize {
    (tile_pool_bytes / 4).min(MAX_TILES * TILE_BYTES)
}

/// The preview is charged to the tile pool, so it never takes the room the
/// live tiles of the current interest range need.
fn preview_quota(state: &mut RenderState, interest: TileRange) -> usize {
    let pool = state.budget.tile_pool_bytes();
    preview_budget(pool)
        .min(pool.saturating_sub(interest.tiles().count() * TILE_BYTES))
        .saturating_sub(state.zoom_overview_leases.live_bytes())
}

#[derive(Default)]
pub(super) struct OverviewLeases(Vec<(Weak<ZoomOverview>, usize)>);

impl OverviewLeases {
    fn live_bytes(&mut self) -> usize {
        self.0.retain(|(lease, _)| lease.strong_count() > 0);
        self.0.iter().map(|(_, bytes)| bytes).sum()
    }
}

// Keep the center of each visit before its overscan. Among equally useful
// cells the last completed visit wins, even when the cache is already full.
type Priority = (Reverse<u32>, u64, Tile);

struct Candidate {
    factor: f32,
    generation: Option<u32>,
    priority: Priority,
}

struct PreviewTile {
    tile: Tile,
    factor: f32,
    image: Option<Image>,
    priority: Priority,
}

#[derive(Default)]
pub(super) struct ZoomPreview {
    epoch: u64,
    modifier_revision: u64,
    // Only metadata until normal retirement. A repaint changes the surface
    // generation, including when a tile key is reused by the live pool.
    candidates: HashMap<Tile, Candidate>,
    capture: Option<(f32, TileRange)>,
    tiles: Vec<PreviewTile>, // finest scale first, disjoint cells per scale
    capacity: usize,
    draw: bool,
    wide: Option<WideView>,
    idle_capture: bool,
}

impl ZoomPreview {
    fn held_bytes(&self) -> usize {
        self.tiles.iter().filter(|t| t.image.is_some()).count() * TILE_BYTES
    }

    fn least_valuable(&self) -> Option<usize> {
        (0..self.tiles.len()).min_by_key(|&i| self.tiles[i].priority)
    }

    fn set_tile_capacity(&mut self, free_bytes: usize) {
        self.capacity = (free_bytes / TILE_BYTES).min(MAX_TILES);
        while self.tiles.len() > self.capacity {
            self.tiles.remove(self.least_valuable().unwrap());
        }
    }

    pub(super) fn retire(&mut self, tile: Tile, factor: f32, mut surface: Option<&mut Surface>) {
        let Some(candidate) = self.candidates.remove(&tile) else {
            return;
        };
        if self.capacity == 0
            || candidate.factor != factor
            || candidate.generation != surface.as_deref_mut().map(Surface::generation_id)
        {
            return;
        }
        if let Some(i) = self
            .tiles
            .iter()
            .position(|t| t.tile == tile && t.factor == factor)
        {
            self.tiles.remove(i);
        } else if self.tiles.len() == self.capacity {
            let i = self.least_valuable().unwrap();
            if candidate.priority < self.tiles[i].priority {
                return;
            }
            self.tiles.remove(i);
        }
        let i = self.tiles.partition_point(|entry| entry.factor > factor);
        self.tiles.insert(
            i,
            PreviewTile {
                tile,
                factor,
                image: surface.map(Surface::image_snapshot),
                priority: candidate.priority,
            },
        );
    }
}

/// Arm pixels only after a fully drained view. Live surfaces stay exclusively
/// writable; the regular settle or ghost retirement supplies the saved image.
pub(super) fn prepare(
    state: &mut RenderState,
    ready: bool,
    visible: TileRange,
    interest: TileRange,
) {
    let factor = state.bake_scale * state.viewport.dpr;
    let changing_pixels = state.needs_animation_frame(state.animation_frame_ms)
        || state.program_pointer_live_visible != 0;
    let preview = &mut state.zoom_preview;
    if changing_pixels
        || state.direct_modifier_paint
        || state.reveal_hold.is_active()
        || !state.modifiers.is_empty()
        || state.compositor_translation.is_some()
        || state.scene_presentation.is_pending()
        || !state
            .animation_player
            .growth
            .reveals(&state.chrome.scene_reveals)
            .is_empty()
    {
        state.invalidate_zoom_preview();
        return;
    }
    if state.content_epoch != preview.epoch
        || state.modifiers.revision() != preview.modifier_revision
    {
        *preview = ZoomPreview {
            epoch: state.content_epoch,
            modifier_revision: state.modifiers.revision(),
            ..Default::default()
        };
        // Dropped preview pixels return their share to the live tile pool.
        state.sync_tile_pool_target();
    }
    let preview = &mut state.zoom_preview;
    preview.idle_capture = false;
    // The sample-based diagnostics can miss a newly exposed strip. A complete
    // set at the bake factor covers the viewport even during a camera stretch.
    preview.draw = (!preview.tiles.is_empty() || preview.wide.is_some())
        && !visible.tiles().all(|tile| {
            state.textures.contains(tile) && state.bake_factors.get(&tile) == Some(&factor)
        });
    if !ready || !state.zoom_settled || (state.viewport.factor() / factor - 1.).abs() > 0.01 {
        preview.capture = None;
        return;
    }
    preview.idle_capture = !preview
        .wide
        .as_ref()
        .is_some_and(|wide| wide.keep_for(&state.viewport));
    if preview.capture == Some((factor, interest)) {
        return;
    }
    preview.capture = Some((factor, interest));
    let quota = preview_quota(state, interest);
    let preview = &mut state.zoom_preview;
    preview.set_tile_capacity(quota);
    preview.candidates.retain(|tile, candidate| {
        state.bake_factors.get(tile) == Some(&candidate.factor) && state.textures.contains(*tile)
    });
    let center = viewport_center_tile(&state.viewport);
    for (&tile, &bake_factor) in &state.bake_factors {
        if factor != bake_factor
            || !interest.contains(tile)
            || state.fast_baked_tiles.contains(&tile)
            || !state.textures.contains(tile)
        {
            continue;
        }
        let distance = tile.0.abs_diff(center.0).max(tile.1.abs_diff(center.1));
        preview.candidates.insert(
            tile,
            Candidate {
                factor,
                generation: state.textures.get_mut(tile).map(Surface::generation_id),
                priority: (Reverse(distance), state.frame_counter, tile),
            },
        );
    }
}

impl RenderState {
    /// Retired tiles plus overview frames still owned by a presentation.
    pub(super) fn zoom_preview_bytes(&mut self) -> usize {
        self.zoom_preview.held_bytes() + self.zoom_overview_leases.live_bytes()
    }

    pub(crate) fn idle_zoom_overview_pose(&self) -> Option<CameraPose> {
        self.zoom_preview
            .idle_capture
            .then(|| CameraPose::from_viewport(self.viewport))
    }

    #[cfg(target_os = "macos")]
    pub(crate) fn zoom_overview(&self) -> Option<Arc<ZoomOverview>> {
        self.zoom_preview
            .wide
            .as_ref()
            .map(|wide| Arc::clone(&wide.overview))
    }

    pub(crate) fn prepare_idle_zoom_overview(
        &mut self,
        #[cfg(target_os = "macos")] device: &ProtocolObject<dyn MTLDevice>,
    ) {
        if !std::mem::take(&mut self.zoom_preview.idle_capture) {
            return;
        }
        let view = self.viewport;
        let factor = self.bake_viewport().factor();
        let (visible, interest) = super::tile_space::visible_interest_rects(&self.bake_viewport());
        // Bound both the idle command batch and its texture. A partial set of
        // tiles cannot certify the transparent pixels within this rectangle.
        if visible.is_empty()
            || visible.tiles().nth(64).is_some()
            || !visible.tiles().all(|tile| {
                self.textures.contains(tile)
                    && self.bake_factors.get(&tile) == Some(&factor)
                    && !self.fast_baked_tiles.contains(&tile)
            })
            || !visible
                .tiles()
                .any(|tile| self.textures.get(tile).is_some())
        {
            return;
        }
        let scale = (1024. / view.surface_w.max(view.surface_h)).min(1.);
        let size = (
            (view.surface_w * scale).round().max(1.) as i32,
            (view.surface_h * scale).round().max(1.) as i32,
        );
        let pose = CameraPose::from_viewport(view);
        #[cfg(target_os = "macos")]
        let bytes = overview_allocation_bytes(device, size);
        #[cfg(not(target_os = "macos"))]
        let bytes = size.0 as usize * size.1 as usize * 4;
        let free = preview_quota(self, interest);
        let Some(remaining) = free.checked_sub(bytes) else {
            return;
        };
        // Charge both the outgoing and incoming textures before allocating.
        self.zoom_preview.set_tile_capacity(remaining);
        #[cfg(target_os = "macos")]
        let Some((mut surface, image, overview)) = make_overview(device, &mut self.ctx, pose, size) else {
            return;
        };
        #[cfg(not(target_os = "macos"))]
        let Some(mut surface) = super::alloc_render_target(&mut self.ctx, size.0, size.1) else {
            return;
        };
        let canvas = surface.canvas();
        canvas.clear(Color::TRANSPARENT);
        canvas.scale((
            size.0 as f32 / view.surface_w,
            size.1 as f32 / view.surface_h,
        ));
        let sampling = SamplingOptions::from(FilterMode::Linear);
        let paint = Paint::default();
        for tile in visible.tiles() {
            if let Some(tile_surface) = self.textures.get_mut(tile) {
                canvas.draw_image_rect_with_sampling_options(
                    tile_surface.image_snapshot(),
                    None,
                    tile_device_rect(tile, factor, &view),
                    sampling,
                    &paint,
                );
            }
        }
        // No CPU wait. On desktop, publication of a later ready frame is ordered
        // after this write by the scene command queue. Skia samples on that same queue.
        if self
            .ctx
            .flush_and_submit_surface(&mut surface, None)
            .is_err()
        {
            return;
        }
        #[cfg(target_os = "macos")]
        let allocated = overview.texture.allocatedSize();
        #[cfg(not(target_os = "macos"))]
        let (image, overview, allocated) = {
            // Snapshot only after the final write. Taking an earlier snapshot
            // would force copy-on-write and publish a blank surface.
            let image = surface.image_snapshot();
            let allocated = image.texture_size().max(bytes);
            (image, Arc::new(pose), allocated)
        };
        let Some(remaining) = free.checked_sub(allocated) else {
            return;
        };
        self.zoom_preview.set_tile_capacity(remaining);
        self.zoom_overview_leases
            .0
            .push((Arc::downgrade(&overview), allocated));
        self.zoom_preview.wide = Some(WideView { image, overview });
        self.sync_tile_pool_target();
    }
}

/// Cut out every newer source, including known-empty cells. The underlying
/// page and translucent paint are consequently composed exactly once.
pub(super) fn draw(state: &mut RenderState, vp: &Viewport, sampling: SamplingOptions) {
    let preview = &state.zoom_preview;
    if !preview.draw {
        return;
    }
    let canvas = state.screen.canvas();
    canvas.save();
    for (&tile, &factor) in &state.bake_factors {
        if state.textures.contains(tile) && tile_on_screen(tile, factor, vp) {
            canvas.clip_rect(
                tile_device_rect(tile, factor, vp),
                ClipOp::Difference,
                false,
            );
        }
    }
    for (factor, tile, _) in state.retained_prev.entries() {
        if tile_on_screen(tile, factor, vp) {
            canvas.clip_rect(
                tile_device_rect(tile, factor, vp),
                ClipOp::Difference,
                false,
            );
        }
    }
    if !canvas.is_clip_empty() {
        let paint = Paint::default();
        let wide = preview
            .wide
            .as_ref()
            .and_then(|wide| Some((&wide.image, wide.rect(vp)?)))
            .filter(|(_, rect)| !canvas.quick_reject(rect));
        let coarsest = preview.tiles.last().map(|entry| entry.factor);
        for entry in &preview.tiles {
            let rect = tile_device_rect(entry.tile, entry.factor, vp);
            if !canvas.quick_reject(&rect) {
                if let Some(image) = &entry.image {
                    canvas
                        .draw_image_rect_with_sampling_options(image, None, rect, sampling, &paint);
                }
                if wide.is_some() || Some(entry.factor) != coarsest {
                    canvas.clip_rect(rect, ClipOp::Difference, false);
                }
            }
        }
        if let Some((image, rect)) = wide {
            if !canvas.quick_reject(&rect) {
                canvas.draw_image_rect_with_sampling_options(image, None, rect, sampling, &paint);
            }
        }
    }
    canvas.restore();
}

#[cfg(all(test, target_os = "macos", feature = "metal"))]
mod tests {
    use super::*;
    use skia_safe::{Color, FilterMode};

    fn single(tile: Tile) -> TileRange {
        TileRange {
            min_col: tile.0,
            max_col: tile.0,
            min_row: tile.1,
            max_row: tile.1,
        }
    }

    fn install_tile(state: &mut RenderState, tile: Tile, factor: f32, color: Option<Color>) {
        if let Some(color) = color {
            let mut source = skia_safe::surfaces::raster_n32_premul((8, 8)).unwrap();
            source.canvas().clear(color);
            state.textures.acquire(tile, || source);
        } else {
            state.textures.mark_transparent(tile);
        }
        state.bake_factors.insert(tile, factor);
    }

    fn retire_tile(state: &mut RenderState, tile: Tile, factor: f32) {
        let mut retired = super::super::tiles::drop_tile(state, tile);
        state.zoom_preview.retire(tile, factor, retired.as_mut());
    }

    #[test]
    fn retired_tiles_recover_distant_visits_and_compose_one_scale_per_pixel() {
        let vp = Viewport {
            surface_w: 160.,
            surface_h: 32.,
            scale: 1. / 32.,
            ..Viewport::default()
        };
        let (ctx, screen) = crate::platform::metal::offscreen_pair(160, 32).expect("Metal surface");
        let mut state = RenderState::new(ctx, screen, vp);
        state.zoom_settled = true;
        // The middle revisit has finer, translucent detail over the first view.
        // All three places then fit in one zoomed-out viewport.
        for (col, factor, color) in [
            (0, 0.5, Color::RED),
            (2, 0.5, Color::GREEN),
            (0, 1., Color::from_argb(128, 0, 0, 255)),
            (16, 2., Color::BLUE),
        ] {
            state.viewport.scale = factor;
            state.bake_scale = factor;
            state.viewport.tx = -(col as f32 * crate::tiles::grid::TILE_SIZE / factor);
            let tile = (col, 0);
            let area = single(tile);
            install_tile(&mut state, tile, factor, Some(color));
            prepare(&mut state, true, area, area);
            retire_tile(&mut state, tile, factor);
        }
        state.viewport = vp;
        let (visible, interest) =
            super::super::tile_space::visible_interest_rects(&state.bake_viewport());
        prepare(&mut state, false, visible, interest);
        state.screen.canvas().clear(Color::WHITE);
        draw(&mut state, &vp, SamplingOptions::from(FilterMode::Linear));
        let rgba = state.read_screen_rgba_for_test();
        let at = |x: usize| &rgba[(2 * 160 + x) * 4..(2 * 160 + x) * 4 + 4];
        assert_eq!(
            at(4),
            &[127, 127, 255, 255],
            "translucent detail over the page"
        );
        assert_eq!(at(22), &[255, 0, 0, 255], "coarse periphery");
        assert_eq!(at(70), &[0, 255, 0, 255], "second visit at the same scale");
        assert_eq!(at(132), &[0, 0, 255, 255], "distant detail");
        assert_eq!(at(100), &[255, 255, 255, 255], "unvisited gap");
    }

    #[test]
    fn a_four_pixel_strip_draws_even_when_the_coverage_samples_miss_it() {
        let vp = Viewport {
            surface_w: 516.,
            surface_h: 512.,
            ..Viewport::default()
        };
        let (ctx, screen) = crate::platform::metal::offscreen_pair(516, 512).unwrap();
        let mut state = RenderState::new(ctx, screen, vp);
        state.zoom_settled = true;
        let (visible, interest) = super::super::tile_space::visible_interest_rects(&vp);
        install_tile(
            &mut state,
            (1, 0),
            1.,
            Some(Color::from_argb(128, 0, 0, 255)),
        );
        prepare(&mut state, true, visible, interest);
        retire_tile(&mut state, (1, 0), 1.);
        install_tile(&mut state, (0, 0), 1., None);
        let sampled = super::super::tile_space::count_blank_visible(
            &visible,
            1.,
            &super::super::tile_space::screen_world_rect(&vp),
            |x, _| x < 512.,
        );
        assert_eq!(sampled, 0);
        prepare(&mut state, false, visible, interest);
        state.screen.canvas().clear(Color::WHITE);
        draw(&mut state, &vp, SamplingOptions::from(FilterMode::Linear));
        let rgba = state.read_screen_rgba_for_test();
        assert_eq!(&rgba[511 * 4..512 * 4], &[255; 4]);
        assert_eq!(&rgba[514 * 4..515 * 4], &[127, 127, 255, 255]);
        install_tile(&mut state, (1, 0), 1., None);
        prepare(&mut state, true, visible, interest);
        assert!(
            !state.zoom_preview.draw,
            "complete live tiles skip the preview pass"
        );
    }

    #[test]
    fn retirement_requires_the_same_completed_surface_and_scene() {
        let vp = Viewport {
            surface_w: 32.,
            surface_h: 32.,
            ..Viewport::default()
        };
        let (ctx, screen) = crate::platform::metal::offscreen_pair(32, 32).unwrap();
        let mut state = RenderState::new(ctx, screen, vp);
        state.zoom_settled = true;
        let area = single((0, 0));
        let (a, b) = ((0, 0), (12, 0));
        install_tile(&mut state, a, 1., Some(Color::RED));
        prepare(&mut state, true, area, area);
        install_tile(&mut state, b, 1., Some(Color::BLUE));
        prepare(&mut state, true, single(b), single(b));
        // A fast or partial repaint occurred since the complete view was armed.
        state
            .textures
            .get_mut(a)
            .unwrap()
            .canvas()
            .clear(Color::GREEN);
        retire_tile(&mut state, a, 1.);
        retire_tile(&mut state, b, 1.);
        assert_eq!(state.zoom_preview.tiles.len(), 1);
        assert_eq!(state.zoom_preview.tiles[0].tile, b);
        state.content_epoch += 1;
        prepare(&mut state, false, area, area);
        assert!(state.zoom_preview.tiles.is_empty());
        install_tile(&mut state, a, 1., Some(Color::BLUE));
        prepare(&mut state, true, area, area);
        state.program_pointer_live_visible = 1;
        prepare(&mut state, true, area, area);
        retire_tile(&mut state, a, 1.);
        assert!(state.zoom_preview.tiles.is_empty());
        assert!(state.idle_zoom_overview_pose().is_none());
    }

    #[test]
    fn resetting_the_preview_returns_its_share_to_the_tile_pool() {
        let vp = Viewport {
            surface_w: 32.,
            surface_h: 32.,
            ..Viewport::default()
        };
        let (ctx, screen) = crate::platform::metal::offscreen_pair(32, 32).unwrap();
        let mut state = RenderState::new(ctx, screen, vp);
        state.zoom_settled = true;
        let full = state.budget.tile_pool_bytes();
        let area = single((0, 0));
        for reset in [
            |s: &mut RenderState| s.content_epoch += 1,
            |s: &mut RenderState| s.program_pointer_live_visible = 1,
        ] {
            state.program_pointer_live_visible = 0;
            install_tile(&mut state, (0, 0), 1., Some(Color::RED));
            prepare(&mut state, true, area, area);
            retire_tile(&mut state, (0, 0), 1.);
            state.sync_tile_pool_target();
            assert!(
                state.textures.budget_bytes() < full,
                "preview holds a share"
            );
            reset(&mut state);
            prepare(&mut state, false, area, area);
            assert!(state.zoom_preview.tiles.is_empty());
            assert_eq!(state.textures.budget_bytes(), full);
        }
    }

    #[test]
    fn an_image_resampled_after_a_zoom_keeps_the_preview_and_new_pixels_drop_it() {
        use super::super::resource_needs::{invalidate_resource_users, ResourceChange};
        let vp = Viewport {
            surface_w: 32.,
            surface_h: 32.,
            ..Viewport::default()
        };
        let (ctx, screen) = crate::platform::metal::offscreen_pair(32, 32).unwrap();
        let mut state = RenderState::new(ctx, screen, vp);
        state.zoom_settled = true;
        let area = single((0, 0));
        install_tile(&mut state, (0, 0), 1., Some(Color::RED));
        prepare(&mut state, true, area, area);
        retire_tile(&mut state, (0, 0), 1.);
        assert_eq!(state.zoom_preview.tiles.len(), 1);

        invalidate_resource_users(&mut state, 7, ResourceChange::Resolution);
        assert_eq!(
            state.zoom_preview.tiles.len(),
            1,
            "the same picture at another resolution keeps the zoom-out backdrop"
        );

        invalidate_resource_users(&mut state, 7, ResourceChange::Content);
        assert!(state.zoom_preview.tiles.is_empty());
    }

    #[test]
    fn full_preview_accepts_revisits_and_preserves_a_distant_view_center() {
        let vp = Viewport {
            surface_w: 32.,
            surface_h: 32.,
            ..Viewport::default()
        };
        let (ctx, screen) = crate::platform::metal::offscreen_pair(32, 32).unwrap();
        let mut state = RenderState::new(ctx, screen, vp);
        state.zoom_settled = true;
        state.budget = crate::budget::VramBudget::with_cap_bytes(16 * TILE_BYTES);
        let quota = preview_budget(state.budget.tile_pool_bytes());
        assert_eq!(quota, 2 * TILE_BYTES);
        assert_eq!(preview_budget(1024 * TILE_BYTES), MAX_TILES * TILE_BYTES);
        for (center, col, color) in [
            (0, 0, Some(Color::RED)),
            (8, 8, Some(Color::BLUE)),
            (8, 9, Some(Color::RED)),
            (8, 8, None),
            (16, 16, Some(Color::GREEN)),
        ] {
            state.frame_counter += 1;
            state.viewport.tx = -(center as f32 * crate::tiles::grid::TILE_SIZE);
            let tile = (col, 0);
            install_tile(&mut state, tile, 1., color);
            prepare(&mut state, true, single(tile), single(tile));
            retire_tile(&mut state, tile, 1.);
            assert!(state.zoom_preview.tiles.len() * TILE_BYTES <= quota);
            if col == 9 {
                assert!(state
                    .zoom_preview
                    .tiles
                    .iter()
                    .any(|entry| entry.tile == (0, 0)));
            }
        }
        let tiles = &state.zoom_preview.tiles;
        assert!(tiles
            .iter()
            .any(|entry| entry.tile == (8, 0) && entry.image.is_none()));
        assert!(tiles.iter().any(|entry| entry.tile == (16, 0)));
    }

    #[test]
    fn thousands_of_sparse_cells_stay_bounded_across_a_budget_shrink() {
        let vp = Viewport {
            surface_w: 64.,
            surface_h: 64.,
            ..Viewport::default()
        };
        let (ctx, screen) = crate::platform::metal::offscreen_pair(64, 64).unwrap();
        let mut state = RenderState::new(ctx, screen, vp);
        state.zoom_settled = true;
        for (start, budget) in [
            (0, crate::budget::VramBudget::desktop()),
            (
                4096,
                crate::budget::VramBudget::with_cap_bytes(32 * TILE_BYTES),
            ),
        ] {
            state.set_resource_budget(budget);
            assert!(state.zoom_preview.candidates.is_empty());
            assert!(state.zoom_preview.tiles.is_empty());
            let mut peak = (0, 0);
            for i in start..start + 4096 {
                // Very distant world positions; half retire, the other half go
                // through normal live-pool eviction. Include completed empties.
                let tile = (i * 13, -(i * 11));
                state.viewport.tx = -(tile.0 as f32 * crate::tiles::grid::TILE_SIZE);
                state.viewport.ty = -(tile.1 as f32 * crate::tiles::grid::TILE_SIZE);
                state.textures.set_viewport_center(tile);
                state.frame_counter += 1;
                install_tile(&mut state, tile, 1., (i % 3 == 0).then_some(Color::BLUE));
                state
                    .bake_factors
                    .retain(|tile, _| state.textures.contains(*tile));
                prepare(&mut state, true, single(tile), single(tile));
                peak.0 = peak.0.max(state.zoom_preview.candidates.len());
                if i % 2 == 0 {
                    retire_tile(&mut state, tile, 1.);
                }
                peak.1 = peak.1.max(state.zoom_preview.tiles.len());
            }
            assert_eq!(peak.0, state.textures.capacity());
            assert_eq!(
                peak.1,
                preview_budget(budget.tile_pool_bytes()) / TILE_BYTES
            );
        }
    }

    #[test]
    fn overview_replacements_share_the_tile_quota_with_published_frames() {
        #[cfg(target_os = "macos")]
        use objc2_metal::MTLResource;
        let vp = Viewport {
            surface_w: 512.,
            surface_h: 512.,
            ..Viewport::default()
        };
        let mut metal = crate::platform::metal::make_context().unwrap();
        let screen = crate::platform::metal::offscreen_surface(&mut metal.skia, 512, 512).unwrap();
        let mut state = RenderState::new(metal.skia, screen, vp);
        state.zoom_settled = true;
        let charge = overview_allocation_bytes(&metal.device, (512, 512));
        let (_, _, sample) = make_overview(
            &metal.device,
            &mut state.ctx,
            CameraPose::from_viewport(vp),
            (512, 512),
        )
        .unwrap();
        let quota = charge + 2 * sample.texture.allocatedSize();
        drop(sample);
        // The pool keeps room for the live interest range; the rest is the quota.
        let (_, interest) = super::super::tile_space::visible_interest_rects(&vp);
        let working_set = interest.tiles().count() * TILE_BYTES;
        state.budget = crate::budget::VramBudget::with_cap_bytes(2 * (working_set + quota) + 64);
        let mut frames = vec![];
        // Each separate camera frame keeps its published texture through a page invalidation.
        for col in 0..3 {
            state.invalidate_recorded_scene();
            state.viewport.tx = -(col as f32 * 512.);
            let tile = (col, 0);
            install_tile(&mut state, tile, 1., Some(Color::RED));
            prepare(&mut state, true, single(tile), single(tile));
            state.prepare_idle_zoom_overview(&metal.device);
            let overview = state.zoom_overview().unwrap();
            assert!(overview.texture.allocatedSize() <= charge);
            frames.push(overview);
            assert!(
                state.zoom_preview.capacity * TILE_BYTES + state.zoom_overview_leases.live_bytes()
                    <= quota
            );
        }
        state.invalidate_recorded_scene();
        prepare(&mut state, true, single((2, 0)), single((2, 0)));
        state.prepare_idle_zoom_overview(&metal.device);
        assert!(
            state.zoom_overview().is_none(),
            "published frames own the full quota"
        );
        frames.pop();
        prepare(&mut state, true, single((2, 0)), single((2, 0)));
        state.prepare_idle_zoom_overview(&metal.device);
        assert!(
            state.zoom_overview().is_some(),
            "a released frame makes room"
        );
        frames.push(state.zoom_overview().unwrap());
        let live_bytes: usize = frames
            .iter()
            .map(|frame| frame.texture.allocatedSize())
            .sum();
        assert_eq!(state.zoom_overview_leases.live_bytes(), live_bytes);
        assert!(live_bytes <= quota);
    }

    #[test]
    fn idle_overview_preserves_scene_pixels_without_baking_the_background_or_delaying_zoom() {
        use crate::render::test_fixtures::FakeClock;
        use crate::scene::{
            paint_data::{Fill, Paint as ShapePaint},
            shape::Shape,
        };
        const W: usize = 1600;
        const H: usize = 800;
        let run = |capture: bool| {
            let mut metal = crate::platform::metal::make_context().expect("Metal device");
            let screen =
                crate::platform::metal::offscreen_surface(&mut metal.skia, W as i32, H as i32)
                    .unwrap();
            let vp = Viewport {
                surface_w: W as f32,
                surface_h: H as f32,
                ..Viewport::default()
            };
            let mut state = RenderState::new(metal.skia, screen, vp);
            crate::testing::configure_test_background(&mut state);
            state.pool.upsert(Shape {
                id: 1,
                w: 24000.,
                h: 14000.,
                fills: vec![Fill {
                    visible: true,
                    opacity: 1.,
                    blend_mode: crate::scene::paint_data::BlendMode::Normal,
                    paint: ShapePaint::Solid { rgba: 0x0000FFFF },
                }],
                ..Default::default()
            });
            super::super::tiles::reindex_grid(&mut state);
            let clock = FakeClock::new(40.);
            for scale in [0.05, 0.33] {
                state.set_viewport(0., 0., scale, W as f32, H as f32, 1.);
                for _ in 0..50 {
                    state.render(16., &clock);
                }
                if capture && scale == 0.05 {
                    assert!(state.idle_zoom_overview_pose().is_some());
                    state.prepare_idle_zoom_overview(&metal.device);
                    let wide = state
                        .zoom_preview
                        .wide
                        .as_ref()
                        .expect("complete wide scene");
                    assert_eq!((wide.image.width(), wide.image.height()), (1024, 512));
                    // Render the saved scene onto a different background. This
                    // catches snapshots of screen-space grids or burned-in chrome.
                    state.screen.canvas().clear(Color::RED);
                    state.screen.canvas().draw_image(&wide.image, (0, 0), None);
                    let pixels = state.read_screen_rgba_for_test();
                    let at = |x, y| &pixels[(y * W + x) * 4..(y * W + x) * 4 + 4];
                    assert_eq!(at(300usize, 150usize), &[0, 0, 255, 255]);
                    assert_eq!(at(1000, 450), &[255, 0, 0, 255]);
                }
            }
            // Only the compact source survives retirement of the older detail
            // snapshots. This exercises a gap that the ordinary tile cache misses.
            state.zoom_preview.tiles.clear();
            state.retained_prev.clear();
            let mut results = Vec::new();
            for scale in [0.24, 0.14, 0.08, 0.05] {
                state.set_viewport(0., 0., scale, W as f32, H as f32, 1.);
                state.render(16., &clock);
                let rgba = state.read_screen_rgba_for_test();
                results.push(
                    rgba.chunks_exact(4)
                        .step_by(101)
                        .filter(|p| *p == [0, 0, 255, 255])
                        .count(),
                );
            }
            let mut sharp = None;
            for n in 1..=32 {
                state.render(16., &clock);
                if state.zoom_settled
                    && !state.was_interacting
                    && state.pending.is_none()
                    && super::super::compose::current_tiles_cover_view(&state)
                {
                    sharp = Some(n);
                    break;
                }
            }
            let final_image = state.read_screen_rgba_for_test();
            state.invalidate_paint_commands();
            assert!(state.zoom_overview().is_none());
            (results, sharp.expect("sharp image"), final_image)
        };
        let before = run(false);
        let after = run(true);
        assert!(
            after.0.iter().zip(&before.0).any(|(a, b)| a > b),
            "{:?} vs {:?}",
            after.0,
            before.0
        );
        assert!(after.0.iter().zip(&before.0).all(|(a, b)| a >= b));
        assert_eq!(after.1, before.1);
        assert!(after.2 == before.2);
    }

    #[test]
    fn preview_recovers_content_during_zoom_without_postponing_sharp_tiles() {
        use crate::render::test_fixtures::FakeClock;
        use crate::scene::{
            paint_data::{Fill, Paint as ShapePaint},
            shape::Shape,
        };
        const W: usize = 1600;
        const H: usize = 800;
        let run = |keep_wide_view: bool| {
            let vp = Viewport {
                surface_w: W as f32,
                surface_h: H as f32,
                ..Viewport::default()
            };
            let (ctx, screen) =
                crate::platform::metal::offscreen_pair(W as i32, H as i32).expect("Metal surface");
            let mut state = RenderState::new(ctx, screen, vp);
            crate::testing::configure_test_background(&mut state);
            state.pool.upsert(Shape {
                id: 1,
                w: 2400.,
                h: 1400.,
                fills: vec![Fill {
                    visible: true,
                    opacity: 1.,
                    blend_mode: crate::scene::paint_data::BlendMode::Normal,
                    paint: ShapePaint::Solid { rgba: 0x0000FFFF },
                }],
                ..Default::default()
            });
            super::super::tiles::reindex_grid(&mut state);
            let clock = FakeClock::new(40.);
            for scale in [1., 3., 9.] {
                state.set_viewport(0., 0., scale, W as f32, H as f32, 1.);
                for _ in 0..80 {
                    state.render(16., &clock);
                }
            }
            assert!(
                !state.zoom_preview.tiles.is_empty(),
                "a wider image survives the zoom-in"
            );
            if !keep_wide_view {
                state.zoom_preview = ZoomPreview::default();
            }
            state.set_viewport(0., 0., 1.25, W as f32, H as f32, 1.);
            let mut observations = Vec::new();
            for _ in 0..32 {
                state.render(16., &clock);
                let rgba = state.read_screen_rgba_for_test();
                let shown = (24..H)
                    .step_by(64)
                    .flat_map(|y| (24..W).step_by(64).map(move |x| (y * W + x) * 4))
                    .filter(|&i| rgba[i..i + 4] == [0, 0, 255, 255])
                    .count();
                let sharp = state.zoom_settled
                    && !state.was_interacting
                    && super::super::compose::current_tiles_cover_view(&state)
                    && state
                        .pending
                        .as_ref()
                        .is_none_or(|pending| !pending.has_visible_work())
                    && state.fast_baked_tiles.iter().all(|&tile| {
                        !tile_on_screen(tile, state.viewport.factor(), &state.viewport)
                    });
                observations.push((shown, sharp));
            }
            observations
        };
        let base = run(false);
        let preview = run(true);
        let fully_sharp =
            |frames: &[(usize, bool)]| frames.iter().position(|f| f.1).expect("sharp view");
        assert_eq!(
            fully_sharp(&base),
            fully_sharp(&preview),
            "same first sharp frame"
        );
        assert_eq!(base.last(), preview.last());
        assert!(preview.iter().zip(&base).all(|(p, b)| p.0 >= b.0));
        assert!(
            preview.iter().zip(&base).any(|(p, b)| p.0 > b.0),
            "preview must fill a real gap: {base:?} / {preview:?}"
        );
    }

    #[test]
    fn retired_preview_tiles_share_the_tile_pool_budget() {
        use crate::render::test_fixtures::FakeClock;
        use crate::scene::{
            paint_data::{Fill, Paint as ShapePaint},
            shape::Shape,
        };
        let vp = Viewport {
            surface_w: 1600.,
            surface_h: 800.,
            ..Viewport::default()
        };
        let (ctx, screen) = crate::platform::metal::offscreen_pair(1600, 800).unwrap();
        let mut state = RenderState::new(ctx, screen, vp);
        crate::testing::configure_test_background(&mut state);
        state.set_resource_budget(crate::budget::VramBudget::with_cap_bytes(128 * TILE_BYTES));
        state.pool.upsert(Shape {
            id: 1,
            x: -24000.,
            y: -14000.,
            w: 48000.,
            h: 28000.,
            fills: vec![Fill {
                visible: true,
                opacity: 1.,
                blend_mode: crate::scene::paint_data::BlendMode::Normal,
                paint: ShapePaint::Solid { rgba: 0x0000FFFF },
            }],
            ..Default::default()
        });
        super::super::tiles::reindex_grid(&mut state);
        let clock = FakeClock::new(40.);
        let budget = state.budget.tile_pool_bytes();
        let mut peak_preview = 0;
        let views = [(0., 1.), (0., 3.), (0., 9.), (0., 1.25)]
            .into_iter()
            .chain((1..12).map(|step| (-1600. * step as f32, 1.25)));
        for (tx, scale) in views {
            state.set_viewport(tx, 0., scale, 1600., 800., 1.);
            for _ in 0..60 {
                state.render(16., &clock);
                let preview = state.zoom_preview_bytes();
                peak_preview = peak_preview.max(preview);
                assert!(
                    state.textures.byte_usage() + preview <= budget,
                    "{} live + {preview} preview > {budget}",
                    state.textures.byte_usage()
                );
            }
        }
        assert!(peak_preview > 0, "the scenario must retire preview tiles");
    }

    #[test]
    fn preview_pixels_fill_gaps_and_yield_to_transparent_tiles() {
        let vp = Viewport {
            surface_w: 128.,
            surface_h: 64.,
            ..Viewport::default()
        };
        let (ctx, screen) = crate::platform::metal::offscreen_pair(128, 64).expect("Metal surface");
        let mut state = RenderState::new(ctx, screen, vp);
        state.zoom_settled = true;
        state.viewport.scale = 0.5;
        state.bake_scale = 0.5;
        install_tile(&mut state, (0, 0), 0.5, Some(Color::RED));
        prepare(&mut state, true, single((0, 0)), single((0, 0)));
        retire_tile(&mut state, (0, 0), 0.5);
        state.viewport = vp;
        prepare(&mut state, false, single((0, 0)), single((0, 0)));
        let samples = |state: &mut RenderState| {
            state.screen.canvas().clear(Color::WHITE);
            draw(state, &vp, SamplingOptions::from(FilterMode::Linear));
            let rgba = state.read_screen_rgba_for_test();
            [32, 96].map(|x| <[u8; 4]>::try_from(&rgba[x * 4..x * 4 + 4]).unwrap())
        };
        let red = [255, 0, 0, 255];
        let white = [255, 255, 255, 255];
        assert_eq!(samples(&mut state), [red, red]);
        state.textures.mark_transparent((0, 0));
        state.bake_factors.insert((0, 0), 8.);
        assert_eq!(samples(&mut state), [white, red]);
        state.textures.clear();
        state.bake_factors.clear();
        state.retained_prev.push_generation(8., [((0, 0), None)]);
        assert_eq!(samples(&mut state), [white, red]);
        state.invalidate_recorded_scene();
        assert_eq!(samples(&mut state), [white, white]);
    }
}
