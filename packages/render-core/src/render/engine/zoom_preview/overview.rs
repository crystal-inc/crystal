//! A small, disposable image for the uncovered parts of a zoom gesture.
//! Only the completed image reaches either presenter or the preview cache.
use super::super::{
    providers::{DecodedAssets, TextLayouts},
    tile_space,
};
use super::*;
use crate::render::paint::{paint_region_root_slice, RegionPaintPlan};
use crate::scene::shapes_pool::{
    SceneWalkError, SceneWalkEvent, SceneWalkOptions, SceneWalkState, SCENE_WALK_VISIT_LIMIT,
};
use std::collections::HashSet;

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_tiles_overview_view(view: &BloodView, expand: bool) -> BloodView;
    fn crystal_tiles_overview_size(w: f32, h: f32) -> BloodTile;
}

pub(super) struct Capture {
    pub(super) bytes: usize,
    surface: Surface,
    view: Viewport,
    #[cfg(target_os = "macos")]
    image: Image,
    #[cfg(target_os = "macos")]
    overview: Arc<ZoomOverview>,
    scene: Option<ScenePreview>,
}

// Cover four zoom doublings without increasing the texture allocation.
// At very low zoom preserve the existing one-to-one field of view.
#[cfg(feature = "blood")]
fn overview_view(view: Viewport, expand: bool) -> Viewport {
    crate::blood::checked(|| unsafe { crystal_tiles_overview_view(&(&view).into(), expand) }).into()
}

#[cfg(not(feature = "blood"))]
fn overview_view(mut view: Viewport, expand: bool) -> Viewport {
    if expand {
        let span = (view.scale * 16.).clamp(1., 16.);
        let offset = (span - 1.) * 0.5 / view.factor();
        view.tx += offset * view.surface_w;
        view.ty += offset * view.surface_h;
        view.scale /= span;
    }
    view
}

impl RenderState {
    pub(crate) fn prepare_idle_zoom_overview(
        &mut self,
        #[cfg(target_os = "macos")] device: &ProtocolObject<dyn MTLDevice>,
    ) -> bool {
        if !std::mem::take(&mut self.zoom_preview.idle_capture) {
            return false;
        }
        let pending = self.zoom_preview.pending.take().or_else(|| {
            self.begin_overview(
                #[cfg(target_os = "macos")]
                device,
            )
        });
        if let Some(mut capture) = pending {
            let progress = capture.scene.as_mut().map_or(Ok(true), |scene| {
                scene.advance(self, &capture.view, capture.surface.canvas())
            });
            match progress {
                Ok(true) => self.finish_overview(capture),
                Ok(false) => {
                    self.zoom_preview.pending = Some(capture);
                    self.zoom_preview.idle_capture = true;
                }
                Err(_) => {} // A malformed or over-budget walk cannot certify coverage.
            }
        }
        self.sync_tile_pool_target();
        self.zoom_preview.idle_capture
    }

    fn begin_overview(
        &mut self,
        #[cfg(target_os = "macos")] device: &ProtocolObject<dyn MTLDevice>,
    ) -> Option<Capture> {
        let view = self.viewport;
        let factor = self.bake_viewport().factor();
        let (visible, interest) = tile_space::visible_interest_rects(&self.bake_viewport());
        // Bound both the idle command batch and its texture. A partial set of
        // tiles cannot certify the transparent pixels within this rectangle.
        if visible.is_empty()
            || visible.tiles().nth(64).is_some()
            || !visible.tiles().all(|tile| {
                self.textures.contains(tile)
                    && self.bake_factors.get(&tile) == Some(&factor)
                    && !self.fast_baked_tiles.contains(&tile)
            })
            || (self.pool.is_empty()
                && !visible
                    .tiles()
                    .any(|tile| self.textures.get(tile).is_some()))
        {
            return None;
        }
        #[cfg(feature = "blood")]
        let size = crate::blood::checked(|| unsafe {
            crystal_tiles_overview_size(view.surface_w, view.surface_h)
        })
        .into();
        #[cfg(not(feature = "blood"))]
        let size = {
            let scale = (1024. / view.surface_w.max(view.surface_h)).min(1.);
            (
                (view.surface_w * scale).round().max(1.) as i32,
                (view.surface_h * scale).round().max(1.) as i32,
            )
        };
        let view = overview_view(view, !self.pool.is_empty());
        #[cfg(target_os = "macos")]
        let pose = CameraPose::from_viewport(view);
        #[cfg(target_os = "macos")]
        let bytes = overview_allocation_bytes(device, size);
        #[cfg(not(target_os = "macos"))]
        let bytes = size.0 as usize * size.1 as usize * 4;
        let free = preview_quota(self, interest);
        let remaining = free.checked_sub(bytes)?;
        // Charge both the outgoing and incoming textures before allocating.
        self.zoom_preview.set_tile_capacity(remaining);
        #[cfg(target_os = "macos")]
        let (mut surface, image, overview) = make_overview(device, &mut self.ctx, pose, size)?;
        #[cfg(not(target_os = "macos"))]
        let mut surface = super::super::alloc_render_target(&mut self.ctx, size.0, size.1)?;
        let canvas = surface.canvas();
        canvas.clear(Color::TRANSPARENT);
        canvas.scale((
            size.0 as f32 / view.surface_w,
            size.1 as f32 / view.surface_h,
        ));

        #[cfg(target_os = "macos")]
        let bytes = overview.texture.allocatedSize();
        self.zoom_preview
            .set_tile_capacity(free.checked_sub(bytes)?);
        Some(Capture {
            surface,
            view,
            bytes,
            #[cfg(target_os = "macos")]
            image,
            #[cfg(target_os = "macos")]
            overview,
            scene: (view.scale < self.viewport.scale).then(ScenePreview::new),
        })
    }

    fn finish_overview(&mut self, capture: Capture) {
        let Capture {
            mut surface,
            view,
            bytes,
            #[cfg(target_os = "macos")]
            image,
            #[cfg(target_os = "macos")]
            overview,
            ..
        } = capture;
        let (visible, interest) = tile_space::visible_interest_rects(&self.bake_viewport());
        let factor = self.bake_viewport().factor();
        let free = preview_quota(self, interest);
        #[cfg(not(target_os = "macos"))]
        let pose = CameraPose::from_viewport(view);
        // Replace the central rectangle, including known transparent cells.
        // Never composite a translucent tile over its approximate copy.
        let canvas = surface.canvas();
        let ratio = view.scale / self.viewport.scale;
        canvas.clip_rect(
            Rect::from_xywh(
                view.surface_w * (1. - ratio) * 0.5,
                view.surface_h * (1. - ratio) * 0.5,
                view.surface_w * ratio,
                view.surface_h * ratio,
            ),
            ClipOp::Intersect,
            false,
        );
        canvas.clear(Color::TRANSPARENT);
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
        // The presenter orders publication after this submission.
        if self
            .ctx
            .flush_and_submit_surface(&mut surface, None)
            .is_err()
        {
            return;
        }
        #[cfg(target_os = "macos")]
        let allocated = bytes;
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
    }
}

// Keep authored roots together when building a plan. The shared painter
// can then split large frames without losing the parent clips or z-order.
struct ScenePreview {
    walk: SceneWalkState,
    depth: usize,
    ids: HashSet<u32>,
    exhausted: bool,
    plan: Option<RegionPaintPlan>,
    cursor: usize,
}

impl ScenePreview {
    fn new() -> Self {
        Self {
            walk: SceneWalkState::with_limit(
                SceneWalkOptions {
                    follow_instance_variants: false,
                    visible_only: true,
                },
                SCENE_WALK_VISIT_LIMIT,
            ),
            depth: 0,
            ids: HashSet::new(),
            exhausted: false,
            plan: None,
            cursor: 0,
        }
    }

    fn advance(
        &mut self,
        state: &RenderState,
        view: &Viewport,
        canvas: &skia_safe::Canvas,
    ) -> Result<bool, SceneWalkError> {
        const SLICE: usize = 256;
        let range = crate::tiles::grid::world_to_tiles(
            &tile_space::screen_world_rect(view),
            view.scale,
            view.dpr,
        );
        if range.is_empty() {
            return Err(SceneWalkError::Limit);
        }
        let origin = (range.min_col, range.min_row);
        let width = range.max_col.abs_diff(range.min_col) + 1;
        let height = range.max_row.abs_diff(range.min_row) + 1;
        if self.plan.is_none() {
            for _ in 0..SLICE * 2 {
                match self.walk.next_event(&state.pool, state.pool.roots())? {
                    Some(SceneWalkEvent::Enter(id)) => {
                        self.ids.insert(id);
                        self.depth += 1;
                    }
                    Some(SceneWalkEvent::Exit(_)) => {
                        self.depth -= 1;
                        if self.depth == 0 && self.ids.len() >= SLICE {
                            break;
                        }
                    }
                    None => {
                        self.exhausted = true;
                        break;
                    }
                }
            }
            if self.depth != 0 || self.ids.is_empty() {
                return Ok(self.exhausted);
            }
            self.plan = Some(RegionPaintPlan::for_tile(
                &self.ids,
                &state.pool,
                &state.modifiers,
                origin,
                (width, height),
                0,
                view.factor(),
            ));
            self.ids.clear();
            self.cursor = 0;
        }
        let plan = self.plan.as_ref().unwrap();
        let rect = tile_device_rect(origin, view.factor(), view);
        canvas.save();
        canvas.translate((rect.left, rect.top));
        self.cursor = paint_region_root_slice(
            canvas,
            origin,
            width,
            height,
            0,
            &state.pool,
            &state.modifiers,
            view,
            &DecodedAssets(&state.assets),
            &crate::render::EmptyInstanceProvider,
            &TextLayouts(
                &state.text_layout,
                &state.text_override_layout,
                Some(&state.variant_bounds),
            ),
            &crate::render::programs::NoPrograms,
            crate::render::lod_flags_for(view.scale),
            false,
            Some(plan),
            self.cursor..self.cursor + SLICE,
            super::super::compose::REGION_SAVE_LAYERS_PER_SLICE,
            false,
        );
        canvas.restore();
        if self.cursor >= plan.unit_count() {
            self.plan = None;
        }
        Ok(self.exhausted && self.plan.is_none())
    }
}
