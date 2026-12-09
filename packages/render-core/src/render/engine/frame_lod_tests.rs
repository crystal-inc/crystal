use super::*;
use crate::render::lod_flags_for;
use crate::scene::chrome_state::{ChromeLabel, ChromeLabelAlign};
use skia_safe::Color;

fn renderer(scale: f32, dpr: f32) -> RenderState {
    let (ctx, screen) = crate::platform::metal::offscreen_pair(256, 256)
        .expect("real Metal required for LOD regression");
    let mut state = RenderState::new(
        ctx,
        screen,
        Viewport {
            tx: 0.0,
            ty: 0.0,
            scale,
            dpr,
            surface_w: 256.0,
            surface_h: 256.0,
        },
    );
    crate::testing::configure_test_background(&mut state);
    for tile in [(0, 0), (100, 100)] {
        let mut surface = super::super::alloc_render_target(&mut state.ctx, 512, 512).unwrap();
        surface.canvas().clear(Color::WHITE);
        state.textures.insert_directly(tile, surface);
        state.bake_factors.insert(tile, scale * dpr);
    }
    state
}

fn compose(state: &mut RenderState) {
    let images = crate::render::engine::snapshot_variants::ResolvedSnapshots::new();
    let hashes = crate::render::engine::snapshot_variants::InstancePropsHashes::default();
    time_compose_passes(
        state,
        &images,
        &hashes,
        false,
        crate::render::engine::compose::VisibleRaster::Ready,
    );
}

#[test]
fn presentation_lod_changes_preserve_cached_tiles_and_keep_flags_current() {
    for dpr in [1.0, 2.0] {
        for (from, to) in [(0.13, 0.11), (0.11, 0.13), (0.219, 0.189), (0.189, 0.219)] {
            let mut state = renderer(from, dpr);
            let before = state.bake_factors.clone();
            state.viewport.scale = to;
            update_lod_flags(&mut state);
            assert_eq!(state.lod_flags, lod_flags_for(to));
            assert!(
                state.grid.take_dirty().is_empty() && state.rebake_tiles.is_empty(),
                "unrelated LOD dirtied tiles: {from}->{to}, DPR{dpr}"
            );
            assert_eq!(
                state.bake_factors, before,
                "unrelated LOD evicted offscreen tiles"
            );
            assert!(state.textures.contains((0, 0)) && state.textures.contains((100, 100)));
        }
    }
}

#[test]
fn content_lod_changes_still_repaint_visible_and_drop_offscreen_tiles() {
    for dpr in [1.0, 2.0] {
        for (from, to) in [(0.27, 0.23), (0.23, 0.27)] {
            let mut state = renderer(from, dpr);
            state.viewport.scale = to;
            update_lod_flags(&mut state);
            assert_eq!(state.lod_flags, lod_flags_for(to));
            // The visible tile re-bakes in place, at the factor it was baked at.
            assert!(state.rebake_tiles.contains_key(&(0, 0)));
            assert!(
                state.textures.contains((0, 0)),
                "keep visible pixels until refreshed"
            );
            assert!(!state.textures.contains((100, 100)));
            assert!(!state.bake_factors.contains_key(&(100, 100)));
        }
    }
}

#[test]
fn label_threshold_updates_composition_without_changing_scene_tiles() {
    for dpr in [1.0, 2.0] {
        let mut state = renderer(0.219, dpr);
        state.chrome.labels.push(ChromeLabel {
            anchor_x: 80.0,
            anchor_y: 160.0,
            tangent_x: 1.0,
            tangent_y: 0.0,
            normal_x: 0.0,
            normal_y: -1.0,
            gap_px: 2.0,
            font_size: 14.0,
            color: 0x9747FFFF,
            align: ChromeLabelAlign::Start,
            text: "Component label".into(),
            fit_based_visibility: false,
            pill: None,
        });
        let before = state.bake_factors.clone();
        compose(&mut state);
        let with_label = state.sample_pixels(0, 0, 256, 256);
        state.viewport.scale = 0.189;
        update_lod_flags(&mut state);
        compose(&mut state);
        let without_label = state.sample_pixels(0, 0, 256, 256);
        assert_ne!(
            with_label, without_label,
            "label must disappear below its threshold"
        );
        assert_eq!(state.bake_factors, before);
        assert!(state.grid.take_dirty().is_empty());
        state.viewport.scale = 0.219;
        update_lod_flags(&mut state);
        compose(&mut state);
        assert_eq!(state.sample_pixels(0, 0, 256, 256), with_label);
    }
}
