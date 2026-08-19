//! Unit + golden tests for the `geometry` silhouette builders. White-box: poke
//! the box / squircle / path builders + the silhouette dispatch directly + read
//! pixels. (The two cache-memo tests reach the private thread-local
//! `SILHOUETTE_CACHE` / `SilhouetteCache.map`, so they live in `cache.rs`.)

use super::*;
use crate::scene::modifiers::{EffectiveLocal, Modifiers, MAX_MODIFIER_BOX_SPAN};
use crate::scene::paint_data::{
    ArrowheadKind, FillRule, PathData, PathVertex, PointsData, SubPath, VertexType,
};
use crate::scene::shape::{Kind, RadialShapeData, Shape};
use skia_safe::{surfaces, Color, Paint, Path, PathFillType, Point, Rect};

// ── helpers ──────────────────────────────────────────────────────────

/// All on-curve + control points of a path, in verb order. Segment recs
/// repeat their start point — harmless for proximity assertions.
fn path_points(path: &Path) -> Vec<Point> {
    let mut pts = Vec::new();
    for rec in path.iter() {
        pts.extend_from_slice(rec.points());
    }
    pts
}

/// The verb sequence of a path.
fn path_verbs(path: &Path) -> Vec<skia_safe::PathVerb> {
    path.iter().map(|rec| rec.verb()).collect()
}

/// Assert the path carries a point within `tol` of `(x, y)`.
fn assert_has_point(path: &Path, x: f32, y: f32, tol: f32) {
    let pts = path_points(path);
    assert!(
        pts.iter()
            .any(|p| (p.x - x).abs() <= tol && (p.y - y).abs() <= tol),
        "no point within {tol} of ({x}, {y}); points: {pts:?}"
    );
}

/// Rasterize `path` filled white into a `w`×`h` RGBA buffer (unpremul).
fn rasterize(path: &Path, w: i32, h: i32) -> Vec<u8> {
    let mut surface = surfaces::raster_n32_premul((w, h)).expect("raster surface");
    surface.canvas().clear(Color::TRANSPARENT);
    let mut paint = Paint::default();
    paint.set_anti_alias(true);
    paint.set_color(Color::WHITE);
    surface.canvas().draw_path(path, &paint);
    let image = surface.image_snapshot();
    let info = skia_safe::ImageInfo::new(
        (w, h),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let mut buf = vec![0u8; (w * h * 4) as usize];
    assert!(image.read_pixels(
        &info,
        &mut buf,
        (w * 4) as usize,
        (0, 0),
        skia_safe::image::CachingHint::Allow,
    ));
    buf
}

fn straight(x: f32, y: f32) -> PathVertex {
    PathVertex {
        x,
        y,
        handle_in: None,
        handle_out: None,
        vertex_type: VertexType::Straight,
    }
}

// ── (a) rect / rrect ─────────────────────────────────────────────────

#[test]
fn zero_radii_builds_a_plain_rect() {
    let path = rounded_rect_path(200.0, 100.0, [0.0; 4], 0.0);
    let (rect, ..) = path.is_rect().expect("plain rect");
    assert_eq!(rect, Rect::from_wh(200.0, 100.0));
}

#[test]
fn rect_with_radii_is_an_rrect() {
    let path = rounded_rect_path(200.0, 100.0, [10.0; 4], 0.0);
    let rrect = path.is_rrect().expect("rrect-backed path");
    assert_eq!(rrect.bounds(), &Rect::from_wh(200.0, 100.0));
    assert_eq!(rrect.radii(skia_safe::rrect::Corner::UpperLeft).x, 10.0);
    assert_eq!(rrect.radii(skia_safe::rrect::Corner::LowerRight).y, 10.0);
}

#[test]
fn rrect_honors_per_corner_radii() {
    let path = rounded_rect_path(200.0, 100.0, [10.0, 20.0, 30.0, 40.0], 0.0);
    let rrect = path.is_rrect().expect("rrect-backed path");
    assert_eq!(rrect.radii(skia_safe::rrect::Corner::UpperLeft).x, 10.0);
    assert_eq!(rrect.radii(skia_safe::rrect::Corner::UpperRight).x, 20.0);
    assert_eq!(rrect.radii(skia_safe::rrect::Corner::LowerRight).x, 30.0);
    assert_eq!(rrect.radii(skia_safe::rrect::Corner::LowerLeft).x, 40.0);
}

// ── (b) the corner budget ──────────────────────────────────────

#[test]
fn radii_budget_reduces_two_greedy_neighbours_to_their_shares_of_the_edge() {
    // Tall rect: the 100-wide TOP edge binds both its corners even though the
    // 300-tall side edges would allow 150. Equal demands split it evenly, so
    // 50/50 — the two arcs meet exactly and neither runs past the edge.
    assert_eq!(
        budgeted_corner_radii(100.0, 300.0, [60.0, 60.0, 60.0, 60.0]),
        [50.0; 4]
    );
    // Unequal demands split it in PROPORTION rather than each being cut to
    // half: 30 and 90 over a 100-long edge become 25 and 75.
    assert_eq!(
        budgeted_corner_radii(100.0, 200.0, [30.0, 90.0, 90.0, 30.0]),
        [25.0, 75.0, 75.0, 25.0]
    );
    // Radii that fit pass through untouched.
    assert_eq!(
        budgeted_corner_radii(200.0, 100.0, [10.0, 20.0, 30.0, 40.0]),
        [10.0, 20.0, 30.0, 40.0]
    );
    // Negative radii floor to 0.
    assert_eq!(budgeted_corner_radii(100.0, 100.0, [-5.0, 0.0, 10.0, 0.0])[0], 0.0);
}

#[test]
fn corner_radii_are_radii_at_any_interior_angle_not_only_at_a_right_one() {
    // The box path only ever asks about right angles, where a corner's setback
    // along an edge IS its radius and the distinction is invisible. Its twin in
    // `@repo/engine` is asserted off a right angle, so this asserts the same
    // thing on the same shape: an equilateral triangle whose corners each reach
    // 20 along their edges has a corner RADIUS of 20 * tan(30 deg) = 11.547,
    // not 20. Nothing pins this through the corpus, because the corpus is
    // rectangles.
    let side = 40.0f64;
    let triangle = [
        (0.0, 0.0),
        (side, 0.0),
        (side / 2.0, side * 3.0f64.sqrt() / 2.0),
    ];
    let radii = super::corner_kernel::contour_corner_radii(&triangle, &[1e6; 3]);
    let expected = (side / 2.0) * (std::f64::consts::PI / 6.0).tan();
    for radius in radii {
        assert!(
            (radius - expected).abs() < 1e-9,
            "got {radius}, want {expected}"
        );
    }
}

#[test]
fn radii_budget_lets_a_lone_radius_take_an_edge_its_neighbour_does_not_want() {
    // [100, 0, 0, 0] on 100×300 overflows no edge — the top edge fits
    // 100 + 0 and the left edge fits 100 + 0 — so the corner may have what it
    // asked for. This is the model's rule (the corner kernel's budget) and it
    // is what the properties panel's radius field now means; the renderer's
    // older independent clamp cut this corner to min(100, w/2, h/2) = 50.
    assert_eq!(
        budgeted_corner_radii(100.0, 300.0, [100.0, 0.0, 0.0, 0.0]),
        [100.0, 0.0, 0.0, 0.0]
    );
}

#[test]
fn budgeted_radii_paint_without_overlap() {
    // 100×300 with r=60 on both top corners → effective 50/50: the two
    // arcs meet exactly at the top-edge midpoint (50, 0), so (50, 1) is
    // INSIDE. With v1's unclamped/overlapping radii the arcs would
    // self-intersect past the midpoint.
    let path = rounded_rect_path(100.0, 300.0, [60.0, 60.0, 0.0, 0.0], 0.0);
    assert!(path.contains((50.0, 1.0)));
    // Deep inside the budgeted TL arc's cut → outside the silhouette.
    assert!(!path.contains((2.0, 2.0)));

    // The discriminating pixel for the budget rule. tl = 100 sweeps a quarter
    // circle centred on (100, 100), so at y = 60 the boundary is at
    // x = 100 − √(100² − 40²) ≈ 8.35 and (1, 60) is OUTSIDE. The older clamp
    // kept tl = 50, leaving the left edge straight below y = 50 — that pixel
    // was inside then and is not now, which is the visible half of this change.
    let path = rounded_rect_path(100.0, 300.0, [100.0, 0.0, 0.0, 0.0], 0.0);
    assert!(!path.contains((1.0, 60.0)));
    assert!(path.contains((20.0, 60.0)));
    // …and the corner still stops exactly where the edge does: below the arc
    // the left edge is straight all the way down.
    assert!(path.contains((1.0, 120.0)));
}

// ── (c) squircle (corner smoothing) ──────────────────────────────────

#[test]
fn smoothing_zero_is_identical_to_plain_rrect() {
    let path = rounded_rect_path(100.0, 100.0, [20.0; 4], 0.0);
    assert!(path.is_rrect().is_some());
}

#[test]
fn squircle_passes_through_hand_computed_control_points() {
    // These numbers are UNCHANGED from the right-angle-only construction the
    // shared corner kernel replaced, and that is what this test is for: at a
    // right angle with radii that fit, the kernel reproduces it exactly rather
    // than approximately. Derived by hand from the corner's own geometry —
    // w = h = 100, r = 20, cs = 0.6, budget = 50 (uniform radii):
    //   maxSmoothing = 50/20 − 1 = 1.5 → cs = 0.6
    //   p = (1 + 0.6)·20 = 32      arcMeasure = 90·0.4 = 36°, tilt = 27°
    //   arcSectionLength = sin(18°)·20·√2 = 8.74032
    //   c = 20·tan(13.5°)·cos(27°) = 4.27823     d = c·tan(27°) = 2.17987
    //   b = (32 − 8.74032 − 4.27823 − 2.17987)/3 = 5.60053   a = 11.20105
    // The top-right corner, entered along the top edge from (32, 0):
    //   lineTo (68, 0)
    //   cubic cp1 (79.20105, 0) cp2 (84.80158, 0) end (89.07981, 2.17987)
    //   arc cubic cp1 (92.84305, 4.09734) cp2 (95.90266, 7.15695)
    //             end (97.82013, 10.92019)
    let path = rounded_rect_path(100.0, 100.0, [20.0; 4], 0.6);
    let tol = 2e-2;
    assert_has_point(&path, 32.0, 0.0, tol); // the top-left corner's outset
    assert_has_point(&path, 68.0, 0.0, tol); // transition start
    assert_has_point(&path, 79.20105, 0.0, tol); // bezier 1 cp1
    assert_has_point(&path, 84.80158, 0.0, tol); // bezier 1 cp2
    assert_has_point(&path, 89.07981, 2.17987, tol); // bezier 1 end
    assert_has_point(&path, 92.84305, 4.09734, tol); // arc cubic cp1
    assert_has_point(&path, 95.90266, 7.15695, tol); // arc cubic cp2
    assert_has_point(&path, 97.82013, 10.92019, tol); // arc cubic end
}

#[test]
fn squircle_transition_cuts_inside_the_plain_rrect() {
    // At x = 84 the plain-rrect top boundary sits at y ≈ 0.404 while the
    // squircle's first transition bezier sits at y ≈ 0.612 — the smoothed
    // corner removes more material along the edge approach. Point
    // (84, 0.5) is therefore inside the rrect but OUTSIDE the squircle.
    let rrect = rounded_rect_path(100.0, 100.0, [20.0; 4], 0.0);
    let squircle = rounded_rect_path(100.0, 100.0, [20.0; 4], 0.6);
    assert!(rrect.contains((84.0, 0.5)));
    assert!(!squircle.contains((84.0, 0.5)));
    // Deep interior is inside both.
    assert!(rrect.contains((50.0, 50.0)));
    assert!(squircle.contains((50.0, 50.0)));
}

/// The alpha channel of an RGBA buffer at (x, y).
fn alpha_at(buf: &[u8], w: usize, x: usize, y: usize) -> u8 {
    buf[(y * w + x) * 4 + 3]
}

/// Point-tolerance raster comparison: wherever the two coverage buffers
/// disagree by more than AA noise, the pixel must sit on the shape's own
/// AA boundary band (its 5×5 neighborhood spans empty→full coverage).
/// Byte equality is unachievable BY CONSTRUCTION: Skia rasterizes conic
/// arcs (the crate's SVG `a` commands) and kappa cubics (our arc section)
/// through different curve walkers — identical geometry already differs
/// by up to ~70 alpha on edge pixels. An interior/exterior pixel that
/// disagrees is a REAL shape divergence and fails.
fn assert_rasters_agree_within_boundary_band(a: &[u8], b: &[u8], w: usize, h: usize) {
    for y in 0..h {
        for x in 0..w {
            let diff = (alpha_at(a, w, x, y) as i32 - alpha_at(b, w, x, y) as i32).abs();
            if diff <= 24 {
                continue;
            }
            let mut has_empty = false;
            let mut has_full = false;
            for ny in y.saturating_sub(2)..(y + 3).min(h) {
                for nx in x.saturating_sub(2)..(x + 3).min(w) {
                    let v = alpha_at(a, w, nx, ny);
                    has_empty |= v <= 16;
                    has_full |= v >= 240;
                }
            }
            assert!(
                has_empty && has_full,
                "raster diff {diff} at ({x}, {y}) lies OFF the boundary band — real shape divergence"
            );
        }
    }
}

#[test]
fn squircle_matches_reference_crate_raster() {
    // Cross-verification against the `figma_squircle` crate (the Rust
    // port of the squircle JS reference). Uniform radii only — the
    // crate's uniform budget (min(w,h)/2) matches the kernel's budget for
    // equal corners, so the shapes must agree to sub-pixel tolerance.
    // Non-uniform radii use a different budget-distribution heuristic in
    // the crate, so the model's kernel (pinned by the control-point test
    // above and by `tests/box_geometry_parity.rs`) is the contract there.
    for (size, r, cs) in [(100.0f32, 20.0f32, 0.6f32), (100.0, 40.0, 1.0)] {
        let ours = rounded_rect_path(size, size, [r; 4], cs);
        let svg = figma_squircle::get_svg_path(
            figma_squircle::FigmaSquircleParams::default()
                .size(size)
                .corner_radius(r)
                .corner_smoothing(cs),
        );
        let theirs = skia_safe::utils::parse_path::from_svg(&svg).expect("crate svg parses");

        let a = rasterize(&ours, size as i32, size as i32);
        let b = rasterize(&theirs, size as i32, size as i32);
        assert_rasters_agree_within_boundary_band(&a, &b, size as usize, size as usize);
    }
}

// ── (d) ellipse ──────────────────────────────────────────────────────

#[test]
fn ellipse_path_is_an_oval_in_the_local_box() {
    let path = ellipse_path(80.0, 40.0);
    assert_eq!(path.is_oval(), Some(Rect::from_wh(80.0, 40.0)));
}

// ── (e) polyline ─────────────────────────────────────────────────────

#[test]
fn polyline_path_connects_points_without_closing() {
    let data = PointsData {
        start_arrowhead: ArrowheadKind::None,
        end_arrowhead: ArrowheadKind::None,
        points: vec![(0.0, 0.0), (50.0, 30.0), (100.0, 0.0)],
    };
    let path = polyline_path(&data);
    assert_eq!(path.count_points(), 3);
    assert_eq!(
        path_verbs(&path),
        vec![
            skia_safe::PathVerb::Move,
            skia_safe::PathVerb::Line,
            skia_safe::PathVerb::Line,
        ]
    );
    assert_has_point(&path, 50.0, 30.0, 1e-6);
}

#[test]
fn empty_polyline_yields_an_empty_path() {
    let data = PointsData {
        start_arrowhead: ArrowheadKind::None,
        end_arrowhead: ArrowheadKind::None,
        points: vec![],
    };
    assert!(polyline_path(&data).is_empty());
}

// ── (f) bezier path ──────────────────────────────────────────────────

#[test]
fn bezier_segment_uses_relative_handles_as_cubic_control_points() {
    // from (0,0) handle_out (10,5); to (60,0) handle_in (−10,5):
    // cubic cp1 = (10,5), cp2 = (50,5) — handles are anchor-RELATIVE.
    let data = PathData {
        fill_rule: FillRule::NonZero,
        sub_paths: vec![SubPath::new(
            false,
            vec![
                PathVertex {
                    x: 0.0,
                    y: 0.0,
                    handle_in: None,
                    handle_out: Some((10.0, 5.0)),
                    vertex_type: VertexType::Asymmetric,
                },
                PathVertex {
                    x: 60.0,
                    y: 0.0,
                    handle_in: Some((-10.0, 5.0)),
                    handle_out: None,
                    vertex_type: VertexType::Asymmetric,
                },
            ],
        )],
    };
    let path = bezier_path(&data, 0.0);
    assert_has_point(&path, 10.0, 5.0, 1e-6);
    assert_has_point(&path, 50.0, 5.0, 1e-6);
    assert_has_point(&path, 60.0, 0.0, 1e-6);
    assert_eq!(
        path_verbs(&path),
        vec![skia_safe::PathVerb::Move, skia_safe::PathVerb::Cubic]
    );
}

#[test]
fn one_null_handle_degrades_the_cubic_toward_a_line() {
    // Only `to.handle_in` set → still a cubic, with cp1 collapsed onto
    // the `from` anchor (PathShape.ts: missing handle contributes 0).
    let data = PathData {
        fill_rule: FillRule::NonZero,
        sub_paths: vec![SubPath::new(
            false,
            vec![
                straight(0.0, 0.0),
                PathVertex {
                    x: 60.0,
                    y: 0.0,
                    handle_in: Some((-20.0, 10.0)),
                    handle_out: None,
                    vertex_type: VertexType::Asymmetric,
                },
            ],
        )],
    };
    let path = bezier_path(&data, 0.0);
    assert_eq!(
        path_verbs(&path),
        vec![skia_safe::PathVerb::Move, skia_safe::PathVerb::Cubic]
    );
    assert_has_point(&path, 0.0, 0.0, 1e-6); // cp1 == from anchor
    assert_has_point(&path, 40.0, 10.0, 1e-6); // cp2 = to + handle_in
}

#[test]
fn closed_sub_path_closes_through_the_last_segment() {
    // Closing segment last→first is a REAL segment (can carry handles),
    // followed by close() — mirrors PathShape.ts drawSubPathInto.
    let data = PathData {
        fill_rule: FillRule::NonZero,
        sub_paths: vec![SubPath::new(
            true,
            vec![
                straight(0.0, 0.0),
                straight(100.0, 0.0),
                straight(100.0, 100.0),
                straight(0.0, 100.0),
            ],
        )],
    };
    let path = bezier_path(&data, 0.0);
    assert!(path.is_last_contour_closed());
    assert!(path.contains((50.0, 50.0)));
}

// ── (f') polygon / star use live parametric radial geometry ──────────
#[test]
fn polygon_and_star_derive_from_radial_and_never_fall_back_to_path() {
    let baked_fallback = triangle_contour();
    let mk = |kind: Kind, inner_ratio: Option<f32>| Shape {
        id: 1,
        kind,
        w: 100.0,
        h: 80.0,
        radial: Some(RadialShapeData {
            point_count: 5,
            inner_ratio,
        }),
        ..Shape::default()
    };
    let poly_shape = mk(Kind::Polygon, None);
    let star_shape = mk(Kind::Star, Some(0.382));
    let sil_poly = silhouette(&poly_shape, &EffectiveLocal::from_shape(&poly_shape))
        .expect("polygon silhouette");
    let sil_star =
        silhouette(&star_shape, &EffectiveLocal::from_shape(&star_shape)).expect("star silhouette");
    assert!(sil_poly.count_points() > 0);
    assert!(sil_star.count_points() > sil_poly.count_points());

    let path_only = Shape {
        kind: Kind::Polygon,
        w: 100.0,
        h: 80.0,
        path: Some(baked_fallback),
        ..Shape::default()
    };
    assert!(silhouette(&path_only, &EffectiveLocal::from_shape(&path_only)).is_none());
}

// ── box-derived contours follow the gesture-effective box ────────────

/// Bounds of a silhouette, as `(left, top, right, bottom)`.
fn silhouette_bounds(path: &Path) -> (f32, f32, f32, f32) {
    let b = path.compute_tight_bounds();
    (b.left, b.top, b.right, b.bottom)
}

/// A triangle contour baked at 100×100 — what the engine transports for a
/// `polygon` node whose committed box is 100×100.
fn triangle_contour() -> PathData {
    PathData {
        fill_rule: FillRule::NonZero,
        sub_paths: vec![SubPath::new(
            true,
            vec![
                straight(50.0, 0.0),
                straight(100.0, 100.0),
                straight(0.0, 100.0),
            ],
        )],
    }
}

#[test]
fn radial_uses_live_box_and_uniform_live_radius_with_committed_smoothing() {
    for (kind, inner_ratio) in [(Kind::Polygon, None), (Kind::Star, Some(0.45))] {
        let radial = RadialShapeData {
            point_count: 7,
            inner_ratio,
        };
        let shape = Shape {
            id: 1,
            kind: kind.clone(),
            w: 100.0,
            h: 100.0,
            corner_radius: [4.0; 4],
            corner_smoothing: 0.65,
            radial: Some(radial),
            ..Shape::default()
        };
        let eff = EffectiveLocal {
            x: 0.0,
            y: 0.0,
            w: -200.0,
            h: 50.0,
            rotation: 0.0,
            skew: 0.0,
            flip_horizontal: false,
            corner_radius: [12.0; 4],
        };
        let sil = silhouette(&shape, &eff).expect("silhouette");
        let expected = radial_path(&radial, -200.0, 50.0, 12.0, 0.65, 0.0).unwrap();
        assert_eq!(path_verbs(&sil), path_verbs(&expected));
        assert_eq!(path_points(&sil), path_points(&expected));

        let non_uniform = EffectiveLocal {
            corner_radius: [12.0, 12.0, 11.0, 12.0],
            ..eff
        };
        assert!(silhouette(&shape, &non_uniform).is_none());
    }
}

#[test]
fn rounded_radial_preview_matches_committed_contour_after_live_box_and_corner_overrides() {
    // Regression target: routing a rounded radial through `fit_to_box` scales a
    // baked circular fillet non-uniformly. The live result must instead be the
    // same contour a freshly committed radial derives from the final box.
    for (kind, inner_ratio) in [(Kind::Polygon, None), (Kind::Star, Some(0.45))] {
        for smoothing in [0.0, 0.5, 1.0] {
            let radial = RadialShapeData {
                point_count: 7,
                inner_ratio,
            };
            let shape = Shape {
                id: 1,
                kind: kind.clone(),
                w: 100.0,
                h: 100.0,
                corner_radius: [4.0; 4],
                corner_smoothing: smoothing,
                radial: Some(radial.clone()),
                ..Shape::default()
            };
            let mut modifiers = Modifiers::new();
            modifiers.set_box(1, 0.0, 0.0, 220.0, 70.0, 0.0, 0.0, false);
            modifiers.set_corner(1, [12.0; 4]);
            let live_effective = modifiers.effective_local(&shape);
            let live = silhouette(&shape, &live_effective).expect("live radial silhouette");

            let committed = Shape {
                w: 220.0,
                h: 70.0,
                corner_radius: [12.0; 4],
                ..shape.clone()
            };
            let committed_path = silhouette(&committed, &EffectiveLocal::from_shape(&committed))
                .expect("committed radial silhouette");

            assert_eq!(
                path_verbs(&live),
                path_verbs(&committed_path),
                "{kind:?}, smoothing={smoothing}"
            );
            assert_eq!(
                path_points(&live),
                path_points(&committed_path),
                "{kind:?}, smoothing={smoothing}"
            );
            assert_eq!(
                silhouette_bounds(&live),
                silhouette_bounds(&committed_path),
                "{kind:?}, smoothing={smoothing}"
            );

            // This is the actual previous reconstruction: derive at the baked
            // 100×100 contour then run the production box refit. It must differ
            // from the final-box derivation above when the axes scale differently.
            let scaled_baked = fit_to_box(
                radial_path(&radial, 100.0, 100.0, 12.0, smoothing, 0.0)
                    .expect("baked radial contour"),
                &shape,
                &live_effective,
            );
            assert_ne!(
                path_points(&scaled_baked),
                path_points(&committed_path),
                "{kind:?}, smoothing={smoothing}: non-uniform refit must not match final-box derivation"
            );
        }
    }
}

#[test]
fn radial_boundary_rejects_invalid_geometry_and_sanitizes_live_box_inputs() {
    // A polygon/star has no baked PATH fallback: missing scene-owned radial
    // parameters or a per-corner live radius are both rejected before a path is
    // built. This would fail if radial dispatch started accepting PATH/refit.
    let missing_radial = Shape {
        id: 1,
        kind: Kind::Polygon,
        w: 100.0,
        h: 80.0,
        path: Some(triangle_contour()),
        ..Shape::default()
    };
    assert!(silhouette(
        &missing_radial,
        &EffectiveLocal::from_shape(&missing_radial)
    )
    .is_none());

    let radial = RadialShapeData {
        point_count: 5,
        inner_ratio: Some(0.4),
    };
    let shape = Shape {
        id: 1,
        kind: Kind::Star,
        w: 100.0,
        h: 80.0,
        radial: Some(radial),
        ..Shape::default()
    };
    let non_uniform = EffectiveLocal {
        corner_radius: [8.0, 8.0, 7.0, 8.0],
        ..EffectiveLocal::from_shape(&shape)
    };
    assert!(silhouette(&shape, &non_uniform).is_none());

    // The direct kernel is fail-closed for untrusted dimensions, while every
    // finite signed/zero dimension remains a valid (possibly mirrored or
    // degenerate) contour.
    for (width, height) in [
        (f32::NAN, 80.0),
        (100.0, f32::NAN),
        (f32::INFINITY, 80.0),
        (100.0, f32::NEG_INFINITY),
    ] {
        assert!(radial_path(&radial, width, height, 8.0, 0.4, 0.0).is_none());
    }
    for (width, height) in [(-100.0, 80.0), (100.0, -80.0), (0.0, 80.0), (100.0, 0.0)] {
        assert!(radial_path(&radial, width, height, 8.0, 0.4, 0.0).is_some());
    }

    // Auxiliary values normalize at the one radial boundary: negative/non-finite
    // radius and smoothing produce the same silhouette as their canonical zero.
    let normalized = radial_path(&radial, 100.0, 80.0, -1.0, f32::NAN, 0.0).unwrap();
    let canonical = radial_path(&radial, 100.0, 80.0, 0.0, 0.0, 0.0).unwrap();
    assert_eq!(path_verbs(&normalized), path_verbs(&canonical));
    assert_eq!(path_points(&normalized), path_points(&canonical));

    // The raw modifier boundary sanitizes a malformed live box before it reaches
    // the finite-only kernel: NaN becomes zero and infinity is span-capped.
    let mut modifiers = Modifiers::new();
    modifiers.set_box(1, 0.0, 0.0, f32::NAN, f32::INFINITY, 0.0, 0.0, false);
    let effective = modifiers.effective_local(&shape);
    assert_eq!((effective.w, effective.h), (0.0, MAX_MODIFIER_BOX_SPAN));
    assert!(silhouette(&shape, &effective).is_some());
}

#[test]
fn every_radial_input_independently_changes_the_pure_silhouette() {
    // Each source of radial geometry must be visible in the pure path result.
    // A cache key that splits without a silhouette change is accidental churn;
    // a silhouette change without a key split would be stale-cache corruption.
    //
    // The radius is deliberately well under this star's corner budget. Smoothing
    // is spent out of whatever budget the arc itself leaves over, so a corner
    // already clamped to its share of the adjacent edges absorbs the smoothing
    // entirely — at radius 8 these spikes are saturated and the slider stops
    // moving the silhouette, which is the clamp working, not the key failing.
    let base = Shape {
        id: 1,
        kind: Kind::Star,
        w: 200.0,
        h: 120.0,
        corner_radius: [4.0; 4],
        corner_smoothing: 0.6,
        radial: Some(RadialShapeData {
            point_count: 8,
            inner_ratio: Some(0.4),
        }),
        ..Shape::default()
    };
    let base_eff = EffectiveLocal::from_shape(&base);
    let baseline = silhouette_lod(&base, &base_eff, 0.0).unwrap();

    let mut point_count = base.clone();
    point_count.radial.as_mut().unwrap().point_count = 59;
    let mut inner_ratio = base.clone();
    inner_ratio.radial.as_mut().unwrap().inner_ratio = Some(0.5);
    let mut smoothing = base.clone();
    smoothing.corner_smoothing = 0.7;
    let width = EffectiveLocal {
        w: 201.0,
        ..base_eff
    };
    let height = EffectiveLocal {
        h: 121.0,
        ..base_eff
    };
    let radius = EffectiveLocal {
        corner_radius: [12.0; 4],
        ..base_eff
    };

    let changed = [
        (
            "point count",
            silhouette_lod(&point_count, &base_eff, 0.0).unwrap(),
        ),
        (
            "inner ratio",
            silhouette_lod(&inner_ratio, &base_eff, 0.0).unwrap(),
        ),
        ("live width", silhouette_lod(&base, &width, 0.0).unwrap()),
        ("live height", silhouette_lod(&base, &height, 0.0).unwrap()),
        (
            "uniform radius",
            silhouette_lod(&base, &radius, 0.0).unwrap(),
        ),
        (
            "smoothing",
            silhouette_lod(&smoothing, &base_eff, 0.0).unwrap(),
        ),
    ];
    for (input, path) in changed {
        assert_ne!(
            path_points(&path),
            path_points(&baseline),
            "{input} must independently change the radial silhouette"
        );
    }

    // LOD only engages above the simplification vertex gate, so it has its own
    // otherwise-identical high-point-count pair.
    let lod_base = Shape {
        radial: Some(RadialShapeData {
            point_count: 60,
            inner_ratio: Some(0.4),
        }),
        ..base
    };
    let lod_eff = EffectiveLocal::from_shape(&lod_base);
    let full = silhouette_lod(&lod_base, &lod_eff, 0.0).unwrap();
    let simplified = silhouette_lod(&lod_base, &lod_eff, 10_000.0).unwrap();
    assert_ne!(
        path_points(&simplified),
        path_points(&full),
        "path-area threshold must independently change the radial silhouette"
    );
}

/// Line / arrow points are the same story: the engine rescales them to the new
/// box on commit (`pointUpdateForTransform`), so the preview has to do the same
/// or the segment only grows on release.
#[test]
fn a_lines_polyline_follows_a_resize_box_override() {
    let mut line = Shape {
        id: 1,
        kind: Kind::Line,
        w: 100.0,
        h: 100.0,
        ..Shape::default()
    };
    line.points = Some(PointsData {
        start_arrowhead: ArrowheadKind::None,
        end_arrowhead: ArrowheadKind::None,
        points: vec![(0.0, 0.0), (100.0, 100.0)],
    });
    let mut mods = Modifiers::new();
    mods.set_box(1, 0.0, 0.0, 300.0, 100.0, 0.0, 0.0, false);
    let eff = mods.effective_local(&line);
    let sil = silhouette(&line, &eff).expect("line silhouette");
    assert_has_point(&sil, 300.0, 100.0, 1e-3);
}

/// An AUTHORED path is not derived from its box — the engine leaves its
/// vertices alone when the box changes, so the preview must leave them alone
/// too. Scaling one here would make the drag show something the release then
/// undoes.
#[test]
fn an_authored_paths_contour_ignores_a_resize_box_override() {
    let shape = Shape {
        id: 1,
        kind: Kind::Path,
        w: 100.0,
        h: 100.0,
        path: Some(triangle_contour()),
        ..Shape::default()
    };
    let mut mods = Modifiers::new();
    mods.set_box(1, 0.0, 0.0, 200.0, 50.0, 0.0, 0.0, false);
    let eff = mods.effective_local(&shape);
    let sil = silhouette(&shape, &eff).expect("silhouette");
    assert_eq!(silhouette_bounds(&sil), (0.0, 0.0, 100.0, 100.0));
}

/// A zero committed extent carries no ratio to scale by (the same guard the
/// engine's own commit-time rescale uses), and it must not produce a NaN path.
#[test]
fn a_zero_committed_extent_leaves_the_contour_alone_on_that_axis() {
    let mut line = Shape {
        id: 1,
        kind: Kind::Line,
        w: 100.0,
        h: 0.0,
        ..Shape::default()
    };
    line.points = Some(PointsData {
        start_arrowhead: ArrowheadKind::None,
        end_arrowhead: ArrowheadKind::None,
        points: vec![(0.0, 0.0), (100.0, 0.0)],
    });
    let mut mods = Modifiers::new();
    mods.set_box(1, 0.0, 0.0, 200.0, 40.0, 0.0, 0.0, false);
    let eff = mods.effective_local(&line);
    let sil = silhouette(&line, &eff).expect("line silhouette");
    assert_has_point(&sil, 200.0, 0.0, 1e-3);
}

#[test]
fn evenodd_fill_rule_maps_to_skia_and_punches_holes() {
    let ring = |closed_square: [f32; 2], size: f32| {
        SubPath::new(
            true,
            vec![
                straight(closed_square[0], closed_square[1]),
                straight(closed_square[0] + size, closed_square[1]),
                straight(closed_square[0] + size, closed_square[1] + size),
                straight(closed_square[0], closed_square[1] + size),
            ],
        )
    };
    let evenodd = PathData {
        fill_rule: FillRule::EvenOdd,
        sub_paths: vec![ring([0.0, 0.0], 100.0), ring([25.0, 25.0], 50.0)],
    };
    let path = bezier_path(&evenodd, 0.0);
    assert_eq!(path.fill_type(), PathFillType::EvenOdd);
    assert!(path.contains((10.0, 50.0))); // between the rings
    assert!(!path.contains((50.0, 50.0))); // inside the inner ring → hole

    // Same geometry, nonzero rule: both rings wind the same way, so the
    // inner region stays filled.
    let nonzero = PathData {
        fill_rule: FillRule::NonZero,
        sub_paths: vec![ring([0.0, 0.0], 100.0), ring([25.0, 25.0], 50.0)],
    };
    let path = bezier_path(&nonzero, 0.0);
    assert_eq!(path.fill_type(), PathFillType::Winding);
    assert!(path.contains((50.0, 50.0)));
}

// ── (g) geometry LOD: Visvalingam-Whyatt path simplification (8c.3) ───────

/// Build an OPEN high-vertex polyline: a sine ripple sampled at `n` points
/// along x — many near-collinear interior vertices (small effective area) the
/// VW filter can shed when zoomed out. Carries the precomputed weights so the
/// `bezier_path` LOD filter engages (as the parser would for a >100-vertex
/// path).
fn ripple_subpath(n: usize) -> SubPath {
    use crate::scene::path_simplify::compute_effective_areas;
    let verts: Vec<PathVertex> = (0..n)
        .map(|i| {
            let t = i as f32;
            straight(t, (t * 0.35).sin() * 4.0)
        })
        .collect();
    let mut sp = SubPath::new(false, verts);
    sp.effective_areas = compute_effective_areas(&sp.vertices, sp.closed);
    sp
}

#[test]
fn registry_lod_capability_controls_path_builders() {
    let data = PathData {
        fill_rule: FillRule::NonZero,
        sub_paths: vec![ripple_subpath(150)],
    };
    for kind in [Kind::Path] {
        let shape = Shape {
            id: 1,
            kind: kind.clone(),
            w: 149.0,
            h: 8.0,
            path: Some(data.clone()),
            ..Shape::default()
        };
        let eff = EffectiveLocal::from_shape(&shape);
        let full = silhouette_lod(&shape, &eff, 0.0).expect("full path");
        let simplified = silhouette_lod(&shape, &eff, 8.0).expect("simplified path");
        assert!(
            simplified.count_points() < full.count_points(),
            "{kind:?} must consume the registry-enabled LOD threshold"
        );
    }
}

#[test]
fn radial_registry_route_consumes_the_lod_threshold() {
    let shape = Shape {
        id: 1,
        kind: Kind::Star,
        w: 320.0,
        h: 240.0,
        corner_radius: [8.0; 4],
        corner_smoothing: 0.6,
        radial: Some(RadialShapeData {
            point_count: 60,
            inner_ratio: Some(0.4),
        }),
        ..Shape::default()
    };
    let eff = EffectiveLocal::from_shape(&shape);
    let full = silhouette_lod(&shape, &eff, 0.0).unwrap();
    let simplified = silhouette_lod(&shape, &eff, 10_000.0).unwrap();
    assert!(simplified.count_points() < full.count_points());
}

#[test]
fn radial_cutover_matches_committed_path_lod_corpus_within_m11_tolerance() {
    let references = super::radial_benchmark::committed_cutover_references();
    assert_eq!(references.len(), 8);
    for reference in references {
        let full_old = bezier_path(&reference.path, 0.0);
        for threshold in [0.0, super::radial_benchmark::LOW_ZOOM_THRESHOLD] {
            let old = bezier_path(&reference.path, threshold);
            let new = radial_path(
                &reference.radial,
                reference.width,
                reference.height,
                reference.corner_radius,
                reference.corner_smoothing,
                threshold,
            )
            .unwrap();
            assert!(
                m11_path_mismatch(&old, &new).is_none(),
                "case {} threshold {threshold}: {:?}",
                reference.name,
                m11_path_mismatch(&old, &new)
            );
            if threshold == super::radial_benchmark::LOW_ZOOM_THRESHOLD {
                match reference.name.as_str() {
                    "lod-rounded-24-points-96-anchors" | "lod-rounded-25-points-100-anchors" => {
                        assert_eq!(
                            old.count_points(),
                            full_old.count_points(),
                            "{} must remain below the LOD weight-computation gate",
                            reference.name
                        )
                    }
                    "lod-rounded-26-points-104-anchors" => assert!(
                        old.count_points() < full_old.count_points(),
                        "{} must cross the LOD gate and simplify",
                        reference.name
                    ),
                    _ => {}
                }
            }
        }
    }
}

#[test]
fn max_star_only_check_would_miss_a_controlled_polygon_mismatch() {
    let max_star = super::radial_benchmark::committed_max_star_reference();
    let max_star_new = radial_path(
        &max_star.radial,
        max_star.width,
        max_star.height,
        max_star.corner_radius,
        max_star.corner_smoothing,
        0.0,
    )
    .unwrap();
    assert!(m11_path_mismatch(&bezier_path(&max_star.path, 0.0), &max_star_new).is_none());

    let mut polygon = super::radial_benchmark::committed_cutover_references()
        .into_iter()
        .find(|reference| reference.name == "polygon-count-5")
        .unwrap();
    polygon.path.sub_paths[0].vertices[0].x += 0.25;
    let polygon_new = radial_path(
        &polygon.radial,
        polygon.width,
        polygon.height,
        polygon.corner_radius,
        polygon.corner_smoothing,
        0.0,
    )
    .unwrap();
    assert!(
        m11_path_mismatch(&bezier_path(&polygon.path, 0.0), &polygon_new).is_some(),
        "the expanded polygon case must catch a mismatch outside the old max-star case"
    );
}

fn m11_path_mismatch(old: &Path, new: &Path) -> Option<String> {
    let old_anchors: Vec<Point> = old
        .iter()
        .filter_map(|record| record.points().last().copied())
        .collect();
    let new_anchors: Vec<Point> = new
        .iter()
        .filter_map(|record| record.points().last().copied())
        .collect();
    if old_anchors.len() != new_anchors.len() {
        return Some(format!(
            "anchor count old={} new={}",
            old_anchors.len(),
            new_anchors.len()
        ));
    }
    for (index, (old_anchor, new_anchor)) in old_anchors.iter().zip(&new_anchors).enumerate() {
        for (axis, old_value, new_value) in [
            ("x", old_anchor.x, new_anchor.x),
            ("y", old_anchor.y, new_anchor.y),
        ] {
            let tolerance = 1e-4 + old_value.abs() * 1e-5;
            if (old_value - new_value).abs() > tolerance {
                return Some(format!(
                    "anchor {index}.{axis}: old={old_value} new={new_value} tolerance={tolerance}"
                ));
            }
        }
    }
    let old_bounds = old.compute_tight_bounds();
    let new_bounds = new.compute_tight_bounds();
    for (edge, old_value, new_value) in [
        ("left", old_bounds.left, new_bounds.left),
        ("top", old_bounds.top, new_bounds.top),
        ("right", old_bounds.right, new_bounds.right),
        ("bottom", old_bounds.bottom, new_bounds.bottom),
    ] {
        let tolerance = 1e-4 + old_value.abs() * 1e-5;
        if (old_value - new_value).abs() > tolerance {
            return Some(format!(
                "bounds.{edge}: old={old_value} new={new_value} tolerance={tolerance}"
            ));
        }
    }
    None
}

#[test]
fn zero_threshold_path_is_byte_identical_to_the_full_path() {
    // The IDENTITY guarantee: at threshold 0 the LOD path equals the path
    // built ignoring the weights entirely (the normal-zoom / golden case).
    let sp = ripple_subpath(150);
    let with_weights = PathData {
        fill_rule: FillRule::NonZero,
        sub_paths: vec![sp.clone()],
    };
    // Same vertices, but NO weights → the no-filter branch.
    let no_weights = PathData {
        fill_rule: FillRule::NonZero,
        sub_paths: vec![SubPath::new(sp.closed, sp.vertices.clone())],
    };
    let a = bezier_path(&with_weights, 0.0);
    let b = bezier_path(&no_weights, 0.0);
    assert_eq!(a.count_points(), b.count_points());
    assert_eq!(path_points(&a), path_points(&b));
}

#[test]
fn positive_threshold_drops_subthreshold_vertices() {
    // A real (positive) threshold sheds the low-area ripple vertices, so the
    // LOD path has STRICTLY fewer points than the full path — fewer segments
    // to tessellate. Endpoints survive (the path doesn't shorten).
    let sp = ripple_subpath(150);
    let data = PathData {
        fill_rule: FillRule::NonZero,
        sub_paths: vec![sp.clone()],
    };
    let full = bezier_path(&data, 0.0);
    let simplified = bezier_path(&data, 8.0);
    assert!(
        simplified.count_points() < full.count_points(),
        "LOD must drop vertices: full={} simplified={}",
        full.count_points(),
        simplified.count_points()
    );
    // Endpoints preserved: the first and last anchor still appear.
    let first = sp.vertices.first().unwrap();
    let last = sp.vertices.last().unwrap();
    assert_has_point(&simplified, first.x, first.y, 1e-4);
    assert_has_point(&simplified, last.x, last.y, 1e-4);
}

#[test]
fn empty_weights_ignore_the_threshold() {
    // A path below the simplify gate carries NO weights — even a positive
    // threshold leaves it at full detail (the parser never simplified it).
    let data = PathData {
        fill_rule: FillRule::NonZero,
        sub_paths: vec![SubPath::new(false, ripple_subpath(20).vertices)],
    };
    let full = bezier_path(&data, 0.0);
    let with_threshold = bezier_path(&data, 100.0);
    assert_eq!(full.count_points(), with_threshold.count_points());
}

#[test]
fn simplified_path_stays_visually_close_to_the_full_path() {
    // The dropped detail is sub-pixel by construction (low-area ripple), so a
    // raster of the simplified FILL must agree with the full one within an AA
    // boundary band — the same "looks identical" contract the squircle test
    // uses. Close a tall ripple band into a fillable region.
    use crate::scene::path_simplify::compute_effective_areas;
    let n = 200usize;
    let mut verts: Vec<PathVertex> = (0..n)
        .map(|i| {
            let t = i as f32 * 0.5;
            straight(t, 20.0 + (t * 0.6).sin() * 1.0) // ±1px ripple on the top edge
        })
        .collect();
    // Close the band: down the right edge, along the bottom, up the left.
    verts.push(straight((n - 1) as f32 * 0.5, 80.0));
    verts.push(straight(0.0, 80.0));
    let mut sp = SubPath::new(true, verts);
    sp.effective_areas = compute_effective_areas(&sp.vertices, sp.closed);
    let data = PathData {
        fill_rule: FillRule::NonZero,
        sub_paths: vec![sp],
    };

    let full = bezier_path(&data, 0.0);
    let simplified = bezier_path(&data, 4.0);
    assert!(simplified.count_points() < full.count_points());

    let (w, h) = (110, 90);
    let a = rasterize(&full, w, h);
    let b = rasterize(&simplified, w, h);
    assert_rasters_agree_within_boundary_band(&a, &b, w as usize, h as usize);
}

#[test]
fn measure_tessellation_reduction_on_a_high_vertex_path() {
    // SYNTHETIC MEASUREMENT (8c.3): a 2000-vertex pen-drawn-style stroke (a
    // dense noisy spline). At a far-zoom-out factor the device-area threshold
    // sheds the sub-pixel detail. Reports the vertex-count (≈ tessellation
    // segment) reduction + the path-build time win — the per-frame work the
    // LOD filter saves on vector-heavy docs. Run with `--nocapture` to read it.
    use crate::render::lod::{path_simplify_threshold, LodFlags, PATH_SIMPLIFY_DEVICE_AREA};
    use std::time::Instant;

    let n = 2000usize;
    // A wandering polyline: small steps with a slowly turning direction +
    // high-frequency jitter — many low-area interior vertices, like a hand
    // (or pressure-sampled) pen stroke.
    let mut verts: Vec<PathVertex> = Vec::with_capacity(n);
    let (mut x, mut y, mut ang) = (0.0f32, 0.0f32, 0.0f32);
    for i in 0..n {
        let t = i as f32;
        ang += 0.05 * (t * 0.013).sin();
        x += ang.cos() * 2.0 + (t * 0.7).sin() * 0.15;
        y += ang.sin() * 2.0 + (t * 0.9).cos() * 0.15;
        verts.push(straight(x, y));
    }
    let mut sp = SubPath::new(false, verts);
    sp.effective_areas =
        crate::scene::path_simplify::compute_effective_areas(&sp.vertices, sp.closed);
    let data = PathData {
        fill_rule: FillRule::NonZero,
        sub_paths: vec![sp],
    };

    // Far zoom-out: simplification ON. Threshold from the held band machinery.
    let on = LodFlags {
        simplify_paths: true,
        ..LodFlags::default()
    };
    let factor = 0.1f32; // 0.1× zoom, dpr 1
    let threshold = path_simplify_threshold(on, factor);
    assert!(threshold > 0.0);
    assert_eq!(threshold, PATH_SIMPLIFY_DEVICE_AREA / (factor * factor));

    // Time the build BOTH ways (the build IS the tessellation feed — Skia
    // tessellates the contour at fill time, proportional to point count).
    let iters = 200;
    let t0 = Instant::now();
    let mut full_pts = 0usize;
    for _ in 0..iters {
        full_pts = bezier_path(&data, 0.0).count_points();
    }
    let full_ns = t0.elapsed().as_nanos() / iters as u128;

    let t1 = Instant::now();
    let mut simp_pts = 0usize;
    for _ in 0..iters {
        simp_pts = bezier_path(&data, threshold).count_points();
    }
    let simp_ns = t1.elapsed().as_nanos() / iters as u128;

    let vtx_reduction = 100.0 * (1.0 - simp_pts as f32 / full_pts as f32);
    eprintln!(
        "[8c.3 measure] n={n} factor={factor} threshold={threshold:.1} \
         full_pts={full_pts} simplified_pts={simp_pts} \
         vertex_reduction={vtx_reduction:.1}% \
         build_full={full_ns}ns build_simplified={simp_ns}ns"
    );
    // The synthetic stroke must shed a substantial fraction at 0.1× zoom.
    assert!(
        vtx_reduction > 30.0,
        "expected a meaningful tessellation cut, got {vtx_reduction:.1}%"
    );
}

// ── silhouette dispatch ──────────────────────────────────────────────

#[test]
fn geometry_registry_covers_the_frozen_kind_inventory() {
    let expected = [
        (
            Kind::Rect,
            GeometryOwnership::BoxDerived,
            GeometryBuilder::RoundedBox,
            false,
        ),
        (
            Kind::Frame,
            GeometryOwnership::BoxDerived,
            GeometryBuilder::RoundedBox,
            false,
        ),
        (
            Kind::Section,
            GeometryOwnership::BoxDerived,
            GeometryBuilder::RoundedBox,
            false,
        ),
        (
            Kind::Image,
            GeometryOwnership::BoxDerived,
            GeometryBuilder::RoundedBox,
            false,
        ),
        (
            Kind::Ellipse,
            GeometryOwnership::BoxDerived,
            GeometryBuilder::Ellipse,
            false,
        ),
        (
            Kind::Polygon,
            GeometryOwnership::BoxDerived,
            GeometryBuilder::Radial,
            true,
        ),
        (
            Kind::Star,
            GeometryOwnership::BoxDerived,
            GeometryBuilder::Radial,
            true,
        ),
        (
            Kind::Line,
            GeometryOwnership::BoxDerived,
            GeometryBuilder::Polyline,
            false,
        ),
        (
            Kind::Arrow,
            GeometryOwnership::BoxDerived,
            GeometryBuilder::Polyline,
            false,
        ),
        (
            Kind::Path,
            GeometryOwnership::Authored,
            GeometryBuilder::Path,
            true,
        ),
        (
            Kind::Slice,
            GeometryOwnership::Special,
            GeometryBuilder::Slice,
            false,
        ),
        (
            Kind::Text,
            GeometryOwnership::NonGeometric,
            GeometryBuilder::None,
            false,
        ),
        (
            Kind::Group,
            GeometryOwnership::NonGeometric,
            GeometryBuilder::None,
            false,
        ),
        (
            Kind::Instance,
            GeometryOwnership::Special,
            GeometryBuilder::RoundedBox,
            false,
        ),
    ];

    assert_eq!(expected.len(), 14, "the frozen baseline has 14 Rust kinds");
    for (kind, ownership, builder, supports_lod) in expected {
        let definition = geometry_definition(&kind);
        assert_eq!(definition.ownership, ownership, "{kind:?} ownership");
        assert_eq!(definition.builder, builder, "{kind:?} builder");
        assert_eq!(definition.supports_lod, supports_lod, "{kind:?} LOD");
    }

    let slice = geometry_definition(&Kind::Slice);
    assert_eq!(slice.ownership, GeometryOwnership::Special);
    assert_eq!(slice.builder, GeometryBuilder::Slice);
    let instance = geometry_definition(&Kind::Instance);
    assert_eq!(instance.ownership, GeometryOwnership::Special);
    assert_eq!(instance.builder, GeometryBuilder::RoundedBox);
}

fn shape_of(kind: Kind, w: f32, h: f32) -> Shape {
    Shape {
        id: 1,
        kind,
        w,
        h,
        ..Shape::default()
    }
}

#[test]
fn silhouette_dispatches_rect_family_to_rounded_rect() {
    for kind in [Kind::Rect, Kind::Frame, Kind::Section, Kind::Image] {
        let mut s = shape_of(kind.clone(), 120.0, 80.0);
        s.corner_radius = [8.0; 4];
        let eff = EffectiveLocal::from_shape(&s);
        let path = silhouette(&s, &eff).expect("rect family has a silhouette");
        let rrect = path
            .is_rrect()
            .unwrap_or_else(|| panic!("{kind:?} → rrect"));
        assert_eq!(rrect.bounds(), &Rect::from_wh(120.0, 80.0));
    }
}

#[test]
fn silhouette_uses_effective_geometry_not_the_base_shape() {
    // A gesture box-override changes w/h/radii — the silhouette must read
    // the EFFECTIVE values (D10: placement on the matrix, body from eff).
    let s = shape_of(Kind::Rect, 50.0, 50.0);
    let eff = EffectiveLocal {
        x: 0.0,
        y: 0.0,
        w: 200.0,
        h: 100.0,
        rotation: 0.0,
        skew: 0.0,
        flip_horizontal: false,
        corner_radius: [12.0; 4],
    };
    let path = silhouette(&s, &eff).expect("rect silhouette");
    let rrect = path.is_rrect().expect("override radii → rrect");
    assert_eq!(rrect.bounds(), &Rect::from_wh(200.0, 100.0));
}

#[test]
fn silhouette_slice_is_its_outline_rect() {
    // Slice has no fill — the rect IS the dashed marker outline that
    // stroke consumers draw. Returning the rect (not None) keeps one
    // dispatch for B.3's stroke pass.
    let s = shape_of(Kind::Slice, 64.0, 32.0);
    let eff = EffectiveLocal::from_shape(&s);
    let path = silhouette(&s, &eff).expect("slice outline rect");
    let (rect, ..) = path.is_rect().expect("plain rect");
    assert_eq!(rect, Rect::from_wh(64.0, 32.0));
}

#[test]
fn silhouette_ellipse_line_and_path_dispatch() {
    let s = shape_of(Kind::Ellipse, 80.0, 40.0);
    let eff = EffectiveLocal::from_shape(&s);
    assert_eq!(
        silhouette(&s, &eff).expect("ellipse").is_oval(),
        Some(Rect::from_wh(80.0, 40.0))
    );

    let mut line = shape_of(Kind::Line, 100.0, 0.0);
    line.points = Some(PointsData {
        start_arrowhead: ArrowheadKind::None,
        end_arrowhead: ArrowheadKind::None,
        points: vec![(0.0, 0.0), (100.0, 0.0)],
    });
    let eff = EffectiveLocal::from_shape(&line);
    assert_eq!(silhouette(&line, &eff).expect("line").count_points(), 2);

    // Missing section data → no silhouette (nothing to draw).
    let line = shape_of(Kind::Arrow, 100.0, 0.0);
    let eff = EffectiveLocal::from_shape(&line);
    assert!(silhouette(&line, &eff).is_none());
    let path_shape = shape_of(Kind::Path, 100.0, 100.0);
    let eff = EffectiveLocal::from_shape(&path_shape);
    assert!(silhouette(&path_shape, &eff).is_none());
}
