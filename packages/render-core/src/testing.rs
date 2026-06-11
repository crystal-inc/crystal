//! Test-only helpers (image comparison). Exposed as a pub module so both
//! integration tests (render_core::testing::…) and in-crate unit tests
//! (crate::testing::…) can use it.
use skia_safe::{Data, Image};

/// Assert two PNG byte buffers are visually close: decode both to RGBA8888 and
/// compare channel-by-channel, failing if more than `max_frac` of all RGBA
/// channels differ by more than `tol` (absolute, 0..=255). Channel granularity
/// (not whole-pixel) is intentional — it's the stricter, simpler budget for
/// GPU rasterization that isn't bit-exact across drivers.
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
