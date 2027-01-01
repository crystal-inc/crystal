//! The iterative scene-mirror walk: pushes each node's local transform (+
//! opacity), draws its body (`emit_body`), applies any descendant clip, walks
//! children in scene order, and unwinds LIFO, exactly as the raster
//! `paint_subtree` composes onto the canvas CTM. Non-vector effects
//! raster-isolate the smallest safe subtree (`emit_effect_island`); a backdrop
//! is omitted honestly. A cumulative visit budget and active-path cycle guard
//! reject malformed graphs without recursion or partial output.

use crate::export::framing::ExportFraming;
use skia_safe::Matrix;
use std::collections::HashSet;

use krilla::blend::BlendMode as KBlendMode;
use krilla::geom::{Size, Transform as KTransform};
use krilla::surface::Surface;

use crate::render::geometry::silhouette;
use crate::render::strokes::{set_stroke_geometry, stroke_outline, DashPattern};
use crate::render::transform::local_matrix;
use crate::scene::paint_data::{BlendMode, EndpointKind, ImageRef, Paint};
use crate::scene::shape::{Kind, Shape};

use super::convert::{matrix_to_krilla, norm, path_to_krilla};
use super::effects::{effect_disposition, EffectDisposition, EffectSubtreeLimitations};
use super::image::{draw_picture, image_from_rgba8, PdfImageResolution, PdfPicture};
use super::paint::{build_fill, build_stroke, image_placeholder, shape_fill_rule};
use super::report::{DegradationCode, PdfExportError};
use super::text::emit_text;
use super::EmitCtx;

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_export_pdf_transform_only(
        container: bool,
        passthrough: bool,
        normal: bool,
        document_crop: bool,
        opacity: f32,
        clip: bool,
        has_artwork: bool,
    ) -> bool;
    fn crystal_export_pdf_isolate(
        document_crop: bool,
        blend: bool,
        normal: bool,
        vectorized_instance: bool,
        children: bool,
    ) -> bool;
    fn crystal_export_pdf_scope_flags(
        document_crop: bool,
        opacity: f32,
        clip: bool,
        instance: bool,
        vectorized: bool,
    ) -> u8;
    fn crystal_export_pdf_page_visit(visits: &mut u64, max_visits: u64) -> bool;
}

pub(super) use crate::scene::shapes_pool::SCENE_WALK_VISIT_LIMIT as MAX_SCENE_WALK_VISITS;

#[derive(Clone, Copy, Default)]
struct OpenScopes {
    transform: bool,
    clip: bool,
    opacity: bool,
    isolated: bool,
    blend: bool,
}

struct WalkFrame {
    id: u32,
    next_child: usize,
    scopes: Option<OpenScopes>,
    deferred_transform: Matrix,
}

impl WalkFrame {
    fn new(id: u32, deferred_transform: Matrix) -> Self {
        Self {
            id,
            next_child: 0,
            scopes: None,
            deferred_transform,
        }
    }
}

/// These containers only position their children. They emit no PDF objects or
/// compositing operations; the effective transform belongs to the next draw.
#[cfg(feature = "blood")]
pub(super) fn transform_only_container(shape: &Shape, framing: ExportFraming) -> bool {
    crate::blood::checked(|| unsafe {
        crystal_export_pdf_transform_only(
            matches!(shape.kind, Kind::Frame | Kind::Group | Kind::Section),
            shape.blend_mode == BlendMode::PassThrough,
            shape.blend_mode == BlendMode::Normal,
            framing.preserves_scene_compositing(),
            shape.opacity,
            shape.clip_content,
            shape.image.is_some()
                || !shape.fills.is_empty()
                || !shape.strokes.is_empty()
                || !shape.effects.is_empty(),
        )
    })
}

#[cfg(not(feature = "blood"))]
pub(super) fn transform_only_container(shape: &Shape, framing: ExportFraming) -> bool {
    matches!(shape.kind, Kind::Frame | Kind::Group | Kind::Section)
        && (shape.blend_mode == BlendMode::PassThrough
            || (!framing.preserves_scene_compositing() && shape.blend_mode == BlendMode::Normal))
        && shape.opacity == 1.0
        && !shape.clip_content
        && shape.image.is_none()
        && shape.fills.is_empty()
        && shape.strokes.is_empty()
        && shape.effects.is_empty()
}

/// Emit ordered roots with an explicit iterator-frame DFS. Only one child is
/// scheduled at a time, bounding stack memory by active depth rather than total
/// fan-out. Hidden nodes (and their subtrees) are skipped, matching raster paint.
pub(super) fn emit_nodes(
    surface: &mut Surface<'_>,
    ctx: &mut EmitCtx<'_>,
    roots: &[u32],
    max_visits: usize,
) -> Result<(), PdfExportError> {
    #[cfg(feature = "blood")]
    let mut visits = 0u64;
    #[cfg(not(feature = "blood"))]
    let mut visits = 0usize;
    let mut active = HashSet::new();

    for &root in roots {
        let mut stack = vec![WalkFrame::new(root, Matrix::default())];
        while !stack.is_empty() {
            if ctx.hard_error.is_some() {
                unwind_frames(surface, &mut stack);
                return Ok(());
            }

            let frame_index = stack.len() - 1;
            if stack[frame_index].scopes.is_none() {
                #[cfg(feature = "blood")]
                let within_limit = crate::blood::checked(|| unsafe {
                    crystal_export_pdf_page_visit(&mut visits, max_visits as u64)
                });
                #[cfg(not(feature = "blood"))]
                let within_limit = {
                    visits = visits.saturating_add(1);
                    visits <= max_visits
                };
                if !within_limit {
                    unwind_frames(surface, &mut stack);
                    return Err(PdfExportError::SceneWalkLimit);
                }

                let id = stack[frame_index].id;
                if active.contains(&id) {
                    unwind_frames(surface, &mut stack);
                    return Err(PdfExportError::SceneCycle);
                }
                let shape = match ctx.pool.get(id) {
                    Some(s) if s.visible => s,
                    _ => {
                        stack.pop();
                        continue;
                    }
                };
                // A Slice is editor chrome, not artwork. Region export walks
                // every root, so target and overlapping Slice guides arrive here.
                if !ctx.framing.paints(&shape.kind) {
                    stack.pop();
                    continue;
                }
                active.insert(id);

                let eff = ctx.modifiers.effective_local(shape);
                let local = stack[frame_index].deferred_transform * local_matrix(&eff);
                if transform_only_container(shape, ctx.framing) {
                    stack[frame_index].deferred_transform = local;
                    stack[frame_index].scopes = Some(OpenScopes::default());
                    continue;
                }
                let shape = shape.clone();
                stack[frame_index].deferred_transform = Matrix::default();
                surface.push_transform(&matrix_to_krilla(&local));

                let blend_pushed = push_blend_scope(surface, ctx, shape.blend_mode, id);
                #[cfg(feature = "blood")]
                let isolated_pushed = crate::blood::checked(|| unsafe {
                    crystal_export_pdf_isolate(
                        ctx.framing.preserves_scene_compositing(),
                        blend_pushed,
                        shape.blend_mode == BlendMode::Normal,
                        ctx.vectorized_instances && matches!(shape.kind, Kind::Instance),
                        !ctx.pool.children_of(id).is_empty(),
                    )
                });
                #[cfg(not(feature = "blood"))]
                let isolated_pushed = ctx.framing.preserves_scene_compositing()
                    && (blend_pushed
                        || (shape.blend_mode == BlendMode::Normal
                            && !(ctx.vectorized_instances
                                && matches!(shape.kind, Kind::Instance))
                            && !ctx.pool.children_of(id).is_empty()));
                if isolated_pushed {
                    surface.push_isolated();
                }

                // A successfully baked effect island replaces the entire
                // subtree. Failure reports and falls through to vector content.
                match effect_disposition(&shape) {
                    EffectDisposition::Rasterize => {
                        if emit_effect_island(surface, ctx, id) {
                            pop_composition(surface, false, isolated_pushed, blend_pushed);
                            surface.pop();
                            active.remove(&id);
                            stack.pop();
                            continue;
                        }
                        ctx.note(DegradationCode::EffectRasterizationFailed, id);
                    }
                    EffectDisposition::VectorWithoutEffect => {
                        ctx.note(DegradationCode::BackdropUnsupported, id);
                    }
                    EffectDisposition::Plain => {}
                }

                // Ordinary instance bodies are precomposed raster islands. Their
                // effective opacity is already consumed by the raster walk, so an
                // outer opacity scope would apply it twice. A document-region
                // projection instead materializes the active variant as a child;
                // its physical instance scope therefore owns opacity here, once,
                // around that vector subtree.
                #[cfg(feature = "blood")]
                let (opacity_pushed, descendant_clip_only) = {
                    let flags = crate::blood::checked(|| unsafe {
                        crystal_export_pdf_scope_flags(
                            ctx.framing.preserves_scene_compositing(),
                            shape.opacity,
                            shape.clip_content,
                            matches!(shape.kind, Kind::Instance),
                            ctx.vectorized_instances,
                        )
                    });
                    (flags & 1 != 0, flags & 2 != 0)
                };
                #[cfg(not(feature = "blood"))]
                let opacity_pushed = shape.opacity < 1.0
                    && (ctx.vectorized_instances || !matches!(shape.kind, Kind::Instance));
                if opacity_pushed {
                    surface.push_opacity(norm(shape.opacity));
                }

                #[cfg(not(feature = "blood"))]
                let descendant_clip_only =
                    shape.clip_content && ctx.framing.preserves_scene_compositing();
                let clip = shape
                    .clip_content
                    .then(|| silhouette(&shape, &eff))
                    .flatten()
                    .as_ref()
                    .and_then(path_to_krilla);
                let mut clip_pushed = false;
                if !descendant_clip_only {
                    if let Some(clip) = clip.as_ref() {
                        surface.push_clip_path(clip, &shape_fill_rule(&shape));
                        clip_pushed = true;
                    }
                }

                emit_body(surface, ctx, &shape, &eff, id);

                // Document-region bodies paint before the descendant clip;
                // ordinary subtree clips remain body-inclusive.
                if descendant_clip_only {
                    if let Some(clip) = clip.as_ref() {
                        surface.push_clip_path(clip, &shape_fill_rule(&shape));
                        clip_pushed = true;
                    }
                }

                stack[frame_index].scopes = Some(OpenScopes {
                    transform: true,
                    clip: clip_pushed,
                    opacity: opacity_pushed,
                    isolated: isolated_pushed,
                    blend: blend_pushed,
                });
                continue;
            }

            let id = stack[frame_index].id;
            let children = ctx.pool.children_of(id);
            if stack[frame_index].next_child < children.len() {
                let child = children[stack[frame_index].next_child];
                stack[frame_index].next_child += 1;
                stack.push(WalkFrame::new(child, stack[frame_index].deferred_transform));
                continue;
            }

            let frame = stack.pop().expect("non-empty PDF walk stack");
            close_scopes(surface, frame.scopes.expect("entered PDF walk frame"));
            active.remove(&frame.id);
        }
    }
    Ok(())
}

fn unwind_frames(surface: &mut Surface<'_>, stack: &mut Vec<WalkFrame>) {
    while let Some(frame) = stack.pop() {
        if let Some(scopes) = frame.scopes {
            close_scopes(surface, scopes);
        }
    }
}

fn close_scopes(surface: &mut Surface<'_>, scopes: OpenScopes) {
    if scopes.clip {
        surface.pop();
    }
    pop_composition(surface, scopes.opacity, scopes.isolated, scopes.blend);
    if scopes.transform {
        surface.pop();
    }
}

fn pop_composition(
    surface: &mut Surface<'_>,
    opacity_pushed: bool,
    isolated_pushed: bool,
    blend_pushed: bool,
) {
    if opacity_pushed {
        surface.pop();
    }
    if isolated_pushed {
        surface.pop();
    }
    if blend_pushed {
        surface.pop();
    }
}

fn pdf_blend_mode(mode: BlendMode) -> Option<KBlendMode> {
    match mode {
        BlendMode::PassThrough | BlendMode::Normal => None,
        BlendMode::Multiply => Some(KBlendMode::Multiply),
        BlendMode::Screen => Some(KBlendMode::Screen),
        BlendMode::Overlay => Some(KBlendMode::Overlay),
        BlendMode::Darken => Some(KBlendMode::Darken),
        BlendMode::Lighten => Some(KBlendMode::Lighten),
        BlendMode::ColorDodge => Some(KBlendMode::ColorDodge),
        BlendMode::ColorBurn => Some(KBlendMode::ColorBurn),
        BlendMode::HardLight => Some(KBlendMode::HardLight),
        BlendMode::SoftLight => Some(KBlendMode::SoftLight),
        BlendMode::Difference => Some(KBlendMode::Difference),
        BlendMode::Exclusion => Some(KBlendMode::Exclusion),
        BlendMode::Hue => Some(KBlendMode::Hue),
        BlendMode::Saturation => Some(KBlendMode::Saturation),
        BlendMode::Color => Some(KBlendMode::Color),
        BlendMode::Luminosity => Some(KBlendMode::Luminosity),
        BlendMode::LinearDodge | BlendMode::LinearBurn => None,
    }
}

fn push_blend_scope(
    surface: &mut Surface<'_>,
    ctx: &mut EmitCtx<'_>,
    mode: BlendMode,
    id: u32,
) -> bool {
    if !ctx.framing.preserves_scene_compositing() {
        return false;
    }
    if let Some(blend) = pdf_blend_mode(mode) {
        surface.push_blend_mode(blend);
        return true;
    }
    if matches!(mode, BlendMode::LinearDodge | BlendMode::LinearBurn) {
        ctx.note(DegradationCode::BlendModeUnsupported, id);
    }
    false
}

/// Run one PDF drawing operation under its authored fill/stroke blend. The
/// two paint kinds share this scope so support/reporting cannot drift.
pub(super) fn with_paint_blend(
    surface: &mut Surface<'_>,
    ctx: &mut EmitCtx<'_>,
    mode: BlendMode,
    id: u32,
    draw: impl FnOnce(&mut Surface<'_>),
) {
    let blend_pushed = push_blend_scope(surface, ctx, mode, id);
    draw(surface);
    if blend_pushed {
        surface.pop();
    }
}

/// Draw a node's raster-isolated effect island under its already-pushed `local`
/// matrix, then record `effect-rasterized` only when pixels materialized. The island's `local_rect` places + sizes
/// the image in the node's own frame, so the surface CTM (which carries `local`, incl.
/// rotation, plus every ancestor's opacity/clip) lands it exactly where the canvas
/// paints. An absent/invalid island returns `false`; the caller vector-emits the
/// subtree without the unsupported effect and records the failed rasterization.
fn emit_effect_island(surface: &mut Surface<'_>, ctx: &mut EmitCtx<'_>, id: u32) -> bool {
    let Some(limitations) = draw_island(surface, ctx, id) else {
        return false;
    };
    report_island_limitations(ctx, &limitations);
    ctx.note(DegradationCode::EffectRasterized, id);
    true
}

/// Draw a node's raster island, if one was baked. Shared by every reason a node
/// can lose its vector form; the caller reports which one.
fn draw_island(
    surface: &mut Surface<'_>,
    ctx: &mut EmitCtx<'_>,
    id: u32,
) -> Option<EffectSubtreeLimitations> {
    if let Some(island) = ctx.effects.rasterize(id) {
        let (lx, ly, lw, lh) = island.local_rect;
        if island.px_w > 0 && island.px_h > 0 {
            if let (Some(size), Some(image)) = (
                Size::from_wh(lw, lh),
                image_from_rgba8(island.rgba, island.px_w, island.px_h),
            ) {
                let inner_blend = island
                    .inner_blend
                    .map(|(mode, node)| push_blend_scope(surface, ctx, mode, node))
                    .unwrap_or(false);
                surface.push_transform(&KTransform::from_translate(lx, ly));
                surface.draw_image(image, size);
                surface.pop();
                if inner_blend {
                    surface.pop();
                }
                return Some(island.limitations);
            }
        }
    }
    None
}

fn report_island_limitations(ctx: &mut EmitCtx<'_>, limitations: &EffectSubtreeLimitations) {
    for &node in &limitations.backdrop_unsupported_nodes {
        ctx.note(DegradationCode::BackdropUnsupported, node);
    }
}

/// The picture `image` shows, or a note on `id` of why there is none.
fn resolve_picture(ctx: &mut EmitCtx<'_>, image: &ImageRef, id: u32) -> Option<PdfPicture> {
    match ctx.images.resolve(image) {
        PdfImageResolution::Picture(picture) => return Some(picture),
        PdfImageResolution::Missing => ctx.note(DegradationCode::ImageAssetMissing, id),
        PdfImageResolution::BudgetRejected => ctx.note(DegradationCode::ImageBudgetRejected, id),
    }
    None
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
            if ctx.vectorized_instances {
                return;
            }
            // Vectorizing a variant subtree is a follow-up. Until then the node
            // is raster-isolated rather than skipped: dropping it put a hole
            // where a component was, and the same export rendered a SIBLING
            // instance in full whenever it happened to carry an effect, because
            // the effect branch above isolated it first. One rule now, whichever
            // way the node arrives here.
            let code = match draw_island(surface, ctx, id) {
                Some(limitations) => {
                    report_island_limitations(ctx, &limitations);
                    DegradationCode::InstanceRasterized
                }
                None => DegradationCode::InstanceNotVectorized,
            };
            ctx.note(code, id);
            return;
        }
        _ => {}
    }

    // Silhouette in LOCAL space (0,0,w,h): the same contour the raster fill /
    // stroke / clip passes derive.
    let Some(path) = silhouette(shape, eff) else {
        return;
    };
    let Some(kpath) = path_to_krilla(&path) else {
        return;
    };
    let rule = shape_fill_rule(shape);

    // An image node's body lies under its fills, clipped to its own box.
    if let Some(image) = shape.image.as_ref() {
        match resolve_picture(ctx, image, id) {
            Some(picture) => {
                let smoothing = shape.corner_smoothing;
                draw_picture(surface, &picture, image, eff, smoothing, None, 1.0);
            }
            None => {
                surface.set_fill(Some(image_placeholder(1.0, rule)));
                surface.set_stroke(None);
                surface.draw_path(&kpath);
            }
        }
    }

    for fill in &shape.fills {
        if !fill.visible {
            continue;
        }
        if let Paint::Image { image } = &fill.paint {
            // Without a picture `build_fill` draws the placeholder below.
            if let Some(picture) = resolve_picture(ctx, image, id) {
                let clip = Some((&kpath, rule));
                let smoothing = shape.corner_smoothing;
                let opacity = fill.opacity.clamp(0.0, 1.0);
                with_paint_blend(surface, ctx, fill.blend_mode, id, |surface| {
                    draw_picture(surface, &picture, image, eff, smoothing, clip, opacity);
                });
                continue;
            }
        }
        if let Some(kfill) = build_fill(fill, eff.w, eff.h, rule, ctx.report, id) {
            with_paint_blend(surface, ctx, fill.blend_mode, id, |surface| {
                surface.set_fill(Some(kfill));
                surface.set_stroke(None);
                surface.draw_path(&kpath);
            });
        }
    }

    for stroke in &shape.strokes {
        if !stroke.visible {
            continue;
        }
        if let Some(kstroke) = build_stroke(stroke, ctx.report, id) {
            if let Some(endpoints) = shape.points.as_ref().filter(|p| {
                p.start_endpoint == EndpointKind::Round || p.end_endpoint == EndpointKind::Round
            }) {
                let mut paint = skia_safe::Paint::default();
                let dash = (!stroke.dash.is_empty()).then_some(DashPattern {
                    intervals: &stroke.dash,
                    phase: stroke.dash_phase,
                });
                set_stroke_geometry(&mut paint, stroke.width, stroke.cap, dash);
                if let Some(outline) = stroke_outline(&path, &paint, Some(endpoints))
                    .as_ref()
                    .and_then(path_to_krilla)
                {
                    with_paint_blend(surface, ctx, stroke.blend_mode, id, |surface| {
                        surface.set_stroke(None);
                        surface.set_fill(Some(krilla::paint::Fill {
                            paint: kstroke.paint,
                            opacity: kstroke.opacity,
                            rule,
                        }));
                        surface.draw_path(&outline);
                    });
                    continue;
                }
            }
            with_paint_blend(surface, ctx, stroke.blend_mode, id, |surface| {
                surface.set_stroke(Some(kstroke));
                surface.set_fill(None);
                surface.draw_path(&kpath);
            });
        }
    }
}
