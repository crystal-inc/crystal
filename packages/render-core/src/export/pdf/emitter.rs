//! Direct vector-PDF emitter (Phase-5 Task 5.3). Walks the render-core scene
//! mirror — the SAME `ShapesPool` + `Modifiers` + geometry helpers the raster
//! export (`render::engine::export`) walks — and emits a resolution-independent
//! PDF via krilla. There is NO display-list wire: the mirror IS the source of
//! truth for both the raster bake and this vector emit.
//!
//! What it emits: per-node world transform, geometry silhouettes (rect / ellipse
//! / polyline / bezier, reusing `render::geometry::silhouette` — no re-derived
//! bezier math), solid + linear + radial fills, strokes (centered, dash where
//! krilla supports), `clip_content` clips, raster images, and TEXT as
//! SUBSET-EMBEDDED font glyphs. Angular / diamond gradients FLATTEN to a
//! representative solid and are recorded in the `ExportReport` — never silently
//! dropped.
//!
//! Text (Task 5.4): each laid-out run's positioned glyphs (from Skia's
//! `Paragraph::visit` — glyph ids + per-glyph positions + the exact face that
//! shaped the run) are drawn via krilla `draw_glyphs(.., outlined: false)`, so the
//! run's font program is SUBSET-EMBEDDED (smaller than Task 5.3's filled outlines,
//! and selectable/searchable via a ToUnicode map built from the run's text). The
//! face's own sfnt bytes are reassembled from its Skia tables and instanced at the
//! run's variation position (`export::pdf::font_embed`), so a bold Inter run embeds
//! bold outlines off the single bundled variable file. A text node with no laid-out
//! layout records a `text-outlines-deferred` degradation (never a silent drop); a
//! `.notdef` glyph with no mapping records `unconverted-glyphs`. A face that
//! PROHIBITS embedding (OS/2 `fsType`) or whose bytes can't be reassembled is a
//! HARD `PdfExportError` — never a silent outline substitution while claiming an
//! embedded font. Per-run color is the covering span's color (runs split at style
//! boundaries, so a run has one color).
//!
//! Coordinate model: the caller passes the WORLD→PAGE base matrix (`T(-origin) ·
//! parent_world`, computed by `render::engine::export`'s `export_bounds` /
//! `parent_world_matrix` — the exact helpers the raster export uses). The walk
//! then concatenates each node's LOCAL matrix (`render::transform::local_matrix`)
//! exactly as the raster `paint_subtree` recursion does, so a node lands at the
//! same place the canvas paints it. PDF is y-down here — krilla applies the PDF
//! y-flip internally, so the emitter uses the same top-left origin as Skia.

use krilla::color::{rgb, Color as KColor, RegularColor};
use krilla::geom::{
    Path as KPath, PathBuilder as KPathBuilder, Point as KPoint, Size, Transform as KTransform,
};
use krilla::image::Image as KImage;
use krilla::num::NormalizedF32;
use krilla::page::PageSettings;
use krilla::paint::{
    Fill as KFill, FillRule as KFillRule, LineCap as KLineCap, LinearGradient, RadialGradient,
    SpreadMethod, Stop, Stroke as KStroke, StrokeDash,
};
use krilla::surface::Surface;
use krilla::text::{GlyphId as KGlyphId, KrillaGlyph};
use krilla::{Document, SerializeSettings};

use skia_safe::{Matrix, Path, PathVerb, Point, Typeface};

use std::collections::HashMap;

use crate::export::pdf::font_embed::PdfFontEmbedder;
use crate::render::effects::is_backdrop_node;
use crate::render::geometry::silhouette;
use crate::render::text::{apply_text_case, CachedText};
use crate::render::transform::local_matrix;
use crate::scene::modifiers::{EffectiveLocal, Modifiers};
use crate::scene::paint_data::{
    AutoResize, EffectKind, FillRule as SceneFillRule, GradientStop, Paint as ScenePaint,
    StrokeCap, StrokePosition, VerticalAlign,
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
    /// A text node had no laid-out layout available, so its glyphs could not be
    /// embedded — the caller must provide the subtree's text layout. (Wire code
    /// kept stable across the 5.3 outline → 5.4 embedded-font upgrade.)
    TextOutlinesDeferred,
    /// Some glyphs in a run had no mapping/outline (a `.notdef`) and were skipped
    /// rather than embedded as a tofu box.
    UnconvertedGlyphs,
    /// A node carried a visible, non-vector-representable EFFECT (drop/inner
    /// shadow, layer blur), so its SMALLEST safe subtree was raster-isolated and
    /// embedded as a PDF image — resolution-dependent, but never dropped. The
    /// island includes the effect's painted reach; the subtree is emitted ONCE as
    /// that image (its descendants are NOT also vector-emitted). Status:
    /// `Rasterized`.
    EffectRasterized,
    /// A node carried a visible `backgroundBlur` (backdrop) effect. A backdrop
    /// samples the composited screen content BENEATH the node, which a minimal
    /// subtree bake can't faithfully capture — so it is honestly OMITTED (the
    /// node's own frost body is not painted), never faked. Status: `Omitted`.
    BackdropUnsupported,
}

/// What became of a lossy conversion — the disposition a consumer/UI reads to tell
/// "the content survived (as a raster or a vector approximation)" from "it was
/// dropped". Never-silent means every [`Degradation`] carries one of these; nothing
/// is dropped without a record.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DegradationStatus {
    /// Preserved, but re-expressed as an embedded RASTER image (resolution-
    /// dependent) instead of vector operators — the effect-isolation path.
    Rasterized,
    /// Preserved as a lossy-but-still-VECTOR approximation (a flattened gradient, a
    /// centered stroke standing in for inside/outside alignment, …).
    Approximated,
    /// Could not be represented and was OMITTED from the PDF — recorded here, never
    /// silently dropped.
    Omitted,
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
            DegradationCode::EffectRasterized => "effect-rasterized",
            DegradationCode::BackdropUnsupported => "backdrop-unsupported",
        }
    }

    /// The disposition of this degradation — whether the content survived (as a
    /// raster or a vector approximation) or was omitted. Single-sourced here so the
    /// never-silent contract stays legible per code.
    pub fn status(self) -> DegradationStatus {
        match self {
            DegradationCode::EffectRasterized => DegradationStatus::Rasterized,
            DegradationCode::AngularGradientFlattened
            | DegradationCode::DiamondGradientFlattened
            | DegradationCode::GradientTransformApproximated
            | DegradationCode::StrokeAlignmentApproximated
            | DegradationCode::StrokeGradientFlattened => DegradationStatus::Approximated,
            DegradationCode::ImageAssetMissing
            | DegradationCode::InstanceNotVectorized
            | DegradationCode::TextOutlinesDeferred
            | DegradationCode::UnconvertedGlyphs
            | DegradationCode::BackdropUnsupported => DegradationStatus::Omitted,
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

/// The device cap for an effect island (same 4096² limit the raster export honors).
/// An island whose reach-inflated box exceeds it in either axis is not baked — the
/// effect is still REPORTED (`effect-rasterized`), just with no pixels, never a
/// silent drop.
pub const MAX_EFFECT_ISLAND_PX: i32 = 4096;

/// A raster-isolated effect subtree (Task 5.5): the RGBA pixels of a node's subtree
/// (with its non-vector effects — drop/inner shadow, layer blur — baked IN) plus the
/// node-LOCAL rect the image covers. The emitter draws it under the node's own
/// already-pushed `local` matrix, so a rotated node's island rotates with it.
#[derive(Clone, Debug)]
pub struct RasterIsland {
    /// Straight-alpha RGBA8, row-major, `px_w × px_h`.
    pub rgba: Vec<u8>,
    pub px_w: u32,
    pub px_h: u32,
    /// `[x, y, w, h]` in the node's LOCAL space: `x/y = −left/−top` reach, `w/h =
    /// box + both-side reach`. The image scales to fill this rect exactly.
    pub local_rect: (f32, f32, f32, f32),
}

/// Bakes a node's subtree (INCLUDING its non-vector effects) into a [`RasterIsland`]
/// for embedding as a PDF image. The emitter calls this ONLY for a node the vector
/// policy can't represent faithfully (see [`effect_disposition`]). Dependency-
/// inverted exactly like [`PdfImageResolver`]: the emitter never sees a Skia surface
/// or the asset store — production wires the `paint_export_subtree` bake behind it
/// (`RenderState::export_node_pdf`), tests pass a pre-baked map.
pub trait PdfEffectRasterizer {
    /// The island for node `id`, or `None` when it can't be produced (degenerate /
    /// over-cap size, or no rasterizer wired). `None` is NOT a silent drop — the
    /// emitter still records `effect-rasterized`.
    fn rasterize(&self, id: u32) -> Option<RasterIsland>;
}

/// A rasterizer that never produces an island — the default for a subtree with no
/// effect nodes (a fully-vector export).
pub struct NoEffects;

impl PdfEffectRasterizer for NoEffects {
    fn rasterize(&self, _id: u32) -> Option<RasterIsland> {
        None
    }
}

/// A pre-baked island map IS a rasterizer (the production + parity wiring bakes every
/// island up front — mirroring how images/text are pre-materialized — then hands the
/// emitter a plain lookup).
impl PdfEffectRasterizer for HashMap<u32, RasterIsland> {
    fn rasterize(&self, id: u32) -> Option<RasterIsland> {
        self.get(&id).cloned()
    }
}

/// How the vector emitter must treat a node's effects.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EffectDisposition {
    /// No visible effect the vector policy can't represent — the normal vector path.
    Plain,
    /// A visible drop/inner shadow or layer blur — raster-isolate the smallest safe
    /// subtree (the node + descendants + effect reach) and embed it as one image.
    Rasterize,
    /// A visible `backgroundBlur` (backdrop) — omit the frost honestly (a minimal
    /// subtree bake can't capture the composited backdrop beneath it).
    BackdropOmitted,
}

/// Classify a node's effects for the emitter. A backdrop wins (it also suppresses the
/// node's own body, matching the raster walk's `is_backdrop_node` skip); otherwise a
/// visible drop/inner/layer effect triggers raster isolation; otherwise the node is a
/// plain vector node. Deterministic in the shape's effect bag.
pub fn effect_disposition(shape: &Shape) -> EffectDisposition {
    if is_backdrop_node(shape) {
        return EffectDisposition::BackdropOmitted;
    }
    let has_raster_effect = shape.effects.iter().any(|e| {
        e.visible
            && matches!(
                e.kind,
                EffectKind::DropShadow | EffectKind::InnerShadow | EffectKind::Blur
            )
    });
    if has_raster_effect {
        EffectDisposition::Rasterize
    } else {
        EffectDisposition::Plain
    }
}

/// The device size, world-cancel base matrix, and node-LOCAL rect for an effect
/// island — the SINGLE source of the isolation region (`node box ⊕ effect outset`).
///
/// `reach` is `painted_outset_per_side(shape)` (`[left, top, right, bottom]`, LOCAL
/// units). `local` is the node's own local matrix; it is CANCELED in the bake base
/// (`base · local == S(scale) · T(l, t)`), so `paint_export_subtree(id, base, scale)`
/// paints the subtree AXIS-ALIGNED in the node's own frame — the emitter re-applies
/// `local` (rotation included) when drawing the image. `None` when the island would
/// be degenerate (≤ 0) or exceed [`MAX_EFFECT_ISLAND_PX`] in either axis.
pub fn effect_island_geometry(
    w: f32,
    h: f32,
    reach: [f32; 4],
    local: &Matrix,
    scale: f32,
) -> Option<EffectIslandGeometry> {
    if !scale.is_finite() || scale <= 0.0 {
        return None;
    }
    let [l, t, r, b] = reach;
    let (l, t, r, b) = (l.max(0.0), t.max(0.0), r.max(0.0), b.max(0.0));
    let lw = w + l + r;
    let lh = h + t + b;
    if !lw.is_finite() || lw <= 0.0 || !lh.is_finite() || lh <= 0.0 {
        return None;
    }
    let dev_w = (lw * scale).ceil() as i32;
    let dev_h = (lh * scale).ceil() as i32;
    if dev_w <= 0 || dev_h <= 0 || dev_w > MAX_EFFECT_ISLAND_PX || dev_h > MAX_EFFECT_ISLAND_PX {
        return None;
    }
    let inv = local.invert()?;
    // base = S(scale) · T(l, t) · local⁻¹ — cancel the node's own local so the bake
    // is axis-aligned in the node frame; local point (−l, −t) → device (0, 0).
    let base = Matrix::scale((scale, scale)) * Matrix::translate((l, t)) * inv;
    Some(EffectIslandGeometry {
        dev_w,
        dev_h,
        base,
        local_rect: (-l, -t, lw, lh),
    })
}

/// The bake geometry for one effect island (see [`effect_island_geometry`]).
#[derive(Clone, Debug)]
pub struct EffectIslandGeometry {
    /// Device pixel size of the bake surface.
    pub dev_w: i32,
    pub dev_h: i32,
    /// World-cancel bake base: `paint_export_subtree(id, &base, scale)` paints the
    /// subtree axis-aligned in the node's local frame at `scale`× over the reach box.
    pub base: Matrix,
    /// The node-LOCAL rect the baked image covers (`[x, y, w, h]`).
    pub local_rect: (f32, f32, f32, f32),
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
/// text (keyed by node id) whose positioned glyphs are subset-embedded — the caller
/// lays it out (`layout_text`) exactly as the raster export does, because
/// `Paragraph::visit` needs `&mut` access to each cached paragraph. `embedder`
/// turns each run's Skia face into an embeddable krilla `Font` (production:
/// `SkiaTypefaceEmbedder`).
///
/// Returns the PDF bytes plus an `ExportReport` of every lossy conversion, or a
/// typed `PdfExportError` for a hard failure (unknown / hidden root, degenerate
/// bounds, a face that can't be embedded, serialization). Deterministic: the same
/// scene emits byte-identical output.
#[allow(clippy::too_many_arguments)]
pub fn emit_pdf(
    pool: &ShapesPool,
    modifiers: &Modifiers,
    root_id: u32,
    page_w: f32,
    page_h: f32,
    base: &Matrix,
    images: &dyn PdfImageResolver,
    effects: &dyn PdfEffectRasterizer,
    text_layouts: &mut HashMap<u32, CachedText>,
    embedder: &mut dyn PdfFontEmbedder,
) -> Result<(Vec<u8>, ExportReport), PdfExportError> {
    let root = pool.get(root_id).ok_or(PdfExportError::UnknownNode)?;
    if !root.visible {
        return Err(PdfExportError::HiddenRoot);
    }
    let size = Size::from_wh(page_w, page_h).ok_or(PdfExportError::EmptyBounds)?;

    let mut report = ExportReport::default();
    let mut document = Document::new_with(serialize_settings());
    let hard_error = {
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
            effects,
            text_layouts,
            embedder,
            report: &mut report,
            hard_error: None,
        };
        emit_node(&mut surface, &mut ctx, root_id);
        let hard_error = ctx.hard_error;
        surface.pop();
        surface.finish();
        page.finish();
        hard_error
    };
    // A face-embedding hard error (prohibited / unrecoverable bytes) aborts the
    // WHOLE export — the half-built document is dropped, never serialized. This is
    // the never-fake-fidelity contract: no silent outline substitution.
    if let Some(err) = hard_error {
        return Err(err);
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
    effects: &'a dyn PdfEffectRasterizer,
    text_layouts: &'a mut HashMap<u32, CachedText>,
    embedder: &'a mut dyn PdfFontEmbedder,
    report: &'a mut ExportReport,
    /// Set the moment a face proves unembeddable — the walk stops emitting body
    /// content and `emit_pdf` returns this error instead of serializing.
    hard_error: Option<PdfExportError>,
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

    // EFFECT ISOLATION (Task 5.5). A node carrying a non-vector-representable effect
    // is not vector-walked: a drop/inner shadow or layer blur raster-isolates the
    // SMALLEST safe subtree (the node + descendants + effect reach) as ONE embedded
    // image — its descendants are NOT also vector-emitted (no double-paint); a
    // backdrop (`backgroundBlur`) is omitted honestly (its frost samples the
    // composited backdrop beneath, which a minimal subtree bake can't capture).
    let mut skip_body = false;
    match effect_disposition(&shape) {
        EffectDisposition::Rasterize => {
            emit_effect_island(surface, ctx, id);
            surface.pop(); // local
            return; // the island IS the whole subtree — no vector body/children
        }
        EffectDisposition::BackdropOmitted => {
            ctx.report.note(DegradationCode::BackdropUnsupported, id);
            // The frost body is skipped (matching the raster walk's `is_backdrop`
            // body skip); the clip + children still emit as normal content.
            skip_body = true;
        }
        EffectDisposition::Plain => {}
    }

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

    if !skip_body {
        emit_body(surface, ctx, &shape, &eff, id);
    }

    for &child in ctx.pool.children_of(id) {
        if ctx.hard_error.is_some() {
            break;
        }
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

/// Draw a node's raster-isolated effect island under its already-pushed `local`
/// matrix, then record `effect-rasterized`. The island's `local_rect` places + sizes
/// the image in the node's own frame, so the surface CTM (which carries `local`, incl.
/// rotation, plus every ancestor's opacity/clip) lands it exactly where the canvas
/// paints. Never-silent: the degradation is recorded whether or not the island
/// materialized (an over-cap / absent island still records — the subtree just paints
/// no pixels, mirroring the raster export's over-cap→empty policy).
fn emit_effect_island(surface: &mut Surface<'_>, ctx: &mut EmitCtx<'_>, id: u32) {
    if let Some(island) = ctx.effects.rasterize(id) {
        let (lx, ly, lw, lh) = island.local_rect;
        if island.px_w > 0 && island.px_h > 0 {
            if let Some(size) = Size::from_wh(lw, lh) {
                let kimage = KImage::from_rgba8(island.rgba, island.px_w, island.px_h);
                surface.push_transform(&KTransform::from_translate(lx, ly));
                surface.draw_image(kimage, size);
                surface.pop();
            }
        }
    }
    ctx.report.note(DegradationCode::EffectRasterized, id);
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
    if ctx.hard_error.is_some() {
        return;
    }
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

/// A positioned glyph run captured from `Paragraph::visit`. The visitor's slices
/// are only valid inside the closure, so we copy the glyph ids, per-glyph
/// positions, and utf8 boundaries into owned buffers; `typeface` is the exact face
/// (Inter / a fallback / emoji, at its instanced variation) that shaped the run,
/// carried out for the embedder.
struct RunData {
    typeface: Typeface,
    font_size: f32,
    /// The run's baseline origin in paragraph-local space.
    origin: (f32, f32),
    glyphs: Vec<u16>,
    /// Per-glyph positions relative to `origin` (paragraph pixels at `font_size`).
    positions: Vec<(f32, f32)>,
    /// `glyphs.len() + 1` utf8 byte offsets into the paragraph's built text.
    utf8_starts: Vec<u32>,
}

/// Emit a text node as SUBSET-EMBEDDED font glyphs. For each laid-out paragraph,
/// `Paragraph::visit` yields the positioned runs (glyph ids + positions + the face
/// that shaped them); each run is drawn via krilla `draw_glyphs(.., outlined:
/// false)` so its font program is embedded + subset, and a ToUnicode map is built
/// from the run's text (selectable/searchable). Placement matches the raster
/// `paint_text`: the paragraph's `(x_origin, vertical_align + block_offset)` frame,
/// then each glyph at its own `origin + position`. A node with no available layout
/// records `text-outlines-deferred`; a `.notdef` glyph records `unconverted-glyphs`;
/// a face that can't be embedded sets `ctx.hard_error` (never silent).
fn emit_text(
    surface: &mut Surface<'_>,
    ctx: &mut EmitCtx<'_>,
    shape: &Shape,
    eff: &EffectiveLocal,
    id: u32,
) {
    let Some(text) = shape.text.as_ref() else {
        return;
    };
    // Capture every paragraph's positioned runs while holding the `&mut CachedText`
    // (`visit` needs `&mut`), then release the borrow before touching the embedder /
    // report (sibling ctx fields). `x0`/`y0` place the paragraph under the box.
    let per_para: Vec<(f32, f32, usize, Vec<RunData>)> = {
        let Some(cached) = ctx.text_layouts.get_mut(&id) else {
            ctx.report.note(DegradationCode::TextOutlinesDeferred, id);
            return;
        };
        let v_offset = text_v_offset(text, eff.h, cached.total_height);
        let mut per_para = Vec::with_capacity(cached.paragraphs.len());
        for (p_idx, para) in cached.paragraphs.iter_mut().enumerate() {
            let x0 = cached.x_origins.get(p_idx).copied().unwrap_or(0.0);
            let y0 = v_offset + cached.block_offsets.get(p_idx).copied().unwrap_or(0.0);
            let mut runs: Vec<RunData> = Vec::new();
            para.visit(|_line, info| {
                let Some(info) = info else {
                    return;
                };
                let count = info.count();
                if count == 0 {
                    return;
                }
                let origin = info.origin();
                runs.push(RunData {
                    typeface: info.font().typeface(),
                    font_size: info.font().size(),
                    origin: (origin.x, origin.y),
                    glyphs: info.glyphs().to_vec(),
                    positions: info.positions().iter().map(|p| (p.x, p.y)).collect(),
                    utf8_starts: info.utf8_starts().to_vec(),
                });
            });
            per_para.push((x0, y0, p_idx, runs));
        }
        per_para
    };

    let mut any_unconverted = false;
    for (x0, y0, p_idx, runs) in per_para {
        let Some(src_para) = text.paragraphs.get(p_idx) else {
            continue;
        };
        // The paragraph's built text (per-span `apply_text_case`, in order) — the
        // exact string `Paragraph` shaped, so `utf8_starts` index into it for both
        // per-run color and the ToUnicode map. `span_spans` are the (byte-end,
        // color) boundaries used to resolve a run's color by its first byte.
        let (para_text, span_bounds) = build_para_text(src_para);
        for run in runs {
            let kfont = match ctx.embedder.embed(&run.typeface) {
                Ok(font) => font,
                Err(err) => {
                    ctx.hard_error = Some(PdfExportError::Unsupported(err.reason()));
                    return;
                }
            };
            if draw_embedded_run(surface, &run, kfont, x0, y0, &para_text, &span_bounds) {
                any_unconverted = true;
            }
        }
    }
    if any_unconverted {
        ctx.report.note(DegradationCode::UnconvertedGlyphs, id);
    }
}

/// Draw one embedded glyph run under the paragraph frame `(x0, y0)`. Each glyph is
/// placed by its own `origin + position` offset (pure-offset model, so no advance
/// accumulation to reason about), and its text range maps into the run's text slice
/// for the ToUnicode map. Returns `true` if any `.notdef` glyph was skipped.
#[allow(clippy::too_many_arguments)]
fn draw_embedded_run(
    surface: &mut Surface<'_>,
    run: &RunData,
    kfont: krilla::text::Font,
    x0: f32,
    y0: f32,
    para_text: &str,
    span_bounds: &[(usize, u32)],
) -> bool {
    let size = run.font_size;
    if size <= 0.0 || run.glyphs.is_empty() {
        return false;
    }
    let run_start = run.utf8_starts.first().copied().unwrap_or(0) as usize;
    let run_end = run
        .utf8_starts
        .last()
        .copied()
        .unwrap_or(run_start as u32) as usize;
    let run_start = run_start.min(para_text.len());
    let run_end = run_end.min(para_text.len()).max(run_start);
    let text_slice = &para_text[run_start..run_end];

    // Run color = the span covering the run's first byte (runs split at style
    // boundaries, so a run carries exactly one color).
    let rgba = span_color_at(span_bounds, run_start);
    let fill = KFill {
        paint: rgb_of(rgba).into(),
        opacity: norm(alpha_of(rgba)),
        rule: KFillRule::NonZero,
    };

    let mut glyphs: Vec<KrillaGlyph> = Vec::with_capacity(run.glyphs.len());
    let mut any_unconverted = false;
    for i in 0..run.glyphs.len() {
        let gid = run.glyphs[i];
        // A `.notdef` (glyph 0) has no mapping/outline — skip + record, never a tofu.
        if gid == 0 {
            any_unconverted = true;
            continue;
        }
        let (px, py) = run.positions.get(i).copied().unwrap_or((0.0, 0.0));
        // Byte range of this glyph's cluster within the run text slice (for ToUnicode).
        let g_start = run.utf8_starts.get(i).copied().unwrap_or(0) as usize;
        let g_end = run.utf8_starts.get(i + 1).copied().unwrap_or(g_start as u32) as usize;
        let range = clamp_range(g_start, g_end, run_start, text_slice.len());
        glyphs.push(KrillaGlyph::new(
            KGlyphId::new(gid as u32),
            // Pure-offset placement: no accumulated advance; each glyph lands at its
            // own Skia position relative to the run baseline `start` (offsets are
            // normalized by `size`, per krilla). `x_offset` is Skia's y-down x; the
            // glyph offset y is FONT space (y-up), so a Skia y-down `py` negates.
            0.0,
            px / size,
            -py / size,
            0.0,
            range,
            None,
        ));
    }
    if glyphs.is_empty() {
        return any_unconverted;
    }

    // The run baseline origin lands in `start` — krilla's y-DOWN surface space (it
    // owns the flip to PDF text space). Putting the baseline here (not in a font-space
    // glyph offset) is what keeps the text on-page. The paragraph frame `(x0, y0)` is
    // the current CTM.
    surface.push_transform(&KTransform::from_translate(x0, y0));
    surface.set_fill(Some(fill));
    surface.set_stroke(None);
    surface.draw_glyphs(
        KPoint::from_xy(run.origin.0, run.origin.1),
        &glyphs,
        kfont,
        text_slice,
        size,
        false,
    );
    surface.pop();
    any_unconverted
}

/// Clamp a glyph's absolute utf8 cluster range `[g_start, g_end)` into the run's
/// text slice (offsets relative to `run_start`, capped at `slice_len`). A degenerate
/// range collapses to empty — never out of bounds.
fn clamp_range(g_start: usize, g_end: usize, run_start: usize, slice_len: usize) -> std::ops::Range<usize> {
    let s = g_start.saturating_sub(run_start).min(slice_len);
    let e = g_end.saturating_sub(run_start).min(slice_len).max(s);
    s..e
}

/// The paragraph's built text (each span's `apply_text_case` output, concatenated
/// in order — exactly what `Paragraph` shaped) plus per-span `(byte_end, color)`
/// boundaries for run-color resolution.
fn build_para_text(para: &crate::text::doc::TextParagraph) -> (String, Vec<(usize, u32)>) {
    let mut text = String::new();
    let mut bounds = Vec::with_capacity(para.spans.len());
    for span in &para.spans {
        let (t, _map) = apply_text_case(&span.text, span.text_case);
        text.push_str(&t);
        bounds.push((text.len(), span.color));
    }
    (text, bounds)
}

/// The color of the span covering byte `at` (the first span whose cumulative end
/// exceeds it). Defaults to opaque black for an empty paragraph.
fn span_color_at(bounds: &[(usize, u32)], at: usize) -> u32 {
    for &(end, color) in bounds {
        if at < end {
            return color;
        }
    }
    bounds.last().map(|&(_, c)| c).unwrap_or(0x0000_00ff)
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
    use crate::export::pdf::font_embed::{FontEmbedError, SkiaTypefaceEmbedder};
    use crate::render::effects::painted_outset_per_side;
    use crate::scene::paint_data::{
        BlendMode, Effect, EffectKind, Fill, FillRule as SceneFillRule, GradientStop,
        Paint as ScenePaint, PathData, StrokePosition, SubPath,
    };
    use crate::scene::shape::Kind;
    use crate::scene::shapes_pool::ROOT_PARENT;

    /// A `PdfFontEmbedder` that always fails with a fixed reason — lets the
    /// hard-error paths (prohibited / unrecoverable bytes) be driven end-to-end
    /// without needing a real restricted / broken font on disk.
    struct FailingEmbedder(FontEmbedError);
    impl PdfFontEmbedder for FailingEmbedder {
        fn embed(&mut self, _tf: &Typeface) -> Result<krilla::text::Font, FontEmbedError> {
            Err(self.0)
        }
    }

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
        emit_pdf(
            pool,
            &m,
            id,
            w,
            h,
            &base,
            &NoImages,
            &NoEffects,
            &mut HashMap::new(),
            &mut SkiaTypefaceEmbedder::new(),
        )
    }

    /// Emit with a pre-baked effect-island map (Task 5.5) — the same map shape
    /// production/parity wire, so the effect-isolation path is exercised without a
    /// Skia surface in these pure unit tests.
    fn emit_fx(
        pool: &ShapesPool,
        id: u32,
        effects: &dyn PdfEffectRasterizer,
    ) -> Result<(Vec<u8>, ExportReport), PdfExportError> {
        let m = Modifiers::new();
        let (w, h, base) = page_and_base(pool, id);
        emit_pdf(
            pool,
            &m,
            id,
            w,
            h,
            &base,
            &NoImages,
            effects,
            &mut HashMap::new(),
            &mut SkiaTypefaceEmbedder::new(),
        )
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
        let (bytes, report) = emit_pdf(
            &pool,
            &m,
            1,
            w,
            h,
            &base,
            &resolver,
            &NoEffects,
            &mut HashMap::new(),
            &mut SkiaTypefaceEmbedder::new(),
        )
        .expect("emit");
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
                &NoEffects,
                &mut HashMap::new(),
                &mut SkiaTypefaceEmbedder::new(),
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

    /// Emit a text scene with the production embedder, returning `(bytes, report)`.
    fn emit_text_embedded(
        pool: &ShapesPool,
        id: u32,
        layouts: &mut HashMap<u32, CachedText>,
    ) -> Result<(Vec<u8>, ExportReport), PdfExportError> {
        let m = Modifiers::new();
        let (w, h, base) = page_and_base(pool, id);
        emit_pdf(
            pool,
            &m,
            id,
            w,
            h,
            &base,
            &NoImages,
            &NoEffects,
            layouts,
            &mut SkiaTypefaceEmbedder::new(),
        )
    }

    #[test]
    fn text_node_with_layout_embeds_a_font_not_just_paths() {
        let mut pool = ShapesPool::new();
        let (shape, mut layouts) = text_shape_with_layout(1, "Hello", 200.0, 40.0);
        pool.upsert(shape);

        let (bytes, report) = emit_text_embedded(&pool, 1, &mut layouts).expect("emit");
        assert!(is_pdf(&bytes));
        // A real layout was supplied → NOT deferred, and Inter has no color-emoji /
        // notdef glyphs for "Hello" → a lossless emit.
        assert!(!report.has(DegradationCode::TextOutlinesDeferred));
        assert!(report.degradations.is_empty(), "opaque Latin text is lossless");

        // The upgrade over Task 5.3: the font PROGRAM is embedded (a FontFile), and
        // the text is a real Type0/CIDFontType2 font — NOT filled outline paths.
        assert!(
            contains(&bytes, b"FontFile"),
            "an embedded font program (FontFile) must be present"
        );
        assert!(contains(&bytes, b"Type0"), "text is a composite Type0 font");
        assert!(
            contains(&bytes, b"CIDFontType2"),
            "TrueType glyphs embed as a CIDFontType2 descendant"
        );
        // ToUnicode gives selectable/searchable text (the reason to embed vs outline).
        assert!(
            contains(&bytes, b"ToUnicode"),
            "a ToUnicode map makes the text selectable/searchable"
        );
    }

    #[test]
    fn unicode_text_embeds_a_font() {
        // Cyrillic + Latin — still covered by bundled Inter's real-script range, so
        // the glyphs embed (no fallback, no unconverted).
        let mut pool = ShapesPool::new();
        let (shape, mut layouts) = text_shape_with_layout(1, "Привет Hello", 300.0, 40.0);
        pool.upsert(shape);

        let (bytes, report) = emit_text_embedded(&pool, 1, &mut layouts).expect("emit");
        assert!(is_pdf(&bytes));
        assert!(contains(&bytes, b"FontFile"), "non-Latin text embeds a font");
        assert!(report.degradations.is_empty(), "real-script Inter text is lossless");
    }

    #[test]
    fn multiple_weights_each_embed() {
        // Two paragraphs, regular (400) + bold (700) off the single variable Inter.
        // Each instances at its own `wght`, so each is embedded — the emit is a
        // valid, lossless PDF carrying an embedded font program.
        use crate::text::doc::{TextData, TextParagraph, TextSpan};
        fn span(text: &str, weight: i32) -> TextSpan {
            TextSpan {
                font_id: 0,
                font_alias: format!("inter-{weight}-normal"),
                pm_start: 0,
                text: text.to_string(),
                font_size: 24.0,
                font_weight: weight,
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
            }
        }
        fn para(text: &str, weight: i32) -> TextParagraph {
            TextParagraph {
                align: Default::default(),
                list_style: Default::default(),
                paragraph_spacing: 0.0,
                paragraph_indent: 0.0,
                list_level: 0,
                spans: vec![span(text, weight)],
            }
        }
        let mut pool = ShapesPool::new();
        let text = TextData {
            paragraphs: vec![para("Regular", 400), para("Bold", 700)],
            ..Default::default()
        };
        let mut shape = base_shape(1, Kind::Text, 0.0, 0.0, 300.0, 80.0);
        shape.text = Some(text.clone());
        let cached = crate::render::text::layout_text(
            &crate::text::fonts::FontStore::with_bundled(),
            &text,
            300.0,
            80.0,
            1,
            None,
        );
        let mut layouts = HashMap::new();
        layouts.insert(1, cached);
        pool.upsert(shape);

        let (bytes, report) = emit_text_embedded(&pool, 1, &mut layouts).expect("emit");
        assert!(is_pdf(&bytes));
        assert!(contains(&bytes, b"FontFile"), "multi-weight text embeds fonts");
        assert!(report.degradations.is_empty(), "opaque Latin text is lossless");
    }

    #[test]
    fn embedded_text_carries_real_glyph_geometry() {
        // A node WITH layout embeds a font program + subset; the SAME node with NO
        // layout defers (nothing to embed). The embedded PDF is substantially larger,
        // proving the glyph program was actually written, not just a font stub.
        let mut pool = ShapesPool::new();
        let (shape, mut layouts) = text_shape_with_layout(1, "Hello world", 300.0, 40.0);
        pool.upsert(shape);

        let (embedded, _) = emit_text_embedded(&pool, 1, &mut layouts).expect("emit");
        let (deferred, deferred_report) =
            emit_text_embedded(&pool, 1, &mut HashMap::new()).expect("emit");
        assert!(deferred_report.has(DegradationCode::TextOutlinesDeferred));
        assert!(
            embedded.len() > deferred.len() + 300,
            "embedded font subset adds real bytes: {} vs {}",
            embedded.len(),
            deferred.len()
        );
    }

    #[test]
    fn missing_font_bytes_is_a_typed_hard_error_not_a_silent_outline() {
        let mut pool = ShapesPool::new();
        let (shape, mut layouts) = text_shape_with_layout(1, "Hello", 200.0, 40.0);
        pool.upsert(shape);
        let m = Modifiers::new();
        let (w, h, base) = page_and_base(&pool, 1);

        let mut embedder = FailingEmbedder(FontEmbedError::BytesUnavailable);
        let result = emit_pdf(
            &pool,
            &m,
            1,
            w,
            h,
            &base,
            &NoImages,
            &NoEffects,
            &mut layouts,
            &mut embedder,
        );
        assert_eq!(
            result,
            Err(PdfExportError::Unsupported("font-bytes-unavailable")),
            "a face with no bytes is a HARD error, never a silent outline"
        );
    }

    #[test]
    fn prohibited_embedding_is_a_typed_hard_error() {
        let mut pool = ShapesPool::new();
        let (shape, mut layouts) = text_shape_with_layout(1, "Hello", 200.0, 40.0);
        pool.upsert(shape);
        let m = Modifiers::new();
        let (w, h, base) = page_and_base(&pool, 1);

        let mut embedder = FailingEmbedder(FontEmbedError::EmbeddingProhibited);
        let result = emit_pdf(
            &pool,
            &m,
            1,
            w,
            h,
            &base,
            &NoImages,
            &NoEffects,
            &mut layouts,
            &mut embedder,
        );
        assert_eq!(
            result,
            Err(PdfExportError::Unsupported("font-embedding-prohibited")),
            "a fsType-restricted face aborts the export honestly"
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

    // ── Effect isolation (Task 5.5) ──────────────────────────────────────────────

    fn drop_shadow() -> Effect {
        Effect {
            kind: EffectKind::DropShadow,
            visible: true,
            blend_mode: BlendMode::Normal,
            rgba: 0x0000_00aa,
            offset: (0.0, 0.0),
            radius: 20.0,
            spread: 5.0,
        }
    }

    fn effect_of(kind: EffectKind, radius: f32) -> Effect {
        Effect {
            kind,
            visible: true,
            blend_mode: BlendMode::Normal,
            rgba: 0x0000_00aa,
            offset: (0.0, 0.0),
            radius,
            spread: 0.0,
        }
    }

    /// A linear-gradient fill — its PRESENCE as a vector emit is detectable via a PDF
    /// `Shading` object, so an ABSENT `Shading` is a clean witness that the node's
    /// subtree was raster-isolated (not also vector-emitted → no double-paint).
    fn gradient_fill() -> Fill {
        Fill {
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
        }
    }

    /// A pre-baked island map for `id` — a tiny opaque-red 4×4 raster over a chosen
    /// local rect. Enough to prove the emitter embeds it as an image XObject.
    fn island_map(id: u32, local_rect: (f32, f32, f32, f32)) -> HashMap<u32, RasterIsland> {
        let mut map = HashMap::new();
        map.insert(
            id,
            RasterIsland {
                rgba: [255u8, 0, 0, 255].repeat(16),
                px_w: 4,
                px_h: 4,
                local_rect,
            },
        );
        map
    }

    fn effect_rect(effect: Effect) -> ShapesPool {
        let mut pool = ShapesPool::new();
        let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 40.0, 40.0);
        rect.fills = vec![gradient_fill()];
        rect.effects = vec![effect];
        pool.upsert(rect);
        pool
    }

    /// A drop-shadow node is raster-isolated: the PDF carries an image XObject for the
    /// island, `effect-rasterized` (status Rasterized) is recorded, and the node's
    /// gradient fill is NOT also vector-emitted (no `Shading` → no double-paint).
    #[test]
    fn drop_shadow_node_raster_isolates_and_records_effect_rasterized() {
        let pool = effect_rect(drop_shadow());
        let map = island_map(1, (-40.0, -40.0, 120.0, 120.0));

        let (bytes, report) = emit_fx(&pool, 1, &map).expect("emit");
        assert!(is_pdf(&bytes));
        assert!(report.has(DegradationCode::EffectRasterized), "the shadow node is recorded");
        let d = report
            .degradations
            .iter()
            .find(|d| d.code == DegradationCode::EffectRasterized)
            .expect("degradation present");
        assert_eq!(d.code.code(), "effect-rasterized");
        assert_eq!(d.node, 1);
        assert_eq!(d.code.status(), DegradationStatus::Rasterized);
        assert!(contains(&bytes, b"Image"), "the island embeds as a raster image XObject");
        assert!(
            !contains(&bytes, b"Shading"),
            "the isolated subtree must NOT also vector-emit its gradient fill (no double-paint)"
        );
    }

    #[test]
    fn inner_shadow_node_raster_isolates_and_records() {
        let pool = effect_rect(effect_of(EffectKind::InnerShadow, 12.0));
        let map = island_map(1, (-18.0, -18.0, 76.0, 76.0));
        let (bytes, report) = emit_fx(&pool, 1, &map).expect("emit");
        assert!(is_pdf(&bytes));
        assert!(report.has(DegradationCode::EffectRasterized));
        assert!(contains(&bytes, b"Image"), "inner-shadow island embeds as an image");
        assert!(!contains(&bytes, b"Shading"), "no double-paint of the gradient fill");
    }

    #[test]
    fn layer_blur_node_raster_isolates_and_records() {
        let pool = effect_rect(effect_of(EffectKind::Blur, 16.0));
        let map = island_map(1, (-24.0, -24.0, 88.0, 88.0));
        let (bytes, report) = emit_fx(&pool, 1, &map).expect("emit");
        assert!(is_pdf(&bytes));
        assert!(report.has(DegradationCode::EffectRasterized));
        assert!(contains(&bytes, b"Image"), "layer-blur island embeds as an image");
        assert!(!contains(&bytes, b"Shading"), "no double-paint of the gradient fill");
    }

    /// A `backgroundBlur` node is honestly OMITTED (`backdrop-unsupported`, status
    /// Omitted): its frost body is not vector-emitted (no `Shading`), no island is
    /// rasterized (no `Image`), and it is never silently dropped.
    #[test]
    fn background_blur_node_reports_backdrop_unsupported_omitted() {
        let pool = effect_rect(effect_of(EffectKind::BackgroundBlur, 10.0));
        // No island needed — a backdrop is omitted, not rasterized.
        let (bytes, report) = emit_fx(&pool, 1, &NoEffects).expect("emit");
        assert!(is_pdf(&bytes));
        assert!(report.has(DegradationCode::BackdropUnsupported), "backdrop is recorded");
        let d = report
            .degradations
            .iter()
            .find(|d| d.code == DegradationCode::BackdropUnsupported)
            .expect("degradation present");
        assert_eq!(d.code.code(), "backdrop-unsupported");
        assert_eq!(d.code.status(), DegradationStatus::Omitted);
        assert!(!report.has(DegradationCode::EffectRasterized), "a backdrop is not rasterized");
        assert!(
            !contains(&bytes, b"Shading"),
            "the frost body is omitted, not vector-emitted"
        );
    }

    /// Regression guard: a node with NO effects is unchanged — its gradient fill
    /// vector-emits (a `Shading` is present) and neither effect degradation appears.
    #[test]
    fn plain_node_without_effects_is_unchanged_vector_output() {
        let mut pool = ShapesPool::new();
        let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 40.0, 40.0);
        rect.fills = vec![gradient_fill()];
        pool.upsert(rect);

        let (bytes, report) = emit_fx(&pool, 1, &NoEffects).expect("emit");
        assert!(is_pdf(&bytes));
        assert!(contains(&bytes, b"Shading"), "a plain gradient still vector-emits");
        assert!(!report.has(DegradationCode::EffectRasterized));
        assert!(!report.has(DegradationCode::BackdropUnsupported));
    }

    /// `effect_disposition` classifies each effect kind deterministically.
    #[test]
    fn effect_disposition_classifies_each_kind() {
        let raster = effect_rect(drop_shadow());
        assert_eq!(
            effect_disposition(raster.get(1).unwrap()),
            EffectDisposition::Rasterize
        );
        let backdrop = effect_rect(effect_of(EffectKind::BackgroundBlur, 10.0));
        assert_eq!(
            effect_disposition(backdrop.get(1).unwrap()),
            EffectDisposition::BackdropOmitted
        );
        let mut plain = ShapesPool::new();
        plain.upsert(base_shape(1, Kind::Rect, 0.0, 0.0, 40.0, 40.0));
        assert_eq!(
            effect_disposition(plain.get(1).unwrap()),
            EffectDisposition::Plain
        );
    }

    /// The isolation region is MINIMAL: exactly the node box ⊕ its per-side effect
    /// outset — NOT the whole page. Keyed off `painted_outset_per_side` (the same
    /// reach the raster export uses) by NAME, so a reach retune never edits this.
    #[test]
    fn effect_island_geometry_is_the_node_box_plus_outset_not_the_page() {
        let pool = effect_rect(drop_shadow());
        let shape = pool.get(1).unwrap();
        let [l, t, r, b] = painted_outset_per_side(shape);
        let (w, h) = (shape.w, shape.h);
        let scale = 2.0;
        let geo = effect_island_geometry(w, h, [l, t, r, b], &Matrix::default(), scale)
            .expect("geometry");

        let (lx, ly, lw, lh) = geo.local_rect;
        assert_eq!((lx, ly), (-l, -t), "island origin = −left/−top reach");
        assert!((lw - (w + l + r)).abs() < 1e-3, "island width = box + left + right reach");
        assert!((lh - (h + t + b)).abs() < 1e-3, "island height = box + top + bottom reach");
        // Minimal: bounded to box+outset — orders of magnitude below a whole document
        // page, never `page`-sized.
        assert!(
            lw < w + l + r + 1.0 && lh < h + t + b + 1.0,
            "no over-inflation past box+outset"
        );
        // Device size = ceil(local × scale), capped — the single isolation-size source.
        assert_eq!(geo.dev_w, (lw * scale).ceil() as i32);
        assert_eq!(geo.dev_h, (lh * scale).ceil() as i32);

        // Over-cap islands are rejected (never a truncated/wrong-scale embed).
        assert!(
            effect_island_geometry(w, h, [l, t, r, b], &Matrix::default(), 10_000.0).is_none(),
            "an over-cap island is rejected"
        );
    }
}
