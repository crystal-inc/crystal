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
use std::{collections::HashMap, path::PathBuf};
#[derive(serde::Deserialize)]
struct Case {
    name: String,
    clip: String,
    dpr: f32,
    zoom: f32,
    elapsed: f64,
    tints: Vec<u32>,
    screen: bool,
}
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Asset {
    asset_id: u32,
    src: String,
}
#[derive(serde::Deserialize)]
struct References {
    #[serde(rename = "sourceFingerprint")]
    source_fingerprint: String,
    images: Vec<Asset>,
    cases: Vec<Case>,
}
struct Images(HashMap<u32, Image>);
impl ImageProvider for Images {
    fn image(&self, id: u32) -> Option<(&Image, bool, (u32, u32))> {
        self.0
            .get(&id)
            .map(|i| (i, false, (i.width() as u32, i.height() as u32)))
    }
}
/// The source gate and approved-native gate use exactly the same pixel metric.
fn pixel_metrics(actual: &[u8], expected: &[u8]) -> (f64, f64, usize) {
    assert_eq!(actual.len(), expected.len());
    assert_eq!(actual.len() % 4, 0);
    let (mut error, mut different, mut painted) = (0usize, 0usize, 0usize);
    for (a, b) in actual.chunks_exact(4).zip(expected.chunks_exact(4)) {
        if a[..3] != [255, 255, 255] || b[..3] != [255, 255, 255] {
            painted += 1;
            let delta: usize = (0..3)
                .map(|i| (a[i] as i32 - b[i] as i32).unsigned_abs() as usize)
                .sum();
            error += delta;
            if delta > 24 {
                different += 1;
            }
        }
    }
    let mean = error as f64 / (painted.max(1) * 3) as f64;
    let ratio = different as f64 / painted.max(1) as f64;
    (mean, ratio, painted)
}

#[test]
fn source_and_accepted_loader_pixels_at_dpr_zoom_tint_and_affine_targets() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let fixtures = root.join("tests/fixtures/animations/source");
    let references: References =
        serde_json::from_slice(&std::fs::read(fixtures.join("cases.json")).unwrap()).unwrap();
    let catalog: serde_json::Value =
        serde_json::from_slice(
            &std::fs::read(root.join(
                "../client/product/src/features/agent/ui/canvas-animation-assets/manifest.json",
            ))
            .unwrap(),
        )
        .unwrap();
    assert_eq!(
        references.source_fingerprint,
        catalog["sourceFingerprint"].as_str().unwrap(),
        "Source references are stale; regenerate with exportSkiaReferences.ts"
    );
    let mut failures = Vec::new();
    let output = std::env::temp_dir().join("canvas-animation-metal");
    std::fs::create_dir_all(&output).unwrap();
    for case in references.cases {
        let clip = decode_animation_clip(
            &std::fs::read(fixtures.join(format!("{}.bin", case.clip))).unwrap(),
        )
        .unwrap();
        let defs = HashMap::from([(1, clip)]);
        let size = (256. * case.dpr) as i32;
        let (mut ctx, mut surface) = render_core::platform::metal::offscreen_pair(size, size)
            .expect("actual Metal device required");
        let mut images = Images(HashMap::new());
        for asset in &references.images {
            let bytes = std::fs::read(
                root.join("../client/product/src/features/agent/ui/canvas-animation-assets")
                    .join(&asset.src),
            )
            .unwrap();
            let image = Image::from_encoded(Data::new_copy(&bytes))
                .unwrap()
                .new_texture_image(&mut ctx, skia_safe::gpu::Mipmapped::No)
                .unwrap();
            images.0.insert(asset.asset_id, image);
        }
        surface.canvas().clear(Color::WHITE);
        let mut p = AnimationPlayer::default();
        p.replace(
            &[AnimationInstance {
                id: 1,
                generation: 1,
                clip_id: 1,
                elapsed_ms: case.elapsed,
                placement: if case.screen {
                    Placement::Screen {
                        anchor: [50., 40.],
                        offset: [0., 0.],
                        size: [8., 8.],
                        rotation: 0.,
                    }
                } else {
                    Placement::World([50., 40., 200., 70., 170., 200., 20., 170.])
                },
                tints: case.tints,
                reduced_motion: false,
                labels: false,
            }],
            0.,
        );
        p.paint(
            surface.canvas(),
            &Viewport {
                dpr: case.dpr,
                scale: case.zoom,
                surface_w: size as f32,
                surface_h: size as f32,
                ..Default::default()
            },
            &images,
            &defs,
            0.,
            true,
        );
        ctx.flush_and_submit();
        let info = ImageInfo::new((size, size), ColorType::RGBA8888, AlphaType::Unpremul, None);
        let actual_image = surface.image_snapshot();
        if let Some(png) = actual_image.encode(&mut ctx, skia_safe::EncodedImageFormat::PNG, None) {
            std::fs::write(output.join(format!("{}.png", case.name)), png.as_bytes()).unwrap();
        }
        let mut actual = vec![0u8; size as usize * size as usize * 4];
        assert!(actual_image.read_pixels_with_context(
            Some(&mut ctx),
            &info,
            &mut actual,
            size as usize * 4,
            (0, 0),
            CachingHint::Disallow
        ));
        let reference = Image::from_encoded(Data::new_copy(
            &std::fs::read(fixtures.join(format!("{}.png", case.name))).unwrap(),
        ))
        .unwrap();
        let mut expected = vec![0u8; actual.len()];
        assert!(reference.read_pixels(
            &info,
            &mut expected,
            size as usize * 4,
            (0, 0),
            CachingHint::Disallow
        ));
        let (mean, ratio, painted) = pixel_metrics(&actual, &expected);
        eprintln!(
            "source {} mean={mean} ratio={ratio} painted={painted}",
            case.name
        );
        // On 2026-10-21 the user explicitly accepted continuous rounded-rect
        // loader geometry over CSS device-pixel snapping (see fixture provenance).
        // Keep reporting source differences; compare its native pixels against the
        // separately frozen approved baseline, never regenerated by the source tool.
        if case.clip == "loader" {
            let baseline = Image::from_encoded(Data::new_copy(
                &std::fs::read(
                    root.join("tests/fixtures/animations/accepted-loader")
                        .join(format!("{}.png", case.name)),
                )
                .unwrap(),
            ))
            .unwrap();
            assert!(baseline.read_pixels(
                &info,
                &mut expected,
                size as usize * 4,
                (0, 0),
                CachingHint::Disallow
            ));
            let (mean, ratio, _) = pixel_metrics(&actual, &expected);
            eprintln!("accepted {} mean={mean} ratio={ratio}", case.name);
            if mean > 2. || ratio > 0.03 {
                failures.push((case.name, mean, ratio));
            }
        } else if mean > 2. || ratio > 0.03 {
            failures.push((case.name, mean, ratio));
        }
    }
    assert!(
        failures.is_empty(),
        "Source/Metal fidelity mismatch: {failures:?}"
    );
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
    let mut atlas = vec![0u8; 32 * 32 * 4];
    for y in 2..18 {
        for x in 2..18 {
            atlas[(y * 32 + x) * 4..(y * 32 + x) * 4 + 4].copy_from_slice(&[255, 255, 255, 255]);
        }
    }
    // A neighboring green cell must never bleed into the red tinted source rect.
    for y in 20..32 {
        for x in 20..32 {
            atlas[(y * 32 + x) * 4..(y * 32 + x) * 4 + 4].copy_from_slice(&[0, 255, 0, 255]);
        }
    }
    state.register_asset_rgba(7, atlas, 32, 32);
    assert_eq!(state.render(16., &Clock(1100.)), FrameType::Full);
    assert!(state.asset_texture_resident(7));
    assert!(state.needs_animation_frame(1100.));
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
fn rotated_screen_loader_keeps_css_offset_and_size_through_camera_zoom() {
    let bytes = include_bytes!("fixtures/animations/source/loader.bin");
    let definitions = HashMap::from([(1, decode_animation_clip(bytes).unwrap())]);
    let images = Images(HashMap::new());
    let output = std::env::temp_dir().join("canvas-animation-metal-screen");
    std::fs::create_dir_all(&output).unwrap();
    for dpr in [1f32, 1.25, 2., 3.] {
        for zoom in [0.6f32, 1.25, 2.] {
            let size = (256. * dpr) as i32;
            let (mut ctx, mut surface) = render_core::platform::metal::offscreen_pair(size, size)
                .expect("actual Metal device required");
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
                    tints: vec![0x2563ebff],
                    reduced_motion: false,
                    labels: false,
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
            ctx.flush_and_submit();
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
                "screen loader missing at DPR {dpr}, zoom {zoom}"
            );
            for (actual, expected) in bounds.into_iter().zip(expected) {
                assert!(
                    (actual - expected).abs() <= 1.25,
                    "screen geometry at DPR {dpr}, zoom {zoom}: {bounds:?}, expected {expected}"
                );
            }
            let png = actual
                .encode(&mut ctx, skia_safe::EncodedImageFormat::PNG, None)
                .unwrap();
            std::fs::write(
                output.join(format!("rotated-loader-{dpr}-{zoom}.png")),
                png.as_bytes(),
            )
            .unwrap();
            eprintln!("screen loader dpr={dpr} zoom={zoom} bounds={bounds:?} painted={painted}");
        }
    }
}

/// Read the composed frame after each camera update, not just the standalone
/// animation painter. Equal world x coordinates must stay aligned with tiles.
#[test]
fn texture_animation_tracks_scene_during_fractional_pan_and_zoom() {
    use render_core::{delta::generated_layout_v2::*, render::RenderState};
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let references: References = serde_json::from_slice(
        &std::fs::read(root.join("tests/fixtures/animations/source/cases.json")).unwrap(),
    )
    .unwrap();
    let read_image = &references
        .images
        .iter()
        .find(|image| image.asset_id == 1)
        .unwrap()
        .src;
    let mut worst = 0f32;
    for real_read in [false, true] {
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
            let clip: &[u8] = if real_read {
                include_bytes!("fixtures/animations/source/read.bin")
            } else {
                include_bytes!("fixtures/animations/clip.bin")
            };
            state.register_animation_clip(1, clip).unwrap();
            if real_read {
                state.register_asset(
                    1,
                    std::fs::read(
                        root.join(
                            "../client/product/src/features/agent/ui/canvas-animation-assets",
                        )
                        .join(read_image),
                    )
                    .unwrap(),
                );
            } else {
                let mut atlas = vec![0u8; 32 * 32 * 4];
                for y in 2..18 {
                    for x in 2..18 {
                        atlas[(y * 32 + x) * 4..(y * 32 + x) * 4 + 4].copy_from_slice(&[255; 4]);
                    }
                }
                state.register_asset_rgba(7, atlas, 32, 32);
            }
            let mut overlay = chrome(if real_read { 300. } else { 0. }, 0);
            let y = if real_read { 50.5 } else { 90.5 };
            for (i, value) in [50.25f32, y, 74.25, y, 74.25, y + 24., 50.25, y + 24.]
                .into_iter()
                .enumerate()
            {
                let start = CHROME_HEADER_SIZE + ANIMATION_INSTANCE_OFFSET_PLACEMENT0 + i * 4;
                overlay[start..start + 4].copy_from_slice(&value.to_le_bytes());
            }
            assert!(state.set_chrome(&overlay));
            for n in 0..8 {
                state.render(16., &Clock(if real_read { 1000. } else { n as f64 * 16. }));
            }
            for frame in 0..96 {
                let phase = frame as f32 / 95.;
                let scale = 1. + 0.35 * (phase * std::f32::consts::TAU).sin();
                let pan = 21. * (phase * std::f32::consts::TAU * 2.).sin();
                let pan_y = 13. * (phase * std::f32::consts::TAU * 3.).sin() - 5.25;
                state.set_viewport(pan, pan_y, scale, size as f32, size as f32, dpr);
                state.render(
                    16.,
                    &Clock(if real_read {
                        1000.
                    } else {
                        1000. + frame as f64 * 16.
                    }),
                );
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
                    "missing marker read={real_read} dpr={dpr} frame={frame}: {bounds:?}"
                );
                let centers = bounds.map(|b| (b[0] + b[2]) as f32 * 0.5);
                let error = (centers[1] - centers[0]).abs();
                if !real_read {
                    let y = bounds.map(|b| (b[1] + b[3]) as f32 * 0.5);
                    let vertical = ((y[1] - y[0]) - 40. * scale * dpr).abs();
                    assert!(
                        vertical <= 1.,
                        "texture separates vertically dpr={dpr} frame={frame}: {vertical}px"
                    );
                }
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
                    "texture separates from scene read={real_read} dpr={dpr} frame={frame} scale={scale} pan={pan}: {error}px, {bounds:?}"
                );
            }
        }
    }
    eprintln!("composed texture/scene motion max horizontal separation={worst} physical px");
}
