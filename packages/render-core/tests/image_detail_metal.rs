//! A photo larger than the longest whole-image texture is as sharp as its
//! source wherever the zoom brings it past that texture: the part on screen is
//! prepared from the source at the resolution it is drawn
//! (`render::images::detail`), rather than the 2048 px texture enlarged.

#![cfg(all(target_os = "macos", feature = "metal"))]

use std::time::Instant;

use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
    IMAGE_FIT_FILL, KIND_IMAGE, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND,
    OFFSET_OPACITY, OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OP_UPSERT,
    SECTION_BIT_IMAGE, UPSERT_CORE_SIZE,
};
use render_core::render::images::MAX_IMAGE_UPLOAD_PX;
use render_core::render::{Clock, RenderState, Viewport};

const SURFACE: i32 = 512;
/// Past the longest whole-image texture: at 1:1 only a detail draws it sharp.
const NATIVE: i32 = 2560;

struct InstantClock(Instant);
impl Clock for InstantClock {
    fn now_ms(&self) -> f64 {
        self.0.elapsed().as_secs_f64() * 1000.0
    }
}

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
    let mut buf = Vec::new();
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&1u32.to_le_bytes());
    buf.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    let mut core = vec![0u8; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&10u32.to_le_bytes());
    core[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&0u32.to_le_bytes());
    core[OFFSET_KIND] = KIND_IMAGE;
    core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
    core[OFFSET_BLENDMODE] = BLEND_NORMAL;
    core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&0f32.to_le_bytes());
    core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&0f32.to_le_bytes());
    core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&(NATIVE as f32).to_le_bytes());
    core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&(NATIVE as f32).to_le_bytes());
    core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
    core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2]
        .copy_from_slice(&SECTION_BIT_IMAGE.to_le_bytes());
    let mut section = 1u32.to_le_bytes().to_vec();
    section.push(IMAGE_FIT_FILL);
    section.extend_from_slice(&[0u8; 3]);
    buf.push(OP_UPSERT);
    buf.extend_from_slice(&[0u8; 3]);
    buf.extend_from_slice(&((UPSERT_CORE_SIZE + section.len()) as u32).to_le_bytes());
    buf.extend_from_slice(&core);
    buf.extend_from_slice(&section);
    buf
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
        eprintln!("image_detail: no system-default Metal device — skipping");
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
    let clock = InstantClock(Instant::now());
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
        eprintln!("image_detail: no system-default Metal device — skipping");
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
    let clock = InstantClock(Instant::now());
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
