// ── squircle (corner smoothing) — 1:1 port of helpers.ts ──────────────
//
// The continuous-curvature corner from the "Desperately seeking squircles"
// blog post — Bezier transition → circular arc → Bezier transition per corner.
// Ported 1:1 from the TS implementation (`packages/renderer/src/shapes/helpers.ts`
// — `computeCornerParams` + `drawSmoothedCorner`): arcMeasure = 90·(1−cs),
// generalized kappa 4/3·tan(θ/4), per-corner smoothing budget = the proportional
// share of each adjacent edge. Cross-verified against the `figma_squircle` crate
// (the JS reference port) in a raster-comparison DEV test.

use skia_safe::{Path, PathBuilder};

/// Per-corner squircle parameters (figure 11.1 of the "Desperately seeking
/// squircles" blog post):
/// `a`/`b` shape the zero-curvature Bezier onset, `c`/`d` bridge the Bezier to
/// the circular arc, `p` is the total edge length the corner consumes on each
/// side, and `arc_measure` the remaining circular-arc sweep in degrees.
struct CornerParams {
    a: f32,
    b: f32,
    c: f32,
    d: f32,
    p: f32,
    arc_measure: f32,
}

/// Port of `computeCornerParams` (helpers.ts): clamp smoothing to the budget
/// (`maxSmoothing = budget/r − 1` — large radii absorb the
/// smoothing), then derive the transition lengths from
/// `arcMeasure = 90·(1 − cs)`.
fn compute_corner_params(r: f32, smoothing: f32, budget: f32) -> CornerParams {
    if r <= 0.0 {
        return CornerParams {
            a: 0.0,
            b: 0.0,
            c: 0.0,
            d: 0.0,
            p: 0.0,
            arc_measure: 90.0,
        };
    }

    let max_smoothing = (budget / r - 1.0).max(0.0);
    let cs = smoothing.min(max_smoothing);

    let p = ((1.0 + cs) * r).min(budget);

    let arc_measure = 90.0 * (1.0 - cs);
    let tilt_angle = 45.0 * cs;

    let arc_section_length = (arc_measure / 2.0).to_radians().sin() * r * std::f32::consts::SQRT_2;
    let p3_to_p4 = r * (tilt_angle / 2.0).to_radians().tan();

    let c = p3_to_p4 * tilt_angle.to_radians().cos();
    let d = c * tilt_angle.to_radians().tan();
    let b = (p - arc_section_length - c - d) / 3.0;
    let a = 2.0 * b;

    CornerParams {
        a,
        b,
        c,
        d,
        p,
        arc_measure,
    }
}

/// Port of `drawSmoothedCorner` (helpers.ts): Bezier transition → circular
/// arc (kappa-cubic, `kappa = 4/3·tan(θ/4)`) → mirrored Bezier transition.
/// Direction vectors define a clockwise traversal (Y-down):
/// TR in=(1,0) out=(0,1) · BR in=(0,1) out=(−1,0) · BL in=(−1,0) out=(0,−1) ·
/// TL in=(0,−1) out=(1,0).
#[allow(clippy::too_many_arguments)]
fn draw_smoothed_corner(
    pb: &mut PathBuilder,
    corner_x: f32,
    corner_y: f32,
    r: f32,
    params: &CornerParams,
    in_dx: f32,
    in_dy: f32,
    out_dx: f32,
    out_dy: f32,
) {
    if r <= 0.0 {
        pb.line_to((corner_x, corner_y));
        return;
    }

    let &CornerParams {
        a,
        b,
        c,
        d,
        p,
        arc_measure,
    } = params;

    // Start point: p before the corner on the incoming edge.
    let start_x = corner_x - in_dx * p;
    let start_y = corner_y - in_dy * p;
    pb.line_to((start_x, start_y));

    // End point: p after the corner on the outgoing edge.
    let end_x = corner_x + out_dx * p;
    let end_y = corner_y + out_dy * p;

    if arc_measure >= 90.0 {
        // No smoothing left after the budget clamp — plain quarter arc.
        pb.arc_to_tangent((corner_x, corner_y), (end_x, end_y), r);
        return;
    }

    // First Bezier: flat edge → arc onset. CP1 + CP2 are collinear with the
    // start along the edge (zero curvature at the junction).
    let b1_end_x = start_x + in_dx * (a + b + c) + out_dx * d;
    let b1_end_y = start_y + in_dy * (a + b + c) + out_dy * d;
    pb.cubic_to(
        (start_x + in_dx * a, start_y + in_dy * a),
        (start_x + in_dx * (a + b), start_y + in_dy * (a + b)),
        (b1_end_x, b1_end_y),
    );

    // Circular arc section, approximated as a kappa cubic for smoothness.
    if arc_measure > 0.01 {
        let cx = corner_x + r * (out_dx - in_dx);
        let cy = corner_y + r * (out_dy - in_dy);

        let base_angle_in = (-out_dy).atan2(-out_dx);
        let mut base_angle_out = in_dy.atan2(in_dx);
        if base_angle_out <= base_angle_in {
            base_angle_out += 2.0 * std::f32::consts::PI;
        }

        let tilt_rad = ((90.0 - arc_measure) / 2.0).to_radians();
        let arc_start = base_angle_in + tilt_rad;
        let arc_end = base_angle_out - tilt_rad;
        let theta = arc_end - arc_start;
        let kappa = (4.0 / 3.0) * (theta / 4.0).tan();

        let arc_end_x = cx + r * arc_end.cos();
        let arc_end_y = cy + r * arc_end.sin();

        // Tangent directions (perpendicular to the radius, in arc direction).
        let t0x = -arc_start.sin();
        let t0y = arc_start.cos();
        let t1x = -arc_end.sin();
        let t1y = arc_end.cos();

        pb.cubic_to(
            (b1_end_x + kappa * r * t0x, b1_end_y + kappa * r * t0y),
            (arc_end_x - kappa * r * t1x, arc_end_y - kappa * r * t1y),
            (arc_end_x, arc_end_y),
        );
    }

    // Second Bezier: arc → flat edge (mirror of the first).
    pb.cubic_to(
        (end_x - out_dx * (a + b), end_y - out_dy * (a + b)),
        (end_x - out_dx * a, end_y - out_dy * a),
        (end_x, end_y),
    );
}

/// Port of the `smoothing > 0` branch of `drawRoundedRect` (helpers.ts).
/// Each corner's smoothing budget is the proportional share of each adjacent
/// edge (`r1/(r1+r2)·len`), taking the smaller of the two edges.
pub(super) fn squircle_path(w: f32, h: f32, radii: [f32; 4], smoothing: f32) -> Path {
    let [tl, tr, br, bl] = radii;

    let edge_budget = |r1: f32, r2: f32, len: f32| {
        let total = r1 + r2;
        if total <= 0.0 {
            len / 2.0
        } else {
            (r1 / total) * len
        }
    };

    let tr_params =
        compute_corner_params(tr, smoothing, edge_budget(tr, tl, w).min(edge_budget(tr, br, h)));
    let br_params =
        compute_corner_params(br, smoothing, edge_budget(br, tr, h).min(edge_budget(br, bl, w)));
    let bl_params =
        compute_corner_params(bl, smoothing, edge_budget(bl, br, w).min(edge_budget(bl, tl, h)));
    let tl_params =
        compute_corner_params(tl, smoothing, edge_budget(tl, bl, h).min(edge_budget(tl, tr, w)));

    let mut pb = PathBuilder::new();
    pb.move_to((tl_params.p, 0.0));
    draw_smoothed_corner(&mut pb, w, 0.0, tr, &tr_params, 1.0, 0.0, 0.0, 1.0);
    draw_smoothed_corner(&mut pb, w, h, br, &br_params, 0.0, 1.0, -1.0, 0.0);
    draw_smoothed_corner(&mut pb, 0.0, h, bl, &bl_params, -1.0, 0.0, 0.0, -1.0);
    draw_smoothed_corner(&mut pb, 0.0, 0.0, tl, &tl_params, 0.0, -1.0, 1.0, 0.0);
    pb.close();
    pb.detach()
}
