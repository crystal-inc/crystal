//! Test-only helpers (image comparison, golden-update env). Exposed as a pub
//! module so both integration tests (render_core::testing::…) and in-crate
//! unit tests (crate::testing::…) can use it.
use skia_safe::{Data, Image};

/// Whether the test run asked to (re)generate golden baselines. Only a truthy
/// value counts — `UPDATE_GOLDEN=0` / empty does NOT regenerate, so an
/// accidentally-exported-but-disabled variable can't silently rewrite goldens.
pub fn golden_update_requested() -> bool {
    matches!(std::env::var("UPDATE_GOLDEN").as_deref(), Ok(v) if !v.is_empty() && v != "0")
}

/// The deterministic reference frame shared by the `metal_window` example and
/// the `golden_metal` offscreen test (vertical gradient + 3 proportional rects;
/// no text — text is phase 5). ONE drawing routine so the interactive example
/// and the golden can't drift apart. GPU-independent: takes any Skia canvas.
#[allow(deprecated)] // gradient_shader::linear — the stable helper the upstream example uses
pub fn draw_reference_frame(canvas: &skia_safe::Canvas, w: f32, h: f32) {
    use skia_safe::{gradient_shader, Color, Color4f, Paint, Point, Rect, TileMode};

    canvas.clear(Color::WHITE);

    // Vertical gradient background.
    let mut bg = Paint::default();
    bg.set_anti_alias(true);
    bg.set_shader(gradient_shader::linear(
        (Point::new(0.0, 0.0), Point::new(0.0, h)),
        &[Color::from_rgb(40, 60, 120), Color::from_rgb(180, 60, 90)][..],
        None,
        TileMode::Clamp,
        None,
        None,
    ));
    canvas.draw_rect(Rect::from_xywh(0.0, 0.0, w, h), &bg);

    // Three solid rects laid out proportionally across the canvas.
    let colors = [
        Color4f::new(0.95, 0.85, 0.20, 1.0),
        Color4f::new(0.20, 0.80, 0.50, 1.0),
        Color4f::new(0.90, 0.30, 0.30, 1.0),
    ];
    let rect_w = w * 0.20;
    let rect_h = h * 0.30;
    let gap = w * 0.05;
    let total = rect_w * 3.0 + gap * 2.0;
    let start_x = (w - total) / 2.0;
    let y = (h - rect_h) / 2.0;
    for (i, c) in colors.iter().enumerate() {
        let x = start_x + (rect_w + gap) * i as f32;
        let mut paint = Paint::new(*c, None);
        paint.set_anti_alias(true);
        canvas.draw_rect(Rect::from_xywh(x, y, rect_w, rect_h), &paint);
    }
}

/// Assert two PNG byte buffers are visually close: decode both to RGBA8888 and
/// compare channel-by-channel, failing if more than `max_frac` of all RGBA
/// channels differ by more than `tol` (absolute, 0..=255). Channel granularity
/// (not whole-pixel) is the simpler budget for GPU rasterization that isn't
/// bit-exact across drivers; note it is mildly LOOSER per-pixel than a
/// whole-pixel count (each bad channel counts against a 4× denominator).
pub fn assert_image_close(actual_png: &[u8], expected_png: &[u8], tol: u8, max_frac: f64) {
    let dec = |b: &[u8]| {
        let img = Image::from_encoded(Data::new_copy(b)).expect("decode png");
        let w = img.width();
        let h = img.height();
        let info = skia_safe::ImageInfo::new(
            (w, h),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let row_bytes = (w * 4) as usize;
        let mut buf = vec![0u8; row_bytes * h as usize];
        assert!(
            img.read_pixels(
                &info,
                &mut buf,
                row_bytes,
                (0, 0),
                skia_safe::image::CachingHint::Allow
            ),
            "read_pixels"
        );
        (w, h, buf)
    };
    let (aw, ah, a) = dec(actual_png);
    let (ew, eh, e) = dec(expected_png);
    assert_eq!((aw, ah), (ew, eh), "image dimensions differ");
    let mut diff = 0usize;
    for (x, y) in a.iter().zip(e.iter()) {
        if x.abs_diff(*y) > tol {
            diff += 1;
        }
    }
    let frac = diff as f64 / a.len() as f64;
    assert!(
        frac <= max_frac,
        "images differ: {:.4} of channels exceed tol {} (max {:.4})",
        frac,
        tol,
        max_frac
    );
}
