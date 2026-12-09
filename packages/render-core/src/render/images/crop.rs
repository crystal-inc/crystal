// ── Crop (P3) ────────────────────────────────────────────────────────────────

use skia_safe::{Image, Rect};

/// The source-pixel sub-rect a `crop` fit samples, derived from the 2×3 affine
/// crop transform (`None` = identity = full image). The transform maps the box's
/// unit square into normalized (0..1) source space; the axis-aligned bounding
/// box of the four mapped corners, clamped to [0, 1] and scaled to pixels, is
/// the sampled rect. This is EXACT for an axis-aligned crop (the common case:
/// `b == c == 0`) and degrades to the bounding region for a rotated/skewed crop
/// (a documented v1 limitation — no rotated sub-image sampling yet).
pub(super) fn crop_src_rect(image: &Image, crop: Option<[f32; 6]>) -> Rect {
    let iw = image.width() as f32;
    let ih = image.height() as f32;
    let Some((min_x, min_y, max_x, max_y)) = crop_unit_rect(crop) else {
        return Rect::from_wh(iw, ih);
    };
    let mut l = min_x * iw;
    let mut t = min_y * ih;
    let mut r = max_x * iw;
    let mut btm = max_y * ih;
    // Guard against a degenerate (zero-area) crop — fall back to at least a
    // 1px-wide/high sampled rect so Skia has a valid source region.
    if r <= l {
        l = l.min((iw - 1.0).max(0.0));
        r = (l + 1.0).min(iw.max(1.0));
    }
    if btm <= t {
        t = t.min((ih - 1.0).max(0.0));
        btm = (t + 1.0).min(ih.max(1.0));
    }
    Rect::from_ltrb(l, t, r, btm)
}

/// The region a crop samples in NORMALIZED source space, `(left, top, right,
/// bottom)` within `0..=1`: the bounding box of the box's unit square mapped
/// through the crop transform, clamped to the source. `None` for a non-finite
/// transform, which samples the whole source.
pub(super) fn crop_unit_rect(crop: Option<[f32; 6]>) -> Option<(f32, f32, f32, f32)> {
    let transform = crop.unwrap_or([1.0, 0.0, 0.0, 0.0, 1.0, 0.0]);
    if !transform.iter().all(|v| v.is_finite()) {
        return None;
    }
    let [a, b, tx, c, d, ty] = transform;
    // Map the unit-square corners (0,0),(1,0),(0,1),(1,1) into source space.
    let corners = [
        (tx, ty),
        (a + tx, c + ty),
        (b + tx, d + ty),
        (a + b + tx, c + d + ty),
    ];
    let (mut min_x, mut min_y, mut max_x, mut max_y) = (
        f32::INFINITY,
        f32::INFINITY,
        f32::NEG_INFINITY,
        f32::NEG_INFINITY,
    );
    for (x, y) in corners {
        min_x = min_x.min(x);
        min_y = min_y.min(y);
        max_x = max_x.max(x);
        max_y = max_y.max(y);
    }
    let clamp01 = |v: f32| v.clamp(0.0, 1.0);
    Some((
        clamp01(min_x),
        clamp01(min_y),
        clamp01(max_x),
        clamp01(max_y),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use skia_safe::surfaces;

    fn image() -> Image {
        surfaces::raster_n32_premul((10, 8))
            .unwrap()
            .image_snapshot()
    }

    #[test]
    fn wholly_outside_and_non_finite_crops_fall_back_to_a_valid_rect() {
        for crop in [
            Some([1.0, 0.0, 2.0, 0.0, 1.0, 2.0]),
            Some([f32::NAN, 0.0, 0.0, 0.0, 1.0, 0.0]),
        ] {
            let rect = crop_src_rect(&image(), crop);
            assert!(rect.width() > 0.0 && rect.height() > 0.0);
            assert!(rect.is_finite());
        }
    }
}
