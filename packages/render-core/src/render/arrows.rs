// Arrowhead painting (B.5): the per-end heads of a line/arrow polyline,
// ported from the former TS renderer's `drawArrowhead`.
//
// CONSTANTS (TS 1:1): ARROWHEAD_LENGTH = 10, ARROWHEAD_ANGLE = π/6, head
// stroke width 2; all in LOCAL units (ArrowShape draws in local space with
// fixed constants, so heads scale with zoom exactly like the shaft does).
//
// DIRECTION (ArrowShape.ts): the head at an end aims along its ADJACENT
// polyline segment; end head: `drawArrowhead(last, prev)`, start head:
// `drawArrowhead(first, second)`. Both compute `angle = atan2(tip − from)`,
// so a start head's segment direction is the REVERSED first segment and the
// wings extend outward past the start point.
//
// PAINT: heads draw with the SAME prepared skia paint as the stroke they
// belong to (gradient strokes included (TS's solid-only arrow restriction is
// gone, parity matrix §11 bonus)) and the identical blend/opacity chain.
// Heads are drawn AFTER that stroke's shaft, once per visible stroke
// (mirroring ArrowShape.ts's per-stroke loop).
//
// CIRCLE (documented v2 choice: re-baseline class, no TS precedent): the
// `circle` arrowhead exists in the engine model but TS never painted it
// (matrix §11 known gap). v2 paints it as a FILLED circle of radius
// `ARROWHEAD_LENGTH / 2` centered on the endpoint: the natural reading
// (a circle marker), distinct from a stroke-width-dependent round cap.

use skia_safe::{Canvas, Paint, PaintStyle, PathBuilder};

use crate::scene::paint_data::{EndpointKind, PointsData};

/// Wing length in LOCAL units (ArrowShape.ts `ARROWHEAD_LENGTH`).
pub const ARROWHEAD_LENGTH: f32 = 10.0;
/// Wing spread from the segment axis (ArrowShape.ts `ARROWHEAD_ANGLE`).
pub const ARROWHEAD_ANGLE: f32 = std::f32::consts::FRAC_PI_6;
/// Stroke width of the `arrow` head's wings (ArrowShape.ts `width: 2`):
/// fixed, never the shaft's stroke width.
pub const ARROWHEAD_STROKE_WIDTH: f32 = 2.0;

/// Draw both ends' arrowheads (if any) for one polyline, in LOCAL space, with
/// the stroke's prepared paint (shader/alpha/blend already set). TS order:
/// end head first, then start head; cosmetic with one shared paint, kept for
/// parity anyway.
pub fn draw_polyline_arrowheads(canvas: &Canvas, points: &PointsData, head_paint: &Paint) {
    let pts = &points.points;
    if pts.len() < 2 {
        return;
    }
    draw_head(
        canvas,
        points.end_endpoint,
        pts[pts.len() - 1],
        pts[pts.len() - 2],
        head_paint,
    );
    draw_head(canvas, points.start_endpoint, pts[0], pts[1], head_paint);
}

/// One head at `tip`, aimed along the segment `from → tip`
/// (ArrowShape.ts `drawArrowhead(tipX, tipY, fromX, fromY, …)`).
fn draw_head(
    canvas: &Canvas,
    kind: EndpointKind,
    tip: (f32, f32),
    from: (f32, f32),
    base_paint: &Paint,
) {
    match kind {
        // Round caps belong to the shaft geometry, not the marker pass.
        EndpointKind::None | EndpointKind::Round => {}
        EndpointKind::Arrow => {
            // Two OPEN wing lines from the tip, at ±ARROWHEAD_ANGLE off the
            // reversed segment direction (TS: moveTo(tip); lineTo(wing) ×2:
            // never a closed/filled triangle).
            #[cfg(not(feature = "blood"))]
            let wings = {
                let angle = (tip.1 - from.1).atan2(tip.0 - from.0);
                [-1.0f32, 1.0].map(|sign| {
                    let wing = angle + sign * ARROWHEAD_ANGLE;
                    (
                        tip.0 - ARROWHEAD_LENGTH * wing.cos(),
                        tip.1 - ARROWHEAD_LENGTH * wing.sin(),
                    )
                })
            };
            #[cfg(feature = "blood")]
            let wings = arrow_wings(tip, from);
            let mut pb = PathBuilder::new();
            for wing in wings {
                pb.move_to(tip).line_to(wing);
            }
            let mut paint = base_paint.clone();
            paint.set_style(PaintStyle::Stroke);
            paint.set_stroke_width(ARROWHEAD_STROKE_WIDTH);
            canvas.draw_path(&pb.detach(), &paint);
        }
        EndpointKind::Circle => {
            // Filled dot; see the module's CIRCLE note (documented v2 choice).
            let mut paint = base_paint.clone();
            paint.set_style(PaintStyle::Fill);
            canvas.draw_circle(tip, ARROWHEAD_LENGTH / 2.0, &paint);
        }
    }
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_arrow_wings(
        tx: f32,
        ty: f32,
        sx: f32,
        sy: f32,
        length: f32,
        spread: f32,
        points: *mut f32,
        points_len: usize,
    );
}

#[cfg(feature = "blood")]
fn arrow_wings(tip: (f32, f32), from: (f32, f32)) -> [(f32, f32); 2] {
    let mut points = [0.0; 4];
    // SAFETY: points is an exclusive, initialized output of the stated length.
    crate::blood::checked(|| unsafe {
        crystal_paint_arrow_wings(
            tip.0,
            tip.1,
            from.0,
            from.1,
            ARROWHEAD_LENGTH,
            ARROWHEAD_ANGLE,
            points.as_mut_ptr(),
            points.len(),
        )
    });
    [(points[0], points[1]), (points[2], points[3])]
}
