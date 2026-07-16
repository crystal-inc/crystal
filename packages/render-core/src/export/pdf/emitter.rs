//! Direct vector-PDF emitter (Phase-5 Task 5.3). Walks the render-core scene
//! mirror — the SAME `ShapesPool` + `Modifiers` + geometry helpers the raster
//! export (`render::engine::export`) walks — and emits a resolution-independent
//! PDF via krilla. There is NO display-list wire: the mirror IS the source of
//! truth for both the raster bake and this vector emit.
//!
//! What it emits: per-node world transform, geometry silhouettes (rect / ellipse
//! / polyline / bezier, reusing `render::geometry::silhouette` — no re-derived
//! bezier math), solid + linear + radial fills, strokes (centered, dash where
//! krilla supports), `clip_content` clips, raster images, and TEXT as filled
//! glyph OUTLINES. Angular / diamond gradients FLATTEN to a representative solid
//! and are recorded in the `ExportReport` — never silently dropped.
//!
//! Text is fully vector: each laid-out line's glyph outline (Skia's own
//! `Paragraph::get_path_at`, positioned by the same block/x offsets + vertical
//! align the raster `paint_text` uses) is filled — NO font embedding, NO krilla
//! `simple-text` (embedded-font glyphs are Task 5.4). A text node with no laid-out
//! layout available records a `text-outlines-deferred` degradation instead of
//! silently dropping; glyphs the outline path couldn't convert (e.g. COLRv1 color
//! emoji) record `unconverted-glyphs`. Per-line color is the paragraph's first
//! span (single-color text — the common case — is exact; a multi-color line
//! flattens to that representative, a documented v1 fidelity note).
//!
//! Coordinate model: the caller passes the WORLD→PAGE base matrix (`T(-origin) ·
//! parent_world`, computed by `render::engine::export`'s `export_bounds` /
//! `parent_world_matrix` — the exact helpers the raster export uses). The walk
//! then concatenates each node's LOCAL matrix (`render::transform::local_matrix`)
//! exactly as the raster `paint_subtree` recursion does, so a node lands at the
//! same place the canvas paints it. PDF is y-down here — krilla applies the PDF
//! y-flip internally, so the emitter uses the same top-left origin as Skia.

use krilla::color::{rgb, Color as KColor, RegularColor};
use krilla::geom::{Path as KPath, PathBuilder as KPathBuilder, Size, Transform as KTransform};
use krilla::image::Image as KImage;
use krilla::num::NormalizedF32;
use krilla::page::PageSettings;
use krilla::paint::{
    Fill as KFill, FillRule as KFillRule, LineCap as KLineCap, LinearGradient, RadialGradient,
    SpreadMethod, Stop, Stroke as KStroke, StrokeDash,
};
use krilla::surface::Surface;
use krilla::{Document, SerializeSettings};

use skia_safe::{Matrix, Path, PathVerb, Point};

use std::collections::HashMap;

use crate::render::geometry::silhouette;
use crate::render::text::CachedText;
use crate::render::transform::local_matrix;
use crate::scene::modifiers::{EffectiveLocal, Modifiers};
use crate::scene::paint_data::{
    AutoResize, FillRule as SceneFillRule, GradientStop, Paint as ScenePaint, StrokeCap,
    StrokePosition, VerticalAlign,
};
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::ShapesPool;
use crate::text::doc::TextData;

/// Subdivision power for approximating a Skia conic (rounded-rect / ellipse arcs)
/// as quads when translating to krilla, which has no native conic. `4` → up to 16
/// quads per conic — well under a pixel of error at any export size.
const CONIC_POW2: usize = 4;

/// A HARD, typed failure of a PDF export. The vector-PDF policy is never-silent:
/// content the emitter cannot faithfully vectorize surfaces here (or as an
/// `ExportReport` degradation for the lossy-but-representable cases), never a
/// blank page or a dropped node.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PdfExportError {
    /// The requested export root id is not in the scene mirror.
    UnknownNode,
    /// The export root is hidden (`visible == false`) — there is nothing to
    /// render; emitting a blank PDF would be a silent no-op.
    HiddenRoot,
    /// The export bounds are degenerate (≤ 0 in either axis) — no page to draw.
    EmptyBounds,
    /// The subtree carries content the vector policy cannot represent
    /// (reserved for future animated / dynamic / video / custom kinds — always a
    /// hard error, never a silent skip).
    Unsupported(&'static str),
    /// krilla failed to serialize the document.
    Serialization,
}

/// A single lossy-but-representable degradation recorded during a PDF emit. Each
/// carries a stable kebab-case `code` (mirrored to the TS `ExportReport` in Task
/// 5.6) plus the offending node id.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DegradationCode {
    /// An angular (sweep) gradient fill/stroke was flattened to a representative
    /// solid — krilla has no sweep shading in this emitter's v1 policy.
    AngularGradientFlattened,
    /// A diamond gradient fill/stroke was flattened to a representative solid.
    DiamondGradientFlattened,
    /// A gradient carried an explicit authored 2×3 transform; the emit used the
    /// axis-aligned (angle/center/radius) geometry instead.
    GradientTransformApproximated,
    /// A stroke's inside/outside alignment was approximated by a centered stroke
    /// (PDF strokes are always centered on the path).
    StrokeAlignmentApproximated,
    /// A stroke used a gradient paint; it was flattened to a representative solid.
    StrokeGradientFlattened,
    /// An image node's asset bytes could not be resolved — the image was skipped.
    ImageAssetMissing,
    /// A component instance was not vectorized (instance/variant expansion is a
    /// follow-up); its body was skipped.
    InstanceNotVectorized,
    /// A text node had no laid-out layout available, so its glyph outlines could
    /// not be emitted — the caller must provide the subtree's text layout.
    TextOutlinesDeferred,
    /// Some glyphs on a line could not be converted to an outline path (e.g.
    /// COLRv1 color emoji / bitmap glyphs) and were skipped.
    UnconvertedGlyphs,
}

impl DegradationCode {
    /// The stable wire code, shared with the TS `ExportReport` shape (Task 5.6).
    pub fn code(self) -> &'static str {
        match self {
            DegradationCode::AngularGradientFlattened => "angular-gradient-flattened",
            DegradationCode::DiamondGradientFlattened => "diamond-gradient-flattened",
            DegradationCode::GradientTransformApproximated => "gradient-transform-approximated",
            DegradationCode::StrokeAlignmentApproximated => "stroke-alignment-approximated",
            DegradationCode::StrokeGradientFlattened => "stroke-gradient-flattened",
            DegradationCode::ImageAssetMissing => "image-asset-missing",
            DegradationCode::InstanceNotVectorized => "instance-not-vectorized",
            DegradationCode::TextOutlinesDeferred => "text-outlines-deferred",
            DegradationCode::UnconvertedGlyphs => "unconverted-glyphs",
        }
    }
}

/// One recorded degradation: a stable code + the node it happened on.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Degradation {
    pub code: DegradationCode,
    pub node: u32,
}

/// The non-fatal outcome of a PDF emit: every lossy conversion, in emit order.
/// An empty report is a lossless export.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ExportReport {
    pub degradations: Vec<Degradation>,
}

impl ExportReport {
    fn note(&mut self, code: DegradationCode, node: u32) {
        self.degradations.push(Degradation { code, node });
    }

    /// Whether any recorded degradation carries `code` (test/UI convenience).
    pub fn has(&self, code: DegradationCode) -> bool {
        self.degradations.iter().any(|d| d.code == code)
    }
}

/// Resolves an interned image asset id to straight-alpha RGBA8 bytes + pixel
/// dimensions. The production wiring (`RenderState::export_node_pdf`) reads the
/// retained CPU raster the raster export already materializes; tests pass a
/// static resolver. Keeps the emitter free of the asset-store type (the same
/// inversion as `ImageProvider` on the raster side).
pub trait PdfImageResolver {
    fn resolve(&self, asset_id: u32) -> Option<(Vec<u8>, u32, u32)>;
}

/// A resolver that never resolves — the default when a subtree has no images.
pub struct NoImages;

impl PdfImageResolver for NoImages {
    fn resolve(&self, _asset_id: u32) -> Option<(Vec<u8>, u32, u32)> {
        None
    }
}

/// The serialize settings the emitter always uses. Deterministic (no XMP
/// instance-id / timestamps), untagged, and — for v1 — with UNCOMPRESSED content
/// streams so the output is directly inspectable (the operators survive as plain
/// text). Content-stream compression is a pure size optimization tracked for a
/// later task; it does not affect correctness or determinism.
fn serialize_settings() -> SerializeSettings {
    SerializeSettings {
        compress_content_streams: false,
        xmp_metadata: false,
        enable_tagging: false,
        ..SerializeSettings::default()
    }
}

/// Walk shape `root_id`'s subtree in the `pool` and emit a one-page vector PDF.
///
/// `page_w` / `page_h` are the page (media-box) size in world units, and `base`
/// is the WORLD→PAGE matrix (`T(-origin) · parent_world`) — both computed by the
/// caller via the raster export's `export_bounds` / `parent_world_matrix`, so the
/// vector page frames the exact same region the raster bake would. `images`
/// resolves image-node asset bytes; `text_layouts` supplies the subtree's laid-out
/// text (keyed by node id) whose glyph outlines are filled — the caller lays it
/// out (`layout_text`) exactly as the raster export does, because
/// `Paragraph::get_path_at` needs `&mut` access to each cached paragraph.
///
/// Returns the PDF bytes plus an `ExportReport` of every lossy conversion, or a
/// typed `PdfExportError` for a hard failure (unknown / hidden root, degenerate
/// bounds, serialization). Deterministic: the same scene emits byte-identical
/// output.
#[allow(clippy::too_many_arguments)]
pub fn emit_pdf(
    pool: &ShapesPool,
    modifiers: &Modifiers,
    root_id: u32,
    page_w: f32,
    page_h: f32,
    base: &Matrix,
    images: &dyn PdfImageResolver,
    text_layouts: &mut HashMap<u32, CachedText>,
) -> Result<(Vec<u8>, ExportReport), PdfExportError> {
    let root = pool.get(root_id).ok_or(PdfExportError::UnknownNode)?;
    if !root.visible {
        return Err(PdfExportError::HiddenRoot);
    }
    let size = Size::from_wh(page_w, page_h).ok_or(PdfExportError::EmptyBounds)?;

    let mut report = ExportReport::default();
    let mut document = Document::new_with(serialize_settings());
    {
        let mut page = document.start_page_with(PageSettings::new(size));
        let mut surface = page.surface();
        // WORLD→PAGE, pushed ONCE — the recursion then concats each node's LOCAL
        // matrix, exactly as the raster `paint_subtree` walk composes onto the
        // canvas CTM.
        surface.push_transform(&matrix_to_krilla(base));
        let mut ctx = EmitCtx {
            pool,
            modifiers,
            images,
            text_layouts,
            report: &mut report,
        };
        emit_node(&mut surface, &mut ctx, root_id);
        surface.pop();
        surface.finish();
        page.finish();
    }
    let bytes = document
        .finish()
        .map_err(|_| PdfExportError::Serialization)?;
    Ok((bytes, report))
}

/// Shared walk state. `text_layouts` + `report` are the mutable slots (disjoint
/// fields, so a text node can read its `&mut CachedText` and record a degradation
/// in the same visit). Mirrors the raster `PaintPass` role without Skia-canvas
/// coupling.
struct EmitCtx<'a> {
    pool: &'a ShapesPool,
    modifiers: &'a Modifiers,
    images: &'a dyn PdfImageResolver,
    text_layouts: &'a mut HashMap<u32, CachedText>,
    report: &'a mut ExportReport,
}

/// Emit one node + its subtree. Pushes the node's local transform (+ opacity /
/// clip), draws its body (image / fills / strokes / text), recurses into
/// children UNDER the clip, then unwinds the pushes LIFO. A hidden node (and its
/// subtree) is skipped, matching the raster walk's `visible` gate.
fn emit_node(surface: &mut Surface<'_>, ctx: &mut EmitCtx<'_>, id: u32) {
    let shape = match ctx.pool.get(id) {
        Some(s) if s.visible => s.clone(),
        _ => return,
    };
    let eff = ctx.modifiers.effective_local(&shape);
    let local = local_matrix(&eff, shape.flip_horizontal);

    surface.push_transform(&matrix_to_krilla(&local));
    let opacity_pushed = shape.opacity < 1.0;
    if opacity_pushed {
        surface.push_opacity(norm(shape.opacity));
    }

    // `clip_content` clips this node's body AND all descendants — pushed before
    // the body and popped after the children.
    let clip_pushed = if shape.clip_content {
        silhouette(&shape, &eff)
            .as_ref()
            .and_then(path_to_krilla)
            .map(|clip| {
                surface.push_clip_path(&clip, &shape_fill_rule(&shape));
                true
            })
            .unwrap_or(false)
    } else {
        false
    };

    emit_body(surface, ctx, &shape, &eff, id);

    for &child in ctx.pool.children_of(id) {
        emit_node(surface, ctx, child);
    }

    if clip_pushed {
        surface.pop();
    }
    if opacity_pushed {
        surface.pop();
    }
    surface.pop();
}

/// The node's own painted content, in the raster order: image, then fills
/// (bottom-to-top), then strokes. Text/instance are recorded as deferred
/// degradations for this task.
fn emit_body(
    surface: &mut Surface<'_>,
    ctx: &mut EmitCtx<'_>,
    shape: &Shape,
    eff: &crate::scene::modifiers::EffectiveLocal,
    id: u32,
) {
    match shape.kind {
        Kind::Text => {
            emit_text(surface, ctx, shape, eff, id);
            return;
        }
        Kind::Instance => {
            // Instance/variant vectorization is a follow-up; the raster path bakes
            // a snapshot, which has no vector analog here yet.
            ctx.report.note(DegradationCode::InstanceNotVectorized, id);
            return;
        }
        _ => {}
    }

    // Image body — resolve the asset to RGBA and draw it into the node's local
    // box (0,0,w,h); the current CTM already places the box in page space.
    if let Some(image) = shape.image.as_ref() {
        match ctx.images.resolve(image.asset_id) {
            Some((rgba, w, h)) if w > 0 && h > 0 => {
                let kimage = KImage::from_rgba8(rgba, w, h);
                if let Some(box_size) = Size::from_wh(eff.w, eff.h) {
                    surface.draw_image(kimage, box_size);
                }
            }
            _ => ctx.report.note(DegradationCode::ImageAssetMissing, id),
        }
    }

    // Silhouette in LOCAL space (0,0,w,h) — the same contour the raster fill /
    // stroke / clip passes derive.
    let Some(kpath) = silhouette(shape, eff).as_ref().and_then(path_to_krilla) else {
        return;
    };
    let rule = shape_fill_rule(shape);

    for fill in &shape.fills {
        if !fill.visible {
            continue;
        }
        if let Some(kfill) = build_fill(fill, eff.w, eff.h, rule, ctx.report, id) {
            surface.set_fill(Some(kfill));
            surface.set_stroke(None);
            surface.draw_path(&kpath);
        }
    }

    for stroke in &shape.strokes {
        if !stroke.visible {
            continue;
        }
        if let Some(kstroke) = build_stroke(stroke, ctx.report, id) {
            surface.set_stroke(Some(kstroke));
            surface.set_fill(None);
            surface.draw_path(&kpath);
        }
    }
}

/// Emit a text node as filled glyph OUTLINES. For each laid-out paragraph, each
/// line's outline (Skia's own `Paragraph::get_path_at`, in paragraph-local space)
/// is translated by the paragraph's `(x_origin, vertical_align + block_offset)` —
/// the SAME placement the raster `paint_text` uses — and filled with the
/// paragraph's representative color. A node with no available layout records
/// `text-outlines-deferred`; glyphs the outline couldn't convert record
/// `unconverted-glyphs`. Never silently drops text.
fn emit_text(surface: &mut Surface<'_>, ctx: &mut EmitCtx<'_>, shape: &Shape, eff: &EffectiveLocal, id: u32) {
    let Some(text) = shape.text.as_ref() else {
        return;
    };
    // Scope the `&mut CachedText` borrow so `report` (a sibling field of the same
    // ctx) is free to record `unconverted-glyphs` after the paragraph walk.
    let any_unconverted = {
        let Some(cached) = ctx.text_layouts.get_mut(&id) else {
            ctx.report.note(DegradationCode::TextOutlinesDeferred, id);
            return;
        };
        let v_offset = text_v_offset(text, eff.h, cached.total_height);
        let mut any_unconverted = false;
        for (p_idx, para) in cached.paragraphs.iter_mut().enumerate() {
            let x0 = cached.x_origins.get(p_idx).copied().unwrap_or(0.0);
            let y0 = v_offset + cached.block_offsets.get(p_idx).copied().unwrap_or(0.0);
            let rgba = text
                .paragraphs
                .get(p_idx)
                .and_then(|p| p.spans.first())
                .map(|s| s.color)
                .unwrap_or(0x0000_00ff);
            let fill = KFill {
                paint: rgb_of(rgba).into(),
                opacity: norm(alpha_of(rgba)),
                rule: KFillRule::NonZero,
            };
            for line in 0..para.line_number() {
                let (unconverted, path) = para.get_path_at(line);
                if unconverted > 0 {
                    any_unconverted = true;
                }
                let Some(kpath) = path_to_krilla(&path) else {
                    continue;
                };
                // The outline is paragraph-local; place it under the node's box.
                surface.push_transform(&KTransform::from_translate(x0, y0));
                surface.set_fill(Some(fill.clone()));
                surface.set_stroke(None);
                surface.draw_path(&kpath);
                surface.pop();
            }
        }
        any_unconverted
    };
    if any_unconverted {
        ctx.report.note(DegradationCode::UnconvertedGlyphs, id);
    }
}

/// The vertical-align block shift for a text node — identical to the raster
/// `walk.rs` rule: only a FIXED box has slack to distribute (auto modes hug the
/// content), clamped ≥ 0 so overflowing text never shifts up.
fn text_v_offset(text: &TextData, box_h: f32, total_height: f32) -> f32 {
    match text.auto_resize {
        AutoResize::Fixed => match text.vertical_align {
            VerticalAlign::Top => 0.0,
            VerticalAlign::Middle => ((box_h - total_height) / 2.0).max(0.0),
            VerticalAlign::Bottom => (box_h - total_height).max(0.0),
        },
        _ => 0.0,
    }
}

/// Build a krilla `Fill` from a scene fill. Solid / linear / radial map directly;
/// angular / diamond flatten to a representative solid (recorded). `None` when the
/// fill resolves to nothing (an empty gradient with no stops).
fn build_fill(
    fill: &crate::scene::paint_data::Fill,
    w: f32,
    h: f32,
    rule: KFillRule,
    report: &mut ExportReport,
    node: u32,
) -> Option<KFill> {
    let opacity = fill.opacity.clamp(0.0, 1.0);
    match &fill.paint {
        ScenePaint::Solid { rgba } => Some(KFill {
            paint: rgb_of(*rgba).into(),
            opacity: norm(opacity * alpha_of(*rgba)),
            rule,
        }),
        ScenePaint::Linear {
            stops,
            angle,
            transform,
        } => {
            if transform.is_some() {
                report.note(DegradationCode::GradientTransformApproximated, node);
            }
            let kstops = build_stops(stops);
            if kstops.len() < 2 {
                return flatten_solid(stops, opacity, rule);
            }
            let ((x1, y1), (x2, y2)) = linear_endpoints(*angle, w, h);
            let gradient = LinearGradient {
                x1,
                y1,
                x2,
                y2,
                transform: KTransform::identity(),
                spread_method: SpreadMethod::Pad,
                stops: kstops,
                anti_alias: true,
            };
            Some(KFill {
                paint: gradient.into(),
                opacity: norm(opacity),
                rule,
            })
        }
        ScenePaint::Radial {
            stops,
            center,
            radius,
            transform,
        } => {
            if transform.is_some() {
                report.note(DegradationCode::GradientTransformApproximated, node);
            }
            let kstops = build_stops(stops);
            if kstops.len() < 2 {
                return flatten_solid(stops, opacity, rule);
            }
            let gradient = radial_gradient(*center, *radius, w, h, kstops);
            Some(KFill {
                paint: gradient.into(),
                opacity: norm(opacity),
                rule,
            })
        }
        ScenePaint::Angular { stops, .. } => {
            report.note(DegradationCode::AngularGradientFlattened, node);
            flatten_solid(stops, opacity, rule)
        }
        ScenePaint::Diamond { stops, .. } => {
            report.note(DegradationCode::DiamondGradientFlattened, node);
            flatten_solid(stops, opacity, rule)
        }
    }
}

/// Flatten a gradient to a solid fill of its first stop (the same degenerate rule
/// the raster `apply_gradient` fallback uses). `None` when the gradient carries no
/// stops (nothing to paint).
fn flatten_solid(stops: &[GradientStop], opacity: f32, rule: KFillRule) -> Option<KFill> {
    let first = stops.first()?;
    Some(KFill {
        paint: rgb_of(first.rgba).into(),
        opacity: norm(opacity * alpha_of(first.rgba)),
        rule,
    })
}

/// Build a krilla `Stroke`. Centered on the path; inside/outside alignment is
/// approximated by a centered stroke (recorded). Gradient stroke paints flatten
/// to a representative solid (recorded). `None` for a zero-width stroke.
fn build_stroke(
    stroke: &crate::scene::paint_data::Stroke,
    report: &mut ExportReport,
    node: u32,
) -> Option<KStroke> {
    if stroke.width <= 0.0 {
        return None;
    }
    if stroke.position != StrokePosition::Center {
        report.note(DegradationCode::StrokeAlignmentApproximated, node);
    }
    let (paint, extra_alpha) = match &stroke.paint {
        ScenePaint::Solid { rgba } => (rgb_of(*rgba).into(), alpha_of(*rgba)),
        ScenePaint::Linear { stops, .. }
        | ScenePaint::Radial { stops, .. }
        | ScenePaint::Angular { stops, .. }
        | ScenePaint::Diamond { stops, .. } => {
            report.note(DegradationCode::StrokeGradientFlattened, node);
            let rgba = stops.first().map(|s| s.rgba).unwrap_or(0);
            (rgb_of(rgba).into(), alpha_of(rgba))
        }
    };
    let dash = if stroke.dash.is_empty() {
        None
    } else {
        Some(StrokeDash {
            array: stroke.dash.clone(),
            offset: stroke.dash_phase,
        })
    };
    Some(KStroke {
        paint,
        width: stroke.width,
        miter_limit: 10.0,
        line_cap: line_cap_of(stroke.cap),
        line_join: krilla::paint::LineJoin::Miter,
        opacity: norm(stroke.opacity.clamp(0.0, 1.0) * extra_alpha),
        dash,
    })
}

/// Left→right red-blue style endpoints across the LOCAL box for an angle in
/// degrees — the SAME formula as the raster `render::paints::linear_shader`
/// (`start = ((0.5 − cos·0.5)·w, (0.5 − sin·0.5)·h)`, end mirrored), kept in
/// lockstep so a linear gradient's axis matches the on-canvas paint.
fn linear_endpoints(angle: f32, w: f32, h: f32) -> ((f32, f32), (f32, f32)) {
    let (sin, cos) = angle.to_radians().sin_cos();
    let start = ((0.5 - cos * 0.5) * w, (0.5 - sin * 0.5) * h);
    let end = ((0.5 + cos * 0.5) * w, (0.5 + sin * 0.5) * h);
    (start, end)
}

/// A krilla radial gradient over the LOCAL box. Mirrors `render::paints::
/// radial_shader`: the circular radius is `radius.x·w` at the normalized center,
/// and the elliptical y-axis is expressed as a scale about the center in the
/// gradient transform. Degenerate radii collapse to a tiny non-zero radius so the
/// gradient stays finite (never a NaN transform), matching the raster guard.
fn radial_gradient(
    center: (f32, f32),
    radius: (f32, f32),
    w: f32,
    h: f32,
    stops: Vec<Stop>,
) -> RadialGradient {
    let cx = center.0 * w;
    let cy = center.1 * h;
    let rx = guard_radius(radius.0) * w;
    let r_px = if rx > 0.0 { rx } else { 0.001 };
    let sy = (guard_radius(radius.1) * h) / r_px;
    // Scale y about the center — the closed form of T(cx,cy)·S(1,sy)·T(-cx,-cy):
    // x unchanged, y ↦ sy·y + cy·(1−sy). (krilla's Transform concat is private,
    // so the composed affine is written directly.)
    let transform = KTransform::from_row(1.0, 0.0, 0.0, sy, 0.0, cy * (1.0 - sy));
    RadialGradient {
        fx: cx,
        fy: cy,
        fr: 0.0,
        cx,
        cy,
        cr: r_px,
        transform,
        spread_method: SpreadMethod::Pad,
        stops,
        anti_alias: true,
    }
}

/// Raster-parity radius guard (`render::paints::guard_radius`): non-finite or
/// ≤ 0 collapses to a tiny fallback so the gradient math stays finite.
fn guard_radius(v: f32) -> f32 {
    if v.is_finite() && v > 0.0 {
        v
    } else {
        0.001
    }
}

/// Clamp + sort gradient stops into krilla `Stop`s (NaN→0, clamp [0,1], ascending
/// by offset) — the same normalization as the raster `render::paints::ramp_stops`.
fn build_stops(stops: &[GradientStop]) -> Vec<Stop> {
    let mut prepared: Vec<(f32, u32)> = stops
        .iter()
        .map(|s| {
            let pos = if s.position.is_finite() {
                s.position.clamp(0.0, 1.0)
            } else {
                0.0
            };
            (pos, s.rgba)
        })
        .collect();
    prepared.sort_by(|a, b| a.0.total_cmp(&b.0));
    prepared
        .into_iter()
        .map(|(pos, rgba)| Stop {
            offset: norm(pos),
            color: KColor::Regular(RegularColor::Rgb(rgb_of(rgba))),
            opacity: norm(alpha_of(rgba)),
        })
        .collect()
}

/// The krilla fill rule for a shape: a bezier path carries its own rule; every
/// analytic silhouette (rect / ellipse / …) is non-zero.
fn shape_fill_rule(shape: &Shape) -> KFillRule {
    match shape.kind {
        Kind::Path | Kind::Polygon | Kind::Star => match shape.path.as_ref().map(|p| p.fill_rule) {
            Some(SceneFillRule::EvenOdd) => KFillRule::EvenOdd,
            _ => KFillRule::NonZero,
        },
        _ => KFillRule::NonZero,
    }
}

/// Convert a Skia affine `Matrix` to a krilla `Transform`. `local_matrix` is pure
/// affine (no perspective), so the six affine components map directly.
fn matrix_to_krilla(m: &Matrix) -> KTransform {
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
fn path_to_krilla(path: &Path) -> Option<KPath> {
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
                    if let Some(n) =
                        Path::convert_conic_to_quads(pts[0], pts[1], pts[2], w, &mut quad_buf, CONIC_POW2)
                    {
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
fn rgb_of(rgba: u32) -> rgb::Color {
    rgb::Color::new(
        ((rgba >> 24) & 0xff) as u8,
        ((rgba >> 16) & 0xff) as u8,
        ((rgba >> 8) & 0xff) as u8,
    )
}

/// The straight alpha channel of a `0xRRGGBBAA`, normalized to [0, 1].
fn alpha_of(rgba: u32) -> f32 {
    (rgba & 0xff) as f32 / 255.0
}

/// Clamp `v` into a krilla `NormalizedF32` (never panics: the clamp guarantees
/// the [0, 1] domain).
fn norm(v: f32) -> NormalizedF32 {
    NormalizedF32::new(v.clamp(0.0, 1.0)).unwrap_or(NormalizedF32::ZERO)
}

/// Map a scene dash cap to a krilla line cap.
fn line_cap_of(cap: StrokeCap) -> KLineCap {
    match cap {
        StrokeCap::Butt => KLineCap::Butt,
        StrokeCap::Round => KLineCap::Round,
        StrokeCap::Square => KLineCap::Square,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::paint_data::{
        BlendMode, Fill, FillRule as SceneFillRule, GradientStop, Paint as ScenePaint, PathData,
        StrokePosition, SubPath,
    };
    use crate::scene::shape::Kind;
    use crate::scene::shapes_pool::ROOT_PARENT;

    const RED: u32 = 0xFF0000FF;
    const BLUE: u32 = 0x0000FFFF;

    /// A static one-color image resolver for image-node tests.
    struct SolidImage {
        rgba: [u8; 4],
        w: u32,
        h: u32,
    }
    impl PdfImageResolver for SolidImage {
        fn resolve(&self, _asset_id: u32) -> Option<(Vec<u8>, u32, u32)> {
            Some((
                self.rgba.repeat((self.w * self.h) as usize),
                self.w,
                self.h,
            ))
        }
    }

    fn solid_fill(rgba: u32) -> Fill {
        Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: ScenePaint::Solid { rgba },
        }
    }

    fn base_shape(id: u32, kind: Kind, x: f32, y: f32, w: f32, h: f32) -> Shape {
        Shape {
            id,
            parent: ROOT_PARENT,
            kind,
            x,
            y,
            w,
            h,
            ..Shape::default()
        }
    }

    /// Compute the export page size + world→page base for a root-level node, the
    /// same way `RenderState::export_node_pdf` does (via `world_aabb`), so the
    /// pure emitter tests need no `RenderState`/GPU. Root-level → parent_world is
    /// identity, so base = T(-origin).
    fn page_and_base(pool: &ShapesPool, id: u32) -> (f32, f32, Matrix) {
        let m = Modifiers::new();
        let aabb = pool.world_aabb(id, &m).expect("aabb");
        let base = Matrix::translate((-aabb.x, -aabb.y));
        (aabb.w, aabb.h, base)
    }

    fn emit(pool: &ShapesPool, id: u32) -> Result<(Vec<u8>, ExportReport), PdfExportError> {
        let m = Modifiers::new();
        let (w, h, base) = page_and_base(pool, id);
        emit_pdf(pool, &m, id, w, h, &base, &NoImages, &mut HashMap::new())
    }

    /// Extract the 4 numbers of the FIRST `/MediaBox [l t r b]` in a (plain,
    /// uncompressed) PDF. Robust to integer-vs-decimal number formatting.
    fn media_box(bytes: &[u8]) -> Option<[f32; 4]> {
        let s = String::from_utf8_lossy(bytes);
        let idx = s.find("MediaBox")?;
        let open = s[idx..].find('[')? + idx + 1;
        let close = s[open..].find(']')? + open;
        let nums: Vec<f32> = s[open..close]
            .split_whitespace()
            .filter_map(|t| t.parse::<f32>().ok())
            .collect();
        if nums.len() == 4 {
            Some([nums[0], nums[1], nums[2], nums[3]])
        } else {
            None
        }
    }

    fn is_pdf(bytes: &[u8]) -> bool {
        bytes.starts_with(b"%PDF-") && bytes.windows(5).any(|w| w == b"%%EOF")
    }

    fn contains(bytes: &[u8], needle: &[u8]) -> bool {
        bytes.windows(needle.len()).any(|w| w == needle)
    }

    #[test]
    fn filled_rect_emits_valid_single_page_pdf_of_the_right_size() {
        let mut pool = ShapesPool::new();
        let mut rect = base_shape(1, Kind::Rect, 10.0, 20.0, 40.0, 30.0);
        rect.fills = vec![solid_fill(RED)];
        pool.upsert(rect);

        let (bytes, report) = emit(&pool, 1).expect("emit");
        assert!(is_pdf(&bytes), "real PDF with %PDF- magic + %%EOF");
        assert!(report.degradations.is_empty(), "solid rect is lossless");

        // Exactly one page, sized to the node box (40 × 30).
        let mb = media_box(&bytes).expect("media box");
        assert!((mb[2] - mb[0] - 40.0).abs() < 0.01, "page width 40, got {mb:?}");
        assert!((mb[3] - mb[1] - 30.0).abs() < 0.01, "page height 30, got {mb:?}");
        // One MediaBox == one page.
        let media_boxes = bytes
            .windows(b"MediaBox".len())
            .filter(|w| *w == b"MediaBox")
            .count();
        assert_eq!(media_boxes, 1, "single page");
    }

    #[test]
    fn linear_gradient_node_emits_a_shading() {
        let mut pool = ShapesPool::new();
        let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 100.0, 100.0);
        rect.fills = vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: ScenePaint::Linear {
                stops: vec![
                    GradientStop { position: 0.0, rgba: RED },
                    GradientStop { position: 1.0, rgba: BLUE },
                ],
                angle: 0.0,
                transform: None,
            },
        }];
        pool.upsert(rect);

        let (bytes, report) = emit(&pool, 1).expect("emit");
        assert!(is_pdf(&bytes));
        assert!(report.degradations.is_empty(), "linear gradient is lossless");
        // A linear gradient serializes as a PDF axial shading (ShadingType 2).
        assert!(
            contains(&bytes, b"Shading"),
            "linear gradient must emit a PDF shading object"
        );
    }

    #[test]
    fn radial_gradient_node_emits_a_shading() {
        let mut pool = ShapesPool::new();
        let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 100.0, 100.0);
        rect.fills = vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: ScenePaint::Radial {
                stops: vec![
                    GradientStop { position: 0.0, rgba: RED },
                    GradientStop { position: 1.0, rgba: BLUE },
                ],
                center: (0.5, 0.5),
                radius: (0.5, 0.5),
                transform: None,
            },
        }];
        pool.upsert(rect);

        let (bytes, _report) = emit(&pool, 1).expect("emit");
        assert!(is_pdf(&bytes));
        assert!(contains(&bytes, b"Shading"), "radial gradient emits a shading");
    }

    #[test]
    fn angular_gradient_flattens_to_solid_and_records_a_degradation() {
        let mut pool = ShapesPool::new();
        let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 100.0, 100.0);
        rect.fills = vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: ScenePaint::Angular {
                stops: vec![
                    GradientStop { position: 0.0, rgba: RED },
                    GradientStop { position: 1.0, rgba: BLUE },
                ],
                center: (0.5, 0.5),
                angle: 0.0,
                transform: None,
            },
        }];
        pool.upsert(rect);

        let (bytes, report) = emit(&pool, 1).expect("emit");
        // Still a valid PDF...
        assert!(is_pdf(&bytes));
        // ...flattened to a solid (no shading emitted)...
        assert!(
            !contains(&bytes, b"Shading"),
            "angular gradient must flatten to a solid, not emit a shading"
        );
        // ...and the degradation is recorded with the stable code, never silent.
        assert!(report.has(DegradationCode::AngularGradientFlattened));
        assert_eq!(
            report.degradations[0].code.code(),
            "angular-gradient-flattened"
        );
        assert_eq!(report.degradations[0].node, 1);
    }

    #[test]
    fn diamond_gradient_flattens_to_solid_and_records_a_degradation() {
        let mut pool = ShapesPool::new();
        let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 100.0, 100.0);
        rect.fills = vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: ScenePaint::Diamond {
                stops: vec![
                    GradientStop { position: 0.0, rgba: RED },
                    GradientStop { position: 1.0, rgba: BLUE },
                ],
                center: (0.5, 0.5),
                radius: (0.5, 0.5),
                transform: None,
            },
        }];
        pool.upsert(rect);

        let (bytes, report) = emit(&pool, 1).expect("emit");
        assert!(is_pdf(&bytes));
        assert!(!contains(&bytes, b"Shading"));
        assert!(report.has(DegradationCode::DiamondGradientFlattened));
        assert_eq!(
            report.degradations[0].code.code(),
            "diamond-gradient-flattened"
        );
    }

    #[test]
    fn clipped_subtree_emits_a_clip_absent_from_the_unclipped_twin() {
        // A clipping frame with a child that overflows it. The clip operator (`W`)
        // appears ONLY in the clipped variant's (uncompressed) content stream —
        // a text-free vector PDF has no other `W`, so its presence/absence is a
        // clean discriminator.
        fn scene(clip: bool) -> ShapesPool {
            let mut pool = ShapesPool::new();
            let mut frame = base_shape(1, Kind::Frame, 0.0, 0.0, 50.0, 50.0);
            frame.clip_content = clip;
            frame.fills = vec![solid_fill(RED)];
            pool.upsert(frame);
            let mut child = base_shape(2, Kind::Rect, 20.0, 20.0, 80.0, 80.0);
            child.parent = 1;
            child.fills = vec![solid_fill(BLUE)];
            pool.upsert(child);
            pool
        }

        let clipped = scene(true);
        let unclipped = scene(false);
        let (clip_bytes, _) = emit(&clipped, 1).expect("clip emit");
        let (plain_bytes, _) = emit(&unclipped, 1).expect("plain emit");

        assert!(is_pdf(&clip_bytes) && is_pdf(&plain_bytes));
        assert!(
            contains(&clip_bytes, b"W"),
            "clip_content must emit a PDF clip operator (W)"
        );
        assert!(
            !contains(&plain_bytes, b"W"),
            "the unclipped twin must NOT emit a clip operator"
        );
    }

    #[test]
    fn ellipse_and_path_nodes_emit_valid_pdfs() {
        // Exercises conic (ellipse) + explicit bezier (path) → krilla conversion.
        let mut pool = ShapesPool::new();
        let mut ellipse = base_shape(1, Kind::Ellipse, 0.0, 0.0, 60.0, 40.0);
        ellipse.fills = vec![solid_fill(RED)];
        pool.upsert(ellipse);
        let (bytes, report) = emit(&pool, 1).expect("ellipse emit");
        assert!(is_pdf(&bytes) && report.degradations.is_empty());

        let mut pool = ShapesPool::new();
        let mut path = base_shape(2, Kind::Path, 0.0, 0.0, 50.0, 50.0);
        path.fills = vec![solid_fill(BLUE)];
        path.path = Some(PathData {
            fill_rule: SceneFillRule::EvenOdd,
            sub_paths: vec![SubPath::new(
                true,
                vec![
                    crate::scene::paint_data::PathVertex {
                        x: 0.0,
                        y: 0.0,
                        handle_in: None,
                        handle_out: None,
                        vertex_type: crate::scene::paint_data::VertexType::Straight,
                    },
                    crate::scene::paint_data::PathVertex {
                        x: 50.0,
                        y: 0.0,
                        handle_in: None,
                        handle_out: None,
                        vertex_type: crate::scene::paint_data::VertexType::Straight,
                    },
                    crate::scene::paint_data::PathVertex {
                        x: 25.0,
                        y: 50.0,
                        handle_in: None,
                        handle_out: None,
                        vertex_type: crate::scene::paint_data::VertexType::Straight,
                    },
                ],
            )],
        });
        pool.upsert(path);
        let (bytes, report) = emit(&pool, 2).expect("path emit");
        assert!(is_pdf(&bytes) && report.degradations.is_empty());
    }

    #[test]
    fn stroke_inside_position_is_approximated_and_recorded() {
        let mut pool = ShapesPool::new();
        let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 40.0, 40.0);
        rect.strokes = vec![crate::scene::paint_data::Stroke {
            visible: true,
            blend_mode: BlendMode::Normal,
            position: StrokePosition::Inside,
            cap: StrokeCap::Butt,
            opacity: 1.0,
            width: 4.0,
            dash: vec![],
            dash_phase: 0.0,
            paint: ScenePaint::Solid { rgba: RED },
            border_contour: None,
        }];
        pool.upsert(rect);
        let (bytes, report) = emit(&pool, 1).expect("emit");
        assert!(is_pdf(&bytes));
        assert!(report.has(DegradationCode::StrokeAlignmentApproximated));
    }

    #[test]
    fn image_node_emits_an_image_and_no_degradation_when_resolved() {
        let mut pool = ShapesPool::new();
        let mut img = base_shape(1, Kind::Image, 0.0, 0.0, 20.0, 20.0);
        img.image = Some(crate::scene::paint_data::ImageRef {
            asset_id: 7,
            ..Default::default()
        });
        pool.upsert(img);

        let m = Modifiers::new();
        let (w, h, base) = page_and_base(&pool, 1);
        let resolver = SolidImage {
            rgba: [255, 0, 0, 255],
            w: 2,
            h: 2,
        };
        let (bytes, report) =
            emit_pdf(&pool, &m, 1, w, h, &base, &resolver, &mut HashMap::new()).expect("emit");
        assert!(is_pdf(&bytes));
        assert!(report.degradations.is_empty(), "resolved image is lossless");
        assert!(contains(&bytes, b"Image"), "an image XObject is emitted");
    }

    #[test]
    fn missing_image_asset_records_a_degradation_and_still_emits() {
        let mut pool = ShapesPool::new();
        let mut img = base_shape(1, Kind::Image, 0.0, 0.0, 20.0, 20.0);
        img.image = Some(crate::scene::paint_data::ImageRef {
            asset_id: 7,
            ..Default::default()
        });
        pool.upsert(img);
        let (bytes, report) = emit(&pool, 1).expect("emit");
        assert!(is_pdf(&bytes));
        assert!(report.has(DegradationCode::ImageAssetMissing));
    }

    #[test]
    fn hidden_root_is_a_typed_hard_error() {
        let mut pool = ShapesPool::new();
        let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 40.0, 30.0);
        rect.visible = false;
        rect.fills = vec![solid_fill(RED)];
        pool.upsert(rect);
        assert_eq!(emit(&pool, 1), Err(PdfExportError::HiddenRoot));
    }

    #[test]
    fn unknown_root_is_a_typed_hard_error() {
        let pool = ShapesPool::new();
        let m = Modifiers::new();
        assert_eq!(
            emit_pdf(
                &pool,
                &m,
                999,
                10.0,
                10.0,
                &Matrix::default(),
                &NoImages,
                &mut HashMap::new()
            ),
            Err(PdfExportError::UnknownNode)
        );
    }

    /// Build a single-span text node + its laid-out `CachedText` (bundled Inter),
    /// keyed by id, for the glyph-outline tests. No GPU — `layout_text` is CPU.
    fn text_shape_with_layout(id: u32, s: &str, w: f32, h: f32) -> (Shape, HashMap<u32, CachedText>) {
        use crate::text::doc::{TextData, TextParagraph, TextSpan};
        let span = TextSpan {
            font_id: 0,
            font_alias: "inter-400-normal".to_string(),
            pm_start: 0,
            text: s.to_string(),
            font_size: 24.0,
            font_weight: 400,
            color: 0x0000_00ff,
            letter_spacing: 0.0,
            letter_spacing_unit: Default::default(),
            line_height: 0.0,
            line_height_unit: Default::default(),
            italic: false,
            text_case: Default::default(),
            decoration: Default::default(),
            decoration_style: 0,
            decoration_color: 0,
            decoration_thickness: 0.0,
            decoration_offset: 0.0,
        };
        let text = TextData {
            paragraphs: vec![TextParagraph {
                align: Default::default(),
                list_style: Default::default(),
                paragraph_spacing: 0.0,
                paragraph_indent: 0.0,
                list_level: 0,
                spans: vec![span],
            }],
            ..Default::default()
        };
        let mut shape = base_shape(id, Kind::Text, 0.0, 0.0, w, h);
        shape.text = Some(text.clone());
        let cached = crate::render::text::layout_text(
            &crate::text::fonts::FontStore::with_bundled(),
            &text,
            w,
            h,
            1,
            None,
        );
        let mut map = HashMap::new();
        map.insert(id, cached);
        (shape, map)
    }

    #[test]
    fn text_node_without_a_layout_records_a_deferred_degradation_never_silent() {
        let mut pool = ShapesPool::new();
        let mut text = base_shape(1, Kind::Text, 0.0, 0.0, 100.0, 40.0);
        text.text = Some(crate::text::doc::TextData::default());
        pool.upsert(text);
        // `emit` passes an EMPTY text-layout map → no layout for the node.
        let (bytes, report) = emit(&pool, 1).expect("emit");
        assert!(is_pdf(&bytes));
        assert!(report.has(DegradationCode::TextOutlinesDeferred));
        assert_eq!(report.degradations[0].code.code(), "text-outlines-deferred");
    }

    #[test]
    fn text_node_with_layout_emits_filled_glyph_outlines() {
        let mut pool = ShapesPool::new();
        let (shape, mut layouts) = text_shape_with_layout(1, "Hello", 200.0, 40.0);
        pool.upsert(shape);
        let m = Modifiers::new();
        let (w, h, base) = page_and_base(&pool, 1);

        let (with_glyphs, report) =
            emit_pdf(&pool, &m, 1, w, h, &base, &NoImages, &mut layouts).expect("emit");
        assert!(is_pdf(&with_glyphs));
        // A real layout was supplied → NOT deferred, and Inter has no color-emoji
        // glyphs to leave unconverted → a lossless emit.
        assert!(!report.has(DegradationCode::TextOutlinesDeferred));
        assert!(report.degradations.is_empty(), "opaque Latin text is lossless");

        // The SAME node with NO layout falls back to the deferred path (no glyph
        // geometry). The glyph-outline PDF must therefore carry substantially more
        // path data — proving the positioned outlines were actually emitted.
        let (deferred, deferred_report) =
            emit_pdf(&pool, &m, 1, w, h, &base, &NoImages, &mut HashMap::new()).expect("emit");
        assert!(deferred_report.has(DegradationCode::TextOutlinesDeferred));
        assert!(
            with_glyphs.len() > deferred.len() + 300,
            "glyph outlines add real path geometry: {} vs {} bytes",
            with_glyphs.len(),
            deferred.len()
        );
    }

    #[test]
    fn same_scene_emits_deterministic_bytes() {
        let mut pool = ShapesPool::new();
        let mut frame = base_shape(1, Kind::Frame, 5.0, 5.0, 80.0, 60.0);
        frame.clip_content = true;
        frame.fills = vec![solid_fill(RED)];
        pool.upsert(frame);
        let mut child = base_shape(2, Kind::Ellipse, 10.0, 10.0, 40.0, 30.0);
        child.parent = 1;
        child.fills = vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: ScenePaint::Linear {
                stops: vec![
                    GradientStop { position: 0.0, rgba: RED },
                    GradientStop { position: 1.0, rgba: BLUE },
                ],
                angle: 45.0,
                transform: None,
            },
        }];
        pool.upsert(child);

        let (a, _) = emit(&pool, 1).expect("emit a");
        let (b, _) = emit(&pool, 1).expect("emit b");
        assert_eq!(a, b, "the same scene must emit byte-identical PDFs");
    }
}
