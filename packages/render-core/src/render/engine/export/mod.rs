//! Offscreen node export (X2 — Phase-7 export): render a node's subtree to an
//! offscreen Skia surface at `scale`× its world VISUAL bounds and encode it as
//! PNG or JPEG. The bytes are pixel-identical to what the on-screen canvas
//! paints, because the bake reuses the SAME `paint_subtree` walk (via
//! `paint_export_subtree`) that the tile raster + variant snapshots use — this
//! file only computes the export bounds/size, allocates the surface, wires the
//! LIVE image/instance/text providers, and encodes.
//!
//! The Export button / context-menu / plugin `exportNode` façade call this
//! through the wasm `export_node` FFI (`wasm_api.rs`). SVG export is a separate,
//! pure-engine serialization path (X1) — this is ONLY the raster (PNG/JPG) half.
//!
//! BUDGETED AND RESUMABLE. `export_node` / `export_region` do not produce bytes —
//! they START a job (`job::ExportJob`, held on `RenderState`). The caller then
//! drives it exactly as it drives the frame loop: `export_step(budget_ms, clock)`
//! advances the job within a deadline and reports `Full` (bytes ready via
//! `take_export_bytes`) or `Partial` (call again), so a heavy export is spread
//! across frames instead of blocking the canvas for a quarter of a second. A
//! rejected request never creates a job and a delta cancels one in flight; both
//! read as empty bytes, the long-standing "empty bytes = no export" contract.

use skia_safe::{EncodedImageFormat, Matrix};

use crate::render::effects::painted_outset;
use crate::render::transform::local_matrix;
use crate::scene::modifiers::Modifiers;
use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};

/// Encoded-format code as it crosses the FFI: `0` = PNG, `1` = JPEG.
pub(super) const EXPORT_FORMAT_PNG: u32 = 0;
pub(super) const EXPORT_FORMAT_JPEG: u32 = 1;

/// Encoder quality for the region (preview) bake. The region export is opaque by
/// contract and is displayed at dashboard-card size, so it trades a lossless
/// encoder for a frame: measured on the bench scenes, PNG deflate costs 15–19 ms
/// and JPEG 2 ms on the identical image — and PNG's cost is the one phase of an
/// export that cannot be divided across frames.
///
/// This constant must never be read by `export_node`: the user's export owns its
/// own format and quality, and no preview decision may reach it.
pub(super) const PREVIEW_JPEG_QUALITY: u32 = 85;

/// A fixed offscreen camera and output region — the request every host hands to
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
    /// Opaque background as `0x00RRGGBB`; the region export has no alpha.
    pub background_rgb: u32,
}

/// A raster export AS IT WAS ASKED FOR — what `RenderState` holds in its export
/// queue between the call that enqueued it and the turn that runs it.
///
/// THE REQUEST IS DEFERRED, NOT THE JOB. Everything the job needs — the root
/// list, the overlay snapshot, the world-to-surface matrix, the surface itself —
/// is derived from the LIVE state at the moment the turn starts, never captured
/// here. That is what makes waiting harmless: a request that had been captured
/// against an older scene would either paint a document that no longer exists or
/// have to be cancelled by every delta that landed while it waited, and neither
/// is what a caller asking for an export of "the document" means. Deferring the
/// whole request instead makes a queued export identical to the same export asked
/// for a moment later.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum ExportRequest {
    /// `RenderState::export_node`'s arguments, unvalidated.
    Node {
        id: u32,
        scale: f32,
        format: u32,
        quality: u32,
        contents_only: bool,
    },
    /// `RenderState::export_region`'s request, unvalidated.
    Region(RegionExportRequest),
}

/// The offscreen export texture cap — the same 4096² device limit the snapshot
/// bake honors. A `bounds × scale` device size exceeding it in either axis is
/// rejected (empty bytes → the TS caller reports), NEVER silently downscaled to a
/// wrong-resolution image.
pub(super) const MAX_EXPORT_PX: i32 = 4096;

/// Map the FFI format code to a Skia encoder. `None` for an unknown code — the
/// caller returns empty bytes rather than silently defaulting to some format
/// (never-silent, Rule 2). PDF is intentionally absent (the web Skia build lacks
/// the `pdf` feature — a documented v1 gap; the UI disables it).
pub(super) fn export_encoded_format(format: u32) -> Option<EncodedImageFormat> {
    match format {
        EXPORT_FORMAT_PNG => Some(EncodedImageFormat::PNG),
        EXPORT_FORMAT_JPEG => Some(EncodedImageFormat::JPEG),
        _ => None,
    }
}

/// Node `id`'s WORLD VISUAL bounds `(origin_x, origin_y, w, h)` — its rotated
/// world transform box inflated by `painted_outset` (max stroke outset + effect
/// padding + arrowhead reach), so a thick outside stroke or a drop shadow is not
/// clipped by the export edge. v1 clips to the node's own box (`contentsOnly =
/// true`): `world_aabb` is the node's transform box, so a child that overflows is
/// cut by the surface edge. With `contents_only = false`, the visual bounds of
/// every descendant are unioned iteratively. `None` when the id is unknown or
/// the resulting box is degenerate (≤ 0 in either axis).
pub(super) fn export_bounds(
    pool: &ShapesPool,
    modifiers: &Modifiers,
    id: u32,
    contents_only: bool,
) -> Option<(f32, f32, f32, f32)> {
    pool.get(id)?;
    let mut stack = vec![id];
    let mut union: Option<(f32, f32, f32, f32)> = None;
    let mut hops = 0usize;
    while let Some(nid) = stack.pop() {
        hops += 1;
        if hops > 100_000 {
            break;
        }
        let Some(shape) = pool.get(nid) else { continue };
        if let Some(aabb) = pool
            .world_aabb(nid, modifiers)
            .map(|b| b.outset(painted_outset(shape)))
        {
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
        if contents_only {
            break;
        }
        stack.extend(pool.children_of(nid).iter().copied());
    }
    union.map(|(l, t, r, b)| (l, t, r - l, b - t))
}

/// The offscreen device size `(dw, dh) = ceil(bounds × scale)`. `None` when the
/// result is non-positive OR exceeds the texture cap in either axis (over-cap →
/// empty export, never a truncated/wrong-scale image).
pub(super) fn export_device_size(w: f32, h: f32, scale: f32) -> Option<(i32, i32)> {
    let dw = (w * scale).ceil() as i32;
    let dh = (h * scale).ceil() as i32;
    if dw <= 0 || dh <= 0 || dw > MAX_EXPORT_PX || dh > MAX_EXPORT_PX {
        return None;
    }
    Some((dw, dh))
}

/// The composed WORLD matrix of `id`'s PARENT chain (root-down, EXCLUDING `id`'s
/// own local matrix — `paint_subtree` applies that itself). Mirrors the crate's
/// established world-matrix walk (`shapes_pool::parent_world_affine` /
/// `effects::backdrop::backdrop_world_matrix`) but builds a `skia_safe::Matrix`
/// directly, since the export paint composes it with the world→surface CTM. The
/// same hop cap guards a malformed parent cycle; an unknown ancestor (forward
/// reference) is treated as root. Identity for a root-level node.
pub(super) fn parent_world_matrix(pool: &ShapesPool, modifiers: &Modifiers, id: u32) -> Matrix {
    let mut chain: Vec<u32> = Vec::new();
    let mut current = match pool.get(id) {
        Some(s) => s,
        None => return Matrix::default(),
    };
    let mut hops = 0usize;
    while current.parent != ROOT_PARENT && hops < 10_000 {
        let Some(parent) = pool.get(current.parent) else {
            break; // unknown ancestor (forward reference) — treat as root
        };
        chain.push(parent.id);
        current = parent;
        hops += 1;
    }
    // chain is nearest→farthest ancestor; compose root-down so the nearest
    // ancestor applies last (matches `backdrop_world_matrix`).
    let mut world = Matrix::default();
    for &node_id in chain.iter().rev() {
        let Some(shape) = pool.get(node_id) else {
            continue;
        };
        let eff = modifiers.effective_local(shape);
        world = world * local_matrix(&eff, shape.flip_horizontal);
    }
    world
}

mod encoded;
mod job;
mod pdf;

pub(super) use job::ExportJob;

#[cfg(test)]
mod tests;

/// Offscreen-export regressions that need a real GPU context (gated on the native
/// Metal build). Two independent bugs are covered:
///   * text scrolled off-screen exported BLANK-of-text (the frame text cache
///     evicts off-screen text; export must lay it out locally), and
///   * a node NOT at world origin exported BLANK (the world→surface CTM never
///     reached the canvas, so the node painted off the `dw × dh` surface).
/// Each test builds a `RenderState`, drives the scene, calls `export_node`, and
/// counts opaque pixels in the decoded PNG — a blank export is ~0 opaque px.
///
/// It also carries the job's BUDGET INVARIANT — that no step advances more than
/// one indivisible unit of work past a spent deadline. That one lives here rather
/// than beside its siblings in `tests/export_resumable_metal.rs` because it is
/// stated in units: it reads the chunk sizes in `job.rs` and the job's own work
/// counters, and neither is (or should become) public surface just to be
/// measurable from outside the crate.
#[cfg(all(test, feature = "metal", target_os = "macos"))]
mod tests_metal;
