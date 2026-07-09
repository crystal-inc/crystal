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

use skia_safe::{gpu, Color, EncodedImageFormat, Image, Matrix};

use crate::render::effects::painted_outset;
use crate::render::paint::paint_export_subtree;
use crate::render::transform::local_matrix;
use crate::scene::modifiers::Modifiers;
use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};
use super::providers::{DecodedAssets, RenderedInstances, TextLayouts};
use super::snapshot_variants::snapshot_referenced_variants;
use super::{alloc_render_target, RenderState};

/// Encoded-format code as it crosses the FFI: `0` = PNG, `1` = JPEG.
pub const EXPORT_FORMAT_PNG: u32 = 0;
pub const EXPORT_FORMAT_JPEG: u32 = 1;

/// The offscreen export texture cap — the same 4096² device limit the snapshot
/// bake honors. A `bounds × scale` device size exceeding it in either axis is
/// rejected (empty bytes → the TS caller reports), NEVER silently downscaled to a
/// wrong-resolution image.
const MAX_EXPORT_PX: i32 = 4096;

/// Map the FFI format code to a Skia encoder. `None` for an unknown code — the
/// caller returns empty bytes rather than silently defaulting to some format
/// (never-silent, Rule 2). PDF is intentionally absent (the web Skia build lacks
/// the `pdf` feature — a documented v1 gap; the UI disables it).
fn export_encoded_format(format: u32) -> Option<EncodedImageFormat> {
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
/// cut by the surface edge (union-of-subtree bounds for `contentsOnly = false` is
/// a documented follow-up). `None` when the id is unknown or the box is
/// degenerate (≤ 0 in either axis).
fn export_bounds(pool: &ShapesPool, modifiers: &Modifiers, id: u32) -> Option<(f32, f32, f32, f32)> {
    let shape = pool.get(id)?;
    let aabb = pool.world_aabb(id, modifiers)?.outset(painted_outset(shape));
    if aabb.w <= 0.0 || aabb.h <= 0.0 {
        return None;
    }
    Some((aabb.x, aabb.y, aabb.w, aabb.h))
}

/// The offscreen device size `(dw, dh) = ceil(bounds × scale)`. `None` when the
/// result is non-positive OR exceeds the texture cap in either axis (over-cap →
/// empty export, never a truncated/wrong-scale image).
fn export_device_size(w: f32, h: f32, scale: f32) -> Option<(i32, i32)> {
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
fn parent_world_matrix(pool: &ShapesPool, modifiers: &Modifiers, id: u32) -> Matrix {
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

/// Encode a rendered surface `image` to `format` bytes (PNG or JPEG @ `quality`,
/// clamped to a sane 1..=100). `ctx` is the GPU context (`Some` for a GPU image
/// read-back, `None` for a CPU raster image — the test path). `None` on an
/// unknown format code or an encode failure (never-silent).
fn encode_export(
    image: &Image,
    ctx: Option<&mut gpu::DirectContext>,
    format: u32,
    quality: u32,
) -> Option<Vec<u8>> {
    let fmt = export_encoded_format(format)?;
    let q = quality.clamp(1, 100);
    let data = image.encode(ctx, fmt, Some(q))?;
    Some(data.as_bytes().to_vec())
}

impl RenderState {
    /// Render node `id`'s subtree to an OFFSCREEN Skia surface at `scale`× its
    /// world visual bounds, encode it (`format`: 0 = PNG, 1 = JPEG @ `quality`),
    /// and return the encoded bytes. The bake REUSES `paint_export_subtree` (the
    /// same `paint_subtree` walk the tile raster runs), with the LIVE image /
    /// instance / text providers so images, component instances, and text paint —
    /// so the export is pixel-identical to the canvas.
    ///
    /// Returns an EMPTY Vec (never a truncated/placeholder image) on: a
    /// non-positive `scale`, an unknown `format` code, an unknown id / degenerate
    /// box, an over-cap device size (`> 4096` px in either axis), or a GPU
    /// surface-alloc failure — the TS caller decodes empty as "no export" and
    /// reports it.
    ///
    /// JPEG (no alpha) flattens onto a WHITE background (the mainstream tools'
    /// JPG convention); PNG clears to transparent.
    pub fn export_node(&mut self, id: u32, scale: f32, format: u32, quality: u32) -> Vec<u8> {
        if scale <= 0.0 || export_encoded_format(format).is_none() {
            return Vec::new();
        }
        let Some((origin_x, origin_y, w, h)) = export_bounds(&self.pool, &self.modifiers, id) else {
            return Vec::new();
        };
        let Some((dw, dh)) = export_device_size(w, h, scale) else {
            return Vec::new();
        };
        let parent_world = parent_world_matrix(&self.pool, &self.modifiers, id);

        // Reuse the instance-snapshot bake machinery (DRY) so an exported subtree's
        // component instances paint. O(1) short-circuit when the scene has no
        // instances (the common export), so a plain shape pays nothing here.
        let (instance_images, instance_hashes) = snapshot_referenced_variants(self);

        // Split disjoint field borrows so `alloc_render_target` / `encode` can hold
        // `&mut ctx` while the paint holds `&pool`/`&assets`/… (mirrors the borrow
        // split in `snapshot_referenced_variants` itself).
        let RenderState {
            ctx,
            pool,
            modifiers,
            assets,
            fonts,
            text_layout,
            text_override_layout,
            ..
        } = self;

        let Some(mut surface) = alloc_render_target(ctx, dw, dh) else {
            return Vec::new();
        };
        let clear = if format == EXPORT_FORMAT_JPEG {
            Color::WHITE
        } else {
            Color::TRANSPARENT
        };
        let images = DecodedAssets(assets);
        let instances = RenderedInstances(&instance_images, &instance_hashes);
        let text = TextLayouts(text_layout, text_override_layout);
        // world → surface CTM: S(scale) · T(-origin) · parent_world. A world point
        // p maps to (p - origin) · scale; `paint_subtree` concats `id`'s own local
        // matrix on top of `parent_world`, landing the node at its world placement.
        let base = Matrix::scale((scale, scale)) * Matrix::translate((-origin_x, -origin_y)) * parent_world;
        paint_export_subtree(
            surface.canvas(),
            pool,
            modifiers,
            &images,
            &instances,
            fonts,
            &text,
            id,
            &base,
            scale,
            clear,
        );
        let image = surface.image_snapshot();
        encode_export(&image, Some(ctx), format, quality).unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use skia_safe::{surfaces, Surface};

    use crate::render::images::EmptyImageProvider;
    use crate::render::instances::EmptyInstanceProvider;
    use crate::render::text::EmptyTextLayoutProvider;
    use crate::scene::paint_data::{BlendMode, Fill, Paint as PaintData};
    use crate::scene::shape::{Kind, Shape};
    use crate::text::fonts::FontStore;

    fn solid_rect(id: u32, x: f32, y: f32, w: f32, h: f32, rgba: u32) -> Shape {
        Shape {
            id,
            parent: ROOT_PARENT,
            kind: Kind::Rect,
            x,
            y,
            w,
            h,
            fills: vec![Fill {
                visible: true,
                blend_mode: BlendMode::Normal,
                opacity: 1.0,
                paint: PaintData::Solid { rgba },
            }],
            ..Shape::default()
        }
    }

    fn read_px(surface: &mut Surface, x: i32, y: i32) -> [u8; 4] {
        let info = skia_safe::ImageInfo::new(
            (1, 1),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let mut px = [0u8; 4];
        let image = surface.image_snapshot();
        assert!(image.read_pixels(&info, &mut px, 4, (x, y), skia_safe::image::CachingHint::Allow));
        px
    }

    /// The ctx-agnostic export paint core + PNG/JPEG encode, exercised on a CPU
    /// raster surface (no GPU context in `cargo test`). Pins: the encoded bytes are
    /// a valid PNG whose dimensions are exactly `bounds × scale`, the interior is
    /// the fill color, and a JPEG variant carries the JPEG magic. This is the DoD
    /// golden/decode assertion for X2 (the GPU `RenderState::export_node` wraps this
    /// same core + surface alloc + encode).
    #[test]
    fn export_paint_produces_png_and_jpeg_of_the_right_size() {
        let mut pool = ShapesPool::new();
        // Opaque red rect, no stroke/effect → painted_outset 0 → bounds == box.
        pool.upsert(solid_rect(1, 10.0, 20.0, 40.0, 30.0, 0xFF0000FF));
        let modifiers = Modifiers::new();

        let (ox, oy, w, h) = export_bounds(&pool, &modifiers, 1).expect("bounds");
        assert_eq!((w, h), (40.0, 30.0));
        let scale = 2.0;
        let (dw, dh) = export_device_size(w, h, scale).expect("device size");
        assert_eq!((dw, dh), (80, 60));

        let mut surface = surfaces::raster_n32_premul((dw, dh)).expect("raster surface");
        let base = Matrix::scale((scale, scale))
            * Matrix::translate((-ox, -oy))
            * parent_world_matrix(&pool, &modifiers, 1);
        paint_export_subtree(
            surface.canvas(),
            &pool,
            &modifiers,
            &EmptyImageProvider,
            &EmptyInstanceProvider,
            &FontStore::new(),
            &EmptyTextLayoutProvider,
            1,
            &base,
            scale,
            Color::TRANSPARENT,
        );

        let image = surface.image_snapshot();
        assert_eq!((image.width(), image.height()), (80, 60));
        // Interior pixel is the red fill (center of the 80×60 surface).
        let px = read_px(&mut surface, 40, 30);
        assert_eq!(&px[0..3], &[255, 0, 0], "interior is the red fill");

        // PNG magic + right size via the encode helper (format 0).
        let png = encode_export(&image, None, EXPORT_FORMAT_PNG, 100).expect("png bytes");
        assert_eq!(&png[1..4], b"PNG");
        let decoded = Image::from_encoded(skia_safe::Data::new_copy(&png)).expect("decode png");
        assert_eq!((decoded.width(), decoded.height()), (80, 60));

        // JPEG magic (format 1). Alpha is flattened at bake time via the clear color.
        let jpg = encode_export(&image, None, EXPORT_FORMAT_JPEG, 90).expect("jpeg bytes");
        assert_eq!(&jpg[0..2], &[0xFF, 0xD8], "jpeg SOI magic");
    }

    #[test]
    fn unknown_format_code_encodes_to_none() {
        assert!(export_encoded_format(EXPORT_FORMAT_PNG).is_some());
        assert!(export_encoded_format(EXPORT_FORMAT_JPEG).is_some());
        assert!(export_encoded_format(2).is_none(), "unknown format → None (never-silent)");
        assert!(export_encoded_format(99).is_none());
    }

    #[test]
    fn over_cap_and_degenerate_sizes_are_rejected() {
        // 100×50 at scale 100 → 10000×5000 device, over the 4096 cap → None.
        assert!(export_device_size(100.0, 50.0, 100.0).is_none());
        // Non-positive scale collapses to 0 device px → None.
        assert!(export_device_size(100.0, 50.0, 0.0).is_none());
        // A right-at-cap size is accepted; one past it is not.
        assert!(export_device_size(4096.0, 10.0, 1.0).is_some());
        assert!(export_device_size(4097.0, 10.0, 1.0).is_none());
    }

    #[test]
    fn bounds_none_for_unknown_id_and_degenerate_box() {
        let mut pool = ShapesPool::new();
        pool.upsert(solid_rect(1, 0.0, 0.0, 0.0, 0.0, 0xFF0000FF)); // zero-size
        let modifiers = Modifiers::new();
        assert!(export_bounds(&pool, &modifiers, 1).is_none(), "degenerate box → None");
        assert!(export_bounds(&pool, &modifiers, 999).is_none(), "unknown id → None");
    }
}
