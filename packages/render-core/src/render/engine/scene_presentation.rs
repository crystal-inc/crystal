use skia_safe::Picture;

#[derive(Default, PartialEq)]
enum Handoff {
    #[default]
    Idle,
    FirstFrame,
    Retiling,
}

/// One bounded in-flight scene image, owned by RenderState. It contains no chrome
/// or background. Recorded once from the final canonical scene, invalidated by
/// viewport/content/resource changes, and released when tiles catch up, another
/// gesture or document supersedes it, or the renderer drops. Recording commands
/// avoids a pixel copy for plain scenes. Effect sampling uses budgeted GPU
/// surfaces; their retained pixels also count against this owner's byte cap.
#[derive(Default)]
pub(super) struct ScenePresentation {
    picture: Option<Picture>,
    handoff: Handoff,
    prepared: bool,
    #[cfg(test)]
    byte_limit: Option<usize>,
    #[cfg(test)]
    capture_attempts: usize,
    #[cfg(test)]
    pub(super) reject_gpu_scratch: bool,
}
impl ScenePresentation {
    pub(super) fn clear(&mut self) {
        *self = Self::default();
    }
    pub(super) fn finish(&mut self) {
        if !self.is_pending() {
            self.handoff = Handoff::FirstFrame;
        }
    }
    pub(super) fn invalidate(&mut self) {
        if self.is_pending() {
            self.picture = None;
            self.prepared = false;
        }
    }
    pub(super) fn needs_capture(&self) -> bool {
        self.is_pending() && !self.prepared
    }
    pub(super) fn is_pending(&self) -> bool {
        self.handoff != Handoff::Idle
    }
    pub(super) fn is_first_frame(&self) -> bool {
        self.handoff == Handoff::FirstFrame
    }
    pub(super) fn has_picture(&self) -> bool {
        self.picture.is_some()
    }
    pub(super) fn capture(&mut self, picture: Picture, sampled_bytes: Option<usize>) {
        #[cfg(test)]
        {
            self.capture_attempts += 1;
        }
        let limit = crate::budget::MAX_RECORDED_PAINT_BYTES;
        #[cfg(test)]
        let limit = self.byte_limit.unwrap_or(limit);
        self.picture = sampled_bytes.and_then(|bytes| {
            let commands = picture.approximate_bytes_used();
            #[cfg(feature = "blood")]
            let keep = {
                unsafe extern "C" {
                    fn crystal_keep_recording(
                        commands: usize,
                        sampled: usize,
                        limit: usize,
                    ) -> bool;
                }
                // SAFETY: these are scalar 64-bit byte counts on Apple Silicon.
                crate::blood::checked(|| unsafe { crystal_keep_recording(commands, bytes, limit) })
            };
            #[cfg(not(feature = "blood"))]
            let keep = commands.saturating_add(bytes) <= limit;
            keep.then_some(picture)
        });
        self.prepared = true;
        self.handoff = Handoff::Retiling;
    }
    pub(super) fn resume(&mut self) {
        if self.is_pending() {
            self.clear();
        }
    }
    pub(super) fn replay(&self, canvas: &skia_safe::Canvas) {
        if let Some(picture) = &self.picture {
            canvas.draw_picture(picture, None, None);
        }
    }
}

impl super::RenderState {
    pub(super) fn discard_direct_paint(&mut self) {
        self.direct_paint_plan = None;
    }

    /// Retained command owners must release stale resources together.
    pub(super) fn invalidate_paint_commands(&mut self) {
        self.invalidate_zoom_preview();
        self.release_paint_commands();
    }

    /// Recorded paint holds the textures it drew. A texture replaced by the
    /// same picture at another resolution keeps the zoom preview: its pixels
    /// are its own and still show that picture.
    pub(super) fn release_paint_commands(&mut self) {
        self.discard_direct_paint();
        self.invalidate_scene_recording();
    }

    pub(super) fn invalidate_recorded_scene(&mut self) {
        self.invalidate_zoom_preview();
        self.invalidate_scene_recording();
    }

    pub(super) fn invalidate_zoom_preview(&mut self) {
        #[cfg(desktop_zoom_preview)]
        {
            self.zoom_preview = Default::default();
            #[cfg(target_os = "macos")]
            self.zoom_rim.invalidate();
            self.sync_tile_pool_target();
        }
    }

    /// The same, and nothing of it stays allocated.
    pub(super) fn release_zoom_preview(&mut self) {
        #[cfg(all(desktop_zoom_preview, target_os = "macos"))]
        {
            self.zoom_rim.release(&mut self.zoom_overview_leases);
        }
        self.invalidate_zoom_preview();
    }

    fn invalidate_scene_recording(&mut self) {
        self.scene_presentation.invalidate();
        self.scene_reveal_region.clear();
    }

    /// A recorded body depends on the active paragraph handle. Moving that
    /// handle to or from the retained cache does not change completed pixels.
    pub(super) fn invalidate_text_recordings(&mut self, ids: impl IntoIterator<Item = u32>) {
        if let Some(plan) = &self.direct_paint_plan {
            plan.invalidate_bodies(ids);
        }
        self.invalidate_scene_recording();
    }
}

#[cfg(all(test, target_os = "macos", feature = "metal"))]
mod scene_presentation_tests {
    use super::super::{alloc_render_target, RenderState};
    use crate::delta::generated_layout_v2::{
        DELTA_MAGIC_BYTES, DELTA_V2_VERSION, OP_POSITION, POSITION_RECORD_SIZE,
    };
    use crate::render::{Clock, InstantClock, Viewport};
    use crate::scene::shape::Shape;
    use skia_safe::Color;

    struct StarvedClock(std::cell::Cell<f64>);
    impl Clock for StarvedClock {
        fn now_ms(&self) -> f64 {
            let now = self.0.get();
            self.0.set(now + 40.);
            now
        }
    }
    fn fixture(partial: bool) -> RenderState {
        let (ctx, surface) =
            crate::platform::metal::offscreen_pair(2048, 1024).expect("real Metal required");
        let mut state = RenderState::new(
            ctx,
            surface,
            Viewport {
                surface_w: 2048.,
                surface_h: 1024.,
                ..Default::default()
            },
        );
        crate::testing::configure_test_background(&mut state);
        assert_eq!(
            state.apply_deltas(&crate::testing::tiny_scene_delta_v2().0),
            0
        );
        if partial {
            state.pool.upsert(Shape {
                id: 2,
                x: 6000.,
                w: 20.,
                h: 20.,
                ..Default::default()
            });
            super::super::tiles::reindex_grid(&mut state);
        }
        rest(&mut state);
        state
    }
    fn rest(state: &mut RenderState) {
        for _ in 0..16 {
            state.render(1000., &InstantClock::new());
        }
    }
    fn preview(state: &mut RenderState) {
        for _ in 0..3 {
            state.render(1000., &InstantClock::new());
        }
    }
    fn position(state: &mut RenderState, x: f32) {
        position_node(state, 1, x, 10.);
    }
    fn position_node(state: &mut RenderState, id: u32, x: f32, y: f32) {
        let mut bytes = DELTA_MAGIC_BYTES.to_vec();
        bytes.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
        bytes.extend_from_slice(&1u32.to_le_bytes());
        bytes.extend_from_slice(&0u16.to_le_bytes());
        bytes.extend_from_slice(&[OP_POSITION, 0, 0, 0]);
        bytes.extend_from_slice(&(POSITION_RECORD_SIZE as u32).to_le_bytes());
        bytes.extend_from_slice(&id.to_le_bytes());
        bytes.extend_from_slice(&x.to_le_bytes());
        bytes.extend_from_slice(&y.to_le_bytes());
        assert_eq!(state.apply_deltas(&bytes), 0);
    }
    fn fresh_frame(state: &mut RenderState) {
        let mut surface = alloc_render_target(&mut state.ctx, 2048, 1024).unwrap();
        surface.canvas().clear(Color::MAGENTA);
        state.swap_screen(surface);
        state.render(0., &StarvedClock(std::cell::Cell::new(0.)));
    }

    #[test]
    fn release_redraws_fresh_surfaces_and_drops_the_capture_after_catchup() {
        let mut state = fixture(false);
        state.set_modifier_group(&[1], 256., 0.);
        preview(&mut state);
        let preview = state.read_screen_rgba_for_test();
        position(&mut state, 266.);
        assert!(state.clean_modifiers());
        assert!(!state.clean_modifiers());
        fresh_frame(&mut state);
        assert!(state.scene_presentation.picture.is_some());
        assert!(
            state.read_screen_rgba_for_test() == preview,
            "a newly acquired buffer must redraw the complete released scene"
        );
        rest(&mut state);
        assert!(!state.scene_presentation.is_pending());
        assert!(state.scene_presentation.picture.is_none());
    }

    #[test]
    fn partial_or_unrendered_release_uses_the_final_pointer_position() {
        for (partial, presented_preview) in
            [(false, false), (false, true), (true, false), (true, true)]
        {
            let mut state = fixture(partial);
            let mut reference = fixture(partial);
            state.set_modifier_group(&[1], 64., 0.);
            if presented_preview {
                rest(&mut state);
            }
            state.update_modifier_group(256., 0.);
            position(&mut state, 266.);
            position(&mut reference, 266.);
            rest(&mut reference);
            assert!(state.clean_modifiers());
            fresh_frame(&mut state);
            assert!(state.read_screen_rgba_for_test() == reference.read_screen_rgba_for_test(), "the last unrendered pointer update must win, without source ghosts or a blank buffer");
            assert!(state.scene_presentation.picture.is_some());
            rest(&mut state);
            assert!(state.scene_presentation.picture.is_none());
        }
    }

    #[test]
    fn new_gesture_and_bulk_replacement_release_the_outgoing_capture() {
        let mut state = fixture(false);
        state.set_modifier_group(&[1], 256., 0.);
        preview(&mut state);
        position(&mut state, 266.);
        state.clean_modifiers();
        fresh_frame(&mut state);
        assert!(state.scene_presentation.picture.is_some());
        state.set_modifier_group(&[1], 32., 0.);
        assert!(state.scene_presentation.picture.is_none());
        assert!(!state.scene_presentation.is_pending());
        rest(&mut state);
        position(&mut state, 298.);
        state.clean_modifiers();
        fresh_frame(&mut state);
        assert!(state.scene_presentation.picture.is_some());
        assert_eq!(
            state.apply_deltas(&crate::testing::tiny_scene_delta_v2().0),
            0
        );
        assert!(state.scene_presentation.picture.is_none());
        assert!(!state.scene_presentation.is_pending());
        rest(&mut state);
        let mut reference = fixture(false);
        assert!(state.read_screen_rgba_for_test() == reference.read_screen_rgba_for_test());
    }

    #[test]
    fn compositor_cancellation_does_not_retain_the_moved_image() {
        let mut state = fixture(false);
        let original = state.read_screen_rgba_for_test();
        state.set_modifier_group(&[1], 256., 0.);
        preview(&mut state);
        state.clean_modifiers();
        assert!(state.scene_presentation.picture.is_none());
        fresh_frame(&mut state);
        assert_eq!(state.read_screen_rgba_for_test(), original);
    }
    #[test]
    fn record_limit_fallback_still_drains_tiles_and_handles_new_authored_values() {
        let mut state = fixture(false);
        let mut reference = fixture(false);
        state.set_modifier_group(&[1], 256., 0.);
        preview(&mut state);
        position(&mut state, 266.);
        state.clean_modifiers();
        state.scene_presentation.byte_limit = Some(0);
        fresh_frame(&mut state);
        assert!(state.scene_presentation.picture.is_none());
        assert!(
            !state.scene_presentation.needs_capture(),
            "a rejected record must not defer tile baking forever"
        );
        position(&mut reference, 266.);
        rest(&mut reference);
        assert!(state.read_screen_rgba_for_test() == reference.read_screen_rgba_for_test());
        for _ in 0..3 {
            fresh_frame(&mut state);
            assert!(
                state.scene_presentation.capture_attempts <= 1,
                "memory pressure must not repeat the rejected recording"
            );
        }
        rest(&mut state);
        assert!(!state.scene_presentation.is_pending());
        state.set_modifier_group(&[1], 64., 0.);
        preview(&mut state);
        position(&mut state, 330.);
        state.clean_modifiers();
        fresh_frame(&mut state);
        assert!(state.scene_presentation.picture.is_some());
        position(&mut state, 394.);
        assert!(
            state.scene_presentation.picture.is_none(),
            "a later delta releases the superseded scene"
        );
        fresh_frame(&mut state);
        position(&mut reference, 394.);
        rest(&mut reference);
        assert!(state.read_screen_rgba_for_test() == reference.read_screen_rgba_for_test());
    }

    fn add_offscreen_rect(state: &mut RenderState) {
        let mut shape = state.pool.get(1).unwrap().clone();
        shape.id = 2;
        shape.x = 2200.;
        state.pool.upsert(shape);
        super::super::tiles::reindex_grid(state);
        rest(state);
    }

    #[test]
    fn ending_a_reveal_keeps_the_complete_new_view_while_its_tiles_catch_up() {
        let mut state = fixture(false);
        let mut reference = fixture(false);
        for target in [&mut state, &mut reference] {
            for i in 0..128 {
                let mut shape = target.pool.get(1).unwrap().clone();
                shape.id = i + 2;
                shape.x = 8192. + 256. * (i % 16) as f32 + 40.;
                shape.y = 256. * (i / 16) as f32 + 30.;
                target.pool.upsert(shape);
            }
            super::super::tiles::reindex_grid(target);
            rest(target);
            target.set_viewport(-8192., 0., 1., 2048., 1024., 1.);
        }
        state.chrome.scene_reveals = vec![crate::scene::chrome_state::ChromeSceneReveal {
            id: 2,
            clip: 1.,
            opacity: 0.5,
        }];
        fresh_frame(&mut state);
        for target in [&mut state, &mut reference] {
            target.set_viewport(-8192., 0., 0.5, 2048., 1024., 1.);
        }
        assert!(state.set_chrome(&[]));
        fresh_frame(&mut state);
        rest(&mut reference);
        // Compare the interior of every rectangle. The reference has the same
        // document and camera, with all raster work drained.
        let actual = state.read_screen_rgba_for_test();
        let expected = reference.read_screen_rgba_for_test();
        let mut missing = 0;
        for i in 0..128 {
            let x = 128 * (i % 16) + 32;
            let y = 128 * (i / 16) + 24;
            let pixel = (y * 2048 + x) * 4;
            assert_eq!(&expected[pixel..pixel + 4], &[245, 166, 35, 255]);
            missing += usize::from(actual[pixel..pixel + 4] != expected[pixel..pixel + 4]);
        }
        assert_eq!(
            missing, 0,
            "rectangles missing on the first frame after release"
        );
        let mut baked = 0;
        for step in 1..=8 {
            state.set_viewport(-8192. + step as f32, 0., 0.5, 2048., 1024., 1.);
            fresh_frame(&mut state);
            baked += crate::metrics::frame_metrics().tiles_painted;
        }
        assert!(
            baked > 0,
            "camera motion starved the replacement tiles after release"
        );
        rest(&mut state);
        assert!(!state.scene_presentation.is_pending());
    }

    #[test]
    fn reveal_follows_its_target_on_the_first_frame_after_a_pan() {
        use crate::scene::chrome_state::ChromeSceneReveal;
        let mut state = fixture(false);
        let mut reference = fixture(false);
        for target in [&mut state, &mut reference] {
            let mut shape = target.pool.get(1).unwrap().clone();
            shape.id = 2;
            shape.x = 8192.;
            target.pool.upsert(shape);
            super::super::tiles::reindex_grid(target);
            rest(target);
        }
        state.chrome.scene_reveals = vec![ChromeSceneReveal {
            id: 2,
            clip: 1.,
            opacity: 0.4,
        }];
        fresh_frame(&mut state);
        assert!(state.read_screen_rgba_for_test() == reference.read_screen_rgba_for_test());
        assert_eq!(crate::metrics::frame_metrics().paint_walk_nodes, 0);

        state.set_viewport(-8150., 0., 1., 2048., 1024., 1.);
        fresh_frame(&mut state);
        let first = state.sample_pixels(60, 20, 1, 1);
        reference.set_viewport(-8150., 0., 1., 2048., 1024., 1.);
        rest(&mut reference);
        let background = reference.sample_pixels(0, 20, 1, 1);
        let solid = reference.sample_pixels(60, 20, 1, 1);
        assert_ne!(solid, background);
        assert_ne!(first, solid, "the reveal is already active on arrival");
        assert_ne!(
            first, background,
            "the new viewport must show the shape immediately"
        );
        rest(&mut state);
        assert_eq!(state.sample_pixels(60, 20, 1, 1), first);
    }

    #[test]
    fn revealing_a_source_and_instances_all_outside_the_view_reuses_visible_tiles() {
        use crate::scene::{chrome_state::ChromeSceneReveal, shape::Kind};
        let mut state = fixture(false);
        add_offscreen_rect(&mut state);
        state.pool.upsert(Shape {
            id: 3,
            kind: Kind::Instance,
            instance_variant: Some(2),
            x: 6000.,
            w: 80.,
            h: 60.,
            ..Default::default()
        });
        super::super::tiles::reindex_grid(&mut state);
        rest(&mut state);
        let reference = state.read_screen_rgba_for_test();
        state.chrome.scene_reveals = vec![ChromeSceneReveal {
            id: 2,
            clip: 1.,
            opacity: 0.4,
        }];
        fresh_frame(&mut state);
        assert_eq!(crate::metrics::frame_metrics().paint_walk_nodes, 0);
        assert!(state.read_screen_rgba_for_test() == reference);

        // The previous overscan already covers the new view. Only the next
        // offscreen ring needs baking after the camera crosses a tile boundary.
        state.set_viewport(256., 0., 1., 2048., 1024., 1.);
        fresh_frame(&mut state);
        let metrics = crate::metrics::frame_metrics();
        assert!(metrics.tiles_pending_remaining > 0);
        assert_eq!(metrics.blank_visible_tiles, 0);
        assert_eq!(
            metrics.paint_walk_nodes, 0,
            "offscreen prefetch repainted the visible scene"
        );
        let first = state.read_screen_rgba_for_test();
        state.chrome.scene_reveals.clear();
        rest(&mut state);
        assert!(state.read_screen_rgba_for_test() == first);
    }

    #[test]
    fn reveal_of_offscreen_component_content_reaches_its_visible_instance() {
        use crate::scene::{chrome_state::ChromeSceneReveal, shape::Kind};
        let mut state = fixture(false);
        let mut source = state.pool.get(1).unwrap().clone();
        source.x = 8192.;
        state.pool.upsert(source);
        let instance = Shape {
            id: 2,
            kind: Kind::Instance,
            instance_variant: Some(1),
            x: 100.,
            y: 20.,
            w: 80.,
            h: 60.,
            ..Default::default()
        };
        state.pool.upsert(instance);
        super::super::tiles::reindex_grid(&mut state);
        rest(&mut state);
        let background = state.sample_pixels(0, 0, 1, 1);
        let solid = state.sample_pixels(110, 30, 1, 1);
        assert_ne!(solid, background);
        state.chrome.scene_reveals = vec![ChromeSceneReveal {
            id: 1,
            clip: 1.,
            opacity: 0.4,
        }];
        fresh_frame(&mut state);
        let revealed = state.sample_pixels(110, 30, 1, 1);
        assert_ne!(revealed, background);
        assert_ne!(revealed, solid);
    }

    #[test]
    fn promoted_instances_preserve_an_open_variants_overflow_while_a_child_fades() {
        use crate::scene::{chrome_state::ChromeSceneReveal, shape::Kind};
        let mut state = fixture(false);
        let ink = state.pool.get(1).unwrap().clone();
        state.pool.upsert(Shape {
            id: 1,
            kind: Kind::Frame,
            x: 6000.,
            w: 90.,
            h: 90.,
            clip_content: false,
            ..Default::default()
        });
        state.pool.upsert(Shape {
            id: 2,
            parent: 1,
            x: 84.,
            y: 8.,
            w: 60.,
            h: 40.,
            ..ink
        });
        for (i, x) in [40., 404., 740.].into_iter().enumerate() {
            state.pool.upsert(Shape {
                id: 10 + i as u32,
                kind: Kind::Instance,
                instance_variant: Some(1),
                x,
                y: 16.,
                w: 90.,
                h: 90.,
                ..Default::default()
            });
        }
        super::super::tiles::reindex_grid(&mut state);
        rest(&mut state);
        assert!(state.snapshot_pool.variant_count() > 0);
        let solid = state.sample_pixels(126, 42, 1, 1);
        assert_ne!(solid, state.sample_pixels(22, 42, 1, 1));
        assert_eq!(
            state.sample_pixels(160, 42, 1, 1),
            solid,
            "snapshot lost the projecting child"
        );
        assert_eq!(
            state.sample_pixels(524, 42, 1, 1),
            solid,
            "the child crosses into a neighboring tile"
        );
        state.chrome.scene_reveals = vec![ChromeSceneReveal {
            id: 2,
            clip: 1.,
            opacity: 0.5,
        }];
        fresh_frame(&mut state);
        let faded = state.sample_pixels(126, 42, 1, 1);
        let background = state.sample_pixels(22, 42, 1, 1);
        assert_ne!(faded, solid);
        assert_ne!(faded, background);
        assert_eq!(state.sample_pixels(160, 42, 1, 1), faded);

        state.chrome.scene_reveals.clear();
        position_node(&mut state, 2, 720., 8.);
        rest(&mut state);
        assert_eq!(
            state.sample_pixels(160, 42, 1, 1),
            background,
            "source edit left old pixels"
        );
        assert_eq!(
            state.sample_pixels(780, 42, 1, 1),
            solid,
            "source edit must grow and invalidate every instance footprint"
        );
    }

    #[test]
    fn instance_override_moves_painted_content_across_tiles_in_shared_and_inline_instances() {
        use crate::delta::generated_layout_v2::INSTANCE_OVERRIDE_CORE_FLAG_X;
        use crate::scene::shape::{InstanceNodeOverride, InstanceOverrides, Kind};
        let mut state = fixture(false);
        let ink = state.pool.get(1).unwrap().clone();
        state.pool.upsert(Shape {
            id: 1,
            kind: Kind::Frame,
            x: 6000.,
            w: 90.,
            h: 90.,
            clip_content: false,
            ..Default::default()
        });
        state.pool.upsert(Shape {
            id: 2,
            parent: 1,
            x: 4.,
            y: 8.,
            w: 60.,
            h: 40.,
            ..ink
        });
        for (i, x) in [40., 404., 740., 1200.].into_iter().enumerate() {
            let dx = if i < 3 { 540. } else { -180. };
            state.pool.upsert(Shape {
                id: 10 + i as u32,
                kind: Kind::Instance,
                instance_variant: Some(1),
                x,
                y: 16.,
                w: 90.,
                h: 90.,
                instance_overrides: Some(InstanceOverrides {
                    hash: if i < 3 { 1 } else { 2 },
                    records: vec![InstanceNodeOverride {
                        source_id: 2,
                        core_mask: INSTANCE_OVERRIDE_CORE_FLAG_X,
                        x: dx,
                        ..Default::default()
                    }],
                }),
                ..Default::default()
            });
        }
        super::super::tiles::reindex_grid(&mut state);
        rest(&mut state);
        let solid = vec![245, 166, 35, 255];
        assert_eq!(
            state.sample_pixels(590, 42, 1, 1),
            solid,
            "promoted override lost the child outside its source box"
        );
        assert_eq!(
            state.sample_pixels(1030, 42, 1, 1),
            solid,
            "inline occurrence was culled before reaching its child"
        );
        assert!(state.snapshot_pool.variant_count() > 0);
    }

    #[test]
    fn camera_change_during_handoff_admits_newly_visible_content() {
        for (pan, zoom) in [(-512., 1.), (0., 0.5)] {
            let mut state = fixture(false);
            let mut reference = fixture(false);
            add_offscreen_rect(&mut state);
            add_offscreen_rect(&mut reference);
            state.set_modifier_group(&[1], 256., 0.);
            preview(&mut state);
            position(&mut state, 266.);
            state.clean_modifiers();
            fresh_frame(&mut state);
            assert!(state.scene_presentation.has_picture());
            assert!(!state.set_viewport(0., 0., 1., 2048., 1024., 1.));
            assert!(
                state.scene_presentation.has_picture(),
                "unchanged viewport keeps the capture"
            );
            state.set_viewport(pan, 0., zoom, 2048., 1024., 1.);
            fresh_frame(&mut state);
            position(&mut reference, 266.);
            reference.set_viewport(pan, 0., zoom, 2048., 1024., 1.);
            rest(&mut reference);
            assert!(
                state.read_screen_rgba_for_test() == reference.read_screen_rgba_for_test(),
                "newly revealed content must be present during the handoff"
            );
        }
    }

    #[test]
    fn reveal_drag_and_release_keep_scene_blending_and_backdrop_semantics() {
        use crate::scene::paint_data::{BlendMode, Effect, EffectKind};
        for backdrop in [false, true] {
            let mut state = fixture(false);
            let mut reference = fixture(false);
            for target in [&mut state, &mut reference] {
                let mut shape = target.pool.get(1).unwrap().clone();
                shape.blend_mode = BlendMode::Multiply;
                if backdrop {
                    shape.effects = vec![Effect {
                        program: None,
                        kind: EffectKind::BackgroundBlur,
                        visible: true,
                        blend_mode: BlendMode::Normal,
                        rgba: 0,
                        offset: (0., 0.),
                        radius: 8.,
                        spread: 0.,
                    }];
                    shape.opacity = 0.5;
                }
                target.pool.upsert(shape);
                target.set_background(0x808080, 0, 1);
                super::super::tiles::reindex_grid(target);
                rest(target);
            }
            // A reveal on another sibling must preserve the canonical backdrop
            // underneath the unchanged multiply/blur node.
            let mut sibling = state.pool.get(1).unwrap().clone();
            sibling.id = 2;
            sibling.x = 600.;
            state.pool.upsert(sibling);
            super::super::tiles::reindex_grid(&mut state);
            rest(&mut state);
            state.chrome.scene_reveals = vec![crate::scene::chrome_state::ChromeSceneReveal {
                id: 2,
                clip: 1.,
                opacity: 0.4,
            }];
            fresh_frame(&mut state);
            assert_eq!(
                state.sample_pixels(40, 40, 1, 1),
                reference.sample_pixels(40, 40, 1, 1),
                "an unrelated reveal must preserve canvas blending, backdrop={backdrop}"
            );
            if backdrop {
                let faded = state.sample_pixels(630, 40, 1, 1);
                state.scene_presentation.reject_gpu_scratch = true;
                fresh_frame(&mut state);
                let fallback = state.sample_pixels(630, 40, 1, 1);
                assert!(
                    fallback
                        .iter()
                        .zip(&faded)
                        .all(|(a, b)| a.abs_diff(*b) <= 1),
                    "the fallback must retain the active reveal: {fallback:?} vs {faded:?}"
                );
                state.scene_presentation.reject_gpu_scratch = false;
            }
            state.chrome.scene_reveals.clear();
            state.set_modifier_group(&[1], 256., 0.);
            preview(&mut state);
            assert_eq!(
                state.sample_pixels(290, 40, 1, 1),
                reference.sample_pixels(34, 40, 1, 1),
                "partial drag must preserve canvas blending, backdrop={backdrop}"
            );
            position(&mut state, 266.);
            state.clean_modifiers();
            fresh_frame(&mut state);
            position(&mut reference, 266.);
            rest(&mut reference);
            assert_eq!(state.sample_pixels(290, 40, 1, 1), reference.sample_pixels(290, 40, 1, 1), "release must composite onto transparency before the page background, backdrop={backdrop}");
        }
    }

    #[test]
    fn asset_replacement_and_removal_release_captured_image_commands() {
        use crate::scene::{paint_data::ImageRef, shape::Kind};
        let mut state = fixture(false);
        let mut reference = fixture(false);
        for target in [&mut state, &mut reference] {
            let mut shape = target.pool.get(1).unwrap().clone();
            shape.kind = Kind::Image;
            shape.image = Some(ImageRef {
                asset_id: 7,
                ..Default::default()
            });
            shape.fills.clear();
            target.pool.upsert(shape);
            target.register_asset_rgba(7, vec![224, 32, 32, 255], 1, 1);
            super::super::tiles::reindex_grid(target);
            rest(target);
        }
        state.set_modifier_group(&[1], 256., 0.);
        preview(&mut state);
        position(&mut state, 266.);
        position(&mut reference, 266.);
        state.clean_modifiers();
        fresh_frame(&mut state);
        assert!(state.scene_presentation.has_picture());
        for remove in [false, true] {
            for target in [&mut state, &mut reference] {
                if remove {
                    target.unregister_asset(7);
                } else {
                    target.register_asset_rgba(7, vec![32, 224, 32, 255], 1, 1);
                }
            }
            fresh_frame(&mut state);
            assert_ne!(
                state.sample_pixels(290, 40, 1, 1),
                vec![224, 32, 32, 255],
                "the replaced texture must never replay while its replacement uploads"
            );
            // Advance production resource preparation independently of the
            // deliberately starved tile clock. Upload readiness must also drop
            // any captured placeholder, before canonical tiles can catch up.
            super::super::assets::decode_referenced_assets(
                &mut state,
                &InstantClock::new(),
                0.,
                1000.,
            );
            fresh_frame(&mut state);
            rest(&mut reference);
            assert_eq!(
                state.sample_pixels(290, 40, 1, 1),
                reference.sample_pixels(290, 40, 1, 1),
                "handoff must use the current resource, remove={remove}"
            );
        }
    }
    #[test]
    fn release_backdrop_samples_ink_outside_the_viewport() {
        use crate::scene::paint_data::{BlendMode, Effect, EffectKind, Fill, Paint};
        let mut state = fixture(false);
        let mut reference = fixture(false);
        for target in [&mut state, &mut reference] {
            let red = Fill {
                visible: true,
                blend_mode: BlendMode::Normal,
                opacity: 1.,
                paint: Paint::Solid { rgba: 0xE02020FF },
            };
            target.pool.upsert(Shape {
                id: 2,
                x: -60.,
                y: 100.,
                w: 40.,
                h: 100.,
                fills: vec![red.clone()],
                ..Default::default()
            });
            target.pool.upsert(Shape {
                id: 3,
                x: 0.,
                y: 100.,
                w: 200.,
                h: 100.,
                fills: vec![Fill {
                    opacity: 0.2,
                    ..red
                }],
                effects: vec![Effect {
                    program: None,
                    kind: EffectKind::BackgroundBlur,
                    visible: true,
                    blend_mode: BlendMode::Normal,
                    rgba: 0,
                    offset: (0., 0.),
                    radius: 40.,
                    spread: 0.,
                }],
                ..Default::default()
            });
            super::super::tiles::reindex_grid(target);
            rest(target);
        }
        state.set_modifier_group(&[1], 256., 0.);
        preview(&mut state);
        position(&mut state, 266.);
        state.clean_modifiers();
        fresh_frame(&mut state);
        position(&mut reference, 266.);
        rest(&mut reference);
        assert_eq!(
            state.sample_pixels(5, 150, 1, 1),
            reference.sample_pixels(5, 150, 1, 1),
            "canonical bleed sources must contribute during handoff"
        );
        state.scene_presentation.invalidate();
        state.scene_presentation.reject_gpu_scratch = true;
        fresh_frame(&mut state);
        let actual = state.sample_pixels(5, 150, 1, 1);
        let expected = reference.sample_pixels(5, 150, 1, 1);
        assert!(actual.iter().zip(&expected).all(|(a,b)|a.abs_diff(*b)<=1), "GPU refusal must preserve sampling (CPU rounding tolerance): {actual:?} vs {expected:?}");
        // A rejected effect image must use the same sampling-correct fallback,
        // without recording the rejected commands on each continuation frame.
        state.scene_presentation.invalidate();
        state.scene_presentation.byte_limit = Some(0);
        fresh_frame(&mut state);
        assert!(!state.scene_presentation.has_picture());
        for _ in 0..2 {
            fresh_frame(&mut state);
            assert!(state.scene_presentation.capture_attempts <= 3);
            let actual = state.sample_pixels(5, 150, 1, 1);
            let expected = reference.sample_pixels(5, 150, 1, 1);
            assert!(actual
                .iter()
                .zip(&expected)
                .all(|(a, b)| a.abs_diff(*b) <= 1));
        }
    }
    #[test]
    fn large_blur_release_matches_canonical_sampling_cap() {
        use crate::scene::paint_data::{BlendMode, Effect, EffectKind};
        for kind in [EffectKind::Blur, EffectKind::BackgroundBlur] {
            let mut state = fixture(false);
            let mut reference = fixture(false);
            for target in [&mut state, &mut reference] {
                let mut shape = target.pool.get(1).unwrap().clone();
                shape.w = 400.;
                shape.h = 400.;
                shape.effects = vec![Effect {
                    program: None,
                    kind,
                    visible: true,
                    blend_mode: BlendMode::Normal,
                    rgba: 0,
                    offset: (0., 0.),
                    radius: 1000.,
                    spread: 0.,
                }];
                target.pool.upsert(shape);
                super::super::tiles::reindex_grid(target);
                rest(target);
            }
            state.set_modifier_group(&[1], 256., 0.);
            preview(&mut state);
            position(&mut state, 266.);
            state.clean_modifiers();
            fresh_frame(&mut state);
            position(&mut reference, 266.);
            rest(&mut reference);
            for (x, y) in [(300, 100), (500, 200), (800, 200)] {
                let actual = state.sample_pixels(x, y, 1, 1);
                let expected = reference.sample_pixels(x, y, 1, 1);
                assert!(
                    actual
                        .iter()
                        .zip(&expected)
                        .all(|(a, b)| a.abs_diff(*b) <= 1),
                    "large blur sampling cap differs at ({x},{y}): {actual:?} vs {expected:?}"
                );
            }
        }
    }
}
