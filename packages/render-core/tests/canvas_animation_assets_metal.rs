#![cfg(all(target_os = "macos", feature = "metal"))]
use render_core::render::{
    animations::{
        decode::decode_animation_clip,
        player::{AnimationInstance, AnimationPlayer, Placement},
    },
    images::ImageProvider,
    Viewport,
};
use skia_safe::{image::CachingHint, AlphaType, Color, ColorType, Data, Image, ImageInfo};
use std::collections::HashMap;
struct Images(HashMap<u32, Image>);
impl ImageProvider for Images {
    fn image(&self, id: u32) -> Option<(&Image, bool, (u32, u32))> {
        self.0
            .get(&id)
            .map(|i| (i, false, (i.width() as u32, i.height() as u32)))
    }
}

fn mask_pixels() -> Vec<u8> {
    let mut pixels = vec![0u8; 32 * 32 * 4];
    for y in 2..18 {
        for x in 2..18 {
            pixels[(y * 32 + x) * 4..(y * 32 + x) * 4 + 4].copy_from_slice(&[255; 4]);
        }
    }
    pixels
}

struct Clock(f64);
impl render_core::render::Clock for Clock {
    fn now_ms(&self) -> f64 {
        self.0
    }
}
fn chrome(elapsed: f32, flags: u32) -> Vec<u8> {
    use render_core::delta::generated_layout_v2::*;
    let mut bytes = vec![0u8; CHROME_HEADER_SIZE + ANIMATION_INSTANCE_SIZE + 4];
    bytes[CHROME_HEADER_OFFSET_ANIMATIONCOUNT..CHROME_HEADER_OFFSET_ANIMATIONCOUNT + 2]
        .copy_from_slice(&1u16.to_le_bytes());
    bytes[CHROME_HEADER_OFFSET_ANIMATIONVERSION..CHROME_HEADER_OFFSET_ANIMATIONVERSION + 2]
        .copy_from_slice(&(ANIMATION_VERSION as u16).to_le_bytes());
    let r = &mut bytes[CHROME_HEADER_SIZE..];
    for (off, value) in [
        (ANIMATION_INSTANCE_OFFSET_ID, 1),
        (ANIMATION_INSTANCE_OFFSET_GENERATION, 1),
        (ANIMATION_INSTANCE_OFFSET_CLIP_ID, 1),
        (ANIMATION_INSTANCE_OFFSET_FLAGS, flags),
        (ANIMATION_INSTANCE_OFFSET_TINT_COUNT, 1),
    ] {
        r[off..off + 4].copy_from_slice(&value.to_le_bytes());
    }
    r[ANIMATION_INSTANCE_OFFSET_ELAPSED_MS..ANIMATION_INSTANCE_OFFSET_ELAPSED_MS + 4]
        .copy_from_slice(&elapsed.to_le_bytes());
    for (i, n) in [20f32, 20., 0., 0., 8., 8., 0., 0.].into_iter().enumerate() {
        let off = ANIMATION_INSTANCE_OFFSET_PLACEMENT0 + i * 4;
        r[off..off + 4].copy_from_slice(&n.to_le_bytes());
    }
    r[ANIMATION_INSTANCE_SIZE..].copy_from_slice(&0xff0000ffu32.to_le_bytes());
    bytes
}
#[test]
fn actual_resource_admission_late_arrival_and_composition_do_not_dirty_scene_tiles() {
    use render_core::render::{FrameType, RenderState};
    let (ctx, surface) =
        render_core::platform::metal::offscreen_pair(100, 100).expect("actual Metal required");
    let mut state = RenderState::new(
        ctx,
        surface,
        Viewport {
            surface_w: 100.,
            surface_h: 100.,
            ..Default::default()
        },
    );
    state.set_background(0xffffff, 0xffffff, 1);
    for _ in 0..3 {
        state.render(16., &Clock(0.));
    }
    state
        .register_animation_clip(1, include_bytes!("fixtures/animations/clip.bin"))
        .unwrap();
    state.set_chrome(&chrome(0., 1));
    assert_eq!(state.render(16., &Clock(1000.)), FrameType::Full);
    assert!(!state.needs_animation_frame(1000.)); // registered definition isn't image residency
    let mut atlas = mask_pixels();
    // A neighboring green cell must never bleed into the red tinted source rect.
    for y in 20..32 {
        for x in 20..32 {
            atlas[(y * 32 + x) * 4..(y * 32 + x) * 4 + 4].copy_from_slice(&[0, 255, 0, 255]);
        }
    }
    state.register_asset_rgba(7, atlas, 32, 32);
    assert_eq!(state.render(16., &Clock(1100.)), FrameType::Full);
    assert!(state.asset_texture_resident(7));
    // This mask has one transform sample and one atlas cell. Late admission
    // paints the texture once; the loop has no new pixels to present.
    assert!(!state.needs_animation_frame(1100.));
    assert_eq!(state.sample_pixels(24, 24, 1, 1), vec![255, 0, 0, 255]);
    assert_eq!(render_core::metrics::frame_metrics().tiles_rerastered, 0);
    state.set_chrome(&chrome(900., 1)); // same generation cannot reset phase
    state.render(16., &Clock(1200.));
    assert_eq!(render_core::metrics::frame_metrics().image_uploads, 0);
    assert_eq!(render_core::metrics::frame_metrics().tiles_rerastered, 0);
    state.set_viewport(10., 0., 2., 100., 100., 1.);
    for _ in 0..4 {
        state.render(16., &Clock(1300.));
    }
    assert_eq!(state.sample_pixels(64, 44, 1, 1), vec![255, 0, 0, 255]);
    assert_eq!(state.sample_pixels(24, 24, 1, 1), vec![255, 255, 255, 255]);
    state.set_chrome(&[]);
    state.render(16., &Clock(1400.));
    assert!(!state.needs_animation_frame(1400.));
}

/// A screen placement keeps both its offset and local dimensions in CSS pixels
/// while its world anchor follows zoom. Exercise nonzero rotation at fractional DPR.
#[test]
fn rotated_screen_animation_keeps_css_offset_and_size_through_camera_zoom() {
    let bytes = include_bytes!("fixtures/animations/clip.bin");
    let definitions = HashMap::from([(1, decode_animation_clip(bytes).unwrap())]);
    for dpr in [1f32, 1.25, 2., 3.] {
        for zoom in [0.6f32, 1.25, 2.] {
            let size = (256. * dpr) as i32;
            let (mut ctx, mut surface) = render_core::platform::metal::offscreen_pair(size, size)
                .expect("actual Metal device required");
            let info = ImageInfo::new((32, 32), ColorType::RGBA8888, AlphaType::Unpremul, None);
            let image =
                skia_safe::images::raster_from_data(&info, Data::new_copy(&mask_pixels()), 32 * 4)
                    .unwrap()
                    .new_texture_image(&mut ctx, skia_safe::gpu::Mipmapped::No)
                    .unwrap();
            let images = Images(HashMap::from([(7, image)]));
            surface.canvas().clear(Color::WHITE);
            let rotation = 0.37f32;
            let anchor = [50f32, 40.];
            let offset = [11.25f32, -17.5];
            let pan = [23.5f32, 31.25];
            let mut player = AnimationPlayer::default();
            player.replace(
                &[AnimationInstance {
                    id: 1,
                    generation: 1,
                    clip_id: 1,
                    elapsed_ms: 300.,
                    placement: Placement::Screen {
                        anchor,
                        offset,
                        size: [8., 8.],
                        rotation,
                    },
                    placement_transition: None,
                    tint_fade: None,
                    tints: vec![0x2563ebff],
                    reduced_motion: false,
                    labels: false,
                    follow_node: None,
                }],
                0.,
            );
            player.paint(
                surface.canvas(),
                &Viewport {
                    tx: pan[0],
                    ty: pan[1],
                    dpr,
                    scale: zoom,
                    surface_w: size as f32,
                    surface_h: size as f32,
                },
                &images,
                &definitions,
                0.,
                true,
            );
            ctx.flush_and_submit().expect("Skia flush");
            let info = ImageInfo::new((size, size), ColorType::RGBA8888, AlphaType::Unpremul, None);
            let actual = surface.image_snapshot();
            let mut pixels = vec![0u8; size as usize * size as usize * 4];
            assert!(actual.read_pixels_with_context(
                Some(&mut ctx),
                &info,
                &mut pixels,
                size as usize * 4,
                (0, 0),
                CachingHint::Disallow
            ));
            let mut bounds = [
                f32::INFINITY,
                f32::INFINITY,
                f32::NEG_INFINITY,
                f32::NEG_INFINITY,
            ];
            let mut painted = 0;
            for (index, pixel) in pixels.chunks_exact(4).enumerate() {
                if pixel[0] < 250 || pixel[1] < 250 || pixel[2] < 250 {
                    let x = (index % size as usize) as f32 / dpr;
                    let y = (index / size as usize) as f32 / dpr;
                    bounds[0] = bounds[0].min(x);
                    bounds[1] = bounds[1].min(y);
                    bounds[2] = bounds[2].max(x + 1. / dpr);
                    bounds[3] = bounds[3].max(y + 1. / dpr);
                    painted += 1;
                }
            }
            let origin = [
                (pan[0] + anchor[0]) * zoom + offset[0],
                (pan[1] + anchor[1]) * zoom + offset[1],
            ];
            let (sin, cos) = rotation.sin_cos();
            let expected = [
                origin[0] - 8. * sin,
                origin[1],
                origin[0] + 8. * cos,
                origin[1] + 8. * (sin + cos),
            ];
            assert!(
                painted > 12,
                "screen animation missing at DPR {dpr}, zoom {zoom}"
            );
            for (actual, expected) in bounds.into_iter().zip(expected) {
                assert!(
                    (actual - expected).abs() <= 1.25,
                    "screen geometry at DPR {dpr}, zoom {zoom}: {bounds:?}, expected {expected}"
                );
            }
            eprintln!("screen animation dpr={dpr} zoom={zoom} bounds={bounds:?} painted={painted}");
        }
    }
}

/// Read the composed frame after each camera update, not just the standalone
/// animation painter. Equal world x coordinates must stay aligned with tiles.
#[test]
fn texture_animation_tracks_scene_during_fractional_pan_and_zoom() {
    use render_core::{delta::generated_layout_v2::*, render::RenderState};
    let mut worst = 0f32;
    for dpr in [1f32, 1.25, 2., 3.] {
        let size = (256. * dpr) as i32;
        let (ctx, surface) = render_core::platform::metal::offscreen_pair(size, size)
            .expect("actual Metal required");
        let mut state = RenderState::new(
            ctx,
            surface,
            Viewport {
                dpr,
                surface_w: size as f32,
                surface_h: size as f32,
                ..Default::default()
            },
        );
        state.set_background(0xffffff, 0xffffff, 1);
        let (mut scene, _) = render_core::testing::tiny_scene_delta_v2();
        for (offset, value) in [
            (OFFSET_X, 50.25f32),
            (OFFSET_Y, 50.5),
            (OFFSET_W, 24.),
            (OFFSET_H, 24.),
        ] {
            let start = HEADER_SIZE + RECORD_TAG_V2_SIZE + offset;
            scene[start..start + 4].copy_from_slice(&value.to_le_bytes());
        }
        assert_eq!(state.apply_deltas(&scene), 0);
        state
            .register_animation_clip(1, include_bytes!("fixtures/animations/clip.bin"))
            .unwrap();
        state.register_asset_rgba(7, mask_pixels(), 32, 32);
        let mut overlay = chrome(0., 0);
        let y = 90.5;
        for (i, value) in [50.25f32, y, 74.25, y, 74.25, y + 24., 50.25, y + 24.]
            .into_iter()
            .enumerate()
        {
            let start = CHROME_HEADER_SIZE + ANIMATION_INSTANCE_OFFSET_PLACEMENT0 + i * 4;
            overlay[start..start + 4].copy_from_slice(&value.to_le_bytes());
        }
        assert!(state.set_chrome(&overlay));
        for n in 0..8 {
            state.render(16., &Clock(n as f64 * 16.));
        }
        for frame in 0..96 {
            let phase = frame as f32 / 95.;
            let scale = 1. + 0.35 * (phase * std::f32::consts::TAU).sin();
            let pan = 21. * (phase * std::f32::consts::TAU * 2.).sin();
            let pan_y = 13. * (phase * std::f32::consts::TAU * 3.).sin() - 5.25;
            state.set_viewport(pan, pan_y, scale, size as f32, size as f32, dpr);
            state.render(16., &Clock(1000. + frame as f64 * 16.));
            let pixels = state.sample_pixels(0, 0, size, size);
            let mut bounds = [[i32::MAX, i32::MAX, i32::MIN, i32::MIN]; 2];
            for (index, p) in pixels.chunks_exact(4).enumerate() {
                let kind = if p[0] > 180 && p[1] > 110 && p[1] < 210 && p[2] < 100 {
                    Some(0)
                } else if p[0] > 180 && p[1] < 100 && p[2] < 100 {
                    Some(1)
                } else {
                    None
                };
                if let Some(kind) = kind {
                    let x = index as i32 % size;
                    bounds[kind][0] = bounds[kind][0].min(x);
                    bounds[kind][2] = bounds[kind][2].max(x);
                    let y = index as i32 / size;
                    bounds[kind][1] = bounds[kind][1].min(y);
                    bounds[kind][3] = bounds[kind][3].max(y);
                }
            }
            assert!(
                bounds.iter().all(|b| b[0] <= b[2] && b[1] <= b[3]),
                "missing marker dpr={dpr} frame={frame}: {bounds:?}"
            );
            let centers = bounds.map(|b| (b[0] + b[2]) as f32 * 0.5);
            let error = (centers[1] - centers[0]).abs();
            let y = bounds.map(|b| (b[1] + b[3]) as f32 * 0.5);
            let vertical = ((y[1] - y[0]) - 40. * scale * dpr).abs();
            assert!(
                vertical <= 1.,
                "texture separates vertically dpr={dpr} frame={frame}: {vertical}px"
            );
            assert_eq!(
                render_core::metrics::frame_metrics().image_uploads,
                0,
                "camera motion must reuse the admitted texture"
            );
            assert_eq!(
                render_core::metrics::frame_metrics().image_decodes,
                0,
                "camera motion must not decode the texture again"
            );
            worst = worst.max(error);
            assert!(
                    error <= 1.,
                    "texture separates from scene dpr={dpr} frame={frame} scale={scale} pan={pan}: {error}px, {bounds:?}"
                );
        }
    }
    eprintln!("composed texture/scene motion max horizontal separation={worst} physical px");
}
