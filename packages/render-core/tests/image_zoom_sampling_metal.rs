//! A zoomed-out photo shows the detail the source has at that size: no less,
//! as vectors beside it keep theirs, and no more. Two regressions it holds:
//! Skia's default `sharpen_mipmapped_textures` read the larger mip level at
//! 55–95 %, so fine detail turned into moiré that crawled with the zoom; and a
//! texture kept larger than its footprint, or sampled bilinearly at a
//! fractional pixel offset, drew the photo visibly soft. Rendered through a
//! real `RenderState` on the canvas' own Metal context (`platform::metal`), so
//! its context options, upload sizing and sampling are the ones under test.

#![cfg(all(target_os = "macos", feature = "metal"))]

use std::time::Instant;

use skia_safe::{surfaces, Color, EncodedImageFormat, Paint, PaintStyle};

use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
    IMAGE_FIT_FILL, KIND_IMAGE, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND,
    OFFSET_OPACITY, OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OP_UPSERT,
    SECTION_BIT_IMAGE, UPSERT_CORE_SIZE,
};
use render_core::render::{Clock, RenderState, Viewport};

const SURFACE: i32 = 512;
const NATIVE: i32 = 1024;

struct InstantClock(Instant);
impl Clock for InstantClock {
    fn now_ms(&self) -> f64 {
        self.0.elapsed().as_secs_f64() * 1000.0
    }
}

/// Rings whose spacing tightens toward the edge: detail at every scale.
fn zone_plate() -> skia_safe::Image {
    let mut surface = surfaces::raster_n32_premul((NATIVE, NATIVE)).unwrap();
    let canvas = surface.canvas();
    canvas.clear(Color::WHITE);
    let mut paint = Paint::default();
    paint.set_anti_alias(true);
    paint.set_style(PaintStyle::Stroke);
    paint.set_color(Color::BLACK);
    let (mut radius, mut spacing) = (4.0f32, 14.0f32);
    while radius < 720.0 {
        paint.set_stroke_width((spacing * 0.45).max(1.0));
        canvas.draw_circle((512.0, 512.0), radius, &paint);
        radius += spacing;
        spacing = (spacing * 0.93).max(2.0);
    }
    surface.image_snapshot()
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

/// The red channel of `image`, row-major.
fn red(image: &skia_safe::Image) -> Vec<f32> {
    let (w, h) = (image.width(), image.height());
    let info = skia_safe::ImageInfo::new(
        (w, h),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let mut px = vec![0u8; (w * h * 4) as usize];
    assert!(image.read_pixels(
        &info,
        &mut px,
        w as usize * 4,
        (0, 0),
        skia_safe::image::CachingHint::Allow
    ));
    px.chunks(4).map(|p| p[0] as f32).collect()
}

/// The source at `size` px, each pixel the exact area average of what it covers.
fn area_average(source: &[f32], size: i32, zoom: f32) -> Vec<f32> {
    let k = 1.0 / zoom;
    let mut out = vec![0f32; (size * size) as usize];
    for y in 0..size {
        for x in 0..size {
            let (x0, x1, y0, y1) = (
                x as f32 * k,
                (x + 1) as f32 * k,
                y as f32 * k,
                (y + 1) as f32 * k,
            );
            let (mut sum, mut weight) = (0.0, 0.0);
            for sy in (y0 as i32)..(y1.ceil() as i32).min(NATIVE) {
                let wy = (y1.min(sy as f32 + 1.0) - y0.max(sy as f32)).max(0.0);
                for sx in (x0 as i32)..(x1.ceil() as i32).min(NATIVE) {
                    let wx = (x1.min(sx as f32 + 1.0) - x0.max(sx as f32)).max(0.0);
                    sum += source[(sy * NATIVE + sx) as usize] * wx * wy;
                    weight += wx * wy;
                }
            }
            out[(y * size + x) as usize] = sum / weight;
        }
    }
    out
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
fn a_zoomed_out_photo_shows_the_detail_the_source_has_at_that_size() {
    let Some((ctx, screen)) = render_core::platform::metal::offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("image_zoom_sampling: no system-default Metal device — skipping");
        return;
    };
    let photo = zone_plate();
    let source = red(&photo);
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::new(ctx, screen, viewport);
    render_core::testing::configure_test_background(&mut state);
    let png = photo.encode(None, EncodedImageFormat::PNG, None).unwrap();
    state.register_asset(1, png.as_bytes().to_vec());
    state.apply_deltas(&image_scene());
    let clock = InstantClock(Instant::now());

    // Zoom out from 100 % as a person does, each step settling. The floor is
    // lower where the zone plate's finest rings land between pixels.
    for (zoom, floor) in [
        (1.0f32, 0.0),
        (0.95, 0.9),
        (0.9, 0.9),
        (0.75, 0.95),
        (0.7, 0.9),
        (0.6, 0.6),
        (0.55, 0.6),
        (0.5, 0.95),
        (0.45, 0.9),
    ] {
        state.set_viewport(0.0, 0.0, zoom, SURFACE as f32, SURFACE as f32, 1.0);
        for _ in 0..12 {
            state.render(16.0, &clock);
            render_core::testing::await_image_preparation(&mut state);
        }
        if zoom == 1.0 {
            continue;
        }
        let size = (NATIVE as f32 * zoom).floor() as i32;
        let n = size.min(SURFACE) - 2;
        let canvas: Vec<f32> = state
            .read_screen_rgba_for_test()
            .chunks(4)
            .map(|p| p[0] as f32)
            .collect();
        let reference = area_average(&source, size, zoom);
        let ratio = detail(&canvas, SURFACE, n) / detail(&reference, size, n);
        assert!(
            (floor..=1.02).contains(&ratio),
            "at {:.0} % the canvas shows {ratio:.2}× the detail of the source at that size \
             (above 1 is aliasing, below {floor} is blur)",
            zoom * 100.0
        );
    }
}
