//! Effect isolation (Task 5.5): the raster-isolation input seam
//! (`PdfEffectRasterizer` + `RasterIsland`), the per-node effect classification
//! (`effect_disposition` → `EffectDisposition`), and the SINGLE source of the
//! isolation region geometry (`effect_island_geometry` → `EffectIslandGeometry`).

use std::collections::HashMap;

use skia_safe::Matrix;

use crate::render::effects::{degrades_in_pdf, requires_pdf_raster};
use crate::scene::shape::Shape;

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
/// inverted exactly like [`PdfImageResolver`](super::image::PdfImageResolver): the
/// emitter never sees a Skia surface or the asset store — production wires the
/// `paint_export_subtree` bake behind it (`RenderState::export_node_pdf`), tests pass
/// a pre-baked map.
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
    /// The node emits as ordinary vector content and the effect itself is lost.
    /// Raster isolation could not reproduce it either — an island bakes the
    /// node's OWN subtree, and a backdrop filter reads everything OUTSIDE it —
    /// so rasterizing would trade the node's vector fidelity for a blur of an
    /// empty backdrop. The emitter reports the loss instead of hiding it.
    VectorWithoutEffect,
}

/// Classify a node's effects for the emitter. A kind the registry marks as
/// unreproducible in raster wins and degrades the node to vector-without-effect;
/// otherwise a visible drop/inner/layer effect triggers raster isolation;
/// otherwise the node is a plain vector node. Deterministic in the shape's
/// effect bag.
///
/// Degrading concerns the EFFECT only — the node's body emits either way, the
/// same as the raster walk paints it. Both paths lose the frosted region and
/// keep the node.
pub fn effect_disposition(shape: &Shape) -> EffectDisposition {
    // Read per-kind policy from the effect registry rather than re-deciding it
    // here: `render/effects/registry` is where an effect states what a vector
    // emitter can do with it, and a kind added there must not need a second
    // answer in this file.
    let mut disposition = EffectDisposition::Plain;
    for effect in shape.effects.iter().filter(|e| e.visible) {
        if requires_pdf_raster(effect) {
            return EffectDisposition::Rasterize;
        }
        if degrades_in_pdf(effect) {
            disposition = EffectDisposition::VectorWithoutEffect;
        }
    }
    disposition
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
