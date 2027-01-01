//! Use retired, fully painted regions of the document to fill gaps during zoom.
#[cfg(not(feature = "blood"))]
use super::tile_space::viewport_center_tile;
use super::tile_space::{tile_device_rect, tile_on_screen};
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
    Canvas, ClipOp, Color, FilterMode, Image, Paint, QuickReject, Rect, SamplingOptions, Surface,
};
use std::cmp::Reverse;
use std::collections::HashMap;
use std::sync::{Arc, Weak};

#[cfg(feature = "blood")]
use super::tile_space::BloodView;
#[cfg(feature = "blood")]
use crate::tiles::grid::BloodTile;
#[cfg(not(feature = "blood"))]
use skia_safe::Contains;

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodPreviewRank {
    tile: BloodTile,
    visit: u64,
    distance: u32,
}

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodPreviewCell {
    rank: BloodPreviewRank,
    factor: f32,
}

#[cfg(feature = "blood")]
impl BloodPreviewCell {
    fn new((Reverse(distance), visit, tile): Priority, factor: f32) -> Self {
        Self {
            rank: BloodPreviewRank {
                tile: tile.into(),
                visit,
                distance,
            },
            factor,
        }
    }
}

#[cfg(feature = "blood")]
#[repr(C)]
struct TilePreviewLive {
    tile: BloodTile,
    factor: f32,
    cached: bool,
    fast: bool,
}

#[cfg(feature = "blood")]
#[derive(Clone, Copy, Default)]
#[repr(C)]
struct TilePreviewCandidate {
    tile: BloodTile,
    distance: u32,
}

#[cfg(feature = "blood")]
#[repr(C)]
struct TilePreviewPrepare {
    count: usize,
    action: u8,
    draw: bool,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_tiles_overview_rect(view: &BloodView, scale: f32, x: f32, y: f32) -> Rect;
    fn crystal_tiles_keep_overview(view: &BloodView, rect: &Rect) -> bool;
    #[cfg(test)]
    fn crystal_tiles_preview_budget(pool: u64, tile_bytes: u64, limit: u64) -> u64;
    fn crystal_tiles_preview_quota(
        pool: u64,
        tile_bytes: u64,
        limit: u64,
        interest: &TileRange,
        pictures: u64,
    ) -> u64;
    fn crystal_tile_preview_trim(
        entries: *const BloodPreviewCell,
        entries_len: usize,
        free_bytes: usize,
        tile_bytes: usize,
        limit: usize,
        keep: *mut bool,
        keep_len: usize,
    ) -> usize;
    fn crystal_tile_preview_prepare(
        live: *const TilePreviewLive,
        live_len: usize,
        visible: &TileRange,
        interest: &TileRange,
        view: &BloodView,
        bake_factor: f32,
        ready: bool,
        settled: bool,
        has_preview: bool,
        same_capture: bool,
        candidates: *mut TilePreviewCandidate,
        candidates_len: usize,
    ) -> TilePreviewPrepare;
    fn crystal_tiles_preview_admit(
        entries: *const BloodPreviewCell,
        entries_len: usize,
        candidate: &BloodPreviewCell,
        factor: f32,
        same_surface: bool,
        capacity: u64,
    ) -> i64;
}

// Metal shares its texture with a second thread. For a Skia-only presenter
// the image stays on the render thread, so only its pose needs a lease.
#[cfg(not(target_os = "macos"))]
type ZoomOverview = CameraPose;

struct WideView {
    image: Image,
    overview: Arc<ZoomOverview>,
}

impl WideView {
    #[cfg(feature = "blood")]
    fn rect(&self, view: &Viewport) -> Option<Rect> {
        let [scale, x, y] = self.overview.projection(CameraPose::from_viewport(*view))?;
        Some(crate::blood::checked(|| unsafe {
            crystal_tiles_overview_rect(&view.into(), scale, x, y)
        }))
    }

    #[cfg(not(feature = "blood"))]
    fn rect(&self, view: &Viewport) -> Option<Rect> {
        let [scale, x, y] = self.overview.projection(CameraPose::from_viewport(*view))?;
        Some(Rect::from_xywh(
            -x / scale,
            -y / scale,
            view.surface_w / scale,
            view.surface_h / scale,
        ))
    }

    #[cfg(feature = "blood")]
    fn keep_for(&self, view: &Viewport) -> bool {
        self.rect(view).is_some_and(|rect| {
            crate::blood::checked(|| unsafe { crystal_tiles_keep_overview(&view.into(), &rect) })
        })
    }

    #[cfg(not(feature = "blood"))]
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

#[cfg(all(feature = "blood", test))]
fn preview_budget(tile_pool_bytes: usize) -> usize {
    crate::blood::checked(|| unsafe {
        crystal_tiles_preview_budget(tile_pool_bytes as u64, TILE_BYTES as u64, MAX_TILES as u64)
    }) as usize
}

#[cfg(not(feature = "blood"))]
fn preview_budget(tile_pool_bytes: usize) -> usize {
    (tile_pool_bytes / 4).min(MAX_TILES * TILE_BYTES)
}

/// What is left for retained tiles or for one more picture. The preview is
/// charged to the tile pool. New pictures leave room for the current interest
/// range, which can grow while a picture is still in use.
#[cfg(feature = "blood")]
fn preview_quota(state: &mut RenderState, interest: TileRange) -> usize {
    let pool = state.budget.tile_pool_bytes();
    let pictures = state.zoom_overview_leases.live_bytes() + state.zoom_rim_bytes();
    crate::blood::checked(|| unsafe {
        crystal_tiles_preview_quota(
            pool as u64,
            TILE_BYTES as u64,
            MAX_TILES as u64,
            &interest,
            pictures as u64,
        )
    }) as usize
}

#[cfg(not(feature = "blood"))]
fn preview_quota(state: &mut RenderState, interest: TileRange) -> usize {
    let pool = state.budget.tile_pool_bytes();
    let pictures = state.zoom_overview_leases.live_bytes() + state.zoom_rim_bytes();
    preview_budget(pool)
        .min(pool.saturating_sub(interest.tiles().count() * TILE_BYTES))
        .saturating_sub(pictures)
}

#[derive(Default)]
pub(super) struct OverviewLeases(Vec<(Weak<ZoomOverview>, usize)>);

impl OverviewLeases {
    #[cfg(target_os = "macos")]
    fn push(&mut self, picture: &Arc<ZoomOverview>, bytes: usize) {
        self.0.push((Arc::downgrade(picture), bytes));
    }

    fn live_bytes(&mut self) -> usize {
        self.0.retain(|(lease, _)| lease.strong_count() > 0);
        self.0.iter().map(|(_, bytes)| bytes).sum()
    }
}

// Keep the center of each visit before its overscan. Among equally useful
// cells the last completed visit wins, even when the cache is already full.
type Priority = (Reverse<u32>, u64, Tile);

mod overview;
mod restore;
#[cfg(target_os = "macos")]
mod rim;
pub(super) use restore::restore;
#[cfg(target_os = "macos")]
pub(super) use rim::ZoomRim;

struct ExactBake {
    dpr: f32,
    lod: crate::render::lod::TileLod,
    content_version: u64,
}

struct Candidate {
    factor: f32,
    generation: Option<u32>,
    priority: Priority,
    exact: Option<ExactBake>,
}

struct PreviewTile {
    tile: Tile,
    factor: f32,
    surface: Option<Surface>,
    priority: Priority,
    exact: Option<ExactBake>,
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
    pending: Option<overview::Capture>,
}

impl ZoomPreview {
    /// Whether the view has gaps for these pictures.
    pub(super) fn fills_view(&self) -> bool {
        self.draw
    }

    fn held_bytes(&self) -> usize {
        self.tiles.iter().filter(|t| t.surface.is_some()).count() * TILE_BYTES
    }

    #[cfg(not(feature = "blood"))]
    fn least_valuable(&self) -> Option<usize> {
        (0..self.tiles.len()).min_by_key(|&i| self.tiles[i].priority)
    }

    #[cfg(feature = "blood")]
    fn preview_cells(&self) -> Vec<BloodPreviewCell> {
        self.tiles
            .iter()
            .map(|t| BloodPreviewCell::new(t.priority, t.factor))
            .collect()
    }

    #[cfg(feature = "blood")]
    fn set_tile_capacity(&mut self, free_bytes: usize) {
        let entries = self.preview_cells();
        let mut keep = vec![true; entries.len()];
        self.capacity = crate::blood::checked(|| unsafe {
            crystal_tile_preview_trim(
                entries.as_ptr(),
                entries.len(),
                free_bytes,
                TILE_BYTES,
                MAX_TILES,
                keep.as_mut_ptr(),
                keep.len(),
            )
        });
        let mut keep = keep.into_iter();
        self.tiles
            .retain(|_| keep.next().expect("preview trim selection"));
    }

    #[cfg(not(feature = "blood"))]
    fn set_tile_capacity(&mut self, free_bytes: usize) {
        self.capacity = (free_bytes / TILE_BYTES).min(MAX_TILES);
        while self.tiles.len() > self.capacity {
            self.tiles.remove(self.least_valuable().unwrap());
        }
    }

    #[cfg(feature = "blood")]
    fn admit(
        &mut self,
        tile: Tile,
        factor: f32,
        surface: Option<&mut Surface>,
    ) -> Option<Candidate> {
        let candidate = self.candidates.remove(&tile)?;
        let entries = self.preview_cells();
        let decision = crate::blood::checked(|| unsafe {
            crystal_tiles_preview_admit(
                entries.as_ptr(),
                entries.len(),
                &BloodPreviewCell::new(candidate.priority, candidate.factor),
                factor,
                candidate.generation == surface.map(Surface::generation_id),
                self.capacity as u64,
            )
        });
        match decision {
            -2 => return None,
            -1 => {}
            victim => {
                self.tiles.remove(victim as usize);
            }
        }
        Some(candidate)
    }

    #[cfg(not(feature = "blood"))]
    fn admit(
        &mut self,
        tile: Tile,
        factor: f32,
        surface: Option<&mut Surface>,
    ) -> Option<Candidate> {
        let candidate = self.candidates.remove(&tile)?;
        if self.capacity == 0
            || candidate.factor != factor
            || candidate.generation != surface.map(Surface::generation_id)
        {
            return None;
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
                return None;
            }
            self.tiles.remove(i);
        }
        Some(candidate)
    }
}

/// Transfer the original surface only when the preview accepts it. The
/// outgoing generation can still draw its read-only Skia snapshot.
pub(super) fn retire(state: &mut RenderState, tile: Tile, factor: f32) -> bool {
    if state.fast_baked_tiles.contains(&tile) || state.bake_factors.get(&tile) != Some(&factor) {
        return false;
    }
    let Some(candidate) = state
        .zoom_preview
        .admit(tile, factor, state.textures.get_mut(tile))
    else {
        return false;
    };
    let surface = super::tiles::drop_tile(state, tile);
    let tiles = &mut state.zoom_preview.tiles;
    let i = tiles.partition_point(|entry| entry.factor > factor);
    tiles.insert(
        i,
        PreviewTile {
            tile,
            factor,
            surface,
            priority: candidate.priority,
            exact: candidate.exact,
        },
    );
    true
}

fn transient_pixels(state: &RenderState) -> bool {
    state.needs_animation_frame(state.animation_frame_ms)
        || state.program_pointer_live_visible != 0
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
}

fn same_scene(state: &RenderState) -> bool {
    state.content_epoch == state.zoom_preview.epoch
        && state.modifiers.revision() == state.zoom_preview.modifier_revision
}

/// Arm pixels only after a fully drained view. Live surfaces stay exclusively
/// writable; the regular settle or ghost retirement supplies the saved image.
pub(super) fn prepare(
    state: &mut RenderState,
    ready: bool,
    visible: TileRange,
    interest: TileRange,
) {
    // A real frame supersedes any unpublished idle work.
    if state.zoom_preview.pending.take().is_some() {
        state.sync_tile_pool_target();
    }
    let factor = state.bake_scale * state.viewport.dpr;
    if transient_pixels(state) {
        state.invalidate_zoom_preview();
        return;
    }
    if !same_scene(state) {
        state.zoom_preview = ZoomPreview {
            epoch: state.content_epoch,
            modifier_revision: state.modifiers.revision(),
            ..Default::default()
        };
        // Dropped preview pixels return their share to the live tile pool.
        state.sync_tile_pool_target();
    }
    #[cfg(feature = "blood")]
    let (plan, mut selected) = {
        let live: Vec<_> = state
            .bake_factors
            .iter()
            .map(|(&tile, &factor)| TilePreviewLive {
                tile: tile.into(),
                factor,
                cached: state.textures.contains(tile),
                fast: state.fast_baked_tiles.contains(&tile),
            })
            .collect();
        let mut selected = vec![TilePreviewCandidate::default(); live.len()];
        let preview = &state.zoom_preview;
        let plan = crate::blood::checked(|| unsafe {
            crystal_tile_preview_prepare(
                live.as_ptr(),
                live.len(),
                &visible,
                &interest,
                &(&state.viewport).into(),
                factor,
                ready,
                state.zoom_settled,
                !preview.tiles.is_empty() || preview.wide.is_some(),
                preview.capture == Some((factor, interest)),
                selected.as_mut_ptr(),
                selected.len(),
            )
        });
        (plan, selected)
    };

    let preview = &mut state.zoom_preview;
    preview.idle_capture = false;
    #[cfg(feature = "blood")]
    {
        preview.draw = plan.draw;
        if plan.action == 0 {
            preview.capture = None;
            return;
        }
    }
    #[cfg(not(feature = "blood"))]
    {
        // Sample-based diagnostics can miss a newly exposed strip. A complete
        // bake-factor set covers the viewport even during a camera stretch.
        preview.draw = (!preview.tiles.is_empty() || preview.wide.is_some())
            && !visible.tiles().all(|tile| {
                state.textures.contains(tile) && state.bake_factors.get(&tile) == Some(&factor)
            });
        if !ready || !state.zoom_settled || state.viewport.factor() != factor {
            preview.capture = None;
            return;
        }
    }
    preview.idle_capture = !preview
        .wide
        .as_ref()
        .is_some_and(|wide| wide.keep_for(&state.viewport));
    #[cfg(feature = "blood")]
    match plan.action {
        1 => return,
        2 => selected.truncate(plan.count),
        _ => unreachable!("invalid zoom preview capture action"),
    }
    #[cfg(not(feature = "blood"))]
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
    #[cfg(not(feature = "blood"))]
    let center = viewport_center_tile(&state.viewport);
    // Programs can resume offscreen, even when no animation is live here.
    // Fonts and text layout changes already invalidate the entire preview.
    // A partial restore also changes how neighboring cells are grouped
    // for filtering. Repaint the full band together in context-sensitive
    // scenes to keep rounding at blur edges identical to a fresh render.
    let stable = !state.pool.has_backdrop_or_spatial_filter()
        && state.program_users.nodes().next().is_none()
        && state.inflight_metatile.is_none()
        && state.deferred_bake_ids.is_empty()
        && !state.resource_needs.text.pending()
        && !state.image_hold.is_holding();
    #[cfg(feature = "blood")]
    let candidates = selected;
    #[cfg(not(feature = "blood"))]
    let candidates = &state.bake_factors;
    for candidate in candidates {
        #[cfg(feature = "blood")]
        let (tile, distance) = (Tile::from(candidate.tile), candidate.distance);
        #[cfg(not(feature = "blood"))]
        let (tile, distance) = {
            let (&tile, &bake_factor) = candidate;
            if factor != bake_factor
                || !interest.contains(tile)
                || state.fast_baked_tiles.contains(&tile)
                || !state.textures.contains(tile)
            {
                continue;
            }
            (
                tile,
                tile.0.abs_diff(center.0).max(tile.1.abs_diff(center.1)),
            )
        };
        let exact = state
            .tile_content_versions
            .get(&tile)
            .and_then(|&content_version| {
                (stable
                    && state.resource_needs.independent_of_raster_resources(
                        &state.grid,
                        tile,
                        factor,
                        MAX_TILES,
                    ))
                .then_some(ExactBake {
                    dpr: state.viewport.dpr,
                    lod: state.lod_flags.tile_content(),
                    content_version,
                })
            });
        preview.candidates.insert(
            tile,
            Candidate {
                factor,
                generation: state.textures.get_mut(tile).map(Surface::generation_id),
                priority: (Reverse(distance), state.frame_counter, tile),
                exact,
            },
        );
    }
}

impl RenderState {
    /// Retired tiles plus overview frames still owned by a presentation.
    pub(super) fn zoom_preview_bytes(&mut self) -> usize {
        self.zoom_preview.held_bytes()
            + self.zoom_overview_leases.live_bytes()
            + self.zoom_preview.pending.as_ref().map_or(0, |p| p.bytes)
            + self.zoom_rim_bytes()
    }

    pub(crate) fn idle_zoom_overview_pose(&self) -> Option<CameraPose> {
        #[cfg(target_os = "macos")]
        let owed = self.zoom_preview.idle_capture || self.zoom_rim_owed();
        #[cfg(not(target_os = "macos"))]
        let owed = self.zoom_preview.idle_capture;
        owed.then(|| CameraPose::from_viewport(self.viewport))
    }

    fn zoom_rim_bytes(&self) -> usize {
        #[cfg(target_os = "macos")]
        return self.zoom_rim.bytes();
        #[cfg(not(target_os = "macos"))]
        0
    }

    #[cfg(target_os = "macos")]
    pub(crate) fn zoom_overview(&self) -> Option<Arc<ZoomOverview>> {
        self.zoom_preview
            .wide
            .as_ref()
            .map(|wide| Arc::clone(&wide.overview))
    }
}

/// Cut out every newer source, including known-empty cells. The underlying
/// page and translucent paint are consequently composed exactly once.
pub(super) fn draw(
    state: &mut RenderState,
    canvas: &Canvas,
    vp: &Viewport,
    sampling: SamplingOptions,
) {
    let preview = &mut state.zoom_preview;
    if preview.tiles.is_empty() && preview.wide.is_none() {
        return;
    }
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
        for entry in &mut preview.tiles {
            let rect = tile_device_rect(entry.tile, entry.factor, vp);
            if !canvas.quick_reject(&rect) {
                if let Some(surface) = &mut entry.surface {
                    let image = surface.image_snapshot();
                    canvas.draw_image_rect_with_sampling_options(
                        &image, None, rect, sampling, &paint,
                    );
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

    fn draw_in_view(state: &mut RenderState, vp: &Viewport) {
        if state.zoom_preview.fills_view() {
            let mut screen = state.screen.clone();
            let sampling = SamplingOptions::from(FilterMode::Linear);
            draw(state, screen.canvas(), vp, sampling);
        }
    }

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
        if !retire(state, tile, factor) {
            super::super::tiles::drop_tile(state, tile);
        }
    }

    #[test]
    fn returning_to_the_same_bake_moves_the_surface_and_preserves_its_stamp() {
        use super::super::{resource_needs::prepare_resource_needs, tiles::start_retile};
        fn at_live_scale(state: &mut RenderState) {
            let scale = state.viewport.scale;
            start_retile(state, scale);
        }
        let vp = Viewport {
            surface_w: 32.,
            surface_h: 32.,
            ..Viewport::default()
        };
        let (ctx, screen) = crate::platform::metal::offscreen_pair(32, 32).unwrap();
        let mut state = RenderState::new(ctx, screen, vp);
        state.zoom_settled = true;
        let tile = (0, 0);
        let area = single(tile);
        prepare_resource_needs(&mut state, &crate::render::InstantClock::new(), f64::MAX);
        install_tile(&mut state, tile, 1., Some(Color::RED));
        let generation = state.textures.get_mut(tile).unwrap().generation_id();
        state.tile_content_versions.insert(tile, 17);
        prepare(&mut state, true, area, area);
        state.viewport.scale = 4.;
        at_live_scale(&mut state);
        assert!(!state.textures.contains(tile));
        assert_eq!(state.zoom_preview.held_bytes(), TILE_BYTES);
        assert!(state.retained_prev.covers_point(1., 1.));

        // Same product, wrong pixel density. The preview must remain usable.
        state.viewport.dpr = 2.;
        state.viewport.scale = 0.5;
        at_live_scale(&mut state);
        assert!(!state.textures.contains(tile));
        state.viewport = vp;
        state.bake_scale = 1.;
        state.lod_flags.show_shadows = !state.lod_flags.show_shadows;
        restore(&mut state);
        assert!(!state.textures.contains(tile));
        state.lod_flags.show_shadows = !state.lod_flags.show_shadows;
        state.content_epoch += 1;
        restore(&mut state);
        assert!(!state.textures.contains(tile));
        state.content_epoch -= 1;

        state.bake_scale = 4.;
        install_tile(&mut state, tile, 4., Some(Color::BLUE));
        state.fast_baked_tiles.insert(tile);
        at_live_scale(&mut state);
        assert_eq!(
            state.textures.get_mut(tile).unwrap().generation_id(),
            generation
        );
        assert_eq!(state.tile_content_versions[&tile], 17);
        assert!(!state.fast_baked_tiles.contains(&tile));
        assert_eq!(state.bake_factors[&tile], 1.);
        assert_eq!(state.zoom_preview.held_bytes(), 0);
        assert_eq!(
            state.textures.budget_bytes(),
            state.budget.tile_pool_bytes()
        );
    }

    #[test]
    fn only_static_cells_can_return_as_final_pixels_after_an_image_detail_change() {
        use super::super::resource_needs::{
            invalidate_resource_users, prepare_resource_needs, ResourceChange,
        };
        use crate::scene::{
            paint_data::ImageRef,
            shape::{Kind, Shape},
        };
        let vp = Viewport {
            surface_w: 1024.,
            surface_h: 32.,
            ..Viewport::default()
        };
        let (ctx, screen) = crate::platform::metal::offscreen_pair(1024, 32).unwrap();
        let mut state = RenderState::new(ctx, screen, vp);
        state.zoom_settled = true;
        state.pool.upsert(Shape {
            id: 1,
            kind: Kind::Image,
            w: 16.,
            h: 16.,
            image: Some(ImageRef {
                asset_id: 7,
                ..Default::default()
            }),
            ..Default::default()
        });
        super::super::tiles::reindex_grid(&mut state);
        prepare_resource_needs(&mut state, &crate::render::InstantClock::new(), f64::MAX);
        let (visible, interest) = super::super::tile_space::visible_interest_rects(&vp);
        let (image, empty, fast) = ((0, 0), (1, 0), (2, 0));
        for tile in [image, empty, fast] {
            install_tile(&mut state, tile, 1., (tile != empty).then_some(Color::RED));
            state.tile_content_versions.insert(tile, 17);
        }
        state.fast_baked_tiles.insert(fast);
        prepare(&mut state, true, visible, interest);
        for tile in [image, empty, fast] {
            retire_tile(&mut state, tile, 1.);
        }
        invalidate_resource_users(&mut state, 7, ResourceChange::Resolution);
        restore(&mut state);
        assert!(state.textures.contains(empty));
        assert!(state.textures.get(empty).is_none());
        assert!(!state.textures.contains(fast));
        assert!(!state.textures.contains(image));
        assert_eq!(state.zoom_preview.tiles.len(), 1);
        assert_eq!(state.zoom_preview.tiles[0].tile, image);
    }

    #[test]
    fn backdrop_dependent_scene_keeps_even_static_neighbors_preview_only() {
        use super::super::resource_needs::prepare_resource_needs;
        use crate::scene::{paint_data::BlendMode, shape::Shape};
        let vp = Viewport {
            surface_w: 1024.,
            surface_h: 32.,
            ..Viewport::default()
        };
        let (ctx, screen) = crate::platform::metal::offscreen_pair(1024, 32).unwrap();
        let mut state = RenderState::new(ctx, screen, vp);
        state.zoom_settled = true;
        state.pool.upsert(Shape {
            id: 1,
            w: 16.,
            h: 16.,
            blend_mode: BlendMode::Multiply,
            ..Default::default()
        });
        super::super::tiles::reindex_grid(&mut state);
        prepare_resource_needs(&mut state, &crate::render::InstantClock::new(), f64::MAX);
        let (visible, interest) = super::super::tile_space::visible_interest_rects(&vp);
        let tile = (1, 0);
        install_tile(&mut state, tile, 1., Some(Color::RED));
        state.tile_content_versions.insert(tile, 17);
        prepare(&mut state, true, visible, interest);
        retire_tile(&mut state, tile, 1.);
        restore(&mut state);
        assert!(!state.textures.contains(tile));
        assert_eq!(state.zoom_preview.held_bytes(), TILE_BYTES);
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
        draw_in_view(&mut state, &vp);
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
    fn a_four_pixel_strip_counts_as_blank_and_is_drawn() {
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
        let blank = super::super::tile_space::blank_visible(
            &visible,
            1.,
            &super::super::tile_space::screen_world_rect(&vp),
            |x, _| x < 512.,
        );
        assert_eq!(blank, [(1, 0)].into());
        prepare(&mut state, false, visible, interest);
        state.screen.canvas().clear(Color::WHITE);
        draw_in_view(&mut state, &vp);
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
            .any(|entry| entry.tile == (8, 0) && entry.surface.is_none()));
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
    fn incomplete_overview_is_disposable_and_only_the_completed_one_fills_distant_gaps() {
        use crate::scene::{
            paint_data::{Fill, Paint as ShapePaint},
            shape::Shape,
        };
        let vp = Viewport {
            surface_w: 512.,
            surface_h: 512.,
            ..Viewport::default()
        };
        let mut metal = crate::platform::metal::make_context().unwrap();
        let screen = crate::platform::metal::offscreen_surface(&mut metal.skia, 512, 512).unwrap();
        let mut state = RenderState::new(metal.skia, screen, vp);
        state.zoom_settled = true;
        for id in 1..=600 {
            state.pool.upsert(Shape {
                id,
                w: 2048.,
                h: 2048.,
                fills: vec![Fill {
                    visible: true,
                    opacity: 1.,
                    blend_mode: crate::scene::paint_data::BlendMode::Normal,
                    paint: ShapePaint::Solid {
                        rgba: if id == 600 { 0x0000FFFF } else { 0xFF0000FF },
                    },
                }],
                ..Default::default()
            });
        }
        let tile = (0, 0);
        install_tile(&mut state, tile, 1., Some(Color::GREEN));
        prepare(&mut state, true, single(tile), single(tile));
        assert!(state.prepare_idle_zoom_overview(&metal.device));
        assert!(state.zoom_overview().is_none());
        assert!(state.zoom_preview_bytes() > 0);
        prepare(&mut state, false, single(tile), single(tile));
        assert_eq!(state.zoom_preview_bytes(), 0);
        assert!(state.zoom_overview().is_none());
        prepare(&mut state, true, single(tile), single(tile));
        for _ in 0..10 {
            if !state.prepare_idle_zoom_overview(&metal.device) {
                break;
            }
            assert!(state.zoom_overview().is_none());
        }
        let wide = state.zoom_preview.wide.as_ref().unwrap();
        state.screen.canvas().clear(Color::WHITE);
        state.screen.canvas().draw_image(&wide.image, (0, 0), None);
        let pixels = state.read_screen_rgba_for_test();
        let at = |x: usize, y: usize| &pixels[(y * 512 + x) * 4..(y * 512 + x) * 4 + 4];
        assert_eq!(at(256, 256), &[0, 255, 0, 255]); // the actual visible tile
        assert_eq!(at(320, 320), &[0, 0, 255, 255]); // last root outside the viewport
        assert_eq!(at(100, 100), &[255, 255, 255, 255]); // no background baked in
        state.invalidate_recorded_scene();
        assert!(state.zoom_overview().is_none());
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
            draw_in_view(state, &vp);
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
