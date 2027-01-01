//! Direct vector-PDF emitter (Phase-5 Task 5.3). Walks the render-core scene
//! mirror (the SAME `ShapesPool` + `Modifiers` + geometry helpers the raster
//! export (`render::engine::export`) walks) and emits a resolution-independent
//! PDF via krilla. There is NO display-list wire: the mirror IS the source of
//! truth for both the raster bake and this vector emit.
//!
//! What it emits: per-node world transform, geometry silhouettes (rect / ellipse
//! / polyline / bezier, reusing `render::geometry::silhouette`: no re-derived
//! bezier math), solid + linear + radial fills, strokes (centered, dash where
//! krilla supports), `clip_content` clips, raster images, and TEXT as
//! SUBSET-EMBEDDED font glyphs. Angular / diamond gradients FLATTEN to a
//! representative solid and are recorded in the `ExportReport`, never silently
//! dropped.
//!
//! Text (Task 5.4): each laid-out run's positioned glyphs (from Skia's
//! `Paragraph::visit`: glyph ids + per-glyph positions + the exact face that
//! shaped the run) are drawn via krilla `draw_glyphs(.., outlined: false)`, so the
//! run's font program is SUBSET-EMBEDDED (smaller than Task 5.3's filled outlines,
//! and selectable/searchable via a ToUnicode map built from the run's text). The
//! face's own sfnt bytes are reassembled from its Skia tables and instanced at the
//! run's variation position (`export::pdf::font_embed`), so a bold Inter run embeds
//! bold outlines off the single bundled variable file. A text node with no laid-out
//! layout records a `text-outlines-deferred` degradation (never a silent drop); a
//! `.notdef` glyph with no mapping records `unconverted-glyphs`. A face whose
//! bytes can't be reassembled is a HARD `PdfExportError`, never a silent outline
//! substitution while claiming an embedded font. Per-run color is the covering
//! span's color (runs split at style boundaries, so a run has one color).
//!
//! Coordinate model: the caller passes the WORLD→PAGE base matrix (`T(-origin) ·
//! parent_world`, computed by `render::engine::export`'s `export_bounds` /
//! `parent_world_matrix`: the exact helpers the raster export uses). The walk
//! then concatenates each node's LOCAL matrix (`render::transform::local_matrix`)
//! exactly as the raster `paint_subtree` recursion does, so a node lands at the
//! same place the canvas paints it. PDF is y-down here: krilla applies the PDF
//! y-flip internally, so the emitter uses the same top-left origin as Skia.

use krilla::geom::Size;
use krilla::page::PageSettings;
use krilla::{Document, SerializeSettings};

use skia_safe::Matrix;

use std::collections::{HashMap, HashSet};

use crate::export::framing::ExportFraming;
use crate::export::pdf::font_embed::PdfFontEmbedder;
use crate::render::text::CachedText;
use crate::scene::modifiers::Modifiers;
use crate::scene::resource_accounting::shape_payload_bytes;
use crate::scene::shapes_pool::{
    SceneWalk, SceneWalkError, SceneWalkEvent, SceneWalkOptions, ShapeSource, ShapesPool,
};

use super::convert::matrix_to_krilla;
use super::effects::PdfEffectRasterizer;
use super::image::{PdfImageResolver, MAX_PDF_IMAGE_WORKING_BYTES};
use super::report::{ExportReport, PdfExportError, PdfExportFailure};
use super::walk::{emit_nodes, MAX_SCENE_WALK_VISITS};
use super::{EmitCtx, IdentityPdfNodeIds, PdfNodeIds, PdfTextLayouts};

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_export_pdf_font_bytes(tables: *const u64, tables_len: usize, copies: u64) -> u64;
}

#[cfg(feature = "blood")]
fn font_table_bytes(table_sizes: &[usize], copies: u64) -> Option<usize> {
    let sizes: Vec<_> = table_sizes.iter().map(|&size| size as u64).collect();
    let bytes = crate::blood::checked(|| unsafe {
        crystal_export_pdf_font_bytes(sizes.as_ptr(), sizes.len(), copies)
    });
    (bytes != 0).then_some(bytes as usize)
}

const PDF_DOCUMENT_FIXED_BOUND: usize = 256 * 1024;
const PDF_NODE_FIXED_BOUND: usize = 64 * 1024;
const PDF_NODE_PAYLOAD_BOUND: usize = 64;
const PDF_TEXT_RUN_FIXED_BOUND: usize = 8 * 1024;
const PDF_GLYPH_PIPELINE_BOUND: usize = 1024;
const FONT_PIPELINE_COPY_BOUND: usize = 12;

#[allow(clippy::too_many_arguments)]
fn emit_roots_pdf(
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    roots: &[u32],
    page_w: f32,
    page_h: f32,
    base: &Matrix,
    images: &dyn PdfImageResolver,
    effects: &dyn PdfEffectRasterizer,
    text_layouts: &mut dyn PdfTextLayouts,
    node_ids: &dyn PdfNodeIds,
    vectorized_instances: bool,
    embedder: &mut dyn PdfFontEmbedder,
    framing: ExportFraming,
    max_visits: usize,
    max_memory_bytes: usize,
) -> Result<(Vec<u8>, ExportReport), PdfExportFailure> {
    let size = Size::from_wh(page_w, page_h).ok_or(PdfExportError::EmptyBounds)?;
    let estimated = estimate_vector_pdf_working_bytes(pool, roots, text_layouts, framing)?;
    #[cfg(feature = "blood")]
    let output_budget = {
        let mut budget = max_memory_bytes as u64;
        if !crate::export::blood::reserve_bytes(&mut budget, estimated as u64) {
            return Err(PdfExportError::ResourceBytes.into());
        }
        budget as usize
    };
    #[cfg(not(feature = "blood"))]
    let output_budget = max_memory_bytes
        .checked_sub(estimated)
        .ok_or(PdfExportError::ResourceBytes)?;

    let mut report = ExportReport::default();
    let mut document = Document::new_with(serialize_settings(output_budget));
    let (walk_result, hard_error) = {
        let mut page = document.start_page_with(PageSettings::new(size));
        let mut surface = page.surface();
        surface.push_transform(&matrix_to_krilla(base));
        let mut ctx = EmitCtx {
            pool,
            modifiers,
            images,
            effects,
            text_layouts,
            node_ids,
            vectorized_instances,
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
    if let Err(error) = walk_result {
        return Err(PdfExportFailure::new(error, report));
    }
    if let Some(err) = hard_error {
        return Err(PdfExportFailure::new(err, report));
    }
    let bytes = match document.finish() {
        Ok(bytes) => bytes,
        Err(error) => {
            let error = match error {
                krilla::error::KrillaError::OutputTooLarge => PdfExportError::ResourceBytes,
                _ => PdfExportError::Serialization,
            };
            return Err(PdfExportFailure::new(error, report));
        }
    };
    let bytes = ensure_serialized_output_fits_budget(bytes, output_budget)
        .map_err(|error| PdfExportFailure::new(error, report.clone()))?;
    Ok((bytes, report))
}

fn estimate_vector_pdf_working_bytes(
    pool: &dyn ShapeSource,
    roots: &[u32],
    text_layouts: &mut dyn PdfTextLayouts,
    framing: ExportFraming,
) -> Result<usize, PdfExportError> {
    // This deliberately bounds the serializer from its retained input rather
    // than guessing an average PDF size. One shape payload byte can participate
    // in at most a fixed set of PDF operands/dictionaries; 64 bytes covers the
    // longest decimal token plus separators/object bookkeeping. The fixed node
    // allowance covers krilla's page/resource/xref objects. Text and fonts are
    // charged from the actual positioned glyph runs and actual sfnt table sizes
    // below, so aliases and fallback faces cannot evade the preflight.
    let mut bytes = PDF_DOCUMENT_FIXED_BOUND;
    let mut walk = SceneWalk::new(
        pool,
        roots,
        SceneWalkOptions {
            follow_instance_variants: false,
            visible_only: true,
        },
    );
    while let Some(event) = walk.next_event().map_err(|error| match error {
        SceneWalkError::Limit => PdfExportError::SceneWalkLimit,
        SceneWalkError::Cycle => PdfExportError::SceneCycle,
    })? {
        let SceneWalkEvent::Enter(id) = event else {
            continue;
        };
        let Some(shape) = pool.get(id) else {
            continue;
        };
        if super::walk::transform_only_container(shape, framing) {
            // Only the walk frame, affine and visited IDs stay live. This
            // conservative allowance includes spare vector/hash capacity.
            #[cfg(feature = "blood")]
            {
                bytes = crate::export::blood::pdf_vector_charge(bytes, 0, 1024, 0)
                    .ok_or(PdfExportError::ResourceBytes)?;
            }
            #[cfg(not(feature = "blood"))]
            {
                bytes = bytes
                    .checked_add(1024)
                    .ok_or(PdfExportError::ResourceBytes)?;
            }
            continue;
        }
        #[cfg(feature = "blood")]
        {
            let payload = shape_payload_bytes(shape).ok_or(PdfExportError::ResourceBytes)?;
            bytes = crate::export::blood::pdf_vector_charge(
                bytes,
                payload,
                PDF_NODE_FIXED_BOUND,
                PDF_NODE_PAYLOAD_BOUND,
            )
            .ok_or(PdfExportError::ResourceBytes)?;
        }
        #[cfg(not(feature = "blood"))]
        {
            bytes = bytes
                .checked_add(PDF_NODE_FIXED_BOUND)
                .and_then(|total| {
                    total.checked_add(
                        shape_payload_bytes(shape)?.checked_mul(PDF_NODE_PAYLOAD_BOUND)?,
                    )
                })
                .ok_or(PdfExportError::ResourceBytes)?;
        }
    }
    bytes = bytes
        .checked_add(estimate_text_and_font_working_bytes(text_layouts)?)
        .ok_or(PdfExportError::ResourceBytes)?;
    Ok(bytes)
}

fn estimate_text_and_font_working_bytes(
    text_layouts: &mut dyn PdfTextLayouts,
) -> Result<usize, PdfExportError> {
    let mut bytes = 0usize;
    let mut typefaces = HashSet::new();
    let mut failed = false;
    text_layouts.visit_unique(&mut |cached| {
        for paragraph in &mut cached.paragraphs {
            paragraph.visit(|_line, info| {
                let Some(info) = info else {
                    return;
                };
                let count = info.count();
                #[cfg(feature = "blood")]
                {
                    bytes = crate::export::blood::pdf_vector_charge(
                        bytes,
                        count,
                        PDF_TEXT_RUN_FIXED_BOUND,
                        PDF_GLYPH_PIPELINE_BOUND,
                    )
                    .unwrap_or(usize::MAX);
                }
                #[cfg(not(feature = "blood"))]
                {
                    bytes = bytes
                        .checked_add(PDF_TEXT_RUN_FIXED_BOUND)
                        .and_then(|total| {
                            total.checked_add(count.checked_mul(PDF_GLYPH_PIPELINE_BOUND)?)
                        })
                        .unwrap_or(usize::MAX);
                }
                let typeface = info.font().typeface();
                if typefaces.insert(typeface.unique_id()) {
                    let table_sizes: Vec<_> = typeface
                        .read_table_tags()
                        .unwrap_or_default()
                        .iter()
                        .filter_map(|&tag| typeface.get_table_size(tag))
                        .collect();
                    bytes = bytes
                        .saturating_add(sfnt_pdf_working_bytes(&table_sizes).unwrap_or(usize::MAX));
                }
            });
            if bytes == usize::MAX {
                failed = true;
                return;
            }
        }
    });
    if failed {
        return Err(PdfExportError::ResourceBytes);
    }
    Ok(bytes)
}

#[cfg(all(feature = "blood", test))]
fn sfnt_serialized_size(table_sizes: &[usize]) -> Option<usize> {
    font_table_bytes(table_sizes, 1)
}

#[cfg(not(feature = "blood"))]
fn sfnt_serialized_size(table_sizes: &[usize]) -> Option<usize> {
    let directory = 12usize.checked_add(table_sizes.len().checked_mul(16)?)?;
    table_sizes.iter().try_fold(directory, |total, size| {
        let aligned = size.checked_add(3)? & !3;
        total.checked_add(aligned)
    })
}

#[cfg(feature = "blood")]
fn sfnt_pdf_working_bytes(table_sizes: &[usize]) -> Option<usize> {
    font_table_bytes(table_sizes, FONT_PIPELINE_COPY_BOUND as u64)
}

#[cfg(not(feature = "blood"))]
fn sfnt_pdf_working_bytes(table_sizes: &[usize]) -> Option<usize> {
    sfnt_serialized_size(table_sizes)?.checked_mul(FONT_PIPELINE_COPY_BOUND)
}

fn ensure_serialized_output_fits_budget(
    bytes: Vec<u8>,
    remaining_budget: usize,
) -> Result<Vec<u8>, PdfExportError> {
    if bytes.len() > remaining_budget {
        return Err(PdfExportError::ResourceBytes);
    }
    Ok(bytes)
}

/// The serialize settings the emitter always uses. Deterministic (no XMP
/// instance-id / timestamps), untagged, and, for v1, with UNCOMPRESSED content
/// streams so the output is directly inspectable (the operators survive as plain
/// text). Content-stream compression is a pure size optimization tracked for a
/// later task; it does not affect correctness or determinism.
fn serialize_settings(max_output_bytes: usize) -> SerializeSettings {
    SerializeSettings {
        max_output_bytes: Some(max_output_bytes),
        compress_content_streams: false,
        xmp_metadata: false,
        enable_tagging: false,
        ..SerializeSettings::default()
    }
}

/// Walk shape `root_id`'s subtree in the `pool` and emit a one-page vector PDF.
///
/// `page_w` / `page_h` are the page (media-box) size in world units, and `base`
/// is the WORLD→PAGE matrix (`T(-origin) · parent_world`): both computed by the
/// caller via the raster export's `export_bounds` / `parent_world_matrix`, so the
/// vector page frames the exact same region the raster bake would. `images`
/// resolves image-node asset bytes; `text_layouts` supplies the subtree's laid-out
/// text (keyed by node id) whose positioned glyphs are subset-embedded: the caller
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

/// Emits an ordinary node subtree from any retained scene view. Keeping this
/// seam generic lets queued exports finish from their accepted revision rather
/// than consulting the mutable live pool at the final serialization boundary.
#[allow(clippy::too_many_arguments)]
pub(crate) fn emit_subtree_pdf_with_resource_limits(
    pool: &dyn ShapeSource,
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
) -> Result<(Vec<u8>, ExportReport), PdfExportFailure> {
    let root = pool.get(root_id).ok_or(PdfExportError::UnknownNode)?;
    if !root.visible {
        return Err(PdfExportError::HiddenRoot.into());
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
        &IdentityPdfNodeIds,
        false,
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
    emit_subtree_pdf_with_resource_limits(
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
    .map_err(|failure| failure.error)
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
    .map_err(|failure| failure.error)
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
) -> Result<(Vec<u8>, ExportReport), PdfExportFailure> {
    let slice = pool.get(slice_id).ok_or(PdfExportError::UnknownNode)?;
    if ExportFraming::for_kind(&slice.kind) != ExportFraming::DocumentRegion {
        return Err(PdfExportError::Unsupported("region-root-is-not-slice").into());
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
        &IdentityPdfNodeIds,
        false,
        embedder,
        ExportFraming::DocumentRegion,
        max_visits,
        max_memory_bytes,
    )
}

/// Emit an already occurrence-resolved document scene through an exact page
/// region. The render engine uses this after it has materialized instance
/// variants and baked only the effect subtrees that cannot remain vector.
#[allow(clippy::too_many_arguments)]
pub(crate) fn emit_projected_region_pdf_with_resource_limits(
    pool: &dyn ShapeSource,
    roots: &[u32],
    page_w: f32,
    page_h: f32,
    world_to_page: &Matrix,
    images: &dyn PdfImageResolver,
    effects: &dyn PdfEffectRasterizer,
    text_layouts: &mut dyn PdfTextLayouts,
    node_ids: &dyn PdfNodeIds,
    embedder: &mut dyn PdfFontEmbedder,
    max_visits: usize,
    max_memory_bytes: usize,
) -> Result<(Vec<u8>, ExportReport), PdfExportFailure> {
    emit_roots_pdf(
        pool,
        &Modifiers::new(),
        roots,
        page_w,
        page_h,
        world_to_page,
        images,
        effects,
        text_layouts,
        node_ids,
        true,
        embedder,
        ExportFraming::DocumentRegion,
        max_visits,
        max_memory_bytes,
    )
}

#[cfg(test)]
mod memory_tests {
    use super::*;
    use crate::export::pdf::{NoEffects, NoImages, SkiaTypefaceEmbedder};
    use crate::scene::shape::{Kind, Shape};
    use crate::scene::shapes_pool::ROOT_PARENT;

    #[test]
    fn vector_work_and_final_output_share_one_additive_budget() {
        let mut pool = ShapesPool::new();
        pool.upsert(Shape {
            id: 1,
            parent: ROOT_PARENT,
            kind: Kind::Rect,
            visible: true,
            w: 32.0,
            h: 32.0,
            ..Shape::default()
        });
        let mut layouts = HashMap::new();
        let estimated = estimate_vector_pdf_working_bytes(
            &pool,
            &[1],
            &mut layouts,
            ExportFraming::NodeSubtree,
        )
        .expect("bounded scene");
        let (baseline, _) = emit_subtree_pdf_with_resource_limits(
            &pool,
            &Modifiers::new(),
            1,
            32.0,
            32.0,
            &Matrix::default(),
            &NoImages,
            &NoEffects,
            &mut layouts,
            &mut SkiaTypefaceEmbedder::new(),
            MAX_SCENE_WALK_VISITS,
            usize::try_from(MAX_PDF_IMAGE_WORKING_BYTES).unwrap(),
        )
        .expect("baseline export");
        let individually_sufficient_but_not_additive = estimated
            .checked_add(baseline.len())
            .and_then(|bytes| bytes.checked_sub(1))
            .expect("test budget");

        assert_eq!(
            emit_subtree_pdf_with_resource_limits(
                &pool,
                &Modifiers::new(),
                1,
                32.0,
                32.0,
                &Matrix::default(),
                &NoImages,
                &NoEffects,
                &mut layouts,
                &mut SkiaTypefaceEmbedder::new(),
                MAX_SCENE_WALK_VISITS,
                individually_sufficient_but_not_additive,
            ),
            Err(PdfExportFailure::from(PdfExportError::ResourceBytes)),
        );
    }

    #[test]
    fn final_pdf_copy_is_rejected_when_it_exceeds_the_remaining_export_budget() {
        assert_eq!(
            ensure_serialized_output_fits_budget(vec![0; 65], 64),
            Err(PdfExportError::ResourceBytes)
        );
        assert_eq!(
            ensure_serialized_output_fits_budget(vec![0; 64], 64),
            Ok(vec![0; 64])
        );
    }

    #[test]
    fn krilla_receives_the_remaining_export_byte_ceiling() {
        assert_eq!(serialize_settings(1234).max_output_bytes, Some(1234));
    }

    #[test]
    fn sfnt_bound_counts_directory_alignment_and_all_transient_copies() {
        let table_sizes = [1usize, 4, 7];
        let serialized = sfnt_serialized_size(&table_sizes).expect("bounded sfnt size");
        assert_eq!(serialized, 12 + 16 * 3 + 4 + 4 + 8);
        assert_eq!(
            sfnt_pdf_working_bytes(&table_sizes),
            Some(serialized * FONT_PIPELINE_COPY_BOUND)
        );
    }
}
