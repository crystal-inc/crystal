//! Skia → krilla primitive converters shared by the walk / body / text / paint
//! passes: affine matrices, path geometry (with conic→quad approximation), colors
//! (rgb + straight alpha), the `NormalizedF32` clamp, and the line-cap map. No
//! bezier math is re-derived here — Skia's own `convert_conic_to_quads` is reused.

use krilla::color::rgb;
use krilla::geom::{Path as KPath, PathBuilder as KPathBuilder, Transform as KTransform};
use krilla::num::NormalizedF32;
use krilla::paint::LineCap as KLineCap;

use skia_safe::{Matrix, Path, PathVerb, Point};

use crate::scene::paint_data::StrokeCap;

/// Subdivision power for approximating a Skia conic (rounded-rect / ellipse arcs)
/// as quads when translating to krilla, which has no native conic. `4` → up to 16
/// quads per conic — well under a pixel of error at any export size.
const CONIC_POW2: usize = 4;

/// Convert a Skia affine `Matrix` to a krilla `Transform`. `local_matrix` is pure
/// affine (no perspective), so the six affine components map directly.
pub(super) fn matrix_to_krilla(m: &Matrix) -> KTransform {
    KTransform::from_row(
        m.scale_x(),
        m.skew_y(),
        m.skew_x(),
        m.scale_y(),
        m.translate_x(),
        m.translate_y(),
    )
}

/// Convert a Skia `Path` to a krilla `Path`, reusing render-core's own silhouette
/// / bezier geometry verbatim. Skia conics (rounded-rect / ellipse arcs) have no
/// krilla analog, so they are approximated as quads via Skia's own
/// `convert_conic_to_quads` — no bezier math is re-derived here. `None` for an
/// empty path.
pub(super) fn path_to_krilla(path: &Path) -> Option<KPath> {
    if path.is_empty() {
        return None;
    }
    let mut pb = KPathBuilder::new();
    let mut quad_buf = [Point::default(); 1 + 2 * (1 << CONIC_POW2)];
    for rec in path.iter() {
        let pts = rec.points();
        match rec.verb() {
            PathVerb::Move => {
                if let Some(p) = pts.first() {
                    pb.move_to(p.x, p.y);
                }
            }
            PathVerb::Line => {
                if pts.len() >= 2 {
                    pb.line_to(pts[1].x, pts[1].y);
                }
            }
            PathVerb::Quad => {
                if pts.len() >= 3 {
                    pb.quad_to(pts[1].x, pts[1].y, pts[2].x, pts[2].y);
                }
            }
            PathVerb::Conic => {
                if pts.len() >= 3 {
                    let w = rec.conic_weight();
                    if let Some(n) = Path::convert_conic_to_quads(
                        pts[0],
                        pts[1],
                        pts[2],
                        w,
                        &mut quad_buf,
                        CONIC_POW2,
                    ) {
                        for i in 0..n {
                            let c = quad_buf[1 + 2 * i];
                            let e = quad_buf[2 + 2 * i];
                            pb.quad_to(c.x, c.y, e.x, e.y);
                        }
                    }
                }
            }
            PathVerb::Cubic => {
                if pts.len() >= 4 {
                    pb.cubic_to(pts[1].x, pts[1].y, pts[2].x, pts[2].y, pts[3].x, pts[3].y);
                }
            }
            PathVerb::Close => pb.close(),
        }
    }
    pb.finish()
}

/// A krilla `rgb::Color` from a straight-alpha `0xRRGGBBAA` (alpha dropped — it
/// rides on the fill/stroke/stop opacity instead).
pub(super) fn rgb_of(rgba: u32) -> rgb::Color {
    rgb::Color::new(
        ((rgba >> 24) & 0xff) as u8,
        ((rgba >> 16) & 0xff) as u8,
        ((rgba >> 8) & 0xff) as u8,
    )
}

/// The straight alpha channel of a `0xRRGGBBAA`, normalized to [0, 1].
pub(super) fn alpha_of(rgba: u32) -> f32 {
    (rgba & 0xff) as f32 / 255.0
}

/// Clamp `v` into a krilla `NormalizedF32` (never panics: the clamp guarantees
/// the [0, 1] domain).
pub(super) fn norm(v: f32) -> NormalizedF32 {
    NormalizedF32::new(v.clamp(0.0, 1.0)).unwrap_or(NormalizedF32::ZERO)
}

/// Map a scene dash cap to a krilla line cap.
pub(super) fn line_cap_of(cap: StrokeCap) -> KLineCap {
    match cap {
        StrokeCap::Butt => KLineCap::Butt,
        StrokeCap::Round => KLineCap::Round,
        StrokeCap::Square => KLineCap::Square,
    }
}
