//! Small code-native drawing primitives shared by otherwise independent render
//! passes. Primitives own mechanics only; every visual value is supplied by the
//! caller so Slice, chrome, and future consumers cannot accidentally share a
//! product style.

use skia_safe::{Canvas, Color, Paint, PathBuilder, Point, Rect};

use crate::render::geometry::budgeted_corner_radii;
use crate::render::strokes::set_stroke_geometry;
use crate::scene::paint_data::StrokeCap;

pub(crate) struct DashedRoundedRect {
    pub rect: Rect,
    pub corner_radius: f32,
    pub dash_length: f32,
    pub gap_length: f32,
    pub stroke_width: f32,
    pub color: Color,
    pub opacity: f32,
    pub anti_alias: bool,
}

/// Draw a deterministic clockwise dashed rounded rectangle. This helper has no
/// screen/world-unit policy and no visual defaults; callers convert their own
/// values into the coordinate space of `rect` before invoking it.
pub(crate) fn draw_dashed_rounded_rect(canvas: &Canvas, props: &DashedRoundedRect) {
    let rect = props.rect;
    if !rect.is_finite()
        || rect.width() <= 0.0
        || rect.height() <= 0.0
        || !props.corner_radius.is_finite()
        || !props.dash_length.is_finite()
        || props.dash_length <= 0.0
        || !props.gap_length.is_finite()
        || props.gap_length <= 0.0
        || !props.stroke_width.is_finite()
        || props.stroke_width <= 0.0
        || !props.opacity.is_finite()
        || props.opacity <= 0.0
    {
        return;
    }

    let radius = props.corner_radius.max(0.0);
    let radii = budgeted_corner_radii(rect.width(), rect.height(), [radius; 4]);

    let mut paint = Paint::default();
    paint.set_anti_alias(props.anti_alias);
    paint.set_color(props.color);
    paint.set_alpha_f(paint.alpha_f() * props.opacity.clamp(0.0, 1.0));
    // No dash path effect: dashes are laid out below. Handed a dashed curve,
    // Ganesh has no GPU renderer for it and rasterizes a CPU coverage mask of
    // the whole outline, then uploads it, on every frame the outline is drawn,
    // and chrome is redrawn on every frame of a zoom or pan. Pre-dashing the
    // path does not help: an anti-aliased stroke of an arbitrary path takes the
    // same software route. A stroked line and a stroked circular arc are both
    // drawn analytically on the GPU, so each dash is drawn as exactly one.
    set_stroke_geometry(&mut paint, props.stroke_width, StrokeCap::Butt, None);

    // Cull pieces the clip cannot show. The piece's bounds are widened by the
    // stroke, not the clip: a straight dash's own bounds have zero height (or
    // width), and Skia treats an empty rect as intersecting nothing.
    // Lay out only the dashes the clip can show. Dashes are a fixed screen
    // length, so a deep zoom on a large box puts tens of thousands of them on
    // its outline; walking all of them per tile and per chrome frame dominated
    // the frame. Widened by the stroke so a dash just outside still paints its
    // half of the line.
    let reach = props.stroke_width;
    let window = canvas
        .local_clip_bounds()
        .map(|bounds| bounds.with_outset((reach, reach)));
    for piece in rounded_rect_dashes(rect, radii, props.dash_length, props.gap_length, window) {
        match piece {
            DashPiece::Line(from, to) => {
                canvas.draw_line(from, to, &paint);
            }
            DashPiece::Corner(from, corner, to) => {
                // At most one per sharp corner; small enough that whichever
                // renderer Ganesh picks for it costs nothing.
                let mut legs = PathBuilder::new();
                legs.move_to(from).line_to(corner).line_to(to);
                canvas.draw_path(&legs.detach(), &paint);
            }
            DashPiece::Arc {
                oval,
                start_deg,
                sweep_deg,
            } => {
                canvas.draw_arc(oval, start_deg, sweep_deg, false, &paint);
            }
        }
    }
}

/// One dash of a dashed rounded rectangle: a straight piece of an edge, or a
/// piece of a corner's circular arc.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum DashPiece {
    Line(Point, Point),
    /// A dash running through a sharp (zero-radius) corner: two legs meeting
    /// at the corner, drawn as one mitred polyline as Skia's dash would.
    Corner(Point, Point, Point),
    Arc {
        oval: Rect,
        start_deg: f32,
        sweep_deg: f32,
    },
}

#[cfg(test)]
impl DashPiece {
    fn bounds(&self) -> Rect {
        match *self {
            DashPiece::Line(a, b) => {
                Rect::new(a.x.min(b.x), a.y.min(b.y), a.x.max(b.x), a.y.max(b.y))
            }
            DashPiece::Corner(a, c, b) => Rect::new(
                a.x.min(b.x).min(c.x),
                a.y.min(b.y).min(c.y),
                a.x.max(b.x).max(c.x),
                a.y.max(b.y).max(c.y),
            ),
            DashPiece::Arc { oval, .. } => oval,
        }
    }
}

/// The dashes Skia's dash effect lays along `add_rrect(rect, CW, start 0)`:
/// the contour starts where the top edge leaves the top-left corner and runs
/// clockwise (top edge, top-right arc, right edge, …, top-left arc), dashes
/// start "on" at distance 0 with phase 0, and arc length is measured along the
/// true circle. `radii` are the budgeted `[tl, tr, br, bl]` corner radii.
#[cfg(not(feature = "blood"))]
pub(crate) fn rounded_rect_dashes(
    rect: Rect,
    radii: [f32; 4],
    dash: f32,
    gap: f32,
    window: Option<Rect>,
) -> Vec<DashPiece> {
    let [tl, tr, br, bl] = radii.map(|r| r.max(0.0));
    let (l, t, r, b) = (rect.left, rect.top, rect.right, rect.bottom);
    // Each segment: a line (from, to) or a quarter arc (centre, radius, start
    // angle in degrees, clockwise in Skia's y-down space).
    enum Seg {
        Line(Point, Point),
        Arc(Point, f32, f32),
    }
    let segs = [
        Seg::Line(Point::new(l + tl, t), Point::new(r - tr, t)),
        Seg::Arc(Point::new(r - tr, t + tr), tr, 270.0),
        Seg::Line(Point::new(r, t + tr), Point::new(r, b - br)),
        Seg::Arc(Point::new(r - br, b - br), br, 0.0),
        Seg::Line(Point::new(r - br, b), Point::new(l + bl, b)),
        Seg::Arc(Point::new(l + bl, b - bl), bl, 90.0),
        Seg::Line(Point::new(l, b - bl), Point::new(l, t + tl)),
        Seg::Arc(Point::new(l + tl, t + tl), tl, 180.0),
    ];
    let period = dash + gap;
    let mut pieces = Vec::new();
    // Distance along the contour where the current segment begins.
    let mut offset = 0.0f32;
    for seg in &segs {
        let len = match *seg {
            Seg::Line(a, b) => ((b.x - a.x).powi(2) + (b.y - a.y).powi(2)).sqrt(),
            Seg::Arc(_, radius, _) => radius * std::f32::consts::FRAC_PI_2,
        };
        if len <= 0.0 {
            continue;
        }
        // The part of this segment (distance from its start) the window shows;
        // the dash phase stays measured from the contour's start.
        let shown = match (seg, window) {
            (_, None) => Some((0.0, len)),
            (&Seg::Line(a, b), Some(w)) => line_span_in(a, b, len, w),
            (&Seg::Arc(centre, radius, _), Some(w)) => {
                let oval = Rect::new(
                    centre.x - radius,
                    centre.y - radius,
                    centre.x + radius,
                    centre.y + radius,
                );
                Rect::intersects(&w, oval.with_outset((0.5, 0.5))).then_some((0.0, len))
            }
        };
        let Some((lo, hi)) = shown else {
            offset += len;
            continue;
        };
        // The first dash period that can overlap the shown part.
        let mut k = ((offset + lo) / period).floor();
        loop {
            let on_start = k * period;
            let on_end = on_start + dash;
            if on_start >= offset + hi {
                break;
            }
            let from = on_start.max(offset) - offset;
            let to = on_end.min(offset + len) - offset;
            if to > from {
                match *seg {
                    Seg::Line(a, b) => {
                        let at = |d: f32| {
                            let f = d / len;
                            Point::new(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f)
                        };
                        pieces.push(DashPiece::Line(at(from), at(to)));
                    }
                    Seg::Arc(centre, radius, start) => {
                        let deg = 90.0 / len;
                        pieces.push(DashPiece::Arc {
                            oval: Rect::new(
                                centre.x - radius,
                                centre.y - radius,
                                centre.x + radius,
                                centre.y + radius,
                            ),
                            start_deg: start + from * deg,
                            sweep_deg: (to - from) * deg,
                        });
                    }
                }
            }
            k += 1.0;
        }
        offset += len;
    }
    join_sharp_corners(pieces)
}

/// The distance range `[lo, hi]` along the segment `a → b` (of length `len`)
/// that lies inside `window`, or `None` when none of it does (Liang–Barsky).
#[cfg(not(feature = "blood"))]
fn line_span_in(a: Point, b: Point, len: f32, window: Rect) -> Option<(f32, f32)> {
    let (mut t0, mut t1) = (0.0f32, 1.0f32);
    for (p, d, min, max) in [
        (a.x, b.x - a.x, window.left, window.right),
        (a.y, b.y - a.y, window.top, window.bottom),
    ] {
        if d == 0.0 {
            if p < min || p > max {
                return None;
            }
            continue;
        }
        let (mut e0, mut e1) = ((min - p) / d, (max - p) / d);
        if e0 > e1 {
            std::mem::swap(&mut e0, &mut e1);
        }
        t0 = t0.max(e0);
        t1 = t1.min(e1);
        if t0 > t1 {
            return None;
        }
    }
    Some((t0 * len, t1 * len))
}

/// Rejoin a dash that a zero-radius corner split into two straight legs.
#[cfg(not(feature = "blood"))]
fn join_sharp_corners(pieces: Vec<DashPiece>) -> Vec<DashPiece> {
    let mut joined: Vec<DashPiece> = Vec::with_capacity(pieces.len());
    for piece in pieces {
        if let (Some(DashPiece::Line(a, corner)), DashPiece::Line(start, b)) =
            (joined.last().copied(), piece)
        {
            if (corner - start).length() < 1e-4 {
                *joined.last_mut().unwrap() = DashPiece::Corner(a, corner, b);
                continue;
            }
        }
        joined.push(piece);
    }
    joined
}

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodDashRect {
    left: f32,
    top: f32,
    right: f32,
    bottom: f32,
}

#[cfg(feature = "blood")]
impl From<Rect> for BloodDashRect {
    fn from(r: Rect) -> Self {
        Self {
            left: r.left,
            top: r.top,
            right: r.right,
            bottom: r.bottom,
        }
    }
}

#[cfg(feature = "blood")]
#[repr(C)]
#[derive(Clone, Copy)]
struct BloodDashPiece {
    coords: [f32; 6],
    kind: u8,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_rounded_dashes(
        rect: *const BloodDashRect,
        tl: f32,
        tr: f32,
        br: f32,
        bl: f32,
        dash: f32,
        gap: f32,
        window: *const BloodDashRect,
        has_window: bool,
        context: u64,
    );
}

#[cfg(feature = "blood")]
#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_paint_append_dashes(
    context: u64,
    pieces: *const BloodDashPiece,
    count: usize,
) {
    if count == 0 {
        return;
    }
    // SAFETY: the caller keeps the output live and exclusively available to
    // the callback, while Blood lends its independent, initialized piece slice.
    unsafe {
        let output = &mut *(context as *mut Vec<BloodDashPiece>);
        output.extend_from_slice(std::slice::from_raw_parts(pieces, count));
    }
}

#[cfg(feature = "blood")]
pub(crate) fn rounded_rect_dashes(
    rect: Rect,
    [tl, tr, br, bl]: [f32; 4],
    dash: f32,
    gap: f32,
    window: Option<Rect>,
) -> Vec<DashPiece> {
    let mut output = Vec::<BloodDashPiece>::new();
    let context = (&mut output as *mut Vec<BloodDashPiece>) as u64;
    let bounds = BloodDashRect::from(window.unwrap_or_default());
    // SAFETY: both input rects are live, and the callback context is exclusive
    // for the duration of this synchronous call.
    crate::blood::checked(|| unsafe {
        crystal_paint_rounded_dashes(
            &rect.into(),
            tl,
            tr,
            br,
            bl,
            dash,
            gap,
            &bounds,
            window.is_some(),
            context,
        )
    });
    output
        .into_iter()
        .map(|piece| {
            let [a, b, c, d, e, f] = piece.coords;
            match piece.kind {
                0 => DashPiece::Line(Point::new(a, b), Point::new(c, d)),
                1 => DashPiece::Corner(Point::new(a, b), Point::new(c, d), Point::new(e, f)),
                2 => DashPiece::Arc {
                    oval: Rect::new(a, b, c, d),
                    start_deg: e,
                    sweep_deg: f,
                },
                _ => unreachable!("invalid Blood dash piece"),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use skia_safe::{dash_path_effect, ContourMeasureIter, PathBuilder, PathDirection, StrokeRec};

    use crate::render::geometry::rrect_with_radii;

    /// (start point, length) of every dash Skia's own dash effect produces.
    fn skia_dashes(rect: Rect, radii: [f32; 4], dash: f32, gap: f32) -> Vec<(Point, f32)> {
        let path = PathBuilder::new()
            .add_rrect(rrect_with_radii(rect, radii), PathDirection::CW, Some(0))
            .detach();
        let effect = dash_path_effect::new(&[dash, gap], 0.0).unwrap();
        let mut paint = Paint::default();
        paint.set_style(skia_safe::PaintStyle::Stroke);
        paint.set_stroke_width(1.0);
        // Measured finely: at the default resolution Skia flattens a corner into
        // chords half a unit off the true circle, which is its error, not ours.
        let stroke = StrokeRec::from_paint(&paint, None, 64.0);
        let (mut dashed, _) = effect
            .filter_path(&path, &stroke, rect.with_outset((10.0, 10.0)))
            .unwrap();
        let dashed = dashed.detach();
        let mut out = Vec::new();
        for contour in ContourMeasureIter::new(&dashed, false, 64.0) {
            // A sharp rectangle's closing edge leaves Skia a sliver of a dash a
            // fraction of a unit long inside the gap at the closing point; it
            // paints nothing a viewer could see and has no dash of its own.
            if contour.length() < 0.5 {
                continue;
            }
            let (start, _) = contour.pos_tan(0.0).unwrap();
            out.push((start, contour.length()));
        }
        out
    }

    /// The same, for the pieces laid out here. Skia keeps a dash one contour
    /// through a smooth join (an edge into a corner arc, the closing point of a
    /// rounded contour) and splits it at a sharp corner; join exactly there.
    fn our_dashes(rect: Rect, radii: [f32; 4], dash: f32, gap: f32) -> Vec<(Point, f32)> {
        // (start, length, end, ends on an arc, starts on an arc)
        let mut out: Vec<(Point, f32, Point, bool, bool)> = Vec::new();
        for piece in rounded_rect_dashes(rect, radii, dash, gap, None) {
            let (start, end, len, arc) = match piece {
                DashPiece::Line(a, b) => (
                    a,
                    b,
                    ((b.x - a.x).powi(2) + (b.y - a.y).powi(2)).sqrt(),
                    false,
                ),
                DashPiece::Corner(a, c, b) => (a, b, (c - a).length() + (b - c).length(), false),
                DashPiece::Arc {
                    oval,
                    start_deg,
                    sweep_deg,
                } => {
                    let c = oval.center();
                    let r = oval.width() / 2.0;
                    let at = |deg: f32| {
                        let a = deg.to_radians();
                        Point::new(c.x + r * a.cos(), c.y + r * a.sin())
                    };
                    (
                        at(start_deg),
                        at(start_deg + sweep_deg),
                        r * sweep_deg.to_radians(),
                        true,
                    )
                }
            };
            match out.last_mut() {
                Some(last) if (last.2 - start).length() < 1e-3 && (last.3 || arc) => {
                    last.1 += len;
                    last.2 = end;
                    last.3 = arc;
                }
                _ => out.push((start, len, end, arc, arc)),
            }
        }
        if out.len() > 1 {
            let (first, last) = (out[0], out[out.len() - 1]);
            if (last.2 - first.0).length() < 1e-3 && (last.3 || first.4) {
                out.remove(0);
                let last = out.last_mut().unwrap();
                last.1 += first.1;
                last.2 = first.2;
            }
        }
        out.into_iter().map(|(s, l, ..)| (s, l)).collect()
    }

    #[test]
    fn lays_dashes_where_skias_dash_effect_does() {
        for (rect, radius, dash, gap) in [
            (Rect::from_xywh(10.0, 20.0, 300.0, 120.0), 12.0, 6.0, 4.0),
            (Rect::from_xywh(0.0, 0.0, 57.3, 41.9), 5.0, 3.0, 2.5),
            (Rect::from_xywh(-40.0, 5.0, 900.0, 600.0), 0.0, 10.0, 6.0),
            (Rect::from_xywh(0.0, 0.0, 40.0, 40.0), 20.0, 4.0, 4.0),
        ] {
            let radii = budgeted_corner_radii(rect.width(), rect.height(), [radius; 4]);
            let skia = skia_dashes(rect, radii, dash, gap);
            let ours = our_dashes(rect, radii, dash, gap);
            assert_eq!(ours.len(), skia.len(), "dash count for {rect:?} r={radius}");
            // Skia emits the contour's first dash last; same dash, other order.
            let mut skia = skia;
            if let Some(first) = skia
                .iter()
                .position(|(p, _)| (*p - ours[0].0).length() < 0.05)
            {
                skia.rotate_left(first);
            }
            for ((a, la), (b, lb)) in ours.iter().zip(&skia) {
                assert!((*a - *b).length() < 0.05, "start {a:?} vs {b:?}");
                assert!((la - lb).abs() < 0.05, "length {la} vs {lb}");
            }
        }
    }

    /// A dash as straight legs and arcs, for comparing layouts piece by piece.
    fn legs(pieces: Vec<DashPiece>) -> Vec<DashPiece> {
        let mut out = Vec::new();
        for piece in pieces {
            match piece {
                DashPiece::Corner(a, c, b) => {
                    out.push(DashPiece::Line(a, c));
                    out.push(DashPiece::Line(c, b));
                }
                other => out.push(other),
            }
        }
        out
    }

    fn same_piece(x: &DashPiece, y: &DashPiece) -> bool {
        let close = |p: Point, q: Point| (p - q).length() < 1e-3;
        match (x, y) {
            (DashPiece::Line(a, b), DashPiece::Line(c, d)) => close(*a, *c) && close(*b, *d),
            (
                DashPiece::Arc {
                    oval: o1,
                    start_deg: s1,
                    sweep_deg: w1,
                },
                DashPiece::Arc {
                    oval: o2,
                    start_deg: s2,
                    sweep_deg: w2,
                },
            ) => o1 == o2 && (s1 - s2).abs() < 1e-3 && (w1 - w2).abs() < 1e-3,
            _ => false,
        }
    }

    /// Closed overlap: a straight dash has zero-height (or zero-width) bounds.
    fn touches(piece: &DashPiece, w: Rect) -> bool {
        let b = match piece {
            DashPiece::Arc { oval, .. } => oval.with_outset((0.5, 0.5)),
            other => other.bounds(),
        };
        b.left <= w.right && b.right >= w.left && b.top <= w.bottom && b.bottom >= w.top
    }

    #[test]
    fn a_window_lays_out_exactly_the_dashes_it_can_show() {
        let cases = [
            (Rect::new(0.0, 0.0, 5000.0, 3000.0), [6.0; 4]),
            (Rect::new(-40.0, 10.0, 900.5, 77.25), [0.0; 4]),
            (Rect::new(0.0, 0.0, 300.0, 300.0), [150.0, 0.0, 20.0, 3.0]),
        ];
        let windows = [
            Rect::new(100.0, -5.0, 612.0, 507.0),
            Rect::new(4990.0, 1000.0, 5010.0, 1400.0),
            Rect::new(-100.0, -100.0, 10.0, 10.0),
            Rect::new(2000.0, 1000.0, 2400.0, 1400.0),
            Rect::new(250.0, 250.0, 400.0, 400.0),
        ];
        for (rect, radii) in cases {
            let radii = budgeted_corner_radii(rect.width(), rect.height(), radii);
            let full = legs(rounded_rect_dashes(rect, radii, 10.0, 5.0, None));
            for w in windows {
                let shown = legs(rounded_rect_dashes(rect, radii, 10.0, 5.0, Some(w)));
                // Nothing the full layout does not have…
                for p in &shown {
                    assert!(
                        full.iter().any(|f| same_piece(f, p)),
                        "{rect:?} {w:?}: extra {p:?}"
                    );
                }
                // …and every dash the window can show.
                for f in full.iter().filter(|f| touches(f, w)) {
                    assert!(
                        shown.iter().any(|p| same_piece(f, p)),
                        "{rect:?} {w:?}: missing {f:?}"
                    );
                }
                assert!(shown.len() <= full.iter().filter(|f| touches(f, w)).count() + 8);
            }
        }
    }
}
