//! Offscreen node export (X2: Phase-7 export): render a node's subtree to an
//! offscreen Skia surface at `scale`× its world VISUAL bounds and encode it as
//! PNG or JPEG. The bytes are pixel-identical to what the on-screen canvas
//! paints, because the bake reuses the SAME `paint_subtree` walk (via
//! `paint_export_subtree`) that the tile raster + variant snapshots use. This
//! file computes bounds/size, allocates the surface, and wires request-local
//! retained providers before encoding.
//!
//! The Export button / context-menu / plugin `exportNode` façade call this
//! through the wasm `export_node` FFI (`wasm_api::export`). SVG export is a separate,
//! pure-engine serialization path (X1). This is ONLY the raster (PNG/JPG) half.
//!
//! BUDGETED AND RESUMABLE. `export_node` / `export_region` do not produce bytes.
//! They START a job (`job::ExportJob`, held on `RenderState`). The caller then
//! drives it exactly as it drives the frame loop: `export_step(budget_ms, clock)`
//! advances one active job within a deadline. Stable ids expose explicit status
//! and terminal outcomes while accepted requests retain their logical revision.

use skia_safe::{EncodedImageFormat, Matrix};

use crate::export::framing::ExportFraming;
use crate::render::effects::painted_outset_per_side;
use crate::render::instances::{instance_variant_footprint, resolved_painted_outset};
use crate::render::paint_extent::body_paint_extent;
use crate::render::text::TextLayoutProvider;
use crate::render::transform::local_matrix;
use crate::scene::modifiers::Modifiers;
#[cfg(test)]
use crate::scene::shapes_pool::ROOT_PARENT;
use crate::scene::shapes_pool::{
    local_affine, SceneWalk, SceneWalkEvent, SceneWalkOptions, ShapeSource,
};

#[cfg(feature = "blood")]
use crate::export::blood::{ExportBoundsUnion, ExportRect, ExportSize};

#[cfg(feature = "blood")]
#[derive(Default)]
#[repr(C)]
struct BloodRegion {
    offset_x: f32,
    offset_y: f32,
    factor: f32,
    size: ExportSize,
}

#[cfg(feature = "blood")]
#[derive(Default)]
#[repr(C)]
struct BloodSlice {
    clip_w: f32,
    clip_h: f32,
    size: ExportSize,
}

#[cfg(feature = "blood")]
#[derive(Default)]
#[repr(C)]
struct BloodDeviceRect {
    x: i32,
    y: i32,
    w: i32,
    h: i32,
}

#[cfg(feature = "blood")]
impl From<BloodDeviceRect> for (i32, i32, i32, i32) {
    fn from(rect: BloodDeviceRect) -> Self {
        (rect.x, rect.y, rect.w, rect.h)
    }
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_export_region_geometry(
        x: f32,
        y: f32,
        scale: f32,
        w: f32,
        h: f32,
        dpr: f32,
        cap: i32,
        out: &mut BloodRegion,
    ) -> bool;
    fn crystal_export_slice_geometry(
        w: f32,
        h: f32,
        scale: f32,
        cap: i32,
        out: &mut BloodSlice,
    ) -> bool;
    fn crystal_export_outward_geometry(
        rect: &ExportRect,
        scale: f32,
        cap: i32,
        out: &mut BloodDeviceRect,
    ) -> bool;
    fn crystal_export_selection_geometry(
        rect: &ExportRect,
        scale: f32,
        cap: i32,
        has_preview: bool,
        window: &BloodDeviceRect,
        out: &mut BloodDeviceRect,
    ) -> bool;
    fn crystal_export_selection_roots(ids: *const u32, ids_len: usize, cap: u64) -> bool;
    fn crystal_export_selection_parent(
        selected: *const u32,
        selected_len: usize,
        parents: *const u32,
        parents_len: usize,
        cyclic: bool,
    ) -> bool;
}

/// Format code as it crosses the FFI: `0` = PNG, `1` = JPEG, `2` = raw RGBA.
pub(super) const EXPORT_FORMAT_PNG: u32 = 0;
pub(super) const EXPORT_FORMAT_JPEG: u32 = 1;
/// No encoding: straight (unpremultiplied) RGBA8, row-major, top row first,
/// `width · height · 4` bytes, the artifact's geometry gives the size. A video
/// encoder's frame input.
pub(super) const EXPORT_FORMAT_RGBA: u32 = 2;

/// Encoder quality for the default opaque region (preview) bake. Dashboard
/// cards are displayed at small sizes, so this trades a lossless
/// encoder for a frame: measured on the bench scenes, PNG deflate costs 15–19 ms
/// and JPEG 2 ms on the identical image, and PNG's cost is the one phase of an
/// export that cannot be divided across frames.
///
/// This constant must never be read by `export_node`: the user's export owns its
/// own format and quality, and no preview decision may reach it.
pub(super) const PREVIEW_JPEG_QUALITY: u32 = 85;

/// A fixed offscreen camera and output region: the request every host hands to
/// `RenderState::export_region`, whether it arrives over the wasm FFI or the
/// native IPC channel. Kept as one value so the two hosts cannot drift in
/// argument order, and so neither call site needs seven positional floats.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RegionExportRequest {
    /// World-to-screen camera translation, in CSS pixels.
    pub viewport_x: f32,
    pub viewport_y: f32,
    /// World-to-screen camera scale. Must be positive and finite.
    pub scale: f32,
    /// Output size in CSS pixels, multiplied by `dpr` for the device surface.
    pub width: f32,
    pub height: f32,
    pub dpr: f32,
    /// Opaque background as `0x00RRGGBB` for JPEG regions.
    pub background_rgb: u32,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum RegionExportFormat {
    Jpeg,
    TransparentPng,
}

struct RegionExportGeometry {
    offset_x: f32,
    offset_y: f32,
    factor: f32,
    device: (i32, i32),
}

#[cfg(feature = "blood")]
fn region_export_geometry(request: RegionExportRequest) -> Option<RegionExportGeometry> {
    let mut out = BloodRegion::default();
    crate::blood::checked(|| unsafe {
        crystal_export_region_geometry(
            request.viewport_x,
            request.viewport_y,
            request.scale,
            request.width,
            request.height,
            request.dpr,
            MAX_EXPORT_PX,
            &mut out,
        )
    })
    .then_some(RegionExportGeometry {
        offset_x: out.offset_x,
        offset_y: out.offset_y,
        factor: out.factor,
        device: out.size.into(),
    })
}

#[cfg(not(feature = "blood"))]
fn region_export_geometry(request: RegionExportRequest) -> Option<RegionExportGeometry> {
    let RegionExportRequest {
        viewport_x,
        viewport_y,
        scale,
        width,
        height,
        dpr,
        ..
    } = request;
    if !viewport_x.is_finite()
        || !viewport_y.is_finite()
        || !scale.is_finite()
        || scale <= 0.0
        || !width.is_finite()
        || !height.is_finite()
        || !dpr.is_finite()
        || dpr <= 0.0
    {
        return None;
    }
    let factor = scale * dpr;
    let offset_x = viewport_x * dpr;
    let offset_y = viewport_y * dpr;
    let device_width = width * dpr;
    let device_height = height * dpr;
    if ![factor, offset_x, offset_y, device_width, device_height]
        .into_iter()
        .all(f32::is_finite)
    {
        return None;
    }
    Some(RegionExportGeometry {
        offset_x,
        offset_y,
        factor,
        device: export_device_size(width, height, dpr)?,
    })
}

/// The offscreen export texture cap: the same 4096² device limit the snapshot
/// bake honors. A `bounds × scale` device size exceeding it in either axis is
/// rejected, NEVER silently downscaled to a wrong-resolution image.
pub(super) const MAX_EXPORT_PX: i32 = 4096;

/// Map the FFI format code to a Skia encoder. `None` for an unknown code: the
/// caller returns `Rejected` rather than silently defaulting to some format. PDF
/// is intentionally absent (the web Skia build lacks
/// the `pdf` feature: a documented v1 gap; the UI disables it).
pub(super) fn export_encoded_format(format: u32) -> Option<EncodedImageFormat> {
    match format {
        EXPORT_FORMAT_PNG => Some(EncodedImageFormat::PNG),
        EXPORT_FORMAT_JPEG => Some(EncodedImageFormat::JPEG),
        _ => None,
    }
}

/// Whether a raster request may ask for `format`: an encoded image or raw RGBA.
#[cfg(feature = "blood")]
pub(super) fn raster_export_format_supported(format: u32) -> bool {
    unsafe extern "C" {
        fn crystal_export_raster_format(format: u32) -> bool;
    }
    crate::blood::checked(|| unsafe { crystal_export_raster_format(format) })
}

#[cfg(not(feature = "blood"))]
pub(super) fn raster_export_format_supported(format: u32) -> bool {
    format == EXPORT_FORMAT_RGBA || export_encoded_format(format).is_some()
}

/// Node `id`'s WORLD VISUAL bounds `(origin_x, origin_y, w, h)`: its rotated
/// world transform box inflated by `painted_outset` (max stroke outset + effect
/// padding + arrowhead reach), so a thick outside stroke or a drop shadow is not
/// clipped by the export edge. v1 clips to the node's own box (`contentsOnly =
/// true`): the framing is the node's transform box, so a child that overflows is
/// cut by the surface edge. With `contents_only = false`, the visual bounds of
/// every visible descendant are unioned iteratively, including the directional footprint
/// of each instance's variant in the instance's own coordinate system.
/// `None` when the id is unknown or
/// the resulting box is degenerate (≤ 0 in either axis).
///
/// Each node contributes `body_paint_extent` rather than its transform box:
/// the marks it draws outside that box (a text swash, slant or authored
/// underline; an authored path's vertices past its box) are painted by the
/// export bake exactly as they are on screen, so framing to the box alone would
/// cut them at the surface edge. `text_layout` supplies the laid-out
/// text; an empty provider degrades each text node to its box rather than
/// estimating paint bounds.
pub(super) fn export_bounds(
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    text_layout: &dyn TextLayoutProvider,
    id: u32,
    contents_only: bool,
) -> Option<(f32, f32, f32, f32)> {
    // An explicitly requested hidden root still defines its blank raster's
    // frame. Its descendants cannot contribute pixels in either export mode.
    let root_only = contents_only || !pool.get(id)?.visible;
    let roots = [id];
    let mut walk = SceneWalk::new(
        pool,
        &roots,
        SceneWalkOptions {
            follow_instance_variants: false,
            visible_only: !root_only,
        },
    );
    #[cfg(feature = "blood")]
    let mut union = ExportBoundsUnion::default();
    #[cfg(not(feature = "blood"))]
    let mut union: Option<(f32, f32, f32, f32)> = None;
    while let Some(event) = walk.next_event().ok()? {
        let SceneWalkEvent::Enter(nid) = event else {
            continue;
        };
        let Some(shape) = pool.get(nid) else { continue };
        let Some(parent) = pool.parent_world_affine(nid, modifiers) else {
            continue;
        };
        let eff = modifiers.effective_local(shape);
        let world = parent.concat(&local_affine(&eff));
        let local_body = body_paint_extent(shape, eff.w, eff.h, || text_layout.layout(nid));
        let variant = if root_only {
            None
        } else {
            instance_variant_footprint(pool, shape, modifiers, text_layout)
        };
        let reach = if variant.is_some() {
            painted_outset_per_side(shape)
        } else {
            // Preserve the export's uniform margin around the root appearance.
            [resolved_painted_outset(pool, shape); 4]
        };
        let body = super::paint_bounds::world_paint_bounds(&world, local_body, reach);
        // The occurrence and its natural-sized variant have distinct boxes.
        // Project each before union so a rotated overflow only grows the sides it reaches.
        let variant = variant
            .map(|rect| world.map_rect_aabb_ltrb(rect.left, rect.top, rect.right, rect.bottom));
        for aabb in std::iter::once(body).chain(variant) {
            #[cfg(feature = "blood")]
            union.add(
                ExportRect {
                    x: aabb.x,
                    y: aabb.y,
                    w: aabb.w,
                    h: aabb.h,
                },
                false,
            );
            #[cfg(not(feature = "blood"))]
            if aabb.w > 0.0 && aabb.h > 0.0 {
                union = Some(match union {
                    None => (aabb.x, aabb.y, aabb.x + aabb.w, aabb.y + aabb.h),
                    Some((l, t, r, b)) => (
                        l.min(aabb.x),
                        t.min(aabb.y),
                        r.max(aabb.x + aabb.w),
                        b.max(aabb.y + aabb.h),
                    ),
                });
            }
        }
        if root_only {
            #[cfg(feature = "blood")]
            return union.bounds();
            #[cfg(not(feature = "blood"))]
            return union.map(|(l, t, r, b)| (l, t, r - l, b - t));
        }
    }
    #[cfg(feature = "blood")]
    return union.bounds();
    #[cfg(not(feature = "blood"))]
    union.map(|(l, t, r, b)| (l, t, r - l, b - t))
}

/// The offscreen device size `(dw, dh) = ceil(bounds × scale)`. `None` when the
/// result is non-positive OR exceeds the texture cap in either axis (over-cap →
/// empty export, never a truncated/wrong-scale image).
#[cfg(all(feature = "blood", test))]
pub(super) fn export_device_size(w: f32, h: f32, scale: f32) -> Option<(i32, i32)> {
    crate::export::blood::device_size(w, h, scale, MAX_EXPORT_PX)
}

#[cfg(not(feature = "blood"))]
pub(super) fn export_device_size(w: f32, h: f32, scale: f32) -> Option<(i32, i32)> {
    let dw = (w * scale).ceil() as i32;
    let dh = (h * scale).ceil() as i32;
    if dw <= 0 || dh <= 0 || dw > MAX_EXPORT_PX || dh > MAX_EXPORT_PX {
        return None;
    }
    Some((dw, dh))
}

/// Outward-align world bounds to the exact integer device rectangle used by
/// raster export, preserving fractional origins and edge pixels.
#[cfg(feature = "blood")]
fn outward_device_geometry(
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    scale: f32,
) -> Option<(i32, i32, i32, i32)> {
    let mut out = BloodDeviceRect::default();
    crate::blood::checked(|| unsafe {
        crystal_export_outward_geometry(&(x, y, w, h).into(), scale, MAX_EXPORT_PX, &mut out)
    })
    .then_some(out.into())
}

#[cfg(not(feature = "blood"))]
fn outward_device_geometry(
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    scale: f32,
) -> Option<(i32, i32, i32, i32)> {
    if !x.is_finite()
        || !y.is_finite()
        || !w.is_finite()
        || !h.is_finite()
        || !scale.is_finite()
        || w <= 0.0
        || h <= 0.0
        || scale <= 0.0
    {
        return None;
    }

    let scale = f64::from(scale);
    let left = (f64::from(x) * scale).floor();
    let top = (f64::from(y) * scale).floor();
    let right = ((f64::from(x) + f64::from(w)) * scale).ceil();
    let bottom = ((f64::from(y) + f64::from(h)) * scale).ceil();
    let in_i32 = |value: f64| {
        value.is_finite() && value >= f64::from(i32::MIN) && value <= f64::from(i32::MAX)
    };
    if !in_i32(left) || !in_i32(top) || !in_i32(right) || !in_i32(bottom) {
        return None;
    }

    let left = left as i32;
    let top = top as i32;
    let width = (right as i32).checked_sub(left)?;
    let height = (bottom as i32).checked_sub(top)?;
    if width <= 0 || height <= 0 || width > MAX_EXPORT_PX || height > MAX_EXPORT_PX {
        return None;
    }
    Some((left, top, width, height))
}

/// Bound selection admission before any subtree preparation or root copying.
pub const MAX_SELECTION_EXPORT_ROOTS: usize = 32;

#[cfg(feature = "blood")]
pub(super) fn selection_export_bounds(
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    text_layout: &dyn TextLayoutProvider,
    ids: &[u32],
    contents_only: bool,
) -> Option<(f32, f32, f32, f32)> {
    if !crate::blood::checked(|| unsafe {
        crystal_export_selection_roots(ids.as_ptr(), ids.len(), MAX_SELECTION_EXPORT_ROOTS as u64)
    }) {
        return None;
    }
    for &id in ids {
        if ExportFraming::for_kind(&pool.get(id)?.kind) == ExportFraming::DocumentRegion {
            return None;
        }
    }
    let mut union = ExportBoundsUnion::default();
    for &id in ids {
        let mut chain = crate::scene::shapes_pool::parent_chain(pool, pool.get(id)?.parent);
        let parents: Vec<_> = chain.by_ref().map(|shape| shape.id).collect();
        if !crate::blood::checked(|| unsafe {
            crystal_export_selection_parent(
                ids.as_ptr(),
                ids.len(),
                parents.as_ptr(),
                parents.len(),
                chain.cyclic,
            )
        }) {
            return None;
        }
        let rect = export_bounds(pool, modifiers, text_layout, id, contents_only)?;
        if !union.add(rect.into(), true) {
            return None;
        }
    }
    union.bounds()
}

#[cfg(not(feature = "blood"))]
pub(super) fn selection_export_bounds(
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    text_layout: &dyn TextLayoutProvider,
    ids: &[u32],
    contents_only: bool,
) -> Option<(f32, f32, f32, f32)> {
    if ids.is_empty() || ids.len() > MAX_SELECTION_EXPORT_ROOTS {
        return None;
    }
    let mut selected = std::collections::HashSet::with_capacity(ids.len());
    for &id in ids {
        let shape = pool.get(id)?;
        if !selected.insert(id)
            || ExportFraming::for_kind(&shape.kind) == ExportFraming::DocumentRegion
        {
            return None;
        }
    }
    let mut union: Option<(f32, f32, f32, f32)> = None;
    for &id in ids {
        let mut parents = crate::scene::shapes_pool::parent_chain(pool, pool.get(id)?.parent);
        if parents.any(|shape| selected.contains(&shape.id)) || parents.cyclic {
            return None;
        }
        let (x, y, w, h) = export_bounds(pool, modifiers, text_layout, id, contents_only)?;
        if ![x, y, w, h].into_iter().all(f32::is_finite) || w <= 0.0 || h <= 0.0 {
            return None;
        }
        union = Some(match union {
            None => (x, y, x + w, y + h),
            Some((l, t, r, b)) => (l.min(x), t.min(y), r.max(x + w), b.max(y + h)),
        });
    }
    union.map(|(l, t, r, b)| (l, t, r - l, b - t))
}

/// Keep the original device grid whenever the whole selection fits. Only fitted
/// previews may discard off-picture pixels. Never clip each root independently:
/// an unclipped child can paint in the gap between two selected roots.
#[cfg(feature = "blood")]
fn selection_device_geometry(
    bounds: (f32, f32, f32, f32),
    scale: f32,
    preview_window: Option<[i32; 4]>,
) -> Option<(i32, i32, i32, i32)> {
    let mut out = BloodDeviceRect::default();
    let window = preview_window.map_or_else(BloodDeviceRect::default, |[x, y, w, h]| {
        BloodDeviceRect { x, y, w, h }
    });
    crate::blood::checked(|| unsafe {
        crystal_export_selection_geometry(
            &bounds.into(),
            scale,
            MAX_EXPORT_PX,
            preview_window.is_some(),
            &window,
            &mut out,
        )
    })
    .then_some(out.into())
}

#[cfg(not(feature = "blood"))]
fn selection_device_geometry(
    bounds: (f32, f32, f32, f32),
    scale: f32,
    preview_window: Option<[i32; 4]>,
) -> Option<(i32, i32, i32, i32)> {
    let (x, y, w, h) = bounds;
    if let Some(full) = outward_device_geometry(x, y, w, h, scale) {
        return Some(full);
    }
    if ![x, y, w, h].into_iter().all(f32::is_finite) || w <= 0.0 || h <= 0.0 {
        return None;
    }
    let [left, top, width, height] = preview_window?;
    left.checked_add(width)?;
    top.checked_add(height)?;
    (width > 0 && height > 0 && width <= MAX_EXPORT_PX && height <= MAX_EXPORT_PX)
        .then_some((left, top, width, height))
}

pub(super) fn compute_node_export_geometry(
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    text_layout: &dyn TextLayoutProvider,
    id: u32,
    scale: f32,
    contents_only: bool,
) -> Option<(i32, i32, i32, i32)> {
    let shape = pool.get(id)?;
    if ExportFraming::for_kind(&shape.kind) == ExportFraming::DocumentRegion {
        // Slice rasterization uses its committed local crop, independently of
        // ancestor rotation, editor gestures, or the world-axis bounding box.
        let geometry = slice_raster_geometry(shape.w, shape.h, scale)?;
        return Some((0, 0, geometry.device.0, geometry.device.1));
    }
    let (x, y, w, h) = export_bounds(pool, modifiers, text_layout, id, contents_only)?;
    outward_device_geometry(x, y, w, h, scale)
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct SliceRasterGeometry {
    pub(crate) device: (i32, i32),
    pub(crate) exact_clip: (f32, f32),
}

/// Keep integer allocation and the exact authored crop together.
#[cfg(feature = "blood")]
pub(crate) fn slice_raster_geometry(w: f32, h: f32, scale: f32) -> Option<SliceRasterGeometry> {
    let mut out = BloodSlice::default();
    crate::blood::checked(|| unsafe {
        crystal_export_slice_geometry(w, h, scale, MAX_EXPORT_PX, &mut out)
    })
    .then_some(SliceRasterGeometry {
        device: out.size.into(),
        exact_clip: (out.clip_w, out.clip_h),
    })
}

#[cfg(not(feature = "blood"))]
pub(crate) fn slice_raster_geometry(w: f32, h: f32, scale: f32) -> Option<SliceRasterGeometry> {
    let exact_clip = (w * scale, h * scale);
    if !exact_clip.0.is_finite() || !exact_clip.1.is_finite() {
        return None;
    }
    Some(SliceRasterGeometry {
        device: export_device_size(w, h, scale)?,
        exact_clip,
    })
}

/// The composed WORLD matrix of `id`'s PARENT chain (root-down, EXCLUDING `id`'s
/// own local matrix: `paint_subtree` applies that itself). Mirrors the crate's
/// established world-matrix walk (`shapes_pool::parent_world_affine` /
/// `effects::backdrop::backdrop_world_matrix`) but builds a `skia_safe::Matrix`
/// directly, since the export paint composes it with the world→surface CTM. The
/// same hop cap guards a malformed parent cycle; an unknown ancestor (forward
/// reference) is treated as root. Identity for a root-level node.
pub(super) fn parent_world_matrix(
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    id: u32,
) -> Matrix {
    let Some(shape) = pool.get(id) else {
        return Matrix::default();
    };
    let chain: Vec<_> = crate::scene::shapes_pool::parent_chain(pool, shape.parent).collect();
    let mut world = Matrix::default();
    for ancestor in chain.into_iter().rev() {
        world = world * local_matrix(&modifiers.effective_local(ancestor));
    }
    world
}

/// World-to-Slice-local camera for a Slice region export. The complete scene is
/// painted through this matrix, then the output surface crops it to the Slice's
/// own local `w × h` box. This is the shared raster/vector region contract:
/// compose first, crop last; the Slice never selects a subtree.
pub(crate) fn slice_region_base(
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    id: u32,
    scale: f32,
) -> Option<Matrix> {
    let shape = pool.get(id)?;
    if ExportFraming::for_kind(&shape.kind) != ExportFraming::DocumentRegion {
        return None;
    }
    let eff = modifiers.effective_local(shape);
    let world = parent_world_matrix(pool, modifiers, id) * local_matrix(&eff);
    Some(Matrix::scale((scale, scale)) * world.invert()?)
}

mod encoded;
mod image_plan;
mod job;
mod pdf;
mod pdf_images;
pub(crate) use pdf::PdfExportQueue;
pub(super) mod queue;
mod request;

pub(super) use job::ExportJob;
pub use queue::{ExportOutcome, ExportStatus, RasterExportArtifact, RasterExportStatus};
pub(super) use request::ExportRequest;
pub use request::{ExportRequestId, NodeExportRequest, SelectionExportRequest};

#[cfg(test)]
mod tests;

#[cfg(all(test, feature = "metal", target_os = "macos"))]
mod image_footprint_tests_metal;
#[cfg(all(test, feature = "metal", target_os = "macos"))]
mod pdf_image_tests_metal;
#[cfg(all(test, feature = "metal", target_os = "macos"))]
mod resource_admission_tests_metal;
/// Offscreen-export regressions that need a real GPU context (gated on the native
/// Metal build). Two independent bugs are covered:
///   * text scrolled off-screen exported BLANK-of-text (the frame text cache
///     evicts off-screen text; export must lay it out locally), and
///   * a node NOT at world origin exported BLANK (the world→surface CTM never
///     reached the canvas, so the node painted off the `dw × dh` surface).
///
/// Each test builds a `RenderState`, drives the scene, calls `export_node`, and
/// counts opaque pixels in the decoded PNG: a blank export is ~0 opaque px.
///
/// It also carries the job's BUDGET INVARIANT. That no step advances more than
/// one indivisible unit of work past a spent deadline. That one lives here rather
/// than beside its siblings in `tests/export_resumable_metal.rs` because it is
/// stated in units: it reads the chunk sizes in `job.rs` and the job's own work
/// counters, and neither is (or should become) public surface just to be
/// measurable from outside the crate.
#[cfg(all(test, feature = "metal", target_os = "macos"))]
mod tests_metal;

#[cfg(all(test, feature = "metal", target_os = "macos"))]
mod base_text_tests_metal;
