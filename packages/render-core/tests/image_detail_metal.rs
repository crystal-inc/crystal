//! A photo larger than the longest whole-image texture is as sharp as its
//! source wherever the zoom brings it past that texture: the part on screen is
//! prepared from the source at the resolution it is drawn
//! (`render::images::detail`), rather than the 2048 px texture enlarged.

#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::delta::generated_layout_v2::{IMAGE_FIT_FILL, KIND_IMAGE, SECTION_BIT_IMAGE};
use render_core::render::images::MAX_IMAGE_UPLOAD_PX;
use render_core::render::InstantClock;
use render_core::render::{RenderState, Viewport};
use render_core::testing::delta::{core_bytes, delta, image_section, upsert_record};

const SURFACE: i32 = 512;
/// Past the longest whole-image texture: at 1:1 only a detail draws it sharp.
const NATIVE: i32 = 2560;

/// A pattern with detail at the pixel: alternating 1 px stripes in both
/// directions, broken by a slow ramp so no two rows read the same.
fn fine_pattern() -> Vec<u8> {
    let mut rgba = vec![0u8; (NATIVE * NATIVE * 4) as usize];
    for y in 0..NATIVE {
        for x in 0..NATIVE {
            let stripe = if (x + y / 3) % 2 == 0 { 200u8 } else { 40 };
            let v = stripe.saturating_add(((x * 7 + y * 3) % 32) as u8);
            let i = ((y * NATIVE + x) * 4) as usize;
            rgba[i..i + 4].copy_from_slice(&[v, v, v, 255]);
        }
    }
    rgba
}

/// One full-size image node at the origin.
fn image_scene() -> Vec<u8> {
    let (w, h) = (NATIVE as f32, NATIVE as f32);
    let core = core_bytes(10, 0, KIND_IMAGE, 0.0, 0.0, w, h, SECTION_BIT_IMAGE);
    delta(
        true,
        &[upsert_record(&core, &image_section(1, IMAGE_FIT_FILL))],
    )
}

/// Mean absolute difference between neighbours over the top-left `n`² pixels:
/// the detail an image shows. Aliasing adds detail the source does not have.
fn detail(image: &[f32], stride: i32, n: i32) -> f32 {
    let mut sum = 0.0;
    for y in 0..n - 1 {
        for x in 0..n - 1 {
            let v = image[(y * stride + x) as usize];
            sum += (v - image[(y * stride + x + 1) as usize]).abs()
                + (v - image[((y + 1) * stride + x) as usize]).abs();
        }
    }
    sum / ((n - 1) * (n - 1)) as f32
}

#[test]
fn a_photo_past_its_texture_is_drawn_from_the_source_at_one_to_one() {
    let Some((ctx, screen)) = render_core::platform::metal::offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("image_detail: no system-default Metal device, skipping");
        return;
    };
    let rgba = fine_pattern();
    let source: Vec<f32> = rgba.chunks(4).map(|p| p[0] as f32).collect();
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::new(ctx, screen, viewport);
    render_core::testing::configure_test_background(&mut state);
    state.register_asset_rgba(1, rgba, NATIVE as u32, NATIVE as u32);
    state.apply_deltas(&image_scene());
    let clock = InstantClock::new();
    // At the origin, then panned to a part no earlier detail held.
    for (x, y) in [(0, 0), (1500, 1900)] {
        state.set_viewport(
            -x as f32,
            -y as f32,
            1.0,
            SURFACE as f32,
            SURFACE as f32,
            1.0,
        );
        for _ in 0..16 {
            state.render(16.0, &clock);
            render_core::testing::await_image_preparation(&mut state);
        }
        assert_eq!(
            state.asset_upload_px(1),
            (MAX_IMAGE_UPLOAD_PX as i32, MAX_IMAGE_UPLOAD_PX as i32),
            "the whole-image texture stays at its longest edge"
        );
        let canvas: Vec<f32> = state
            .read_screen_rgba_for_test()
            .chunks(4)
            .map(|p| p[0] as f32)
            .collect();
        let shown = &source[(y * NATIVE + x) as usize..];
        let n = SURFACE - 2;
        let ratio = detail(&canvas, SURFACE, n) / detail(shown, NATIVE, n);
        let mut error = 0.0;
        for row in 0..n {
            for col in 0..n {
                error += (canvas[(row * SURFACE + col) as usize]
                    - shown[(row * NATIVE + col) as usize])
                    .abs();
            }
        }
        error /= (n * n) as f32;
        assert!(
            ratio > 0.95 && error < 4.0,
            "at ({x}, {y}) the canvas shows {ratio:.2}× the source's detail, off by {error:.1} a pixel"
        );
    }

    // Zoomed out, the whole texture draws the image at its size and the
    // detail goes unused: it stays for a zoom back in until memory is needed.
    assert!(state.asset_has_detail(1));
    state.set_viewport(0.0, 0.0, 0.1, SURFACE as f32, SURFACE as f32, 1.0);
    for _ in 0..16 {
        state.render(16.0, &clock);
        render_core::testing::await_image_preparation(&mut state);
    }
    assert!(state.asset_has_detail(1), "kept through a zoom-out");
    state.shrink_oversized_images_for_test();
    assert!(!state.asset_has_detail(1), "dropped once memory is needed");
}

/// The web host's worker keeps the decoded source and the canvas only the
/// raster it uploads and the source's size: the photo is drawn as sharp as when
/// the canvas holds the source, at the whole texture and in a detail.
#[test]
fn a_photo_prepared_by_a_worker_holding_its_source_is_as_sharp() {
    let Some((ctx, screen)) = render_core::platform::metal::offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("image_detail: no system-default Metal device, skipping");
        return;
    };
    let rgba = fine_pattern();
    let source: Vec<f32> = rgba.chunks(4).map(|p| p[0] as f32).collect();
    let png = skia_safe::images::raster_from_data(
        &skia_safe::ImageInfo::new(
            (NATIVE, NATIVE),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        ),
        skia_safe::Data::new_copy(&rgba),
        NATIVE as usize * 4,
    )
    .and_then(|image| image.encode(None, skia_safe::EncodedImageFormat::PNG, 100))
    .expect("png")
    .as_bytes()
    .to_vec();
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    render_core::testing::hand_image_preparation_to_a_worker(true);
    let mut state = RenderState::new(ctx, screen, viewport);
    render_core::testing::configure_test_background(&mut state);
    state.register_asset(1, png);
    state.apply_deltas(&image_scene());
    let clock = InstantClock::new();
    let (x, y) = (1500, 1900);
    state.set_viewport(
        -x as f32,
        -y as f32,
        1.0,
        SURFACE as f32,
        SURFACE as f32,
        1.0,
    );
    let mut ran = 0;
    for _ in 0..24 {
        state.render(16.0, &clock);
        ran += render_core::testing::run_handed_over_image_preparation();
    }
    render_core::testing::hand_image_preparation_to_a_worker(false);
    assert!(
        ran >= 2,
        "the whole texture and the detail were handed over ({ran} jobs)"
    );
    assert!(
        !state.asset_cpu_source_retained(1),
        "the canvas holds no decoded source"
    );
    assert_eq!(state.asset_native_px(1), (NATIVE, NATIVE));
    assert!(state.asset_has_detail(1));
    let canvas: Vec<f32> = state
        .read_screen_rgba_for_test()
        .chunks(4)
        .map(|p| p[0] as f32)
        .collect();
    let shown = &source[(y * NATIVE + x) as usize..];
    let n = SURFACE - 2;
    let ratio = detail(&canvas, SURFACE, n) / detail(shown, NATIVE, n);
    assert!(
        ratio > 0.95,
        "the canvas shows {ratio:.2}× the source's detail"
    );
}

/// A pixelated image keeps hard pixel edges wherever it is enlarged, also when
/// its whole texture (never past `MAX_IMAGE_UPLOAD_PX`) or a detail made for a
/// smaller zoom holds only a little less than the source: a texture that
/// blended the source's pixels at all has no hard edges left to draw.
#[test]
fn a_pixelated_image_past_its_texture_keeps_hard_edges_at_every_zoom() {
    const PIXELATED: u8 = 8;
    // Just past the longest whole texture, and far past it. Below the zoom at
    // which the pixel grid is drawn over the image.
    for (native_w, zooms) in [(2208, [1.05, 1.5, 3.0]), (4000, [0.95, 1.05, 3.0])] {
        let Some((ctx, screen)) = render_core::platform::metal::offscreen_pair(SURFACE, SURFACE)
        else {
            eprintln!("image_detail: no system-default Metal device, skipping");
            return;
        };
        let native_h = 600;
        let rgba: Vec<u8> = (0..native_w * native_h)
            .flat_map(|i| {
                let v = if (i % native_w + i / native_w) % 2 == 0 {
                    255
                } else {
                    0
                };
                [v, v, v, 255]
            })
            .collect();
        let mut image = image_section(1, IMAGE_FIT_FILL);
        image[5] |= PIXELATED;
        let (w, h) = (native_w as f32, native_h as f32);
        let core = core_bytes(10, 0, KIND_IMAGE, 0.0, 0.0, w, h, SECTION_BIT_IMAGE);
        let mut state = RenderState::new(
            ctx,
            screen,
            Viewport {
                scale: 1.0,
                dpr: 1.0,
                surface_w: SURFACE as f32,
                surface_h: SURFACE as f32,
                ..Viewport::default()
            },
        );
        render_core::testing::configure_test_background(&mut state);
        state.register_asset_rgba(1, rgba, native_w as u32, native_h as u32);
        state.apply_deltas(&delta(true, &[upsert_record(&core, &image)]));
        let clock = InstantClock::new();
        for zoom in zooms {
            state.set_viewport(-400.0, 0.0, zoom, SURFACE as f32, SURFACE as f32, 1.0);
            for _ in 0..16 {
                state.render(16.0, &clock);
                render_core::testing::await_image_preparation(&mut state);
            }
            // Drawn smaller than its pixels it is averaged, as any image.
            if zoom < 1.0 {
                continue;
            }
            let blended = state
                .read_screen_rgba_for_test()
                .chunks(4)
                .filter(|p| p[0] != 0 && p[0] != 255)
                .count();
            assert_eq!(blended, 0, "{native_w} px wide at {zoom}x");
        }
    }
}
