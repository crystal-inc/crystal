// Stroke pass (B.4): the three stroke alignments, center / inside / outside,
// plus dashing, painted over the SAME local-space silhouette the fill pass
// uses (`render/geometry.rs`), in stroke-array order with the fill pass's
// opacity/blend chain.
//
// STROKE-ALIGNMENT MECHANICS:
//   * CENTER:  plain `PaintStyle::Stroke` draw of the silhouette at `width`.
//   * INSIDE:  stroke at 2× width, clipped to the silhouette
//     (`ClipOp::Intersect`); the outer half of the doubled band is clipped
//     away, leaving exactly `width` inside the outline.
//   * OUTSIDE: stroke at 2× width into an offscreen layer, then erase the
//     shape's interior with `BlendMode::Clear`, leaving exactly `width`
//     outside the outline. Rect-family shapes (plain rrect silhouette, no
//     squircle smoothing) take a `draw_drrect(outer, inner)` fast path
//     instead (no layer).
//   NOT HANDLED HERE: no blur/sigma plumbing (effects are B.5), and
//   dash intervals are NEVER derived from the doubled stroke width; see the
//   dash note below. Folding dashing into the stroke paint would make it see
//   the doubled width.
//
// DASH (decision D7): intervals are arc length along the NOMINAL silhouette;
// alignment shifts the stroke's THICKNESS placement only, never the dash
// pattern's path. Skia's `dash_path_effect` dashes the contour BEFORE
// stroking, so passing the nominal intervals unchanged with the doubled
// inside/outside width keeps the rhythm identical across alignments (pinned
// by the inside-vs-center pixel-compare test). We do NOT fit-normalize
// the pattern to close the contour: a dash can straddle
// the path seam. The v2 wire now carries PER-STROKE dash (`stroke.dash` +
// `stroke.dash_phase` + `stroke.cap`): the paint walk builds each stroke's
// `DashPattern` from those fields. The optional `dash` override argument still
// exists for B.6's slice marker + tests (a SHAPE-WIDE dash applied to every
// stroke); when `None`, each stroke uses its own wire dash.
//
// OPEN PATHS (parity matrix §3): inside/outside on
// an open contour degrade to CENTER. There is no interior to clip against
// or erase. A `path` kind mixing closed and open sub-paths counts as closed
// iff ALL sub-paths are closed (documented simplification).
//
// ARROWHEADS (B.5): NOTE a dashed arrow SHAFT is newly reachable in v2 (TS
// ArrowShape bypassed drawStrokes entirely, so arrows were never dashed);
// a re-baseline superset, heads stay solid via the pre-dash paint clone.
// An arrow's per-end heads draw here, AFTER each stroke's
// shaft and with that stroke's paint (`render/arrows.rs`: the ArrowShape.ts
// port; constants + direction + the documented `circle` choice live there).
//
// OUTSIDE CORNERS: a ROUNDED corner's outer radius grows by the
// stroke width (`r + w`); a SHARP (r = 0) corner stays sharp. Unconditional
// `r + w` would round the outer corners of sharp rects, diverging from our
// own layer route (whose default miter join keeps sharp
// corners sharp).

use skia_safe::{
    canvas::SaveLayerRec, dash_path_effect, paint::Cap as SkCap, BlendMode as SkBlend, Canvas,
    ClipOp, Paint, PaintStyle, Path, PathBuilder, PathOp, RRect, Rect,
};

use crate::render::arrows::draw_polyline_arrowheads;
use crate::render::geometry::{
    bezier_path, budgeted_corner_radii, rrect_with_radii, silhouette, silhouette_is_closed,
};
use crate::render::lod::EdgeAntiAlias;
use crate::render::paints::{apply_user_blend, skia_paint};
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::paint_data::{
    BlendMode, EndpointKind, PointsData, Stroke, StrokeCap, StrokePosition,
};
use crate::scene::shape::{Kind, Shape};

/// Map our wire `StrokeCap` to Skia's `PaintCap`.
fn skia_cap(cap: StrokeCap) -> SkCap {
    match cap {
        StrokeCap::Butt => SkCap::Butt,
        StrokeCap::Round => SkCap::Round,
        StrokeCap::Square => SkCap::Square,
    }
}

/// Dash pattern in NOMINAL silhouette arc-length units (D7: never scaled by
/// the alignment's width doubling). `intervals` follows Skia's contract: even
/// count of on/off lengths; `phase` is the offset into the pattern at the
/// contour start. INTERNAL API: not on the v2 wire (see module note).
#[derive(Clone, Copy, Debug)]
pub struct DashPattern<'a> {
    pub intervals: &'a [f32],
    pub phase: f32,
}

/// Draw every VISIBLE stroke of one shape into `canvas` (whose matrix already
/// carries the tile transform AND the shape's world matrix) in LOCAL space:
/// the un-dashed entry the tile paint walk calls (the wire has no dash).
pub fn draw_shape_strokes(
    canvas: &Canvas,
    shape: &Shape,
    eff: &EffectiveLocal,
    world_opacity: f32,
    flatten_gradients: bool,
    edges: EdgeAntiAlias,
) {
    draw_shape_strokes_dashed(
        canvas,
        shape,
        eff,
        world_opacity,
        flatten_gradients,
        edges,
        None,
    );
}

/// `draw_shape_strokes` with an optional dash pattern applied to EVERY stroke
/// of the shape (B.6's slice marker; tests). Strokes paint in ARRAY order
/// (bottom-to-top, same anti-grouping rule as fills), each with its own blend
/// mode; the opacity chain is identical to the fill pass:
/// `skia_paint(paint, stroke.opacity, …)` × `world_opacity`.
#[allow(clippy::too_many_arguments)]
pub fn draw_shape_strokes_dashed(
    canvas: &Canvas,
    shape: &Shape,
    eff: &EffectiveLocal,
    world_opacity: f32,
    flatten_gradients: bool,
    edges: EdgeAntiAlias,
    dash: Option<DashPattern>,
) {
    if !shape.strokes.iter().any(|s| s.visible && s.width > 0.0) {
        return; // cheap skip before building the silhouette
    }
    let Some(path) = silhouette(shape, eff) else {
        return;
    };
    let closed = silhouette_is_closed(shape);
    // Arrowheads (B.5, ArrowShape.ts): data-driven off the polyline's per-end
    // kinds; only line/arrow carry `points`, and the wire writes
    // ENDPOINT_NONE for lines, so this fires for arrows with heads only.
    let heads = shape.points.as_ref().filter(|p| {
        p.points.len() >= 2
            && (p.start_endpoint != EndpointKind::None || p.end_endpoint != EndpointKind::None)
    });

    for stroke in shape.strokes.iter().filter(|s| s.visible && s.width > 0.0) {
        // A program paint is a fill-only concept: a stroke with one draws
        // nothing (the wire carries it; the renderer refuses it here).
        if matches!(
            stroke.paint,
            crate::scene::paint_data::Paint::Program { .. }
        ) {
            continue;
        }
        // PAINT BREAKDOWN: one stroke pass drawn.
        crate::metrics::with_paint(|p| p.strokes = p.strokes.saturating_add(1));
        // The stroke's blend is applied via `apply_user_blend` at EACH paint
        // site below (not precomputed as a native mode) so linear-burn (which
        // rides a custom blender, not a `SkBlendMode`) is honored on every
        // route: per-side fill, alignment arms, arrowheads, and the outside layer.
        // Effective dash: the shape-wide override (slice marker / tests) wins;
        // otherwise the stroke's own wire dash (empty = solid).
        let effective_dash: Option<DashPattern> = if let Some(d) = dash {
            Some(d)
        } else if !stroke.dash.is_empty() {
            Some(DashPattern {
                intervals: &stroke.dash,
                phase: stroke.dash_phase,
            })
        } else {
            None
        };
        let plan = stroke_plan(shape, stroke, closed, effective_dash.is_some());
        let mut paint = skia_paint(
            &stroke.paint,
            stroke.opacity,
            eff.w,
            eff.h,
            flatten_gradients,
            edges.for_thickness(plan.thickness),
        );
        paint.set_alpha_f(paint.alpha_f() * world_opacity);

        // PER-SIDE stroke (task 4.7): the engine transported a precomputed
        // even-odd `[outer, inner]` border contour; FILL it with the stroke
        // paint instead of Skia-stroking the silhouette. This is the ONE
        // seam that makes different top/right/bottom/left widths (and CSS
        // elliptical corners) paint seamlessly; render-core re-derives no
        // geometry. No dash on a filled ring, no arrowheads (rect-only). A
        // uniform stroke (`None`) falls through to the alignment arms below,
        // byte-identical to before.
        if plan.route == StrokeRoute::Border {
            let contour = stroke
                .border_contour
                .as_ref()
                .expect("border route requires a contour");
            let border = bezier_path(contour, 0.0); // 0.0 threshold = no LOD (identity)
            apply_user_blend(&mut paint, stroke.blend_mode);
            paint.set_style(PaintStyle::Fill);
            canvas.draw_path(&border, &paint);
            continue;
        }

        // Clone the prepared paint for this stroke's arrowheads BEFORE the
        // alignment arms mutate it (style/width/dash); heads draw after the
        // shaft below, once per stroke (the ArrowShape.ts per-stroke loop),
        // with the same shader/opacity chain: gradients included.
        let head_paint = heads.map(|_| {
            let mut p = paint.clone();
            apply_user_blend(&mut p, stroke.blend_mode);
            p
        });

        let cap = stroke.cap;

        match plan.route {
            StrokeRoute::Center => {
                apply_user_blend(&mut paint, stroke.blend_mode);
                set_stroke_geometry(&mut paint, plan.width, cap, effective_dash);
                if let Some(points) = heads.filter(|p| {
                    p.start_endpoint == EndpointKind::Round || p.end_endpoint == EndpointKind::Round
                }) {
                    if let Some(outline) = stroke_outline(&path, &paint, Some(points)) {
                        paint.set_style(PaintStyle::Fill);
                        paint.set_path_effect(None);
                        canvas.draw_path(&outline, &paint);
                    } else {
                        canvas.draw_path(&path, &paint);
                    }
                } else {
                    canvas.draw_path(&path, &paint);
                }
            }
            StrokeRoute::Inside => {
                apply_user_blend(&mut paint, stroke.blend_mode);
                set_stroke_geometry(&mut paint, plan.width, cap, effective_dash);
                canvas.save();
                canvas.clip_path(&path, ClipOp::Intersect, true);
                canvas.draw_path(&path, &paint);
                canvas.restore();
            }
            StrokeRoute::OutsideRing => {
                let (outer, inner) = rect_family_rings(eff, plan.width);
                apply_user_blend(&mut paint, stroke.blend_mode);
                canvas.draw_drrect(outer, inner, &paint);
            }
            StrokeRoute::OutsideLayer => draw_outside_layer(
                canvas,
                &path,
                plan.width,
                paint,
                stroke.blend_mode,
                cap,
                effective_dash,
            ),
            StrokeRoute::Border => unreachable!("border contour was drawn before the stroke"),
        }

        // Heads AFTER the shaft (on top), per stroke: ArrowShape.ts order.
        if let (Some(points), Some(hp)) = (heads, head_paint) {
            draw_polyline_arrowheads(canvas, points, &hp);
        }
    }
}

/// One filled stroke silhouette, including independently rounded endpoints.
/// Union before painting keeps opacity/shaders continuous at the cap/shaft join.
/// Read endpoint positions from the prepared path so effective-box refits stay shared.
pub(crate) fn stroke_outline(
    path: &Path,
    paint: &Paint,
    endpoints: Option<&PointsData>,
) -> Option<Path> {
    let mut builder = PathBuilder::new();
    if !skia_safe::path_utils::fill_path_with_paint(path, paint, &mut builder, None, None) {
        return None;
    }
    let mut outline = builder.detach();
    let Some(ends) = endpoints else {
        return Some(outline);
    };
    let vertices = path.points();
    if vertices.len() < 2 {
        return Some(outline);
    }
    let radius = paint.stroke_width() / 2.0;
    let first = vertices[0];
    let last = vertices[vertices.len() - 1];
    let start_from = vertices
        .iter()
        .skip(1)
        .find(|&&point| point != first)
        .copied();
    let end_from = vertices
        .iter()
        .rev()
        .skip(1)
        .find(|&&point| point != last)
        .copied();
    for (kind, tip, from) in [
        (ends.start_endpoint, first, start_from),
        (ends.end_endpoint, last, end_from),
    ] {
        if kind != EndpointKind::Round {
            continue;
        }
        let mut cap = PathBuilder::new();
        if let Some(from) = from {
            let angle = (tip.y - from.y).atan2(tip.x - from.x).to_degrees();
            cap.add_arc(
                Rect::from_xywh(tip.x - radius, tip.y - radius, radius * 2.0, radius * 2.0),
                angle - 90.0,
                180.0,
            );
            cap.close();
        } else {
            cap.add_circle(tip, radius, None);
        }
        outline = outline.op(&cap.detach(), PathOp::Union)?;
    }
    Some(outline)
}

/// Configure stroke style + width + cap + the optional dash effect on `paint`.
/// `dash_path_effect::new` returns `None` on a malformed pattern (odd
/// interval count, all-zero). That falls back to a solid stroke. The cap
/// shapes both the dash-segment ends AND (for a solid stroke) the open-contour
/// line ends.
/// `pub(crate)`: also consumed by the slice marker pass (`render/paint.rs`,
/// B.6) so the dash plumbing has ONE construction point.
pub(crate) fn set_stroke_geometry(
    paint: &mut Paint,
    width: f32,
    cap: StrokeCap,
    dash: Option<DashPattern>,
) {
    paint.set_style(PaintStyle::Stroke);
    paint.set_stroke_width(width);
    paint.set_stroke_cap(skia_cap(cap));
    if let Some(d) = dash {
        paint.set_path_effect(dash_path_effect::new(d.intervals, d.phase));
    }
}

/// Outside stroke, generic route (ellipse / squircle / closed bezier path):
/// offscreen layer → doubled-width stroke → `Clear`-fill the silhouette to
/// erase the inner half → restore.
///
/// The per-stroke blend mode goes on the LAYER paint, not the stroke paint:
/// inside the layer the destination is transparent, so blending there would
/// be wrong (e.g. CSS multiply over Da=0 passes src through: the stroke
/// would composite as `normal`). The stroke draws SrcOver into the layer; the
/// restore composites the isolated ring against the scene with `mode` (routed
/// through `apply_user_blend`, so linear-burn's custom blender composites the
/// ring exactly like a native `SkBlendMode` would).
fn draw_outside_layer(
    canvas: &Canvas,
    path: &Path,
    width: f32,
    mut paint: Paint,
    mode: BlendMode,
    cap: StrokeCap,
    dash: Option<DashPattern>,
) {
    let mut layer_paint = Paint::default();
    apply_user_blend(&mut layer_paint, mode);
    canvas.save_layer(&SaveLayerRec::default().paint(&layer_paint));

    set_stroke_geometry(&mut paint, width, cap, dash);
    canvas.draw_path(path, &paint);

    // Erase the interior (the inner half of the doubled band): fill the
    // silhouette with Clear, leaving exactly `width` outside the outline.
    let mut clear = Paint::default();
    clear.set_anti_alias(true);
    clear.set_blend_mode(SkBlend::Clear);
    canvas.draw_path(path, &clear);

    canvas.restore();
}

/// The outside fast path's (outer, inner) ring for rect-family shapes whose
/// silhouette is a plain `RRect` (no squircle smoothing): inner = the
/// silhouette rrect (same corner budget as `rounded_rect_path`), outer = the
/// rect outset by `width` with rounded radii grown `r + width` and sharp
/// (r = 0) corners kept sharp (see the module's OUTSIDE CORNERS note).
fn rect_family_rings(eff: &EffectiveLocal, width: f32) -> (RRect, RRect) {
    let radii = budgeted_corner_radii(eff.w, eff.h, eff.corner_radius);
    let inner = rrect_with_radii(Rect::from_wh(eff.w, eff.h), radii);
    let outer_radii = outside_radii(radii, width);
    let outer = rrect_with_radii(
        Rect::from_wh(eff.w, eff.h).with_outset((width, width)),
        outer_radii,
    );
    (outer, inner)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum StrokeRoute {
    Border,
    Center,
    Inside,
    OutsideRing,
    OutsideLayer,
}

struct StrokePlan {
    width: f32,
    thickness: f32,
    route: StrokeRoute,
}

fn is_rect_family(kind: &Kind) -> bool {
    matches!(
        kind,
        Kind::Rect | Kind::Frame | Kind::Section | Kind::Image | Kind::Slice
    )
}

#[cfg(not(feature = "blood"))]
fn stroke_plan(shape: &Shape, stroke: &Stroke, closed: bool, dashed: bool) -> StrokePlan {
    let width = stroke.width;
    if stroke.border_contour.is_some() {
        return StrokePlan {
            width,
            thickness: 0.0,
            route: StrokeRoute::Border,
        };
    }
    let position = if closed {
        stroke.position
    } else {
        StrokePosition::Center
    };
    let (width, route) = match position {
        StrokePosition::Center => (width, StrokeRoute::Center),
        StrokePosition::Inside => (width * 2.0, StrokeRoute::Inside),
        StrokePosition::Outside => {
            if !dashed
                && is_rect_family(&shape.kind)
                && shape.corner_smoothing.partial_cmp(&0.0) != Some(std::cmp::Ordering::Greater)
            {
                (width, StrokeRoute::OutsideRing)
            } else {
                (width * 2.0, StrokeRoute::OutsideLayer)
            }
        }
    };
    StrokePlan {
        width,
        thickness: stroke.width,
        route,
    }
}

#[cfg(not(feature = "blood"))]
fn outside_radii(radii: [f32; 4], width: f32) -> [f32; 4] {
    radii.map(|radius| if radius > 0.0 { radius + width } else { 0.0 })
}

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodStrokePlan {
    width: f32,
    thickness: f32,
    route: u8,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_stroke_plan(
        width: f32,
        position: u8,
        closed: bool,
        border: bool,
        dashed: bool,
        rect_family: bool,
        smoothing: f32,
    ) -> BloodStrokePlan;
    fn crystal_paint_stroke_outer_radii(width: f32, radii: *mut f32, radii_len: usize);
}

#[cfg(feature = "blood")]
fn stroke_plan(shape: &Shape, stroke: &Stroke, closed: bool, dashed: bool) -> StrokePlan {
    let position = match stroke.position {
        StrokePosition::Center => 0,
        StrokePosition::Inside => 1,
        StrokePosition::Outside => 2,
    };
    // SAFETY: this export accepts only scalar values.
    let plan = crate::blood::checked(|| unsafe {
        crystal_paint_stroke_plan(
            stroke.width,
            position,
            closed,
            stroke.border_contour.is_some(),
            dashed,
            is_rect_family(&shape.kind),
            shape.corner_smoothing,
        )
    });
    let route = match plan.route {
        0 => StrokeRoute::Border,
        1 => StrokeRoute::Center,
        2 => StrokeRoute::Inside,
        3 => StrokeRoute::OutsideRing,
        4 => StrokeRoute::OutsideLayer,
        _ => unreachable!("invalid Blood stroke route"),
    };
    StrokePlan {
        width: plan.width,
        thickness: plan.thickness,
        route,
    }
}

#[cfg(feature = "blood")]
fn outside_radii(mut radii: [f32; 4], width: f32) -> [f32; 4] {
    // SAFETY: radii is an exclusive, initialized slice of the stated length.
    crate::blood::checked(|| unsafe {
        crystal_paint_stroke_outer_radii(width, radii.as_mut_ptr(), radii.len())
    });
    radii
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::paint_data::EndpointKind;
    use crate::scene::paint_data::{
        BlendMode, FillRule, GradientStop, Paint as PaintData, PathData, PathVertex, PointsData,
        Stroke, StrokeCap, SubPath, VertexType,
    };
    use crate::scene::shape::RadialShapeData;
    use skia_safe::{surfaces, Color, Surface};

    const RED: u32 = 0xFF0000FF;
    const BLUE: u32 = 0x0000FFFF;

    fn solid_stroke(rgba: u32, width: f32, position: StrokePosition) -> Stroke {
        Stroke {
            visible: true,
            blend_mode: BlendMode::Normal,
            position,
            cap: StrokeCap::Butt,
            opacity: 1.0,
            width,
            dash: Vec::new(),
            dash_phase: 0.0,
            paint: PaintData::Solid { rgba },
            border_contour: None,
        }
    }

    /// 100×100 rect at world (50, 50): edges at 50 and 150 on both axes.
    fn base_rect() -> Shape {
        Shape {
            id: 1,
            kind: Kind::Rect,
            x: 50.0,
            y: 50.0,
            w: 100.0,
            h: 100.0,
            ..Shape::default()
        }
    }

    /// Rasterize ONLY the shape's strokes onto a transparent 256² surface,
    /// translated to the shape's world position (the local-space contract:
    /// placement on the canvas matrix, geometry at (0, 0, w, h)).
    fn stroke_surface(shape: &Shape, dash: Option<DashPattern>) -> Surface {
        stroke_surface_with(shape, dash, 1.0, |_| {})
    }

    /// `stroke_surface` + a background-painting hook and a world opacity.
    fn stroke_surface_with(
        shape: &Shape,
        dash: Option<DashPattern>,
        world_opacity: f32,
        background: impl FnOnce(&Canvas),
    ) -> Surface {
        let mut surface = surfaces::raster_n32_premul((256, 256)).expect("raster surface");
        surface.canvas().clear(Color::TRANSPARENT);
        background(surface.canvas());
        let eff = EffectiveLocal::from_shape(shape);
        surface.canvas().save();
        surface.canvas().translate((shape.x, shape.y));
        draw_shape_strokes_dashed(
            surface.canvas(),
            shape,
            &eff,
            world_opacity,
            false,
            EdgeAntiAlias::ALWAYS,
            dash,
        );
        surface.canvas().restore();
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

    /// The full RGBA buffer of a surface, for byte-identity comparisons.
    fn surface_rgba(surface: &mut Surface) -> Vec<u8> {
        let image = surface.image_snapshot();
        let info = skia_safe::ImageInfo::new(
            (256, 256),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let mut buf = vec![0u8; 256 * 256 * 4];
        assert!(image.read_pixels(
            &info,
            &mut buf,
            256 * 4,
            (0, 0),
            skia_safe::image::CachingHint::Allow
        ));
        buf
    }

    /// Per-channel closeness (±tol): device AA / premul round-trips.
    fn assert_px_close(got: [u8; 4], want: [u8; 4], tol: i16, ctx: &str) {
        for (i, (&g, &w)) in got.iter().zip(want.iter()).enumerate() {
            let d = (g as i16 - w as i16).abs();
            assert!(
                d <= tol,
                "{ctx}: channel {i} differs by {d} (got {got:?}, want {want:?})"
            );
        }
    }

    // ── per-side border fill (task 4.7) ──────────────────────────────────

    /// A closed axis-aligned rectangular sub-path (four straight corners) in
    /// LOCAL space: one contour of a per-side border ring.
    fn rect_sub_path(l: f32, t: f32, r: f32, b: f32) -> SubPath {
        let v = |x: f32, y: f32| PathVertex {
            x,
            y,
            handle_in: None,
            handle_out: None,
            vertex_type: VertexType::Straight,
        };
        SubPath::new(true, vec![v(l, t), v(r, t), v(r, b), v(l, b)])
    }

    #[test]
    fn radial_contours_are_closed_without_changing_authored_path_rules() {
        for (kind, inner_ratio) in [(Kind::Polygon, None), (Kind::Star, Some(0.382))] {
            let shape = Shape {
                kind,
                radial: Some(RadialShapeData {
                    point_count: 5,
                    inner_ratio,
                }),
                ..Shape::default()
            };
            assert!(silhouette_is_closed(&shape));
        }

        let authored_closed = Shape {
            kind: Kind::Path,
            path: Some(PathData::new(
                FillRule::NonZero,
                vec![rect_sub_path(0.0, 0.0, 10.0, 10.0)],
            )),
            ..Shape::default()
        };
        assert!(silhouette_is_closed(&authored_closed));

        let mut authored_open = authored_closed;
        authored_open.path.as_mut().unwrap().sub_paths[0].closed = false;
        assert!(!silhouette_is_closed(&authored_open));
    }

    /// A per-side stroke whose engine-transported border contour is `[outer,
    /// inner]` (even-odd): a 100×100 rect with a THICK top (12) + thin right (4)
    /// + bottom (8) + left (6), so the painted ring width differs per side.
    fn per_side_stroke(rgba: u32) -> Stroke {
        let outer = rect_sub_path(0.0, 0.0, 100.0, 100.0);
        // Inner insets: left 6, top 12, right 4 (→ x 96), bottom 8 (→ y 92).
        let inner = rect_sub_path(6.0, 12.0, 96.0, 92.0);
        Stroke {
            visible: true,
            blend_mode: BlendMode::Normal,
            position: StrokePosition::Center,
            cap: StrokeCap::Butt,
            opacity: 1.0,
            // Scalar width the wire also carries (the max side). Irrelevant to the
            // FILL path: set small so a NON-filling fallback (Skia-stroking the
            // silhouette) would paint a visibly different 1px band, keeping the
            // red→green distinction unambiguous.
            width: 1.0,
            dash: Vec::new(),
            dash_phase: 0.0,
            paint: PaintData::Solid { rgba },
            border_contour: Some(PathData::new(FillRule::EvenOdd, vec![outer, inner])),
        }
    }

    #[test]
    fn per_side_stroke_fills_the_transported_border_contour() {
        // Rect at world (50, 50), 100×100 → local = world − 50. The engine
        // transported a per-side border ring (top 12 / right 4 / bottom 8 /
        // left 6); render-core FILLS that even-odd contour with the stroke
        // paint: no Skia stroke, no dash.
        let mut s = base_rect();
        s.strokes = vec![per_side_stroke(RED)];
        let mut surface = stroke_surface(&s, None);

        // Top band ~5px deep (local y 5.5): PAINTED. A non-filling fallback would
        // Skia-stroke the 1px scalar width and leave this EMPTY: the load-bearing
        // red→green discriminator.
        assert_px_close(
            read_px(&mut surface, 100, 55),
            [255, 0, 0, 255],
            3,
            "top band filled",
        );
        // Rect interior (local 50.5, 50.5): inside the inner contour → even-odd
        // leaves it EMPTY (the border is outer XOR inner, not a solid fill).
        assert_eq!(
            read_px(&mut surface, 100, 100),
            [0, 0, 0, 0],
            "interior empty (even-odd)"
        );
        // Top-RIGHT corner (local 98.5, 5.5): outside the inner contour on BOTH
        // axes → top and right bands meet with NO transparent gap (continuous).
        assert_px_close(
            read_px(&mut surface, 148, 55),
            [255, 0, 0, 255],
            3,
            "corner continuous",
        );
        // Right band (local 98.5, 50.5): inside the 4px right ring → PAINTED.
        assert_px_close(
            read_px(&mut surface, 148, 100),
            [255, 0, 0, 255],
            3,
            "right band filled",
        );
        // PER-SIDE discriminator (local 94.5, 50.5): 5.5px in from the right edge,
        // but the right band is only 4px (inner right edge at x 96) → EMPTY. A
        // UNIFORM 12px ring would paint here; the emptiness proves the ring is
        // genuinely per-side.
        assert_eq!(
            read_px(&mut surface, 144, 100),
            [0, 0, 0, 0],
            "thin right band (per-side)"
        );
    }

    // ── (a) center ───────────────────────────────────────────────────────

    #[test]
    fn center_stroke_straddles_the_outline() {
        // w=8 center on the left edge x=50 → band x ∈ [46, 54], nothing
        // beyond on either side (no fill is drawn by the stroke pass).
        let mut s = base_rect();
        s.strokes = vec![solid_stroke(RED, 8.0, StrokePosition::Center)];
        let mut surface = stroke_surface(&s, None);
        // (47, 100): pixel center 47.5; 2.5px OUTSIDE the edge → covered.
        assert_px_close(
            read_px(&mut surface, 47, 100),
            [255, 0, 0, 255],
            3,
            "outside half",
        );
        // (52, 100): pixel center 52.5; 2.5px INSIDE the edge → covered.
        assert_px_close(
            read_px(&mut surface, 52, 100),
            [255, 0, 0, 255],
            3,
            "inside half",
        );
        // (44, 100): center 44.5 < 46 → past the outer band edge → EMPTY.
        assert_eq!(read_px(&mut surface, 44, 100), [0, 0, 0, 0], "beyond outer");
        // (57, 100): center 57.5 > 54 → shape interior, no fill here → EMPTY.
        assert_eq!(read_px(&mut surface, 57, 100), [0, 0, 0, 0], "interior");
    }

    // ── (b) inside ───────────────────────────────────────────────────────

    #[test]
    fn inside_stroke_paints_only_inside_the_outline() {
        // w=8 inside on the left edge x=50 → band x ∈ [50, 58].
        let mut s = base_rect();
        s.strokes = vec![solid_stroke(RED, 8.0, StrokePosition::Inside)];
        let mut surface = stroke_surface(&s, None);
        // Outside-edge pixel (48, 100), center 48.5 < 50 → EMPTY (exact).
        assert_eq!(read_px(&mut surface, 48, 100), [0, 0, 0, 0], "outside edge");
        // 8px-inside band covered: centers 52.5 and 56.5 ∈ [50, 58].
        assert_px_close(
            read_px(&mut surface, 52, 100),
            [255, 0, 0, 255],
            3,
            "band start",
        );
        assert_px_close(
            read_px(&mut surface, 56, 100),
            [255, 0, 0, 255],
            3,
            "band end",
        );
        // (60, 100): center 60.5 > 58 → interior past the band → EMPTY.
        assert_eq!(read_px(&mut surface, 60, 100), [0, 0, 0, 0], "past band");
    }

    // ── (c) outside ──────────────────────────────────────────────────────

    #[test]
    fn outside_stroke_on_rrect_grows_corner_radii_by_width() {
        // r=20, w=8 outside → drrect fast path. Left-edge band x ∈ [42, 50];
        // TL corner arc center sits at world (70, 70): inner radius 20,
        // outer radius r + w = 28 (grown by the stroke width).
        let mut s = base_rect();
        s.corner_radius = [20.0; 4];
        s.strokes = vec![solid_stroke(RED, 8.0, StrokePosition::Outside)];
        let mut surface = stroke_surface(&s, None);
        // Left edge mid-height: (45, 100) center 45.5 ∈ [42, 50] → covered.
        assert_px_close(
            read_px(&mut surface, 45, 100),
            [255, 0, 0, 255],
            3,
            "8px outside",
        );
        // Just-inside-edge (52, 100): center 52.5; shape interior → EMPTY.
        assert_eq!(
            read_px(&mut surface, 52, 100),
            [0, 0, 0, 0],
            "just inside edge"
        );
        // Corner ring pixel (52, 52): center (52.5, 52.5), dist from (70, 70)
        // = 17.5·√2 ≈ 24.75 ∈ (20, 28) → inside the grown ring → covered.
        assert_px_close(
            read_px(&mut surface, 52, 52),
            [255, 0, 0, 255],
            3,
            "corner ring",
        );
        // GROWTH DISCRIMINATOR (48, 48): center (48.5, 48.5), dist ≈ 30.4 >
        // 28 → outside the grown outer arc → EMPTY. With UN-grown outer radii
        // (outer rect outset 8 keeping r=20: arc center (62, 62)) the same
        // pixel sits at dist ≈ 19.1 < 20 → would be covered.
        assert_eq!(read_px(&mut surface, 48, 48), [0, 0, 0, 0], "r+w growth");
    }

    #[test]
    fn outside_stroke_on_sharp_rect_keeps_sharp_corners() {
        // r=0, w=8 outside: the outer ring is a square frame [42, 158]² minus
        // [50, 150]²; corners stay SHARP. Pixel (43, 43), center (43.5, 43.5),
        // is 1.5px inside both outer edges → covered. Under unconditional
        // r + w growth (outer radius 8, arc center (50, 50)) the same pixel
        // sits at dist 6.5·√2 ≈ 9.19 > 8 → would be cut away.
        let mut s = base_rect();
        s.strokes = vec![solid_stroke(RED, 8.0, StrokePosition::Outside)];
        let mut surface = stroke_surface(&s, None);
        assert_px_close(
            read_px(&mut surface, 43, 43),
            [255, 0, 0, 255],
            3,
            "sharp corner",
        );
        // Interior stays empty.
        assert_eq!(read_px(&mut surface, 60, 60), [0, 0, 0, 0], "interior");
    }

    #[test]
    fn outside_stroke_on_ellipse_takes_the_layer_route() {
        // 100×100 ellipse = circle, center world (100, 100), r=50; w=8
        // outside → ring radius ∈ (50, 58), interior + far field empty.
        let mut s = base_rect();
        s.kind = Kind::Ellipse;
        s.strokes = vec![solid_stroke(RED, 8.0, StrokePosition::Outside)];
        let mut surface = stroke_surface(&s, None);
        // (100, 46): center (100.5, 46.5) → dist ≈ 53.5 ∈ (50, 58) → covered.
        assert_px_close(read_px(&mut surface, 100, 46), [255, 0, 0, 255], 3, "ring");
        // (100, 54): center (100.5, 54.5) → dist ≈ 45.5 < 50 → interior EMPTY.
        assert_eq!(
            read_px(&mut surface, 100, 54),
            [0, 0, 0, 0],
            "just inside edge"
        );
        // (100, 40): center (100.5, 40.5) → dist ≈ 59.5 > 58 → EMPTY.
        assert_eq!(read_px(&mut surface, 100, 40), [0, 0, 0, 0], "beyond ring");
    }

    #[test]
    fn outside_layer_route_composites_blend_against_the_scene() {
        // The ring must blend against the SCENE, not the layer's transparent
        // interior: multiply(red, blue bg) = black. A wrong implementation
        // (blend inside the layer; CSS multiply over Da=0 passes src through)
        // would composite the ring as plain red.
        let mut s = base_rect();
        s.kind = Kind::Ellipse;
        let mut stroke = solid_stroke(RED, 8.0, StrokePosition::Outside);
        stroke.blend_mode = BlendMode::Multiply;
        s.strokes = vec![stroke];
        let mut surface = stroke_surface_with(&s, None, 1.0, |canvas| {
            let mut bg = Paint::default();
            bg.set_color(Color::BLUE);
            canvas.draw_rect(Rect::from_wh(256.0, 256.0), &bg);
        });
        // Ring pixel (100, 46): multiply(red, blue) = (0, 0, 0) opaque.
        assert_px_close(
            read_px(&mut surface, 100, 46),
            [0, 0, 0, 255],
            3,
            "multiply ring",
        );
        // Off the ring the blue background is untouched.
        assert_px_close(read_px(&mut surface, 100, 100), [0, 0, 255, 255], 1, "bg");
    }

    // ── (d) dash on the NOMINAL path (D7) ────────────────────────────────

    #[test]
    fn dash_rhythm_is_identical_between_center_and_inside() {
        // w=4, dash 10/5. The silhouette (rect path, starts at the TL corner,
        // clockwise) is the SAME nominal contour for both alignments, so the
        // on/off pattern along the top edge must be pixel-identical: only
        // the thickness placement differs. A dash derived from the DOUBLED
        // inside width (intervals ×2) would shift every gap (e.g. arc 12.5,
        // x = 62, flips off→on) and fail the per-column compare.
        let mut center = base_rect();
        center.strokes = vec![solid_stroke(RED, 4.0, StrokePosition::Center)];
        let mut inside = base_rect();
        inside.strokes = vec![solid_stroke(RED, 4.0, StrokePosition::Inside)];
        let dash = DashPattern {
            intervals: &[10.0, 5.0],
            phase: 0.0,
        };

        let mut center_s = stroke_surface(&center, Some(dash));
        let mut inside_s = stroke_surface(&inside, Some(dash));

        // Row shared by both bands: center covers y ∈ [48, 52], inside
        // y ∈ [50, 54] → row y=51 (center 51.5) is inside both. Columns
        // 56..=144 avoid the corners and the left/right edge bands.
        let (mut on, mut off) = (0, 0);
        for x in 56..=144 {
            let c = read_px(&mut center_s, x, 51)[3] > 128;
            let i = read_px(&mut inside_s, x, 51)[3] > 128;
            assert_eq!(c, i, "dash on/off differs at x={x}");
            if c {
                on += 1;
            } else {
                off += 1;
            }
        }
        // The compared span must actually contain both dashes and gaps.
        assert!(
            on > 0 && off > 0,
            "degenerate dash row (on={on}, off={off})"
        );

        // Thickness differs: the top contour starts dash-ON for arc [0, 10)
        // → x ∈ [50, 60); probe column 56. Row y=49 (center 49.5) is
        // center-only; row y=53 (center 53.5) is inside-only.
        assert_px_close(
            read_px(&mut center_s, 56, 49),
            [255, 0, 0, 255],
            3,
            "center outer half",
        );
        assert_eq!(
            read_px(&mut inside_s, 56, 49),
            [0, 0, 0, 0],
            "inside has no outer half"
        );
        assert_px_close(
            read_px(&mut inside_s, 56, 53),
            [255, 0, 0, 255],
            3,
            "inside inner band",
        );
        assert_eq!(
            read_px(&mut center_s, 56, 53),
            [0, 0, 0, 0],
            "center stops at 52"
        );
    }

    // ── (d.wire) dash carried PER-STROKE on the v2 wire (stroke.dash) ────

    #[test]
    fn dash_rhythm_from_wire_is_identical_between_center_and_inside() {
        // Same invariant as `dash_rhythm_is_identical_between_center_and_inside`,
        // but the dash is carried on the STROKE itself (the v2 wire path) with
        // NO override argument, proving the paint walk builds each stroke's
        // DashPattern from `stroke.dash` / `stroke.dash_phase`.
        let dashed = |position| {
            let mut s = base_rect();
            let mut stroke = solid_stroke(RED, 4.0, position);
            stroke.dash = vec![10.0, 5.0];
            s.strokes = vec![stroke];
            s
        };
        let mut center_s = stroke_surface(&dashed(StrokePosition::Center), None);
        let mut inside_s = stroke_surface(&dashed(StrokePosition::Inside), None);

        let (mut on, mut off) = (0, 0);
        for x in 56..=144 {
            let c = read_px(&mut center_s, x, 51)[3] > 128;
            let i = read_px(&mut inside_s, x, 51)[3] > 128;
            assert_eq!(c, i, "wire dash on/off differs at x={x}");
            if c {
                on += 1;
            } else {
                off += 1;
            }
        }
        assert!(
            on > 0 && off > 0,
            "degenerate wire dash row (on={on}, off={off})"
        );
        // Thickness still differs (center has the outer half; inside doesn't).
        assert_px_close(
            read_px(&mut center_s, 56, 49),
            [255, 0, 0, 255],
            3,
            "center outer half",
        );
        assert_eq!(
            read_px(&mut inside_s, 56, 49),
            [0, 0, 0, 0],
            "inside has no outer half"
        );
    }

    #[test]
    fn round_cap_dotted_from_wire_paints_dots_where_butt_paints_nothing() {
        // A `[0, gap]` pattern renders as dots ONLY with a round cap: each
        // zero-length "on" segment becomes a round dot of diameter = width.
        // With a butt cap the zero-length dashes have no extent → empty.
        // Dot centers sit at arc 0, 12, 24, … along the top edge (world x = 50 + arc).
        let dotted = |cap| {
            let mut s = base_rect();
            let mut stroke = solid_stroke(RED, 8.0, StrokePosition::Center);
            stroke.cap = cap;
            stroke.dash = vec![0.0, 12.0];
            s.strokes = vec![stroke];
            s
        };

        // Round: a dot at arc 12 → world (62, 50), filled circle radius 4.
        let mut round_s = stroke_surface(&dotted(StrokeCap::Round), None);
        assert_px_close(
            read_px(&mut round_s, 62, 50),
            [255, 0, 0, 255],
            3,
            "round dot",
        );
        // Mid-gap arc 6 → world (56, 50): >4 from either neighbouring dot → empty.
        assert_eq!(
            read_px(&mut round_s, 56, 50),
            [0, 0, 0, 0],
            "gap between dots"
        );

        // Butt: zero-length dashes have no extent → the whole top edge is empty.
        let mut butt_s = stroke_surface(&dotted(StrokeCap::Butt), None);
        assert_eq!(
            read_px(&mut butt_s, 62, 50),
            [0, 0, 0, 0],
            "butt zero-dash empty"
        );
    }

    // ── (e) open paths: inside / outside degrade to center ───────────────

    #[test]
    fn open_line_inside_and_outside_render_as_center() {
        // Open polyline (0,0)→(100,0) at world y=100: no interior exists, so
        // all three alignments must produce byte-identical rasters.
        let line = |position| {
            let mut s = Shape {
                id: 1,
                kind: Kind::Line,
                x: 50.0,
                y: 100.0,
                w: 100.0,
                h: 0.0,
                ..Shape::default()
            };
            s.points = Some(PointsData {
                start_endpoint: EndpointKind::None,
                end_endpoint: EndpointKind::None,
                points: vec![(0.0, 0.0), (100.0, 0.0)],
            });
            s.strokes = vec![solid_stroke(RED, 8.0, position)];
            s
        };
        let mut center_s = stroke_surface(&line(StrokePosition::Center), None);
        let mut inside_s = stroke_surface(&line(StrokePosition::Inside), None);
        let mut outside_s = stroke_surface(&line(StrokePosition::Outside), None);

        let center = surface_rgba(&mut center_s);
        assert_eq!(
            center,
            surface_rgba(&mut inside_s),
            "inside == center on open path"
        );
        assert_eq!(
            center,
            surface_rgba(&mut outside_s),
            "outside == center on open path"
        );
        // Sanity: the line actually painted; band y ∈ [96, 104] at w=8.
        assert_px_close(
            read_px(&mut center_s, 100, 98),
            [255, 0, 0, 255],
            3,
            "line band",
        );
    }

    #[test]
    fn path_counts_as_closed_iff_all_sub_paths_are_closed() {
        let square = |closed| SubPath {
            closed,
            vertices: vec![
                vertex(0.0, 0.0),
                vertex(60.0, 0.0),
                vertex(60.0, 60.0),
                vertex(0.0, 60.0),
            ],
            effective_areas: Vec::new(),
        };
        let open_tail = SubPath {
            closed: false,
            vertices: vec![vertex(70.0, 0.0), vertex(100.0, 0.0)],
            effective_areas: Vec::new(),
        };
        let path_shape = |sub_paths: Vec<SubPath>| {
            let mut s = Shape {
                id: 1,
                kind: Kind::Path,
                x: 50.0,
                y: 50.0,
                w: 100.0,
                h: 60.0,
                ..Shape::default()
            };
            s.path = Some(PathData::new(FillRule::NonZero, sub_paths));
            s.strokes = vec![solid_stroke(RED, 8.0, StrokePosition::Inside)];
            s
        };

        // MIXED closed + open → counts as OPEN → inside degrades to center:
        // the square's left edge (world x=50) paints its OUTER half too.
        // Probe (47, 80): center 47.5 ∈ [46, 54] center band → covered.
        let mut mixed = stroke_surface(&path_shape(vec![square(true), open_tail]), None);
        assert_px_close(
            read_px(&mut mixed, 47, 80),
            [255, 0, 0, 255],
            3,
            "mixed → center",
        );

        // ALL closed → true inside: the same outer-half pixel is EMPTY.
        let mut closed = stroke_surface(&path_shape(vec![square(true)]), None);
        assert_eq!(
            read_px(&mut closed, 47, 80),
            [0, 0, 0, 0],
            "all-closed → inside"
        );
        // …and the inner band is covered: (53, 80) center 53.5 ∈ [50, 58].
        assert_px_close(
            read_px(&mut closed, 53, 80),
            [255, 0, 0, 255],
            3,
            "inner band",
        );
    }

    fn vertex(x: f32, y: f32) -> PathVertex {
        PathVertex {
            x,
            y,
            handle_in: None,
            handle_out: None,
            vertex_type: VertexType::Straight,
        }
    }

    // ── (f) gradient stroke paint + opacity chain ────────────────────────

    #[test]
    fn gradient_stroke_resolves_against_local_bounds() {
        // Left→right red→blue linear gradient on a center stroke: the
        // gradient box is the shape's LOCAL (0,0,w,h); left band reads the
        // red end, right band the blue end (t clamped past the endpoints).
        let mut s = base_rect();
        s.strokes = vec![Stroke {
            visible: true,
            blend_mode: BlendMode::Normal,
            position: StrokePosition::Center,
            cap: StrokeCap::Butt,
            opacity: 1.0,
            width: 8.0,
            dash: Vec::new(),
            dash_phase: 0.0,
            paint: PaintData::Linear {
                stops: vec![
                    GradientStop {
                        position: 0.0,
                        rgba: RED,
                    },
                    GradientStop {
                        position: 1.0,
                        rgba: BLUE,
                    },
                ],
                angle: 0.0,
                transform: None,
            },
            border_contour: None,
        }];
        let mut surface = stroke_surface(&s, None);
        // Left band (47, 100): local x = −2.5 → t < 0 → clamped red.
        assert_px_close(
            read_px(&mut surface, 47, 100),
            [255, 0, 0, 255],
            3,
            "red end",
        );
        // Right band (152, 100): local x = 102.5 → t > 1 → clamped blue.
        assert_px_close(
            read_px(&mut surface, 152, 100),
            [0, 0, 255, 255],
            3,
            "blue end",
        );
        // Top band middle (100, 47): local x = 50.5 → t = 0.505 → midpoint.
        assert_px_close(
            read_px(&mut surface, 100, 47),
            [126, 0, 129, 255],
            3,
            "midpoint",
        );
    }

    #[test]
    fn opacity_chain_world_times_stroke_times_color_alpha() {
        // Same chain as fills: world 0.5 × stroke.opacity 0.5 × packed alpha
        // 0x80 (128/255) → 0.12549 → alpha byte ≈ 32.
        let mut s = base_rect();
        let mut stroke = solid_stroke(0xFF000080, 8.0, StrokePosition::Center);
        stroke.opacity = 0.5;
        s.strokes = vec![stroke];
        let mut surface = stroke_surface_with(&s, None, 0.5, |_| {});
        assert_px_close(
            read_px(&mut surface, 47, 100),
            [255, 0, 0, 32],
            3,
            "world 0.5 × stroke 0.5 × color 0x80",
        );
    }

    // ── (g) linear-burn stroke through the real stroke pass (task 4.9b) ──

    #[test]
    fn stroke_linear_burn_composites_through_the_stroke_pass() {
        use crate::render::blend::{linear_burn_ref, premul, premul_bytes, quantize8};
        use skia_safe::Color4f;
        // STRAIGHT unpremultiplied [0,1] RGBA → 0xRRGGBBAA.
        let pack = |c: [f32; 4]| -> u32 {
            let b = |v: f32| (v.clamp(0.0, 1.0) * 255.0).round() as u32;
            (b(c[0]) << 24) | (b(c[1]) << 16) | (b(c[2]) << 8) | b(c[3])
        };
        // Opaque src over opaque dst → the result is opaque, so the unpremul
        // read equals the premul reference. Center stroke band pixel (50,100)
        // sits dead-center of the w=8 band [46,54] → fully covered.
        let check = |name: &str, src_u: [f32; 4], dst_u: [f32; 4]| {
            let mut s = base_rect();
            let mut stroke = solid_stroke(pack(src_u), 8.0, StrokePosition::Center);
            stroke.blend_mode = BlendMode::LinearBurn;
            s.strokes = vec![stroke];
            let mut surface = stroke_surface_with(&s, None, 1.0, |canvas| {
                let mut bg = Paint::default();
                bg.set_anti_alias(false);
                bg.set_color4f(Color4f::new(dst_u[0], dst_u[1], dst_u[2], dst_u[3]), None);
                canvas.draw_rect(Rect::from_wh(256.0, 256.0), &bg);
            });
            let want = premul_bytes(linear_burn_ref(premul(src_u), quantize8(premul(dst_u))));
            assert_px_close(read_px(&mut surface, 50, 100), want, 2, name);
        };
        // SIGNATURE: mid-grey stroke over mid-grey backdrop → pure black.
        check(
            "mid-grey-over-mid-grey-black",
            [0.5, 0.5, 0.5, 1.0],
            [0.5, 0.5, 0.5, 1.0],
        );
        // opaque-over-opaque: G clamps to 0, B survives; per-channel darkening.
        check(
            "opaque-over-opaque",
            [0.5, 0.5, 0.9, 1.0],
            [0.75, 0.5, 0.25, 1.0],
        );
    }

    #[test]
    fn invisible_and_zero_width_strokes_are_skipped() {
        let mut s = base_rect();
        let mut hidden = solid_stroke(RED, 8.0, StrokePosition::Center);
        hidden.visible = false;
        let zero = solid_stroke(BLUE, 0.0, StrokePosition::Center);
        s.strokes = vec![hidden, zero];
        let mut surface = stroke_surface(&s, None);
        assert_eq!(read_px(&mut surface, 47, 100), [0, 0, 0, 0]);
        assert_eq!(read_px(&mut surface, 52, 100), [0, 0, 0, 0]);
    }
}
