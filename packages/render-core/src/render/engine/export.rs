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

use super::providers::{ExportAssets, ExportTextLayouts, RenderedInstances};
use super::raster::ensure_cpu_source;
use crate::export::pdf::{
    effect_disposition, effect_island_geometry, emit_pdf, EffectDisposition, ExportReport,
    PdfExportError, PdfImageResolver, RasterIsland, SkiaTypefaceEmbedder,
};
use super::text_nodes::text_layout_job;
use super::{alloc_render_target, RenderState};
use crate::render::effects::{painted_outset, painted_outset_per_side};
use crate::render::paint::paint_export_subtree;
use crate::render::text::{layout_text, CachedText};
use crate::render::transform::local_matrix;
use crate::scene::modifiers::Modifiers;
use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};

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
/// cut by the surface edge. With `contents_only = false`, the visual bounds of
/// every descendant are unioned iteratively. `None` when the id is unknown or
/// the resulting box is degenerate (≤ 0 in either axis).
fn export_bounds(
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
    pub fn export_node(
        &mut self,
        id: u32,
        scale: f32,
        format: u32,
        quality: u32,
        contents_only: bool,
    ) -> Vec<u8> {
        if scale <= 0.0 || export_encoded_format(format).is_none() {
            return Vec::new();
        }
        let Some((origin_x, origin_y, w, h)) =
            export_bounds(&self.pool, &self.modifiers, id, contents_only)
        else {
            return Vec::new();
        };
        let Some((dw, dh)) = export_device_size(w, h, scale) else {
            return Vec::new();
        };
        let parent_world = parent_world_matrix(&self.pool, &self.modifiers, id);

        // Deliberately provide no viewport-step snapshots: export paints every
        // instance inline at requested scale so output cannot depend on canvas
        // zoom/cache residency. Inline painting reads each instance's component
        // override lens directly; props hashes are only snapshot lookup keys.
        let instance_images = std::collections::HashMap::new();
        let instance_hashes = std::collections::HashMap::new();

        // TEXT LAYOUT FOR THE EXPORT SUBTREE — laid out regardless of viewport
        // visibility. The render pre-pass (`layout_text_nodes`) lays out + caches
        // ONLY the text whose tiles are on-screen and EVICTS the rest, so exporting
        // a node whose text is scrolled off-screen would find NO cached layout and
        // paint the shape with no glyphs. Walk `id` + descendants and lay out every
        // text node into a LOCAL map, reusing a FRESH hot-cache entry when one exists
        // (an on-screen export then pays nothing here). Built BEFORE the disjoint-
        // field borrow split — it only reads `pool`/`fonts`/`modifiers`/`text_layout`
        // and owns its `CachedText`, so it outlives the paint with no borrow clash.
        let mut subtree_text: std::collections::HashMap<u32, CachedText> =
            std::collections::HashMap::new();
        let mut stack = vec![id];
        let mut export_asset_ids = std::collections::HashSet::new();
        let mut hops = 0usize;
        while let Some(nid) = stack.pop() {
            hops += 1;
            if hops > 100_000 {
                break; // malformed parent-cycle guard (mirrors the crate's other walks)
            }
            stack.extend(self.pool.children_of(nid).iter().copied());
            if let Some(shape) = self.pool.get(nid) {
                if let Some(image) = shape.image.as_ref() {
                    export_asset_ids.insert(image.asset_id);
                }
                if let Some(variant) = shape.instance_variant {
                    stack.push(variant);
                }
            }
            let Some((version, box_w, box_h, stroke)) =
                text_layout_job(&self.pool, &self.modifiers, nid)
            else {
                continue; // not a text node
            };
            // Reuse a hot, same-box frame-cache entry — the common on-screen export
            // pays nothing (the provider falls back to `text_layout` for these).
            if let Some(cached) = self.text_layout.get(&nid) {
                if cached.version == version && cached.box_w == box_w && cached.box_h == box_h {
                    continue;
                }
            }
            let Some(text) = self.pool.get(nid).and_then(|s| s.text.as_ref()) else {
                continue;
            };
            subtree_text.insert(
                nid,
                layout_text(&self.fonts, text, box_w, box_h, version, stroke),
            );
        }

        // Materialize only assets reachable from the export/instance subtrees.
        // No viewport gate and no screen-sized GPU upload: ExportAssets below
        // samples these retained native rasters directly.
        for asset_id in export_asset_ids {
            if let Some(entry) = self.assets.get_mut(&asset_id) {
                ensure_cpu_source(entry);
            }
        }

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
        let images = ExportAssets(assets);
        let instances = RenderedInstances(&instance_images, &instance_hashes);
        // Local-first text provider: the export subtree's freshly-laid-out text
        // (`subtree_text`), falling back to the frame cache for any still-hot
        // on-screen node; overrides delegate to the frame override cache.
        let text = ExportTextLayouts(&subtree_text, text_layout, text_override_layout);
        // world → surface CTM: S(scale) · T(-origin) · parent_world. A world point
        // p maps to (p - origin) · scale; `paint_subtree` concats `id`'s own local
        // matrix on top of `parent_world`, landing the node at its world placement.
        let base = Matrix::scale((scale, scale))
            * Matrix::translate((-origin_x, -origin_y))
            * parent_world;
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

    /// Export node `id`'s subtree as a resolution-independent **vector PDF** (Task
    /// 5.3). Unlike `export_node` (which bakes to a raster surface), this walks the
    /// SAME scene mirror and emits geometry / paints / clips / images as PDF
    /// operators via the `export::pdf` emitter — reusing THIS module's
    /// `export_bounds` / `parent_world_matrix` for the page size + world→page base,
    /// so the vector page frames the exact region the raster bake would.
    ///
    /// `contents_only` matches `export_node`: `true` sizes the page to the node's
    /// own box (children outside it are clipped by the media box), `false` unions
    /// the whole subtree's visual bounds. Returns the PDF bytes + an `ExportReport`
    /// of every lossy conversion (angular/diamond flatten, stroke-alignment
    /// approximation, deferred text, …), or a typed `PdfExportError` for a hard
    /// failure. Deterministic for a given scene.
    ///
    /// TEXT is emitted as SUBSET-EMBEDDED font glyphs (Task 5.4). EFFECTS that the
    /// vector policy can't represent — drop/inner shadow, layer blur — are
    /// RASTER-ISOLATED (Task 5.5): the smallest safe subtree owning the effect is
    /// baked ONCE (via `paint_export_subtree`, the same effects math the raster
    /// export runs) into an island image and embedded at its place, reported
    /// `effect-rasterized`; a `backgroundBlur` backdrop is reported
    /// `backdrop-unsupported` (omitted). Host wiring (wasm/native FFI + the TS
    /// `ExportChannel`) is Task 5.6 — this is the Rust export entry only.
    pub fn export_node_pdf(
        &mut self,
        id: u32,
        contents_only: bool,
    ) -> Result<(Vec<u8>, ExportReport), PdfExportError> {
        // Collect the subtree's image asset ids AND lay out its text — one walk,
        // mirroring the raster `export_node` pre-pass (text is laid out regardless
        // of viewport visibility, because the frame cache evicts off-screen text).
        let mut asset_ids = std::collections::HashSet::new();
        let mut text_layouts: std::collections::HashMap<u32, CachedText> =
            std::collections::HashMap::new();
        let mut stack = vec![id];
        let mut hops = 0usize;
        while let Some(nid) = stack.pop() {
            hops += 1;
            if hops > 100_000 {
                break; // malformed parent-cycle guard (mirrors the crate's other walks)
            }
            stack.extend(self.pool.children_of(nid).iter().copied());
            if let Some(shape) = self.pool.get(nid) {
                if let Some(image) = shape.image.as_ref() {
                    asset_ids.insert(image.asset_id);
                }
                if let Some(variant) = shape.instance_variant {
                    stack.push(variant);
                }
            }
            if let Some((version, box_w, box_h, stroke)) =
                text_layout_job(&self.pool, &self.modifiers, nid)
            {
                if let Some(text) = self.pool.get(nid).and_then(|s| s.text.as_ref()) {
                    text_layouts.insert(
                        nid,
                        layout_text(&self.fonts, text, box_w, box_h, version, stroke),
                    );
                }
            }
        }

        // Materialize the subtree's image assets to RGBA (the SAME retained
        // `cpu_source` the raster export uses), then hand the emitter a resolver
        // over them so it never touches the asset store.
        let mut images: std::collections::HashMap<u32, (Vec<u8>, u32, u32)> =
            std::collections::HashMap::new();
        for asset_id in asset_ids {
            if let Some(entry) = self.assets.get_mut(&asset_id) {
                ensure_cpu_source(entry);
                if let Some(rgba) = entry.cpu_source.as_ref().and_then(read_image_rgba) {
                    images.insert(asset_id, rgba);
                }
            }
        }
        let resolver = MapImageResolver(images);

        // Raster-isolate every effect node's subtree (Task 5.5) into an island map
        // BEFORE the walk — mirroring how images/text are pre-materialized. The
        // emitter then treats the map as a plain lookup, so no GPU work runs during
        // the emit and there's no borrow clash with `&self.pool`.
        let effect_islands = self.bake_effect_islands(id, &text_layouts);

        // Page size + world→page base — REUSED from the raster export path so the
        // two framings can never diverge.
        let Some((origin_x, origin_y, w, h)) =
            export_bounds(&self.pool, &self.modifiers, id, contents_only)
        else {
            // Distinguish the hard errors the emitter would otherwise raise once a
            // page exists: no node, hidden root, or a degenerate box.
            return match self.pool.get(id) {
                None => Err(PdfExportError::UnknownNode),
                Some(s) if !s.visible => Err(PdfExportError::HiddenRoot),
                _ => Err(PdfExportError::EmptyBounds),
            };
        };
        let parent_world = parent_world_matrix(&self.pool, &self.modifiers, id);
        let base = Matrix::translate((-origin_x, -origin_y)) * parent_world;
        // The face bytes ride on each laid-out run's own Skia typeface, so the
        // embedder needs no external state beyond its per-export dedup cache.
        let mut embedder = SkiaTypefaceEmbedder::new();
        emit_pdf(
            &self.pool,
            &self.modifiers,
            id,
            w,
            h,
            &base,
            &resolver,
            &effect_islands,
            &mut text_layouts,
            &mut embedder,
        )
    }

    /// Bake every effect node in `root`'s subtree into a `{ id → RasterIsland }` map
    /// (Task 5.5). An effect node (non-backdrop, with a visible drop/inner shadow or
    /// layer blur — see `effect_disposition`) has its SMALLEST safe subtree baked at
    /// `EFFECT_ISLAND_SCALE`× over its effect-inflated LOCAL bounds via the SAME
    /// `paint_export_subtree` walk the raster export runs (so shadow/blur math is
    /// never reimplemented), then read back as straight-alpha RGBA. The bake cancels
    /// the node's own local matrix, so the island is axis-aligned in the node frame;
    /// the emitter re-applies `local` when it embeds the image.
    ///
    /// A backdrop (`backgroundBlur`) node is intentionally NOT baked here — the
    /// emitter reports it `backdrop-unsupported` (omitted) because a minimal subtree
    /// bake can't capture the composited backdrop beneath it.
    fn bake_effect_islands(
        &mut self,
        root: u32,
        subtree_text: &std::collections::HashMap<u32, CachedText>,
    ) -> std::collections::HashMap<u32, RasterIsland> {
        // Collect effect-node ids (DFS with the crate's malformed-cycle hop cap).
        let mut targets: Vec<u32> = Vec::new();
        let mut stack = vec![root];
        let mut hops = 0usize;
        while let Some(nid) = stack.pop() {
            hops += 1;
            if hops > 100_000 {
                break;
            }
            stack.extend(self.pool.children_of(nid).iter().copied());
            if let Some(shape) = self.pool.get(nid) {
                if matches!(effect_disposition(shape), EffectDisposition::Rasterize) {
                    targets.push(nid);
                }
            }
        }
        let mut islands = std::collections::HashMap::new();
        if targets.is_empty() {
            return islands;
        }

        // Split disjoint field borrows so the GPU bake holds `&mut ctx` while it reads
        // `&pool`/`&assets`/… (mirrors `export_node`'s split). Assets are already
        // materialized to `cpu_source` by the caller's pre-pass.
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
        let images = ExportAssets(assets);
        let instance_images = std::collections::HashMap::new();
        let instance_hashes = std::collections::HashMap::new();
        let instances = RenderedInstances(&instance_images, &instance_hashes);
        let text = ExportTextLayouts(subtree_text, text_layout, text_override_layout);

        for id in targets {
            let Some(shape) = pool.get(id) else { continue };
            let eff = modifiers.effective_local(shape);
            let reach = painted_outset_per_side(shape);
            let local = local_matrix(&eff, shape.flip_horizontal);
            let Some(geo) = effect_island_geometry(eff.w, eff.h, reach, &local, EFFECT_ISLAND_SCALE)
            else {
                continue; // degenerate / over-cap — the emitter still records the effect
            };
            let Some(mut surface) = alloc_render_target(ctx, geo.dev_w, geo.dev_h) else {
                continue;
            };
            paint_export_subtree(
                surface.canvas(),
                pool,
                modifiers,
                &images,
                &instances,
                fonts,
                &text,
                id,
                &geo.base,
                EFFECT_ISLAND_SCALE,
                Color::TRANSPARENT,
            );
            if let Some((rgba, pw, ph)) = read_surface_rgba(&mut surface, geo.dev_w, geo.dev_h) {
                islands.insert(
                    id,
                    RasterIsland {
                        rgba,
                        px_w: pw,
                        px_h: ph,
                        local_rect: geo.local_rect,
                    },
                );
            }
        }
        islands
    }
}

/// The device scale an effect island is baked at. PDF pages are resolution-
/// independent, but a raster-isolated effect is not — this is the fixed DPI factor
/// (in device px per world unit) the island bakes at, a v1 crispness/size tradeoff
/// (capped by `MAX_EFFECT_ISLAND_PX`).
const EFFECT_ISLAND_SCALE: f32 = 2.0;

/// Read a rendered `surface`'s pixels as straight-alpha RGBA8. Uses the SURFACE
/// read-back (not `image_snapshot().read_pixels`, which fails silently on a GPU
/// surface — see `staleness.rs`) so the island bake works on both a GPU offscreen
/// (production) and a CPU raster surface (tests).
fn read_surface_rgba(
    surface: &mut skia_safe::Surface,
    w: i32,
    h: i32,
) -> Option<(Vec<u8>, u32, u32)> {
    if w <= 0 || h <= 0 {
        return None;
    }
    let info = skia_safe::ImageInfo::new(
        (w, h),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let mut buf = vec![0u8; (w * h * 4) as usize];
    surface
        .read_pixels(&info, &mut buf, (w * 4) as usize, (0, 0))
        .then_some((buf, w as u32, h as u32))
}

/// Read a decoded raster `Image`'s pixels as straight-alpha RGBA8 + dimensions,
/// for the PDF emitter's image resolver. `None` on a degenerate size or a
/// read-back failure.
fn read_image_rgba(img: &Image) -> Option<(Vec<u8>, u32, u32)> {
    let (w, h) = (img.width(), img.height());
    if w <= 0 || h <= 0 {
        return None;
    }
    let info = skia_safe::ImageInfo::new(
        (w, h),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let mut buf = vec![0u8; (w * h * 4) as usize];
    img.read_pixels(
        &info,
        &mut buf,
        (w * 4) as usize,
        (0, 0),
        skia_safe::image::CachingHint::Allow,
    )
    .then_some((buf, w as u32, h as u32))
}

/// Resolves image-node asset ids against a pre-materialized RGBA map (built once
/// per export from the retained `cpu_source` rasters).
struct MapImageResolver(std::collections::HashMap<u32, (Vec<u8>, u32, u32)>);

impl PdfImageResolver for MapImageResolver {
    fn resolve(&self, asset_id: u32) -> Option<(Vec<u8>, u32, u32)> {
        self.0.get(&asset_id).cloned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use skia_safe::{surfaces, Surface};

    use crate::render::images::EmptyImageProvider;
    use crate::render::instances::EmptyInstanceProvider;
    use crate::render::text::EmptyTextLayoutProvider;
    use crate::scene::paint_data::{BlendMode, Effect, EffectKind, Fill, Paint as PaintData};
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
        assert!(image.read_pixels(
            &info,
            &mut px,
            4,
            (x, y),
            skia_safe::image::CachingHint::Allow
        ));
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

        let (ox, oy, w, h) = export_bounds(&pool, &modifiers, 1, true).expect("bounds");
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
        assert!(
            export_encoded_format(2).is_none(),
            "unknown format → None (never-silent)"
        );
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

    /// Task 5.5 — the effect-island BAKE core (CPU, no GPU/metal). A drop-shadow
    /// rect's isolated subtree, baked through the SAME `paint_export_subtree` +
    /// `effect_island_geometry` recipe `bake_effect_islands` uses, must carry BOTH
    /// the fill AND the baked shadow — proving effects bake IN (reused, not
    /// reimplemented), over the MINIMAL box+outset region.
    #[test]
    fn effect_island_bakes_the_drop_shadow_into_an_isolated_raster() {
        let mut pool = ShapesPool::new();
        let mut rect = solid_rect(1, 100.0, 100.0, 40.0, 40.0, 0xFF0000FF);
        rect.effects = vec![Effect {
            kind: EffectKind::DropShadow,
            visible: true,
            blend_mode: BlendMode::Normal,
            rgba: 0x000000FF,
            offset: (0.0, 0.0),
            radius: 20.0,
            spread: 6.0,
        }];
        pool.upsert(rect);
        let modifiers = Modifiers::new();

        let shape = pool.get(1).unwrap();
        let eff = modifiers.effective_local(shape);
        let reach = painted_outset_per_side(shape);
        let local = local_matrix(&eff, shape.flip_horizontal);
        let scale = 2.0;
        let geo =
            effect_island_geometry(eff.w, eff.h, reach, &local, scale).expect("island geometry");
        // MINIMAL region: box (40) + per-side reach, not the whole scene.
        assert!((geo.local_rect.2 - (40.0 + reach[0] + reach[2])).abs() < 1e-3);

        let mut surface =
            surfaces::raster_n32_premul((geo.dev_w, geo.dev_h)).expect("raster surface");
        paint_export_subtree(
            surface.canvas(),
            &pool,
            &modifiers,
            &EmptyImageProvider,
            &EmptyInstanceProvider,
            &FontStore::new(),
            &EmptyTextLayoutProvider,
            1,
            &geo.base,
            scale,
            Color::TRANSPARENT,
        );

        // Center of the island = the rect fill.
        let center = read_px(&mut surface, geo.dev_w / 2, geo.dev_h / 2);
        assert_eq!(&center[0..3], &[255, 0, 0], "island center is the rect fill");
        assert_eq!(center[3], 255, "fill is opaque");

        // A pixel just OUTSIDE the rect box (the top-left reach margin), still INSIDE
        // the island, carries the baked drop shadow — the effect is IN the island, not
        // dropped. The box's device left/top edge is `reach × scale`; sample a few px
        // inside that margin where the (spread-dilated) shadow is strong.
        let margin = ((reach[0].min(reach[1]) * scale) as i32 - 4).max(1);
        let shadow = read_px(&mut surface, margin, margin);
        assert!(
            shadow[3] > 0,
            "the reach margin carries the baked drop shadow (alpha > 0), got {shadow:?}"
        );
    }

    #[test]
    fn bounds_none_for_unknown_id_and_degenerate_box() {
        let mut pool = ShapesPool::new();
        pool.upsert(solid_rect(1, 0.0, 0.0, 0.0, 0.0, 0xFF0000FF)); // zero-size
        let modifiers = Modifiers::new();
        assert!(
            export_bounds(&pool, &modifiers, 1, true).is_none(),
            "degenerate box → None"
        );
        assert!(
            export_bounds(&pool, &modifiers, 999, true).is_none(),
            "unknown id → None"
        );
    }

    #[test]
    fn contents_only_false_expands_to_the_subtree_visual_union() {
        let mut pool = ShapesPool::new();
        let mut root = solid_rect(1, 10.0, 20.0, 40.0, 30.0, 0xFF0000FF);
        root.kind = Kind::Frame;
        pool.upsert(root);
        let mut child = solid_rect(2, 35.0, 5.0, 30.0, 10.0, 0x00FF00FF);
        child.parent = 1;
        pool.upsert(child);
        let modifiers = Modifiers::new();

        assert_eq!(
            export_bounds(&pool, &modifiers, 1, true),
            Some((10.0, 20.0, 40.0, 30.0))
        );
        assert_eq!(
            export_bounds(&pool, &modifiers, 1, false),
            Some((10.0, 20.0, 65.0, 30.0))
        );
    }

    /// GAP 2 — variant snapshot base matrix (export). An instance renders its
    /// variant; export paints it INLINE (no viewport snapshots — empty instance
    /// provider), so the inline fallback's base matrix MUST cancel the variant's
    /// stored `(x, y)` and land it at the instance's SCALED origin. A wrong base
    /// matrix paints the far-away variant off the export surface → a blank center.
    /// Headless (raster surface, solid-fill variant frame — no GPU/text needed).
    /// Fixed by `82c3df10` (export → inline variant painting); this locks the
    /// variant-position invariant against regression at a non-1 scale + offset.
    #[test]
    fn export_paints_instance_variant_at_scaled_origin_via_inline_base_matrix() {
        let mut pool = ShapesPool::new();
        // Variant frame FAR from the origin, opaque green fill.
        let mut variant = solid_rect(10, 1000.0, 1000.0, 300.0, 40.0, 0x00FF00FF);
        variant.kind = Kind::Frame;
        pool.upsert(variant);
        // Instance at a non-origin position pointing at the variant.
        pool.upsert(Shape {
            id: 20,
            parent: ROOT_PARENT,
            kind: Kind::Instance,
            x: 400.0,
            y: 250.0,
            w: 300.0,
            h: 40.0,
            instance_variant: Some(10),
            ..Shape::default()
        });
        let modifiers = Modifiers::new();

        // Export bounds = the instance's OWN world box (contents-only), never the
        // variant's far-away box.
        let (ox, oy, w, h) = export_bounds(&pool, &modifiers, 20, true).expect("bounds");
        assert_eq!((ox, oy, w, h), (400.0, 250.0, 300.0, 40.0));
        let scale = 2.0;
        let (dw, dh) = export_device_size(w, h, scale).expect("device size");
        assert_eq!((dw, dh), (600, 80));

        let mut surface = surfaces::raster_n32_premul((dw, dh)).expect("raster surface");
        let base = Matrix::scale((scale, scale))
            * Matrix::translate((-ox, -oy))
            * parent_world_matrix(&pool, &modifiers, 20);
        paint_export_subtree(
            surface.canvas(),
            &pool,
            &modifiers,
            &EmptyImageProvider,
            // Empty instance provider ⇒ the walk takes the INLINE fallback (no
            // snapshot), exercising the inline base matrix — the export path.
            &EmptyInstanceProvider,
            &FontStore::new(),
            &EmptyTextLayoutProvider,
            20,
            &base,
            scale,
            Color::TRANSPARENT,
        );

        // The variant's green fill lands at the scaled instance origin (center of
        // the 600×80 surface). A wrong base matrix → the far variant paints
        // off-surface → a transparent center (the regression this guards).
        let px = read_px(&mut surface, 300, 40);
        assert_eq!(
            &px[0..3],
            &[0, 255, 0],
            "inline variant fill lands at the instance's scaled export origin"
        );
    }

    /// GAP 4 — `contents_only = false` must union the WHOLE subtree's VISUAL
    /// bounds, so a child whose DROP SHADOW (an EFFECT, not geometry) reaches past
    /// the parent frame's own box isn't clipped away. The existing
    /// `contents_only_false_expands_to_the_subtree_visual_union` covers a
    /// geometrically-overflowing child; this pins the EFFECT-reach case. Fixed in
    /// `82c3df10` (per-node `world_aabb.outset(painted_outset)` union); the union
    /// is computed here from the same primitives (no hardcoded blur-reach magic).
    #[test]
    fn contents_only_false_unions_a_child_drop_shadow_reaching_past_the_frame() {
        let mut pool = ShapesPool::new();
        // Root frame, no effects → its own painted reach is 0.
        let mut frame = solid_rect(1, 0.0, 0.0, 100.0, 100.0, 0xFF0000FF);
        frame.kind = Kind::Frame;
        pool.upsert(frame);
        // Child fully INSIDE the frame box, but with a big drop shadow whose
        // spread alone (60) guarantees its reach spills past the frame on every
        // side — independent of the exact blur-write-reach formula.
        pool.upsert(Shape {
            id: 2,
            parent: 1,
            kind: Kind::Rect,
            x: 30.0,
            y: 40.0,
            w: 20.0,
            h: 20.0,
            effects: vec![Effect {
                kind: EffectKind::DropShadow,
                visible: true,
                blend_mode: BlendMode::Normal,
                rgba: 0x000000FF,
                offset: (0.0, 0.0),
                radius: 40.0,
                spread: 60.0,
            }],
            ..Shape::default()
        });
        let modifiers = Modifiers::new();

        // contents-only clips to the frame's OWN box — the child's shadow is out.
        assert_eq!(
            export_bounds(&pool, &modifiers, 1, true),
            Some((0.0, 0.0, 100.0, 100.0))
        );

        // The child's VISUAL bounds = its world AABB inflated by its painted reach
        // (drop-shadow spread + blur), computed with the SAME helper export uses.
        let frame_box = pool.world_aabb(1, &modifiers).expect("frame aabb");
        let child_reach = painted_outset(pool.get(2).expect("child"));
        let child_visual = pool.world_aabb(2, &modifiers).expect("child aabb").outset(child_reach);

        let exp_l = frame_box.x.min(child_visual.x);
        let exp_t = frame_box.y.min(child_visual.y);
        let exp_r = (frame_box.x + frame_box.w).max(child_visual.x + child_visual.w);
        let exp_b = (frame_box.y + frame_box.h).max(child_visual.y + child_visual.h);

        // The union equals frame ∪ child-visual — the shadow reach is included.
        assert_eq!(
            export_bounds(&pool, &modifiers, 1, false),
            Some((exp_l, exp_t, exp_r - exp_l, exp_b - exp_t))
        );

        // …and it strictly expands past the frame on every side because of the
        // EFFECT reach (not geometry) — the clip this gap forbids would drop it.
        assert!(exp_l < frame_box.x, "shadow expands the union left past the frame");
        assert!(exp_t < frame_box.y, "shadow expands the union top past the frame");
        assert!(
            exp_r > frame_box.x + frame_box.w,
            "shadow expands the union right past the frame"
        );
        assert!(
            exp_b > frame_box.y + frame_box.h,
            "shadow expands the union bottom past the frame"
        );
    }

    /// GAP 3 — native WIDTH/HEIGHT constraints. The wasm host
    /// (`wasm_api::export_node`) and the native host (`native_api` `Msg::ExportNode`)
    /// BOTH route through `RenderState::export_node` → this ONE `export_device_size`,
    /// so the device dimensions, the `MAX_EXPORT_PX` cap, the `ceil` rounding, and
    /// the `scale`/DPR multiplier can never diverge between hosts. Already
    /// single-sourced (native `contents_only` threaded in `82c3df10`); this pins
    /// the size contract, keying the cap on the CONSTANT NAME so a retune of the
    /// texture limit doesn't force a test edit.
    #[test]
    fn export_device_size_is_the_single_capped_source_for_both_hosts() {
        let cap = MAX_EXPORT_PX as f32;
        // Right at the cap is accepted; one past it is rejected (never truncated).
        assert_eq!(export_device_size(cap, 10.0, 1.0), Some((MAX_EXPORT_PX, 10)));
        assert!(
            export_device_size(cap + 1.0, 10.0, 1.0).is_none(),
            "one past MAX_EXPORT_PX → rejected (empty export, never downscaled)"
        );
        // A fractional device size rounds UP (ceil) — never a partial-pixel cut.
        assert_eq!(export_device_size(10.4, 10.6, 1.0), Some((11, 11)));
        // scale is the DPR/scale multiplier applied identically on both hosts.
        assert_eq!(export_device_size(100.0, 50.0, 2.0), Some((200, 100)));
        // A non-positive scale collapses to 0 device px → rejected on both hosts.
        assert!(export_device_size(100.0, 50.0, 0.0).is_none());
    }
}

/// Offscreen-export regressions that need a real GPU context (gated on the native
/// Metal build). Two independent bugs are covered:
///   * text scrolled off-screen exported BLANK-of-text (the frame text cache
///     evicts off-screen text; export must lay it out locally), and
///   * a node NOT at world origin exported BLANK (the world→surface CTM never
///     reached the canvas, so the node painted off the `dw × dh` surface).
/// Each test builds a `RenderState`, drives the scene, calls `export_node`, and
/// counts opaque pixels in the decoded PNG — a blank export is ~0 opaque px.
#[cfg(all(test, feature = "metal", target_os = "macos"))]
mod export_metal_tests {
    use super::*;
    use skia_safe::{image::CachingHint, AlphaType, ColorType, Data, Image, ImageInfo};

    use crate::render::{FrameType, InstantClock, Viewport};
    use crate::scene::paint_data::{
        BlendMode, Fill, ImageFit, ImageRef, LetterSpacingUnit, LineHeightUnit, ListStyle, Paint as PaintData,
        TextAlign, TextCase, TextDecoration,
    };
    use crate::scene::shape::{Kind, Shape};
    use crate::text::doc::{TextData, TextParagraph, TextSpan};

    const SIZE: i32 = 256;
    const TEXT_ID: u32 = 1;

    /// A root solid-fill rect at `(x, y)` sized `w × h` — the simplest node with
    /// visible pixels, used to isolate the world→surface CTM (base-matrix) fix.
    fn solid_rect_shape(id: u32, x: f32, y: f32, w: f32, h: f32, rgba: u32) -> Shape {
        Shape {
            id,
            parent: ROOT_PARENT,
            kind: Kind::Rect,
            x,
            y,
            w,
            h,
            opacity: 1.0,
            visible: true,
            fills: vec![Fill {
                visible: true,
                blend_mode: BlendMode::Normal,
                opacity: 1.0,
                paint: PaintData::Solid { rgba },
            }],
            ..Shape::default()
        }
    }

    /// A root text node ("Export me", bundled Inter 24px opaque black) at `(x, y)`
    /// with box `w × h` — the same span shape `draw_text_single` proves rasterizes.
    fn text_shape(x: f32, y: f32, w: f32, h: f32) -> Shape {
        let span = TextSpan {
            font_id: 0,
            font_alias: "inter-400-normal".to_string(),
            pm_start: 0,
            text: "Export me".to_string(),
            font_size: 24.0,
            font_weight: 400,
            color: 0x000000FF, // opaque black, 0xRRGGBBAA
            letter_spacing: 0.0,
            letter_spacing_unit: LetterSpacingUnit::default(),
            line_height: 0.0,
            line_height_unit: LineHeightUnit::default(),
            italic: false,
            text_case: TextCase::default(),
            decoration: TextDecoration::default(),
            decoration_style: 0,
            decoration_color: 0,
            decoration_thickness: 0.0,
            decoration_offset: 0.0,
        };
        let text = TextData {
            paragraphs: vec![TextParagraph {
                align: TextAlign::default(),
                list_style: ListStyle::default(),
                paragraph_spacing: 0.0,
                paragraph_indent: 0.0,
                list_level: 0,
                spans: vec![span],
            }],
            ..Default::default()
        };
        Shape {
            id: TEXT_ID,
            parent: ROOT_PARENT,
            kind: Kind::Text,
            x,
            y,
            w,
            h,
            opacity: 1.0,
            visible: true,
            text: Some(text),
            ..Shape::default()
        }
    }

    /// Count pixels in the encoded PNG whose alpha clears a small threshold — i.e.
    /// painted glyphs over the transparent export clear. Returns `(count, w, h)`.
    fn opaque_pixel_count(png: &[u8]) -> (u32, i32, i32) {
        let image = Image::from_encoded(Data::new_copy(png)).expect("decode export png");
        let (w, h) = (image.width(), image.height());
        let info = ImageInfo::new((w, h), ColorType::RGBA8888, AlphaType::Unpremul, None);
        let mut buf = vec![0u8; (w * h * 4) as usize];
        assert!(
            image.read_pixels(
                &info,
                &mut buf,
                (w * 4) as usize,
                (0, 0),
                CachingHint::Allow
            ),
            "read decoded export pixels"
        );
        let count = buf.chunks_exact(4).filter(|px| px[3] > 16).count() as u32;
        (count, w, h)
    }

    #[test]
    fn export_paints_glyphs_for_a_viewport_culled_text_node() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!(
                "export_paints_glyphs_for_a_viewport_culled_text_node: no system-default Metal \
                 device available; skipping (needs a GUI/GPU session)"
            );
            return;
        };

        let viewport = Viewport {
            scale: 1.0,
            dpr: 1.0,
            surface_w: SIZE as f32,
            surface_h: SIZE as f32,
            ..Viewport::default()
        };
        let mut state = RenderState::new(ctx, screen, viewport);

        // A text node at the WORLD ORIGIN, with the viewport panned FAR away so the
        // pre-pass's visible set never includes it — it is never laid out / cached
        // (the "scrolled off-screen" eviction the export must survive). Origin (0,0)
        // is deliberate: the export re-origins each node to its own bounds, so the
        // node lands on the export surface here regardless.
        state.pool.upsert(text_shape(0.0, 0.0, 300.0, 40.0));
        state.set_viewport(4000.0, 4000.0, 1.0, SIZE as f32, SIZE as f32, 1.0);

        // Render until Full so the text pre-pass runs its visible-only/evict pass
        // (and never caches the off-screen node). The scene is tiny → Full frame 1.
        let clock = InstantClock::new();
        for _ in 0..8 {
            if matches!(state.render(16.0, &clock), FrameType::Full) {
                break;
            }
        }

        // BUG PRECONDITION: the culled node is absent from the frame text cache, so
        // the pre-fix export path (which reads ONLY that cache) has no layout for it.
        assert!(
            !state.text_layout.contains_key(&TEXT_ID),
            "the off-screen text node must be absent from the frame layout cache \
             (else the test isn't exercising the export-of-culled-text bug)"
        );

        // Export the culled text node at 2× and assert the PNG carries glyphs.
        // Pre-fix: `export_node` reads only the (empty-for-this-node) frame cache →
        // no glyphs → 0 opaque px → this assert FAILS. Post-fix: the local per-
        // subtree layout paints the glyphs → opaque px > 0 → PASSES.
        let png = state.export_node(TEXT_ID, 2.0, EXPORT_FORMAT_PNG, 100, true);
        assert!(!png.is_empty(), "export produced bytes");
        let (opaque, w, h) = opaque_pixel_count(&png);
        assert_eq!((w, h), (600, 80), "export device size is bounds×scale");
        assert!(
            opaque > 100,
            "exported PNG must contain painted glyphs (>100 opaque px); got {opaque} \
             (0 == the blank-text regression this fixes)"
        );
    }

    /// A node NOT at world origin must export ON the surface. `paint_export_subtree`
    /// left the canvas at identity and only passed the world→surface `base` matrix
    /// as the cull `parent_matrix`, so a node at a non-origin world position painted
    /// at its raw world coords — OFF the `dw × dh` surface → a blank export.
    /// Pre-fix this rect (world (400, 250)) exports ~0 opaque px; post-fix it fills
    /// the surface. Isolates the base-matrix fix (a rect, no text-cache involvement).
    #[test]
    fn export_paints_a_node_at_a_non_origin_world_position() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!(
                "export_paints_a_node_at_a_non_origin_world_position: no system-default Metal \
                 device available; skipping (needs a GUI/GPU session)"
            );
            return;
        };

        let viewport = Viewport {
            scale: 1.0,
            dpr: 1.0,
            surface_w: SIZE as f32,
            surface_h: SIZE as f32,
            ..Viewport::default()
        };
        let mut state = RenderState::new(ctx, screen, viewport);

        // Opaque red rect at a NON-origin world position. The export re-origins it to
        // its own bounds, so it should fill the whole 600×80 surface at 2×.
        state
            .pool
            .upsert(solid_rect_shape(7, 400.0, 250.0, 300.0, 40.0, 0xFF0000FF));

        let png = state.export_node(7, 2.0, EXPORT_FORMAT_PNG, 100, true);
        assert!(!png.is_empty(), "export produced bytes");
        let (opaque, w, h) = opaque_pixel_count(&png);
        assert_eq!((w, h), (600, 80), "export device size is bounds×scale");
        assert!(
            opaque > 40_000,
            "the off-origin rect must fill the export surface (>40k opaque px of ~48k); \
             got {opaque} (≈0 == the base-matrix regression this fixes)"
        );
    }

    /// The two fixes TOGETHER — the real production case: a text node scrolled
    /// off-screen at a FAR world position. It is both viewport-culled (no cached
    /// layout → needs the local export layout) AND off world-origin (needs the
    /// base-matrix CTM). Missing EITHER fix yields a blank (~0 opaque px) export;
    /// with both, the glyphs paint on the surface.
    #[test]
    fn export_paints_glyphs_for_a_culled_off_origin_text_node() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!(
                "export_paints_glyphs_for_a_culled_off_origin_text_node: no system-default Metal \
                 device available; skipping (needs a GUI/GPU session)"
            );
            return;
        };

        let viewport = Viewport {
            scale: 1.0,
            dpr: 1.0,
            surface_w: SIZE as f32,
            surface_h: SIZE as f32,
            ..Viewport::default()
        };
        let mut state = RenderState::new(ctx, screen, viewport);

        // Text at a FAR world position, viewport elsewhere → culled AND off-origin.
        state.pool.upsert(text_shape(400.0, 250.0, 300.0, 40.0));
        state.set_viewport(6000.0, 6000.0, 1.0, SIZE as f32, SIZE as f32, 1.0);

        let clock = InstantClock::new();
        for _ in 0..8 {
            if matches!(state.render(16.0, &clock), FrameType::Full) {
                break;
            }
        }
        assert!(
            !state.text_layout.contains_key(&TEXT_ID),
            "the off-screen text node must be absent from the frame layout cache"
        );

        let png = state.export_node(TEXT_ID, 2.0, EXPORT_FORMAT_PNG, 100, true);
        assert!(!png.is_empty(), "export produced bytes");
        let (opaque, w, h) = opaque_pixel_count(&png);
        assert_eq!((w, h), (600, 80), "export device size is bounds×scale");
        assert!(
            opaque > 100,
            "exported PNG must carry glyphs with BOTH fixes (>100 opaque px); got {opaque} \
             (0 == either the base-matrix or the culled-text regression)"
        );
    }

    #[test]
    fn high_scale_instance_export_paints_variant_text_inline_independent_of_snapshots() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            return;
        };
        let viewport = Viewport {
            scale: 0.25,
            dpr: 1.0,
            surface_w: SIZE as f32,
            surface_h: SIZE as f32,
            ..Viewport::default()
        };
        let mut state = RenderState::new(ctx, screen, viewport);

        let variant_id = 10;
        state.pool.upsert(Shape {
            id: variant_id,
            parent: ROOT_PARENT,
            kind: Kind::Frame,
            x: 1000.0,
            y: 1000.0,
            w: 300.0,
            h: 40.0,
            ..Shape::default()
        });
        let mut text = text_shape(1000.0, 1000.0, 300.0, 40.0);
        text.parent = variant_id;
        text.x = 0.0;
        text.y = 0.0;
        state.pool.upsert(text);
        state.pool.upsert(Shape {
            id: 20,
            parent: ROOT_PARENT,
            kind: Kind::Instance,
            x: 400.0,
            y: 250.0,
            w: 300.0,
            h: 40.0,
            instance_variant: Some(variant_id),
            ..Shape::default()
        });

        let png = state.export_node(20, 4.0, EXPORT_FORMAT_PNG, 100, true);
        let (opaque, w, h) = opaque_pixel_count(&png);
        assert_eq!((w, h), (1200, 160));
        assert!(opaque > 300, "inline high-scale instance must paint variant text");
    }

    /// GAP 1 — nested-instance variant text without a viewport cache. Exporting an
    /// OUTER instance whose variant contains an INNER instance whose variant holds
    /// a TEXT node: the export text-layout pass must recurse through BOTH instance
    /// variants (it lays out subtree text locally, ignoring viewport culling), and
    /// the inline-instance paint recursion must carry the live text provider all
    /// the way down. Extends the single-level
    /// `high_scale_instance_export_paints_variant_text_inline_independent_of_snapshots`
    /// to two nesting levels. No `render()` runs, so the frame text cache is empty
    /// by construction — a blank export here (~0 opaque px) would mean the export
    /// walk didn't reach the nested variant's text.
    #[test]
    fn export_paints_glyphs_for_nested_instance_variant_text() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!(
                "export_paints_glyphs_for_nested_instance_variant_text: no system-default \
                 Metal device available; skipping (needs a GUI/GPU session)"
            );
            return;
        };
        let viewport = Viewport {
            scale: 0.25,
            dpr: 1.0,
            surface_w: SIZE as f32,
            surface_h: SIZE as f32,
            ..Viewport::default()
        };
        let mut state = RenderState::new(ctx, screen, viewport);

        // Inner variant frame + its text child (id TEXT_ID). The text is laid out
        // ONLY via the export subtree walk — nothing primes the frame cache.
        let inner_variant = 10;
        state.pool.upsert(Shape {
            id: inner_variant,
            parent: ROOT_PARENT,
            kind: Kind::Frame,
            x: 2000.0,
            y: 2000.0,
            w: 300.0,
            h: 40.0,
            ..Shape::default()
        });
        let mut text = text_shape(2000.0, 2000.0, 300.0, 40.0);
        text.parent = inner_variant;
        text.x = 0.0;
        text.y = 0.0;
        state.pool.upsert(text);

        // Outer variant frame holding an INNER INSTANCE of the inner variant.
        let inner_instance = 11;
        let outer_variant = 12;
        state.pool.upsert(Shape {
            id: outer_variant,
            parent: ROOT_PARENT,
            kind: Kind::Frame,
            x: 1000.0,
            y: 1000.0,
            w: 300.0,
            h: 40.0,
            ..Shape::default()
        });
        state.pool.upsert(Shape {
            id: inner_instance,
            parent: outer_variant,
            kind: Kind::Instance,
            x: 0.0,
            y: 0.0,
            w: 300.0,
            h: 40.0,
            instance_variant: Some(inner_variant),
            ..Shape::default()
        });

        // Outer instance of the outer variant — the exported node.
        state.pool.upsert(Shape {
            id: 20,
            parent: ROOT_PARENT,
            kind: Kind::Instance,
            x: 400.0,
            y: 250.0,
            w: 300.0,
            h: 40.0,
            instance_variant: Some(outer_variant),
            ..Shape::default()
        });

        // The nested variant's text is NOT in the frame cache (no render ran), so a
        // painted export can only come from the export-local layout pass reaching it.
        assert!(
            !state.text_layout.contains_key(&TEXT_ID),
            "the nested-instance text must be absent from the frame layout cache"
        );

        let png = state.export_node(20, 4.0, EXPORT_FORMAT_PNG, 100, true);
        assert!(!png.is_empty(), "export produced bytes");
        let (opaque, w, h) = opaque_pixel_count(&png);
        assert_eq!((w, h), (1200, 160), "export device size is bounds×scale");
        assert!(
            opaque > 100,
            "nested-instance variant text must lay out + paint in export (>100 \
             opaque px); got {opaque} (0 == the nested-instance-text-blank regression)"
        );
    }

    /// Task 5.6 — the FULL wasm/native-facing PDF export path
    /// (`RenderState::export_node_pdf`), which BOTH the wasm `export_node_pdf` FFI
    /// (`wasm_api.rs`, `#[cfg(emscripten)]` so host-uncompilable) AND the native
    /// `Msg::ExportNodePdf` command route through. Metal-gated because the method
    /// builds a `RenderState` (GPU context) for the effect-island bake — the same
    /// reason the raster `export_metal_tests` need Metal. A solid rect is lossless →
    /// a real `%PDF-` document (magic + `%%EOF`) with no degradations. The pool-level
    /// emitter test (`filled_rect_emits_valid_single_page_pdf_of_the_right_size` in
    /// `export::pdf::emitter`) is the host-runnable %PDF proof; this pins the full
    /// RenderState wrapper the hosts actually call.
    #[test]
    fn export_node_pdf_emits_a_real_pdf_for_a_scene() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!(
                "export_node_pdf_emits_a_real_pdf_for_a_scene: no system-default Metal device \
                 available; skipping (needs a GUI/GPU session)"
            );
            return;
        };
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        state
            .pool
            .upsert(solid_rect_shape(1, 10.0, 20.0, 40.0, 30.0, 0xFF0000FF));

        let (bytes, report) = state.export_node_pdf(1, true).expect("pdf export succeeds");
        assert!(bytes.starts_with(b"%PDF-"), "a real PDF with the %PDF- magic");
        assert!(
            bytes.windows(5).any(|w| w == b"%%EOF"),
            "terminated with the %%EOF trailer"
        );
        assert!(
            report.degradations.is_empty(),
            "a solid rect is a fully-vector, lossless export"
        );
    }

    #[test]
    fn offscreen_image_exports_native_pixels_without_a_viewport_gpu_texture() {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
            return;
        };
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        // CPU source only: no render/pre-pass has uploaded a viewport texture.
        state.register_asset_rgba(7, [255, 0, 0, 255].repeat(4), 2, 2);
        state.pool.upsert(Shape {
            id: 30,
            parent: ROOT_PARENT,
            kind: Kind::Image,
            x: 5000.0,
            y: 4000.0,
            w: 100.0,
            h: 80.0,
            image: Some(ImageRef { asset_id: 7, fit: ImageFit::Fill, ..Default::default() }),
            ..Shape::default()
        });

        let png = state.export_node(30, 4.0, EXPORT_FORMAT_PNG, 100, true);
        let image = Image::from_encoded(Data::new_copy(&png)).unwrap();
        assert_eq!((image.width(), image.height()), (400, 320));
        let info = ImageInfo::new((1, 1), ColorType::RGBA8888, AlphaType::Unpremul, None);
        let mut pixel = [0u8; 4];
        assert!(image.read_pixels(&info, &mut pixel, 4, (200, 160), CachingHint::Allow));
        assert_eq!(pixel, [255, 0, 0, 255]);
    }
}
