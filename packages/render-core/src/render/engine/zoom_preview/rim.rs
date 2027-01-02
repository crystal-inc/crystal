//! The design just outside the view, for a picture that is shown moved. The
//! scene ends at the edge of the view, and the overview knows its surroundings
//! only coarsely. Most tiles around the view are painted already, so this is a
//! smaller copy of them, as fresh as the scene it belongs to.
use super::*;
use crate::render::engine::{compose::blit_tiles, tile_space};

/// How much wider and higher than the view it is.
const SPAN: f32 = 1.6;
/// Its pixels per pixel of the screen, enough for what is in motion.
const DENSITY: f32 = 1. / 3.;
/// On a very large screen it is coarser instead: all three pictures have to fit
/// beside the tiles, or the edges would fall back to the overview.
const MAX_PIXELS: f32 = 2_000_000.;
/// One on the display, one waiting for it and one to paint.
const MAX_PICTURES: usize = 3;

struct Picture {
    surface: Surface,
    bytes: usize,
    shown: Arc<ZoomOverview>,
}

impl Picture {
    fn is_free(&self) -> bool {
        Arc::strong_count(&self.shown) == 1
    }
}

#[derive(Default)]
pub(crate) struct ZoomRim {
    pictures: Vec<Picture>,
    current: Option<Arc<ZoomOverview>>,
    /// The view of the last scene.
    scene: Option<CameraPose>,
    /// Tiles were painted since, maybe around the view.
    outdated: bool,
}

impl ZoomRim {
    /// The design changed.
    pub(in crate::render::engine) fn invalidate(&mut self) {
        self.current = None;
        self.outdated = true;
    }

    /// Nothing of it stays allocated but what a presentation still shows, which
    /// `leases` go on counting. The next view in motion makes a new one.
    pub(in crate::render::engine) fn release(&mut self, leases: &mut OverviewLeases) {
        self.current = None;
        self.release_spares(leases);
        *self = Self::default();
    }

    fn release_spares(&mut self, leases: &mut OverviewLeases) {
        self.pictures.retain(|picture| {
            let current = self
                .current
                .as_ref()
                .is_some_and(|rim| Arc::ptr_eq(rim, &picture.shown));
            if !current && !picture.is_free() {
                leases.push(&picture.shown, picture.bytes);
            }
            current
        });
    }

    pub(in crate::render::engine) fn tiles_painted(&mut self) {
        self.outdated = true;
    }

    pub(in crate::render::engine) fn bytes(&self) -> usize {
        self.pictures.iter().map(|picture| picture.bytes).sum()
    }
}

fn rim_size(view_w: f32, view_h: f32) -> (i32, i32) {
    let pixels = view_w * view_h * SPAN * SPAN;
    let density = DENSITY.min((MAX_PIXELS / pixels.max(1.)).sqrt());
    let side = |view: f32| (view * SPAN * density).round().max(1.) as i32;
    (side(view_w), side(view_h))
}

impl RenderState {
    /// Whether the tiles alone are what the view shows.
    fn shows_tiles(&self) -> bool {
        !self.pool.is_empty()
            && !self.direct_modifier_paint
            && self.modifiers.is_empty()
            && self.compositor_translation.is_none()
            && !self.scene_presentation.is_pending()
            && self
                .animation_player
                .growth
                .reveals(&self.chrome.scene_reveals)
                .is_empty()
    }

    pub(in crate::render::engine) fn zoom_rim_owed(&self) -> bool {
        (self.zoom_rim.outdated || self.zoom_rim.pictures.len() > 1) && self.shows_tiles()
    }

    /// The rim to hand out beside the scene just painted. A view that moves is
    /// about to move again before the next scene; one at rest gets its rim once
    /// nothing else is left to do.
    pub(crate) fn zoom_rim_of_scene(
        &mut self,
        device: &ProtocolObject<dyn MTLDevice>,
    ) -> Option<Arc<ZoomOverview>> {
        let pose = CameraPose::from_viewport(self.viewport);
        let moved = self
            .zoom_rim
            .scene
            .replace(pose)
            .is_some_and(|last| last != pose);
        if self.pool.is_empty() {
            self.zoom_rim.release(&mut self.zoom_overview_leases);
        } else if !self.shows_tiles() || (moved && !self.paint_zoom_rim(device)) {
            self.zoom_rim.invalidate();
        }
        self.zoom_rim.current.clone()
    }

    #[cfg(test)]
    pub(crate) fn zoom_rim(&self) -> Option<Arc<ZoomOverview>> {
        self.zoom_rim.current.clone()
    }

    pub(crate) fn idle_zoom_rim(
        &mut self,
        device: &ProtocolObject<dyn MTLDevice>,
    ) -> Option<Arc<ZoomOverview>> {
        if !self.zoom_rim_owed() {
            return None;
        }
        let updated = if self.zoom_rim.outdated {
            self.paint_zoom_rim(device);
            self.zoom_rim.outdated = false;
            self.zoom_rim.current.clone()
        } else {
            None
        };
        self.zoom_rim.release_spares(&mut self.zoom_overview_leases);
        self.sync_tile_pool_target();
        updated
    }

    fn paint_zoom_rim(&mut self, device: &ProtocolObject<dyn MTLDevice>) -> bool {
        let view = self.viewport;
        let size = rim_size(view.surface_w, view.surface_h);
        // The camera of a view this much farther away, on the same middle.
        let mut wide = view;
        let offset = (SPAN - 1.) * 0.5 / view.factor();
        wide.tx += offset * view.surface_w;
        wide.ty += offset * view.surface_h;
        wide.scale /= SPAN;
        let pose = CameraPose::from_viewport(wide);

        self.zoom_rim.current = None;
        let pictures = &mut self.zoom_rim.pictures;
        pictures.retain(|p| !p.is_free() || (p.surface.width(), p.surface.height()) == size);
        // Taken out of its `Arc`, it cannot be handed out any more while it is painted.
        let free = pictures.iter().position(Picture::is_free);
        let free = free.map(|free| pictures.swap_remove(free)).and_then(|p| {
            let shown = Arc::try_unwrap(p.shown).ok()?;
            Some((p.surface, p.bytes, shown))
        });
        let (mut surface, bytes, shown) = match free {
            Some(free) => free,
            None if pictures.len() >= MAX_PICTURES => return false,
            None => {
                let bytes = overview_allocation_bytes(device, size);
                let (_, interest) = tile_space::visible_interest_rects(&self.bake_viewport());
                // Before spare tiles: every zoom-out and pan shows the rim.
                let Some(spare) = preview_quota(self, interest).checked_sub(bytes) else {
                    return false;
                };
                self.zoom_preview.set_tile_capacity(spare);
                let Some((surface, _, shown)) = make_overview(device, &mut self.ctx, pose, size)
                else {
                    return false;
                };
                let bytes = shown.texture.allocatedSize();
                (surface, bytes, shown.at(pose))
            }
        };
        let canvas = surface.canvas();
        canvas.clear(Color::TRANSPARENT);
        canvas.save();
        // The overview behind the tiles is placed for views of this very size.
        canvas.scale((
            size.0 as f32 / view.surface_w,
            size.1 as f32 / view.surface_h,
        ));
        // An edit makes the same spot wrong at every scale. A change of detail
        // leaves the previous pixels usable until their replacements arrive.
        let hide = |tile| {
            let rect = tile_device_rect(tile, self.pending_factor, &wide);
            canvas.clip_rect(rect, ClipOp::Difference, false);
        };
        if let Some(pending) = &self.pending {
            pending.edited().for_each(hide);
        }
        if let Some(job) = &self.inflight_metatile {
            let batch = job.batch();
            if batch.is_edited() {
                batch.tiles().for_each(hide);
            }
        }
        blit_tiles(self, canvas, &wide, true);
        canvas.restore();
        // The presenter orders publication after this submission.
        let submitted = self
            .ctx
            .flush_and_submit_surface(&mut surface, None)
            .is_ok();
        let shown = Arc::new(shown.at(pose));
        self.zoom_rim.current = submitted.then(|| Arc::clone(&shown));
        self.zoom_rim.pictures.push(Picture {
            surface,
            bytes,
            shown,
        });
        self.sync_tile_pool_target();
        submitted
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::budget::VramBudget;
    use crate::delta::generated_layout_v2::{KIND_RECT, SECTION_BIT_FILLS};
    use crate::render::test_fixtures::FakeClock;
    use crate::testing::delta::{bulk_header, core_bytes, delta, solid_fills, upsert_record};

    use objc2::rc::Retained;

    type Device = Retained<ProtocolObject<dyn MTLDevice>>;

    /// Squares all over the view and around it.
    fn stage() -> Option<(RenderState, Device)> {
        stage_within(VramBudget::desktop())
    }

    fn stage_within(budget: VramBudget) -> Option<(RenderState, Device)> {
        let metal = crate::platform::metal::make_context()?;
        let mut ctx = metal.skia;
        let screen = crate::platform::metal::offscreen_surface(&mut ctx, 1200, 800)?;
        let view = Viewport {
            surface_w: 1200.,
            surface_h: 800.,
            ..Viewport::default()
        };
        let mut state = RenderState::with_budget(ctx, screen, view, budget);
        state.set_background(0xFFFFFF, 0x808080, 0);
        let mut scene = bulk_header(400);
        for id in 0..400u32 {
            let (x, y) = (
                (id % 20) as f32 * 200. - 1000.,
                (id / 20) as f32 * 200. - 1000.,
            );
            let core = core_bytes(id + 1, 0, KIND_RECT, x, y, 150., 150., SECTION_BIT_FILLS);
            crate::testing::delta::write_upsert(&mut scene, &core, &solid_fills(0x2060C0FF));
        }
        assert_eq!(state.apply_deltas(&scene), 0);
        look(&mut state, 0.);
        Some((state, metal.device))
    }

    fn look(state: &mut RenderState, tx: f32) {
        state.set_viewport(tx, 0., 1., 1200., 800., 1.);
        let clock = FakeClock::new(20.);
        for _ in 0..20 {
            state.render(16., &clock);
        }
    }

    #[test]
    fn a_view_at_rest_has_one_rim_and_keeps_it_until_the_design_changes() {
        let Some((mut state, device)) = stage() else {
            return;
        };
        assert!(state.zoom_rim_of_scene(&device).is_none(), "nothing moves");
        assert!(state.idle_zoom_overview_pose().is_some(), "it is still due");
        let rim = state.idle_zoom_rim(&device).expect("the view rests");
        assert!(state.idle_zoom_rim(&device).is_none(), "painted once");
        let again = state.zoom_rim_of_scene(&device).unwrap();
        assert!(Arc::ptr_eq(&again, &rim), "the view has not moved");

        let core = core_bytes(1, 0, KIND_RECT, 0., 0., 90., 90., SECTION_BIT_FILLS);
        let edit = delta(false, &[upsert_record(&core, &solid_fills(0xC02020FF))]);
        assert_eq!(state.apply_deltas(&edit), 0);
        look(&mut state, 0.);
        assert!(state.zoom_rim_of_scene(&device).is_none(), "an old design");
        assert!(state.idle_zoom_rim(&device).is_some());
    }

    #[test]
    fn a_pan_over_cached_tiles_gives_back_the_previous_rim_at_rest() {
        let Some((mut state, device)) = stage() else {
            return;
        };
        let clock = FakeClock::new(0.);
        assert!((0..10).any(|_| state.render(16., &clock) == crate::render::FrameType::Full));
        state.zoom_rim_of_scene(&device);
        let shown = state.idle_zoom_rim(&device).unwrap();
        let previous = Arc::downgrade(&shown);
        let bytes = state.zoom_rim.bytes();
        state.set_viewport(-1., 0., 1., 1200., 800., 1.);
        assert_eq!(state.render(16., &clock), crate::render::FrameType::Full);
        assert_eq!(crate::metrics::frame_metrics().tiles_painted, 0);
        let current = state.zoom_rim_of_scene(&device).unwrap();
        assert!(!Arc::ptr_eq(&shown, &current));
        // The display can finish using the previous picture after the renderer rests.
        assert!(state.idle_zoom_rim(&device).is_none());
        drop(shown);
        assert!(previous.upgrade().is_none());
        assert_eq!(state.zoom_rim.bytes(), bytes);
        assert!(Arc::ptr_eq(&state.zoom_rim().unwrap(), &current));
    }

    #[test]
    fn a_rim_on_its_way_to_the_display_is_never_painted_over() {
        let Some((mut state, device)) = stage() else {
            return;
        };
        assert!(state.zoom_rim_of_scene(&device).is_none());
        let mut shown = vec![state.idle_zoom_rim(&device).unwrap()];
        for step in 1..MAX_PICTURES {
            look(&mut state, step as f32 * 40.);
            shown.push(state.zoom_rim_of_scene(&device).unwrap());
        }
        for (i, a) in shown.iter().enumerate() {
            for b in &shown[..i] {
                assert!(!std::ptr::eq(&*a.texture, &*b.texture));
            }
        }
        look(&mut state, 200.);
        assert!(state.zoom_rim_of_scene(&device).is_none(), "all are in use");
        let freed = Retained::as_ptr(&shown.remove(0).texture);
        look(&mut state, 240.);
        let next = state.zoom_rim_of_scene(&device).unwrap();
        assert_eq!(Retained::as_ptr(&next.texture), freed);

        // A view at rest gives the others back.
        drop((shown, next));
        let bytes = state.zoom_rim.bytes();
        look(&mut state, 900.);
        assert!(state.idle_zoom_rim(&device).is_some());
        assert_eq!(state.zoom_rim.bytes() * MAX_PICTURES, bytes);
        state.release_zoom_preview();
        assert_eq!(state.zoom_rim.bytes(), 0);
    }

    /// The colour the rim has at a point of the design.
    fn at(state: &mut RenderState, x: f32, y: f32) -> [u8; 4] {
        let view = state.viewport;
        let place = |at: f32, pan: f32, side: f32, pixels: i32| {
            let side = side / view.factor();
            let start = -pan - (SPAN - 1.) * 0.5 * side;
            ((at - start) / (side * SPAN) * pixels as f32) as i32
        };
        let surface = &mut state.zoom_rim.pictures.last_mut().unwrap().surface;
        let (w, h) = (surface.width(), surface.height());
        let at = (
            place(x, view.tx, view.surface_w, w),
            place(y, view.ty, view.surface_h, h),
        );
        let mut pixel = [0; 4];
        let info = skia_safe::ImageInfo::new_n32_premul((1, 1), None);
        assert!(surface.read_pixels(&info, &mut pixel, 4, at));
        pixel
    }

    #[test]
    fn a_layer_just_deleted_is_not_in_the_rim_any_more() {
        let Some((mut state, device)) = stage() else {
            return;
        };
        look(&mut state, -300.);
        assert!(state.zoom_rim_of_scene(&device).is_none());
        state.idle_zoom_rim(&device).unwrap();
        let (deleted, kept) = ((1675., 75.), (1675., 675.));
        let blue = at(&mut state, kept.0, kept.1);
        assert_eq!(at(&mut state, deleted.0, deleted.1), blue);

        // So many that one frame does not reach the tiles outside the view.
        let rows = 5..7u32;
        let ids: Vec<u32> = rows
            .flat_map(|row| (5..19).map(move |col| row * 20 + col + 1))
            .collect();
        let mut edit = crate::testing::delta::header(ids.len() as u32, 0);
        for id in ids {
            crate::testing::delta::write_remove(&mut edit, id);
        }
        assert_eq!(state.apply_deltas(&edit), 0);
        state.set_viewport(-310., 0., 1., 1200., 800., 1.);
        state.render(16., &FakeClock::new(20.));
        assert!(state.pending.is_some(), "the edit is not painted yet");
        state.zoom_rim_of_scene(&device).unwrap();
        assert_eq!(at(&mut state, deleted.0, deleted.1), [0; 4]);
        assert_eq!(at(&mut state, kept.0, kept.1), blue);
    }

    #[test]
    fn the_rim_omits_a_deleted_layer_while_its_metatile_is_being_painted() {
        check_deleted_layer(100., 1., (985., 950.));
    }

    #[test]
    fn the_rim_omits_a_deleted_layer_from_the_previous_scale() {
        check_deleted_layer(0., 3., (375., 100.));
    }

    fn check_deleted_layer(tx: f32, scale: f32, (x, y): (f32, f32)) {
        use crate::render::engine::metatile_tests::seeded_production_state;
        let Some((mut state, _)) = seeded_production_state() else {
            return;
        };
        let device = objc2_metal::MTLCreateSystemDefaultDevice().unwrap();
        state.clear_fast_mode();
        let core = core_bytes(500, 0, KIND_RECT, 0., 0., 1024., 1024., SECTION_BIT_FILLS);
        let add = delta(false, &[upsert_record(&core, &solid_fills(0xFF00FFFF))]);
        assert_eq!(state.apply_deltas(&add), 0);
        let clock = FakeClock::new(0.);
        assert!((0..15).any(|_| state.render(16., &clock) == crate::render::FrameType::Full));
        state.zoom_rim_of_scene(&device);
        state.idle_zoom_rim(&device).unwrap();
        assert_eq!(at(&mut state, x, y), [255, 0, 255, 255]);

        // The move takes this pixel just outside the picture. The blurs underneath
        // the deleted layer need several frames to finish.
        let mut edit = crate::testing::delta::header(1, 0);
        crate::testing::delta::write_remove(&mut edit, 500);
        assert_eq!(state.apply_deltas(&edit), 0);
        state.set_viewport(tx, 0., scale, 1024., 1024., 1.);
        state.render(16., &clock);
        assert!(state.inflight_metatile.is_some());
        state.zoom_rim_of_scene(&device).unwrap();
        assert_eq!(at(&mut state, x, y), [0; 4]);
    }

    #[test]
    fn the_rim_keeps_tiles_waiting_for_a_change_of_detail() {
        let Some((mut state, device)) = stage() else {
            return;
        };
        let clock = FakeClock::new(0.);
        state.set_viewport(3000., 0., 0.27, 1200., 800., 1.);
        for _ in 0..10 {
            state.render(16., &clock);
        }
        state.zoom_rim_of_scene(&device);
        state.idle_zoom_rim(&device).unwrap();
        let blue = at(&mut state, 2275., 75.);
        assert_ne!(blue, [0; 4]);

        // The detail changes before the scale of the tiles does. Only the first
        // block has time to paint, and this layer is in the next one.
        state.set_viewport(3000., 0., 0.23, 1200., 800., 1.);
        state.render(0., &clock);
        assert_eq!(state.bake_scale, 0.27);
        state.zoom_rim_of_scene(&device).unwrap();
        assert_eq!(at(&mut state, 2275., 75.), blue);
    }

    #[test]
    fn rims_and_spare_tiles_share_one_allowance() {
        let budget = VramBudget::with_cap_bytes(128 << 20);
        let Some((mut state, device)) = stage_within(budget) else {
            return;
        };
        let allowance = preview_budget(budget.tile_pool_bytes());
        let clock = FakeClock::new(5.);
        let mut shown = Vec::new();
        let (mut tiles, mut rims) = (0, 0);
        for step in 0..160 {
            // Each rest leaves a view of tiles behind that the next scale retires.
            let scale = [1., 0.8, 0.6, 0.9][step / 40];
            let pan = if step % 40 < 32 { 0. } else { step as f32 * 9. };
            state.set_viewport(pan, 0., scale, 1200., 800., 1.);
            state.render(16., &clock);
            shown.extend(state.zoom_rim_of_scene(&device));
            let late = shown.len().saturating_sub(2);
            shown.drain(..late);
            if step % 40 == 31 {
                state.idle_zoom_rim(&device);
            }
            tiles = tiles.max(state.zoom_preview.held_bytes());
            rims = rims.max(state.zoom_rim.bytes());
            let held = state.zoom_preview_bytes();
            assert!(held <= allowance, "step {step}: {held} of {allowance}");
        }
        assert!(tiles > 0 && rims > 0, "{tiles} {rims}");

        // What a presentation still shows counts when the preview goes.
        state.release_zoom_preview();
        assert!(!shown.is_empty() && state.zoom_preview_bytes() > 0);
        shown.clear();
        assert_eq!(state.zoom_preview_bytes(), 0);
    }

    #[test]
    fn three_rims_fit_beside_the_tiles_of_a_very_large_screen() {
        for (w, h) in [(3024., 1964.), (5120., 2880.), (6016., 3384.)] {
            let size = rim_size(w, h);
            let bytes = MAX_PICTURES * 4 * (size.0 * size.1) as usize;
            assert!(bytes <= preview_budget(VramBudget::desktop().tile_pool_bytes()) / 2);
            assert!(size.0 as f32 / (w * SPAN) > 0.17, "{w}: {size:?}");
        }
    }

    #[test]
    fn a_pan_settles_when_the_rim_leaves_room_for_only_part_of_the_ring() {
        use crate::render::FrameType;

        let Some((mut state, device)) = stage_within(VramBudget::with_cap_bytes(112 << 20)) else {
            return;
        };
        let clock = FakeClock::new(0.);
        assert!((0..10).any(|_| state.render(16., &clock) == FrameType::Full));
        state.zoom_rim_of_scene(&device);
        let shown = state.idle_zoom_rim(&device).unwrap();

        // First the view spans another row and column. Then a row of cached
        // tiles leaves the ring and has to make way for the new one.
        let clock = FakeClock::new(3.);
        for y in [-360., -872.] {
            state.set_viewport(-400., y, 1., 1200., 800., 1.);
            let settled = (0..60).any(|_| {
                let frame = state.render(16., &clock);
                state.zoom_rim_of_scene(&device);
                frame == FrameType::Full
            });
            assert!(
                settled,
                "prefetch must fit beside the visible tiles and the rim"
            );
            assert_eq!(state.render(16., &clock), FrameType::Full);
            assert_eq!(crate::metrics::frame_metrics().tiles_painted, 0);
        }

        drop(shown);
        state.release_zoom_preview();
        assert_eq!(state.render(16., &FakeClock::new(0.)), FrameType::Full);
        assert!(crate::metrics::frame_metrics().tiles_painted > 0);
    }

    #[test]
    fn a_small_budget_keeps_its_tiles_instead_of_a_rim() {
        let Some((mut state, device)) = stage_within(VramBudget::with_cap_bytes(64 << 20)) else {
            return;
        };
        look(&mut state, 40.);
        assert!(state.zoom_rim_of_scene(&device).is_none());
        assert_eq!(state.zoom_rim.bytes(), 0);
    }
}
