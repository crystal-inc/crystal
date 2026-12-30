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

    pub(in crate::render::engine) fn tiles_painted(&mut self) {
        self.outdated = true;
    }

    pub(in crate::render::engine) fn bytes(&self) -> usize {
        self.pictures.iter().map(|picture| picture.bytes).sum()
    }
}

impl RenderState {
    /// Whether the tiles alone are what the view shows.
    fn shows_tiles(&self) -> bool {
        !self.direct_modifier_paint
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
        self.zoom_rim.outdated && self.shows_tiles() && !self.pool.is_empty()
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
        if !self.shows_tiles() {
            self.zoom_rim.invalidate();
        } else if moved && !self.paint_zoom_rim(device) {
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
        let painted = self.paint_zoom_rim(device);
        self.zoom_rim.outdated = false;
        // Only a view in motion needs more than one.
        let current = self.zoom_rim.current.clone();
        self.zoom_rim.pictures.retain(|picture| {
            !picture.is_free()
                || current
                    .as_ref()
                    .is_some_and(|current| Arc::ptr_eq(current, &picture.shown))
        });
        self.sync_tile_pool_target();
        current.filter(|_| painted)
    }

    fn paint_zoom_rim(&mut self, device: &ProtocolObject<dyn MTLDevice>) -> bool {
        let view = self.viewport;
        let around = |side: f32| (side * SPAN * DENSITY).round().max(1.) as i32;
        let size = (around(view.surface_w), around(view.surface_h));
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
        let picture = match pictures.iter().position(Picture::is_free) {
            Some(free) => pictures.swap_remove(free),
            None if pictures.len() >= MAX_PICTURES => return false,
            None => {
                let bytes = overview_allocation_bytes(device, size);
                let (_, interest) = tile_space::visible_interest_rects(&self.bake_viewport());
                if preview_quota(self, interest) < self.zoom_rim.bytes() + bytes {
                    return false;
                }
                let Some((surface, _, shown)) = make_overview(device, &mut self.ctx, pose, size)
                else {
                    return false;
                };
                Picture {
                    surface,
                    bytes: shown.texture.allocatedSize(),
                    shown,
                }
            }
        };
        let Picture {
            mut surface,
            bytes,
            shown,
        } = picture;
        let canvas = surface.canvas();
        canvas.clear(Color::TRANSPARENT);
        canvas.save();
        // The overview behind the tiles is placed for views of this very size.
        canvas.scale((
            size.0 as f32 / view.surface_w,
            size.1 as f32 / view.surface_h,
        ));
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
