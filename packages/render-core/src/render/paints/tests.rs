//! Unit + golden tests for paint construction: solid opacity folding, the four
//! gradient kinds' parity math (linear / radial / angular / diamond), authored
//! transform rotate/shear, and the blend-mode dispatch table.

use super::*;
use crate::scene::paint_data::BlendMode;
use skia_safe::{surfaces, Rect, Surface};

const RED: u32 = 0xFF0000FF;
const BLUE: u32 = 0x0000FFFF;

fn stops(list: &[(f32, u32)]) -> Vec<GradientStop> {
    list.iter()
        .map(|&(position, rgba)| GradientStop { position, rgba })
        .collect()
}

/// Fill a w×h rect on a fresh raster surface with the given paint data:
/// the same paint-to-surface idiom as `render/paint.rs`'s tests.
fn paint_rect(paint_data: &PaintData, opacity: f32, w: i32, h: i32) -> Surface {
    let mut surface = surfaces::raster_n32_premul((w, h)).expect("raster surface");
    let paint = skia_paint(paint_data, opacity, w as f32, h as f32, false, true);
    surface
        .canvas()
        .draw_rect(Rect::from_wh(w as f32, h as f32), &paint);
    surface
}

/// Read one RGBA pixel (unpremultiplied) from the surface.
fn read_px(surface: &mut Surface, x: i32, y: i32) -> [u8; 4] {
    let image = surface.image_snapshot();
    let info = skia_safe::ImageInfo::new(
        (1, 1),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let mut px = [0u8; 4];
    assert!(image.read_pixels(
        &info,
        &mut px,
        4,
        (x, y),
        skia_safe::image::CachingHint::Allow
    ));
    px
}

/// Per-channel closeness: gradients are device-computed (pixel-center
/// sampling + premul round-trips), so goldens carry a small tolerance.
fn assert_px_close(got: [u8; 4], want: [u8; 4], tol: i16, ctx: &str) {
    for (i, (&g, &w)) in got.iter().zip(want.iter()).enumerate() {
        let d = (g as i16 - w as i16).abs();
        assert!(
            d <= tol,
            "{ctx}: channel {i} differs by {d} (got {got:?}, want {want:?})"
        );
    }
}

#[test]
fn solid_folds_packed_alpha_with_fill_opacity() {
    // Packed straight alpha 0x80 (128) × opacity 0.5 → final a ≈ 64,
    // color channels unchanged (straight alpha: color does not darken).
    let mut s = paint_rect(&PaintData::Solid { rgba: 0xFF000080 }, 0.5, 16, 16);
    assert_px_close(read_px(&mut s, 8, 8), [255, 0, 0, 64], 2, "a=128 × 0.5");

    // Opacity 1 keeps the packed alpha untouched.
    let mut s = paint_rect(&PaintData::Solid { rgba: 0x00FF0080 }, 1.0, 16, 16);
    assert_px_close(read_px(&mut s, 8, 8), [0, 255, 0, 128], 2, "a=128 × 1");
}

#[test]
fn linear_45deg_red_blue_endpoints_and_midpoint() {
    // helpers.ts:40-51 on a 200×200 box, angle 45°: cos = sin = 0.70711 →
    // start = (29.289, 29.289), end = (170.711, 170.711), axis length 200.
    // t(p) = ((p − start) · dir) / 200 with dir = (0.70711, 0.70711).
    let data = PaintData::Linear {
        stops: stops(&[(0.0, RED), (1.0, BLUE)]),
        angle: 45.0,
        transform: None,
    };
    let mut s = paint_rect(&data, 1.0, 200, 200);

    // (0,0) center (0.5, 0.5): t = −0.204 → clamps to the red end.
    assert_px_close(read_px(&mut s, 0, 0), [255, 0, 0, 255], 3, "t<0 corner");
    // (100,100) center (100.5, 100.5): t = 0.5035 → r = 126.6, b = 128.4.
    assert_px_close(read_px(&mut s, 100, 100), [127, 0, 128, 255], 3, "midpoint");
    // (199,199) center (199.5, 199.5): t = 1.204 → clamps to the blue end.
    assert_px_close(read_px(&mut s, 199, 199), [0, 0, 255, 255], 3, "t>1 corner");
}

#[test]
fn radial_elliptical_rx_ne_ry() {
    // 200×200, center (0.5, 0.5) → (100, 100) px, radius (0.5, 0.25) →
    // semi-axes (100, 50) px (helpers.ts:53-65: radius.x·w / radius.y·h).
    // Gradient-space distance: sqrt(dx² + (dy / 0.5)²) / 100.
    let data = PaintData::Radial {
        stops: stops(&[(0.0, RED), (1.0, BLUE)]),
        center: (0.5, 0.5),
        radius: (0.5, 0.25),
        transform: None,
    };
    let mut s = paint_rect(&data, 1.0, 200, 200);

    // (150,100): center (150.5, 100.5) → dist = sqrt(50.5² + 1²) = 50.51
    // → t = 0.5051 → r = 126.2, b = 128.8 (≈ halfway along x).
    assert_px_close(
        read_px(&mut s, 150, 100),
        [126, 0, 129, 255],
        3,
        "+50px along x",
    );
    // (100,125): center (100.5, 125.5) → dist = sqrt(0.5² + 51²) = 51.0
    // → t = 0.510 → ≈ halfway along y at only 25px (ry is half of rx).
    assert_px_close(
        read_px(&mut s, 100, 125),
        [125, 0, 130, 255],
        3,
        "+25px along y",
    );
    // (100,150): center (100.5, 150.5) → dist = 101 → t > 1 → blue end.
    // SAME 50px offset as the x probe above; ellipticity pinned: along x
    // it's the midpoint, along y it's already the end color.
    assert_px_close(
        read_px(&mut s, 100, 150),
        [0, 0, 255, 255],
        3,
        "+50px along y",
    );
}

#[test]
fn radial_non_square_bounds_uses_px_space_axis_ratio() {
    // 200×100 bounds, center (0.5, 0.5) → (100, 50) px, radius (0.5, 0.25)
    // → painted semi-axes (radius.x·w, radius.y·h) = (100, 25) px. The
    // y-axis scale must be (ry·h)/(rx·w) = 25/100 = 0.25: the naive
    // ry/rx = 0.5 would paint a 50 px y-semi-axis instead, putting every
    // y probe below at HALF its expected t. Only non-square bounds
    // discriminate the two (on squares h = w and the factors coincide).
    let data = PaintData::Radial {
        stops: stops(&[(0.0, RED), (1.0, BLUE)]),
        center: (0.5, 0.5),
        radius: (0.5, 0.25),
        transform: None,
    };
    let mut s = paint_rect(&data, 1.0, 200, 100);

    // ~+50px along y, probe (100, 95), pixel center (100.5, 95.5) → dy =
    // 45.5 (y = 100 would fall outside the 100px-tall surface): well past
    // the 25 px y-semi-axis, t = sqrt(0.5² + (45.5/0.25)²)/100 ≈ 1.82 →
    // clamped blue end. Naive ry/rx gives t ≈ 0.91 (r ≈ 23, b ≈ 232).
    assert_px_close(
        read_px(&mut s, 100, 95),
        [0, 0, 255, 255],
        3,
        "+45.5px along y",
    );
    // +12.5px along y: probe (100, 62), dy = 12.5, dx = 0.5 →
    // t = sqrt(0.5² + (12.5/0.25)²)/100 = 0.5000 → r = 127.5, b = 127.5.
    // Naive ry/rx gives t = 0.25 (r = 191, b = 64): the discriminator.
    assert_px_close(
        read_px(&mut s, 100, 62),
        [127, 0, 128, 255],
        3,
        "+12.5px along y",
    );
    // +50px along x, probe (150, 50), dx = 50.5, dy = 0.5 →
    // t = sqrt(50.5² + (0.5/0.25)²)/100 = 0.5054 → r = 126.1, b = 128.9:
    // the x semi-axis (rx·w = 100 px) is untouched by the y-axis scale.
    assert_px_close(
        read_px(&mut s, 150, 50),
        [126, 0, 129, 255],
        3,
        "+50px along x",
    );
}

#[test]
fn non_finite_radius_does_not_panic_and_paints_deterministically() {
    // NaN radius components take the SAME fallback as the zero guard
    // (radial → 0.001 normalized, diamond → 1 px via `guard_radius`): the
    // gradient degenerates to a near-point, so a probe away from center
    // sits past t = 1 → the clamped end color. No panic, no NaN matrix.
    let radial = PaintData::Radial {
        stops: stops(&[(0.0, RED), (1.0, BLUE)]),
        center: (0.5, 0.5),
        radius: (f32::NAN, f32::NAN),
        transform: None,
    };
    let mut s = paint_rect(&radial, 1.0, 16, 16);
    // rx → 0.001 → R = 0.016 px; (12,12) is ~6.4 px out → t ≫ 1 → blue.
    assert_px_close(
        read_px(&mut s, 12, 12),
        [0, 0, 255, 255],
        2,
        "radial NaN radius",
    );

    let diamond = PaintData::Diamond {
        stops: stops(&[(0.0, RED), (1.0, BLUE)]),
        center: (0.5, 0.5),
        radius: (f32::NAN, 0.5),
        transform: None,
    };
    let mut s = paint_rect(&diamond, 1.0, 16, 16);
    // rx·w = NaN → 1 px; (12,12): t = 4.5/1 + 4.5/8 = 5.06 → blue end.
    assert_px_close(
        read_px(&mut s, 12, 12),
        [0, 0, 255, 255],
        2,
        "diamond NaN rx",
    );
}

#[test]
fn angular_starts_at_12_oclock_clockwise() {
    // t = 0 at 12 o'clock with a clockwise sweep.
    // Skia's sweep starts at 3 o'clock (also clockwise in y-down) → the
    // −90° offset is the ONLY correction, no direction flip.
    let data = PaintData::Angular {
        stops: stops(&[(0.0, RED), (1.0, BLUE)]),
        center: (0.5, 0.5),
        angle: 0.0,
        transform: None,
    };
    let mut s = paint_rect(&data, 1.0, 200, 200);

    // 12 o'clock (100,20): center (100.5, 20.5) → atan2 ≈ −89.64° →
    // t ≈ 0.001 → the red start.
    assert_px_close(read_px(&mut s, 100, 20), [255, 0, 0, 255], 3, "12 o'clock");
    // 3 o'clock (180,100): atan2 ≈ 0.36° → t ≈ 0.251 → quarter sweep:
    // r = 255·0.749 = 191, b = 64. (A counter-clockwise sweep would give
    // t = 0.749 here; this pixel pins the direction.)
    assert_px_close(read_px(&mut s, 180, 100), [191, 0, 64, 255], 3, "3 o'clock");
    // 6 o'clock (100,180): t ≈ 0.499 → the straight-sRGB midpoint.
    assert_px_close(
        read_px(&mut s, 100, 180),
        [128, 0, 127, 255],
        3,
        "6 o'clock",
    );

    // The paint-data angle rotates the start: angle = 90° puts t = 0 at
    // 3 o'clock, and 6 o'clock becomes the quarter sweep.
    let rotated = PaintData::Angular {
        stops: stops(&[(0.0, RED), (1.0, BLUE)]),
        center: (0.5, 0.5),
        angle: 90.0,
        transform: None,
    };
    let mut s = paint_rect(&rotated, 1.0, 200, 200);
    assert_px_close(
        read_px(&mut s, 180, 100),
        [255, 0, 0, 255],
        3,
        "rotated start",
    );
    assert_px_close(
        read_px(&mut s, 100, 180),
        [191, 0, 64, 255],
        3,
        "rotated quarter",
    );
}

#[test]
fn diamond_runtime_effect_manhattan_ramp() {
    // t = |dx|/rx + |dy|/ry. For a 200×200 box,
    // center (100,100) px, rx = ry = 100 px.
    let data = PaintData::Diamond {
        stops: stops(&[(0.0, RED), (1.0, BLUE)]),
        center: (0.5, 0.5),
        radius: (0.5, 0.5),
        transform: None,
    };
    let mut s = paint_rect(&data, 1.0, 200, 200);

    // Center (100,100): pixel center (100.5, 100.5) → t = 0.01 → ≈ red.
    assert_px_close(read_px(&mut s, 100, 100), [252, 0, 3, 255], 3, "center");
    // (150,100): t = (50.5 + 0.5)/100 = 0.51.
    assert_px_close(
        read_px(&mut s, 150, 100),
        [125, 0, 130, 255],
        3,
        "axis probe",
    );
    // (125,125): t = (25.5 + 25.5)/100 = 0.51; the SAME value as the axis
    // probe: |x| + |y| isocontours are diagonal lines (a radial gradient
    // would give t = 0.36 here; this pixel pins the Manhattan metric).
    assert_px_close(
        read_px(&mut s, 125, 125),
        [125, 0, 130, 255],
        3,
        "diagonal probe",
    );
    // (150,150): t = 1.01 → clamps to the blue end.
    assert_px_close(read_px(&mut s, 150, 150), [0, 0, 255, 255], 2, "t>1");
}

#[test]
fn transparent_stop_interpolates_straight_not_premul_d11() {
    // D11 golden: red → FULLY TRANSPARENT blue (0x0000FF00). Straight
    // interpolation drags the blue COLOR in: midpoint ≈ rgb(127, 0, 127)
    // at a ≈ 127. Premultiplied interpolation would instead fade red out
    // (≈ rgb(255, 0, 0) at a ≈ 127, blue ≈ 0): the blue channel is the
    // discriminator.
    let data = PaintData::Linear {
        stops: stops(&[(0.0, RED), (1.0, 0x0000FF00)]),
        angle: 0.0, // left → right: start (0, 100), end (200, 100)
        transform: None,
    };
    let mut s = paint_rect(&data, 1.0, 200, 200);

    // Left edge: t ≈ 0.0025 → opaque red.
    assert_px_close(read_px(&mut s, 0, 100), [254, 0, 1, 254], 3, "left edge");
    // Midpoint (100,100): t = 0.5025 → straight lerp (126.9, 0, 128.1)
    // @ a = 126.9; ±4 covers the premul-store/unpremul-read round-trip.
    assert_px_close(read_px(&mut s, 100, 100), [127, 0, 128, 127], 4, "midpoint");
}

#[test]
fn gradient_fill_opacity_multiplies_shader_alpha() {
    // Opaque stops × fill opacity 0.5: the shader keeps full stop alphas,
    // the paint alpha halves the output everywhere.
    let data = PaintData::Linear {
        stops: stops(&[(0.0, RED), (1.0, BLUE)]),
        angle: 0.0,
        transform: None,
    };
    let mut s = paint_rect(&data, 0.5, 200, 200);

    // (2,100): t = 0.0125 → straight (251.8, 0, 3.2) @ a = 128.
    assert_px_close(read_px(&mut s, 2, 100), [252, 0, 3, 128], 3, "near red end");
    // (197,100): t = 0.9875 → straight (3.2, 0, 251.8) @ a = 128.
    assert_px_close(
        read_px(&mut s, 197, 100),
        [3, 0, 252, 128],
        3,
        "near blue end",
    );
}

#[test]
fn stop_positions_are_nan_guarded_clamped_and_sorted() {
    // helpers.ts:34-37 last-line defence: NaN → 0, overshoot 1.5 → 1; and
    // the (blue-first) input order must not matter (sorted by position).
    let data = PaintData::Linear {
        stops: stops(&[(1.5, BLUE), (f32::NAN, RED)]),
        angle: 0.0,
        transform: None,
    };
    let mut s = paint_rect(&data, 1.0, 200, 200);
    assert_px_close(
        read_px(&mut s, 1, 100),
        [253, 0, 2, 255],
        3,
        "red @ guarded 0",
    );
    assert_px_close(
        read_px(&mut s, 198, 100),
        [2, 0, 253, 255],
        3,
        "blue @ clamped 1",
    );
}

#[test]
fn empty_stop_list_paints_nothing() {
    let data = PaintData::Linear {
        stops: vec![],
        angle: 0.0,
        transform: None,
    };
    let mut s = paint_rect(&data, 1.0, 16, 16);
    assert_eq!(read_px(&mut s, 8, 8), [0, 0, 0, 0]);
}

/// On paper: the average of an even red to blue ramp is (127.5, 0, 127.5); a
/// ramp that is red for its first 80% averages (0.9, 0, 0.1).
#[test]
fn a_flattened_gradient_keeps_the_average_colour_of_its_ramp() {
    for (ramp, expected) in [
        (vec![(0.0, RED), (1.0, BLUE)], [128, 0, 128, 255]),
        (vec![(0.0, RED), (0.8, RED), (1.0, BLUE)], [230, 0, 26, 255]),
    ] {
        let data = PaintData::Linear {
            stops: stops(&ramp),
            angle: 0.0,
            transform: None,
        };
        let mut surface = surfaces::raster_n32_premul((8, 8)).expect("raster surface");
        let paint = skia_paint(&data, 1.0, 3.0, 3.0, true, true);
        surface.canvas().draw_rect(Rect::from_wh(8.0, 8.0), &paint);
        assert_px_close(read_px(&mut surface, 4, 4), expected, 2, "average");
    }
}

#[test]
fn flatten_gradients_paints_one_solid_with_opacity_folded() {
    // LOD solid-fills: flatten=true paints the average everywhere,
    // both ends of a red→blue ramp read purple, and the fill opacity still
    // folds into the alpha (0.5 → a = 128).
    let data = PaintData::Linear {
        stops: stops(&[(0.0, RED), (1.0, BLUE)]),
        angle: 0.0,
        transform: None,
    };
    let mut surface = surfaces::raster_n32_premul((200, 200)).expect("raster surface");
    let paint = skia_paint(&data, 0.5, 200.0, 200.0, true, true);
    surface
        .canvas()
        .draw_rect(Rect::from_wh(200.0, 200.0), &paint);
    assert_px_close(
        read_px(&mut surface, 2, 100),
        [128, 0, 128, 128],
        2,
        "left end",
    );
    assert_px_close(
        read_px(&mut surface, 197, 100),
        [128, 0, 128, 128],
        2,
        "right end",
    );
}

#[test]
fn linear_90deg_transform_rotates_left_right_to_top_bottom() {
    // A left→right red→blue base (angle 0) with a 90° rotation transform
    // (normalized→unit `t = ny`) renders red at the TOP, blue at the BOTTOM,
    // uniform across x: the axis is now vertical.
    let data = PaintData::Linear {
        stops: stops(&[(0.0, RED), (1.0, BLUE)]),
        angle: 0.0,
        transform: Some([0.0, 1.0, 0.0, -1.0, 0.0, 0.0]),
    };
    let mut s = paint_rect(&data, 1.0, 200, 200);
    // top → red (t ≈ 0.0125), bottom → blue (t ≈ 0.9875).
    assert_px_close(read_px(&mut s, 100, 2), [252, 0, 3, 255], 4, "top = red");
    assert_px_close(
        read_px(&mut s, 100, 197),
        [3, 0, 252, 255],
        4,
        "bottom = blue",
    );
    // No horizontal variation: left and right at the same y match (a base
    // left→right gradient would differ strongly here).
    let left = read_px(&mut s, 20, 100);
    let right = read_px(&mut s, 180, 100);
    assert_px_close(left, right, 3, "vertical axis → no horizontal variation");
}

#[test]
fn linear_45deg_transform_moves_axis_diagonal() {
    // Spec case: a 45° rotation transform on a left→right linear moves the
    // red/blue axis DIAGONALLY. `t = (nx + ny)/2` → red at top-left, blue at
    // bottom-right, and the anti-diagonal (top-right ≡ bottom-left) is the
    // midpoint, pinning the axis onto the MAIN diagonal.
    let data = PaintData::Linear {
        stops: stops(&[(0.0, RED), (1.0, BLUE)]),
        angle: 0.0,
        transform: Some([0.5, 0.5, 0.0, -0.5, 0.5, 0.0]),
    };
    let mut s = paint_rect(&data, 1.0, 200, 200);
    // top-left → red, bottom-right → blue.
    assert_px_close(read_px(&mut s, 2, 2), [252, 0, 3, 255], 4, "top-left = red");
    assert_px_close(
        read_px(&mut s, 197, 197),
        [3, 0, 252, 255],
        4,
        "bottom-right = blue",
    );
    // The anti-diagonal corners are BOTH the midpoint: the discriminator vs
    // a left→right base (which would give blue top-right, red bottom-left).
    let top_right = read_px(&mut s, 197, 2);
    let bottom_left = read_px(&mut s, 2, 197);
    assert_px_close(top_right, [127, 0, 128, 255], 4, "top-right = midpoint");
    assert_px_close(bottom_left, [127, 0, 128, 255], 4, "bottom-left = midpoint");
}

#[test]
fn linear_shear_transform_bends_isolines() {
    // Spec case: a shear transform bends the iso-lines. `t = nx + 0.5·ny`
    // slants the constant-t lines (the axis-aligned `angle` can't express
    // this: the documented shear gap). Two pixels on the SAME slanted
    // iso-line read the same color; moving straight down crosses iso-lines.
    let data = PaintData::Linear {
        stops: stops(&[(0.0, RED), (1.0, BLUE)]),
        angle: 0.0,
        transform: Some([1.0, 0.5, 0.0, 0.0, 1.0, 0.0]),
    };
    let mut s = paint_rect(&data, 1.0, 200, 200);
    // (100,20) and (50,120) lie on the SAME iso-line px.x + 0.5·px.y ≈ 110.75.
    let a = read_px(&mut s, 100, 20);
    let b = read_px(&mut s, 50, 120);
    assert_px_close(a, b, 4, "same sheared iso-line → same color");
    // Straight down from the first probe crosses iso-lines (slanted, not
    // vertical): the blue channel moves markedly; a perpendicular gradient
    // would hold it constant.
    let down = read_px(&mut s, 100, 120);
    let d_blue = (a[2] as i16 - down[2] as i16).abs();
    assert!(
        d_blue > 40,
        "straight-down crosses iso-lines (Δblue {d_blue})"
    );
}

#[test]
fn identity_transform_matches_axis_aligned_linear() {
    // Back-compat / faithfulness guard: the IDENTITY normalized→unit matrix
    // reproduces the angle-0 left→right ramp; the transform path, fed
    // identity, matches the legacy axis-aligned path pixel-for-pixel. (The
    // ABSENT-transform path is structurally unchanged code, so its byte
    // identity is additionally pinned by every existing gradient test + the
    // golden.)
    let base = PaintData::Linear {
        stops: stops(&[(0.0, RED), (1.0, BLUE)]),
        angle: 0.0,
        transform: None,
    };
    let ident = PaintData::Linear {
        stops: stops(&[(0.0, RED), (1.0, BLUE)]),
        angle: 0.0,
        transform: Some([1.0, 0.0, 0.0, 0.0, 1.0, 0.0]),
    };
    let mut sb = paint_rect(&base, 1.0, 200, 200);
    let mut si = paint_rect(&ident, 1.0, 200, 200);
    for &(x, y) in &[(2, 50), (100, 100), (197, 150), (50, 10)] {
        let want = read_px(&mut sb, x, y);
        let got = read_px(&mut si, x, y);
        assert_px_close(
            got,
            want,
            1,
            "identity transform diverged from axis-aligned",
        );
    }
}

#[test]
fn skia_blend_maps_all_seventeen_paintable_modes() {
    use skia_safe::BlendMode as Sk;
    let pairs = [
        (BlendMode::Normal, Sk::SrcOver),
        (BlendMode::Multiply, Sk::Multiply),
        (BlendMode::Screen, Sk::Screen),
        (BlendMode::Overlay, Sk::Overlay),
        (BlendMode::Darken, Sk::Darken),
        (BlendMode::Lighten, Sk::Lighten),
        (BlendMode::ColorDodge, Sk::ColorDodge),
        (BlendMode::ColorBurn, Sk::ColorBurn),
        (BlendMode::HardLight, Sk::HardLight),
        (BlendMode::SoftLight, Sk::SoftLight),
        (BlendMode::Difference, Sk::Difference),
        (BlendMode::Exclusion, Sk::Exclusion),
        (BlendMode::Hue, Sk::Hue),
        (BlendMode::Saturation, Sk::Saturation),
        (BlendMode::Color, Sk::Color),
        (BlendMode::Luminosity, Sk::Luminosity),
        (BlendMode::LinearDodge, Sk::Plus),
    ];
    for (ours, theirs) in pairs {
        assert_eq!(skia_blend(ours), theirs, "{ours:?}");
    }
}

/// `PassThrough` never appears on a fill/stroke (wire blend byte ≥ 1):
/// reaching `skia_blend` with it is a contract violation, debug-asserted.
#[cfg(debug_assertions)]
#[test]
#[should_panic(expected = "pass-through blend on a fill/stroke")]
fn skia_blend_debug_asserts_on_pass_through() {
    skia_blend(BlendMode::PassThrough);
}

/// `LinearBurn` has no native Skia mode: `apply_user_blend` routes it to
/// the custom blender, so `skia_blend(LinearBurn)` means a caller bypassed
/// that dispatch. Debug-asserted, same NON-native contract as PassThrough.
#[cfg(debug_assertions)]
#[test]
#[should_panic(expected = "linear-burn has no native Skia mode")]
fn skia_blend_debug_asserts_on_linear_burn() {
    skia_blend(BlendMode::LinearBurn);
}

/// `apply_user_blend` puts a BLENDER on a linear-burn paint (no blend mode),
/// and a native `SkBlendMode` on every other mode: the blender-OR-blend
/// invariant. Verified through raster behavior: linear-burn dispatched via
/// this helper reproduces the separable composite (mid-grey over mid-grey →
/// black), while a native mode leaves the blender unset.
#[test]
fn apply_user_blend_routes_linear_burn_to_the_custom_blender() {
    // Mid-grey src over mid-grey dst with linear-burn → pure black
    // (0.5 + 0.5 − 1 = 0 per channel), the signature check.
    let mut surface = surfaces::raster_n32_premul((8, 8)).expect("raster surface");
    let rect = Rect::from_wh(8.0, 8.0);
    let mut dst = Paint::default();
    dst.set_anti_alias(false);
    dst.set_color4f(Color4f::new(0.5, 0.5, 0.5, 1.0), None);
    surface.canvas().draw_rect(rect, &dst);

    let mut src = Paint::default();
    src.set_anti_alias(false);
    src.set_color4f(Color4f::new(0.5, 0.5, 0.5, 1.0), None);
    apply_user_blend(&mut src, BlendMode::LinearBurn);
    surface.canvas().draw_rect(rect, &src);

    assert_px_close(
        read_px(&mut surface, 4, 4),
        [0, 0, 0, 255],
        2,
        "linear-burn → black",
    );

    // A native mode (linear-dodge → Plus) over the same dst does NOT go
    // black: 0.5 + 0.5 clamps to white; the discriminator that the two
    // modes take different dispatch branches.
    let mut surface2 = surfaces::raster_n32_premul((8, 8)).expect("raster surface");
    surface2.canvas().draw_rect(rect, &dst);
    let mut add = Paint::default();
    add.set_anti_alias(false);
    add.set_color4f(Color4f::new(0.5, 0.5, 0.5, 1.0), None);
    apply_user_blend(&mut add, BlendMode::LinearDodge);
    surface2.canvas().draw_rect(rect, &add);
    assert_px_close(
        read_px(&mut surface2, 4, 4),
        [255, 255, 255, 255],
        2,
        "linear-dodge → white",
    );
}
