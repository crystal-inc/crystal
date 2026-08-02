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
//! Main-thread: the wasm call is synchronous; the async Promise wrapper lives at
//! the SDK/renderer TS layer, so a future OffscreenCanvas/worker move is
//! transparent to callers.

use skia_safe::{EncodedImageFormat, Matrix};

use crate::render::effects::painted_outset;
use crate::render::transform::local_matrix;
use crate::scene::modifiers::Modifiers;
use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};

/// Encoded-format code as it crosses the FFI: `0` = PNG, `1` = JPEG.
pub(super) const EXPORT_FORMAT_PNG: u32 = 0;
pub(super) const EXPORT_FORMAT_JPEG: u32 = 1;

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

/// Outward-align a WORLD bounds box to integer device pixels. Returning the
/// integer left/top as well as width/height preserves fractional world origins:
/// the compositor and raster export use the same device-space footprint, with
/// transparent/partially covered edge pixels retained instead of rounded away.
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
    let right = right as i32;
    let bottom = bottom as i32;
    let width = right.checked_sub(left)?;
    let height = bottom.checked_sub(top)?;
    if width <= 0 || height <= 0 || width > MAX_EXPORT_PX || height > MAX_EXPORT_PX {
        return None;
    }
    Some((left, top, width, height))
}

pub(super) fn compute_node_export_geometry(
    pool: &ShapesPool,
    modifiers: &Modifiers,
    id: u32,
    scale: f32,
    contents_only: bool,
) -> Option<(i32, i32, i32, i32)> {
    let (x, y, w, h) = export_bounds(pool, modifiers, id, contents_only)?;
    outward_device_geometry(x, y, w, h, scale)
}

/// The offscreen device size `(dw, dh)` using the same outward-alignment source
/// as node geometry. `None` when the result is non-positive or over the cap.
#[cfg(test)]
pub(super) fn export_device_size(w: f32, h: f32, scale: f32) -> Option<(i32, i32)> {
    let (_, _, width, height) = outward_device_geometry(0.0, 0.0, w, h, scale)?;
    Some((width, height))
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
mod pdf;

#[cfg(test)]
mod tests;

/// Offscreen-export regressions that need a real GPU context (gated on the native
/// Metal build). Two independent bugs are covered:
///   * text scrolled off-screen exported BLANK-of-text (the frame text cache
///     evicts off-screen text; export must lay it out locally), and
///   * a node NOT at world origin exported BLANK (the world→surface CTM never
///     reached the canvas, so the node painted off the `dw × dh` surface).
///     Each test builds a `RenderState`, drives the scene, calls `export_node`, and
///     counts opaque pixels in the decoded PNG — a blank export is ~0 opaque px.
#[cfg(all(test, feature = "metal", target_os = "macos"))]
mod tests_metal;
