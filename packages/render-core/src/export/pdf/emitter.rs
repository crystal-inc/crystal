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

use krilla::geom::Size;
use krilla::page::PageSettings;
use krilla::{Document, SerializeSettings};

use skia_safe::Matrix;

use std::collections::HashMap;

use crate::export::framing::ExportFraming;
use crate::export::pdf::font_embed::PdfFontEmbedder;
use crate::render::text::CachedText;
use crate::scene::modifiers::Modifiers;
use crate::scene::shapes_pool::ShapesPool;
use crate::scene::shapes_pool::{SceneWalk, SceneWalkError, SceneWalkEvent, SceneWalkOptions};

use super::convert::matrix_to_krilla;
use super::effects::shape_payload_bytes;
use super::effects::PdfEffectRasterizer;
use super::image::{PdfImageResolver, MAX_PDF_IMAGE_WORKING_BYTES};
use super::report::{ExportReport, PdfExportError};
use super::walk::{emit_nodes, MAX_SCENE_WALK_VISITS};
use super::EmitCtx;

#[allow(clippy::too_many_arguments)]
fn emit_roots_pdf(
    pool: &ShapesPool,
    modifiers: &Modifiers,
    roots: &[u32],
    page_w: f32,
    page_h: f32,
    base: &Matrix,
    images: &dyn PdfImageResolver,
    effects: &dyn PdfEffectRasterizer,
    text_layouts: &mut HashMap<u32, CachedText>,
    embedder: &mut dyn PdfFontEmbedder,
    framing: ExportFraming,
    max_visits: usize,
    max_memory_bytes: usize,
) -> Result<(Vec<u8>, ExportReport), PdfExportError> {
    let size = Size::from_wh(page_w, page_h).ok_or(PdfExportError::EmptyBounds)?;
    let estimated = estimate_vector_pdf_working_bytes(pool, roots)?;
    if estimated > max_memory_bytes {
        return Err(PdfExportError::SceneWalkLimit);
    }

    let mut report = ExportReport::default();
    let mut document = Document::new_with(serialize_settings());
    let (walk_result, hard_error) = {
        let mut page = document.start_page_with(PageSettings::new(size));
        let mut surface = page.surface();
        surface.push_transform(&matrix_to_krilla(base));
        let mut ctx = EmitCtx {
            pool,
            modifiers,
            images,
            image_cache: HashMap::new(),
            effects,
            text_layouts,
            embedder,
            report: &mut report,
            framing,
            hard_error: None,
        };
        let walk_result = emit_nodes(&mut surface, &mut ctx, roots, max_visits);
        let hard_error = ctx.hard_error;
        surface.pop();
        surface.finish();
        page.finish();
        (walk_result, hard_error)
    };
    walk_result?;
    if let Some(err) = hard_error {
        return Err(err);
    }
    let bytes = document
        .finish()
        .map_err(|_| PdfExportError::Serialization)?;
    Ok((bytes, report))
}

fn estimate_vector_pdf_working_bytes(
    pool: &ShapesPool,
    roots: &[u32],
) -> Result<usize, PdfExportError> {
    const PER_NODE_OVERHEAD: usize = 4 * 1024;
    const SERIALIZED_PAYLOAD_MULTIPLIER: usize = 8;
    const FONT_PROGRAM_ALLOWANCE: usize = 16 * 1024 * 1024;

    let mut bytes = 0usize;
    let mut font_aliases = std::collections::HashSet::new();
    let mut walk = SceneWalk::new(
        pool,
        roots,
        SceneWalkOptions {
            follow_instance_variants: false,
            visible_only: true,
        },
    );
    while let Some(event) = walk.next_event().map_err(|error| match error {
        SceneWalkError::Limit | SceneWalkError::DepthLimit => PdfExportError::SceneWalkLimit,
        SceneWalkError::Cycle => PdfExportError::SceneCycle,
    })? {
        let SceneWalkEvent::Enter(id) = event else {
            continue;
        };
        let Some(shape) = pool.get(id) else {
            continue;
        };
        bytes = bytes
            .checked_add(PER_NODE_OVERHEAD)
            .and_then(|total| {
                total.checked_add(
                    shape_payload_bytes(shape)?.checked_mul(SERIALIZED_PAYLOAD_MULTIPLIER)?,
                )
            })
            .ok_or(PdfExportError::SceneWalkLimit)?;
        if let Some(text) = shape.text.as_ref() {
            for alias in text
                .paragraphs
                .iter()
                .flat_map(|paragraph| paragraph.spans.iter().map(|span| span.font_alias.as_str()))
            {
                if font_aliases.insert(alias) {
                    bytes = bytes
                        .checked_add(FONT_PROGRAM_ALLOWANCE)
                        .ok_or(PdfExportError::SceneWalkLimit)?;
                }
            }
        }
    }
    Ok(bytes)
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
/// bounds, a malformed or over-budget scene walk, a face that can't be embedded,
/// serialization). Deterministic: the same scene emits byte-identical output.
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
    emit_pdf_with_walk_limit(
        pool,
        modifiers,
        root_id,
        page_w,
        page_h,
        base,
        images,
        effects,
        text_layouts,
        embedder,
        MAX_SCENE_WALK_VISITS,
    )
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn emit_pdf_with_resource_limits(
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
    max_visits: usize,
    max_memory_bytes: usize,
) -> Result<(Vec<u8>, ExportReport), PdfExportError> {
    let root = pool.get(root_id).ok_or(PdfExportError::UnknownNode)?;
    if !root.visible {
        return Err(PdfExportError::HiddenRoot);
    }
    emit_roots_pdf(
        pool,
        modifiers,
        &[root_id],
        page_w,
        page_h,
        base,
        images,
        effects,
        text_layouts,
        embedder,
        ExportFraming::NodeSubtree,
        max_visits,
        max_memory_bytes,
    )
}

/// Internal form used by sensitivity tests to exercise the production emitter
/// with a small deterministic walk budget rather than constructing a 100k-node
/// fixture. The public API always supplies [`MAX_SCENE_WALK_VISITS`].
#[allow(clippy::too_many_arguments)]
pub(super) fn emit_pdf_with_walk_limit(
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
    max_visits: usize,
) -> Result<(Vec<u8>, ExportReport), PdfExportError> {
    emit_pdf_with_resource_limits(
        pool,
        modifiers,
        root_id,
        page_w,
        page_h,
        base,
        images,
        effects,
        text_layouts,
        embedder,
        max_visits,
        usize::try_from(MAX_PDF_IMAGE_WORKING_BYTES).unwrap_or(usize::MAX),
    )
}

/// Emit the complete ordered document scene through a Slice's local region.
/// The caller supplies the committed WORLD→SLICE-local matrix. The page's media
/// box is the final crop, so artwork and effect islands are clipped after scene
/// composition. Slice nodes are paintless in [`emit_nodes`], including the target
/// and overlapping Slice guides.
#[allow(clippy::too_many_arguments)]
pub fn emit_slice_region_pdf(
    pool: &ShapesPool,
    modifiers: &Modifiers,
    slice_id: u32,
    world_to_slice: &Matrix,
    images: &dyn PdfImageResolver,
    effects: &dyn PdfEffectRasterizer,
    text_layouts: &mut HashMap<u32, CachedText>,
    embedder: &mut dyn PdfFontEmbedder,
) -> Result<(Vec<u8>, ExportReport), PdfExportError> {
    emit_slice_region_pdf_with_walk_limit(
        pool,
        modifiers,
        slice_id,
        world_to_slice,
        images,
        effects,
        text_layouts,
        embedder,
        MAX_SCENE_WALK_VISITS,
    )
}

/// Internal budget-injectable form of [`emit_slice_region_pdf`], kept at the
/// emitter boundary so tests observe the same validation and all-or-nothing
/// serialization outcome as callers of the public API.
#[allow(clippy::too_many_arguments)]
pub(super) fn emit_slice_region_pdf_with_walk_limit(
    pool: &ShapesPool,
    modifiers: &Modifiers,
    slice_id: u32,
    world_to_slice: &Matrix,
    images: &dyn PdfImageResolver,
    effects: &dyn PdfEffectRasterizer,
    text_layouts: &mut HashMap<u32, CachedText>,
    embedder: &mut dyn PdfFontEmbedder,
    max_visits: usize,
) -> Result<(Vec<u8>, ExportReport), PdfExportError> {
    emit_slice_region_pdf_with_resource_limits(
        pool,
        modifiers,
        slice_id,
        world_to_slice,
        images,
        effects,
        text_layouts,
        embedder,
        max_visits,
        usize::try_from(MAX_PDF_IMAGE_WORKING_BYTES).unwrap_or(usize::MAX),
    )
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn emit_slice_region_pdf_with_resource_limits(
    pool: &ShapesPool,
    modifiers: &Modifiers,
    slice_id: u32,
    world_to_slice: &Matrix,
    images: &dyn PdfImageResolver,
    effects: &dyn PdfEffectRasterizer,
    text_layouts: &mut HashMap<u32, CachedText>,
    embedder: &mut dyn PdfFontEmbedder,
    max_visits: usize,
    max_memory_bytes: usize,
) -> Result<(Vec<u8>, ExportReport), PdfExportError> {
    let slice = pool.get(slice_id).ok_or(PdfExportError::UnknownNode)?;
    if ExportFraming::for_kind(&slice.kind) != ExportFraming::DocumentRegion {
        return Err(PdfExportError::Unsupported("region-root-is-not-slice"));
    }
    let effective = modifiers.effective_local(slice);
    emit_roots_pdf(
        pool,
        modifiers,
        pool.roots(),
        effective.w,
        effective.h,
        world_to_slice,
        images,
        effects,
        text_layouts,
        embedder,
        ExportFraming::DocumentRegion,
        max_visits,
        max_memory_bytes,
    )
}
