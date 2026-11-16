use skia_safe::Picture;

/// One bounded in-flight scene image, owned by RenderState. It contains no chrome
/// or background. Recorded once from the final canonical scene, invalidated by
/// viewport/content/resource changes, and released when tiles catch up, another
/// gesture or document supersedes it, or the renderer drops. Recording commands
/// avoids a pixel copy for plain scenes. Effect sampling uses budgeted GPU
/// surfaces; their retained pixels also count against this owner's byte cap.
#[derive(Default)]
pub(super) struct ScenePresentation {
    picture: Option<Picture>,
    pending: bool,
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
        self.pending = true;
    }
    pub(super) fn invalidate(&mut self) {
        if self.pending {
            self.picture = None;
            self.prepared = false;
        }
    }
    pub(super) fn needs_capture(&self) -> bool {
        self.pending && !self.prepared
    }
    pub(super) fn is_pending(&self) -> bool {
        self.pending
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
            (picture.approximate_bytes_used().saturating_add(bytes) <= limit).then_some(picture)
        });
        self.prepared = true;
    }
    pub(super) fn resume(&mut self) {
        if self.pending {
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
    /// Retained command owners must release stale resources together.
    pub(super) fn invalidate_paint_commands(&mut self) {
        self.direct_paint_plan = None;
        self.scene_presentation.invalidate();
        self.scene_reveal_region.clear();
    }

    /// New paragraphs for these text nodes. Their place in the scene is the
    /// same, so the direct paint plan keeps its traversal and records only
    /// their bodies again; the recorded scene presentation drew the old
    /// glyphs and goes. Dropping the whole plan here rebuilt it on every frame
    /// of a budgeted text catch-up — each frame lays out some text — so a drag
    /// over a zoomed-out page re-derived the entire visible scene per frame.
    pub(super) fn invalidate_text_paint_commands(&mut self, ids: impl IntoIterator<Item = u32>) {
        if let Some(plan) = &self.direct_paint_plan {
            plan.invalidate_bodies(ids);
        }
        self.scene_presentation.invalidate();
        self.scene_reveal_region.clear();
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
        let mut bytes = DELTA_MAGIC_BYTES.to_vec();
        bytes.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
        bytes.extend_from_slice(&1u32.to_le_bytes());
        bytes.extend_from_slice(&0u16.to_le_bytes());
        bytes.extend_from_slice(&[OP_POSITION, 0, 0, 0]);
        bytes.extend_from_slice(&(POSITION_RECORD_SIZE as u32).to_le_bytes());
        bytes.extend_from_slice(&1u32.to_le_bytes());
        bytes.extend_from_slice(&x.to_le_bytes());
        bytes.extend_from_slice(&10f32.to_le_bytes());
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
        assert!(!state.scene_presentation.pending);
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
        assert!(!state.scene_presentation.pending);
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
        assert!(!state.scene_presentation.pending);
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
        assert!(!state.scene_presentation.pending);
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
    fn release_keeps_transparent_scene_blending_and_backdrop_semantics() {
        use crate::scene::paint_data::{BlendMode, Effect, EffectKind};
        for backdrop in [false, true] {
            let mut state = fixture(false);
            let mut reference = fixture(false);
            for target in [&mut state, &mut reference] {
                let mut shape = target.pool.get(1).unwrap().clone();
                shape.blend_mode = BlendMode::Multiply;
                if backdrop {
                    shape.effects = vec![Effect { program: None,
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
            state.set_modifier_group(&[1], 256., 0.);
            preview(&mut state);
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
                effects: vec![Effect { program: None,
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
                shape.effects = vec![Effect { program: None,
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
