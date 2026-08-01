//! Raster (PNG/JPEG) export entry: `RenderState::export_node` + `encode_export`.
//! Shares the bounds/size/matrix helpers in the parent `export` module.

use skia_safe::{gpu, Color, Image, Matrix};

use super::{
    export_bounds, export_device_size, export_encoded_format, parent_world_matrix,
    RegionExportRequest, EXPORT_FORMAT_JPEG, PREVIEW_JPEG_QUALITY,
};
use crate::render::engine::providers::{ExportAssets, ExportTextLayouts, RenderedInstances};
use crate::render::engine::raster::ensure_cpu_source;
use crate::render::engine::text_nodes::text_layout_job;
use crate::render::engine::{alloc_render_target, RenderState};
use crate::render::paint::paint_export_roots;
use crate::render::text::{layout_text, CachedText};

/// Encode a rendered surface `image` to `format` bytes (PNG or JPEG @ `quality`,
/// clamped to a sane 1..=100). `ctx` is the GPU context (`Some` for a GPU image
/// read-back, `None` for a CPU raster image — the test path). `None` on an
/// unknown format code or an encode failure (never-silent).
pub(super) fn encode_export(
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

/// One offscreen bake of an ordered root list: which roots, whether live gesture
/// overlays participate, the world-to-surface camera, and how to encode it.
struct RootsExportJob<'a> {
    roots: &'a [u32],
    use_live_modifiers: bool,
    base: Matrix,
    paint_scale: f32,
    /// Device surface size in pixels.
    device: (i32, i32),
    clear: Color,
    format: u32,
    quality: u32,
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
        let roots = [id];
        let base = Matrix::scale((scale, scale))
            * Matrix::translate((-origin_x, -origin_y))
            * parent_world;
        let clear = if format == EXPORT_FORMAT_JPEG { Color::WHITE } else { Color::TRANSPARENT };
        self.export_roots(RootsExportJob {
            roots: &roots,
            use_live_modifiers: true,
            base,
            paint_scale: scale,
            device: (dw, dh),
            clear,
            format,
            quality,
        })
    }

    /// Export the complete ordered root list through the same resource preparation,
    /// offscreen paint and encoder as node export. `viewport_*` is a world-to-screen
    /// camera, so this never observes the live editor viewport or modifiers.
    ///
    /// Returns JPEG bytes at [`PREVIEW_JPEG_QUALITY`]. This is the PREVIEW bake:
    /// `background_rgb` makes it opaque BY CONTRACT (there is no alpha to keep) and
    /// it is displayed at dashboard-card size, so a lossless encoder would buy
    /// nothing and cost 15–19 ms of deflate — in the one phase of an export that
    /// cannot be divided across frames. The format is fixed HERE rather than taken
    /// from the caller so no preview decision can reach `export_node`, where the
    /// format and quality are the user's.
    pub fn export_region(&mut self, request: RegionExportRequest) -> Vec<u8> {
        let RegionExportRequest {
            viewport_x, viewport_y, scale, width, height, dpr, background_rgb,
        } = request;
        if !viewport_x.is_finite() || !viewport_y.is_finite() || !scale.is_finite()
            || scale <= 0.0 || !width.is_finite() || !height.is_finite() || !dpr.is_finite() || dpr <= 0.0
        {
            return Vec::new();
        }
        let Some((dw, dh)) = export_device_size(width, height, dpr) else { return Vec::new() };
        if background_rgb > 0x00ff_ffff { return Vec::new() }
        let roots = self.pool.roots().to_vec();
        let factor = scale * dpr;
        let base = Matrix::translate((viewport_x * dpr, viewport_y * dpr)) * Matrix::scale((factor, factor));
        let clear = Color::from_rgb(
            ((background_rgb >> 16) & 0xff) as u8,
            ((background_rgb >> 8) & 0xff) as u8,
            (background_rgb & 0xff) as u8,
        );
        self.export_roots(RootsExportJob {
            roots: &roots,
            use_live_modifiers: false,
            base,
            paint_scale: factor,
            device: (dw, dh),
            clear,
            format: EXPORT_FORMAT_JPEG,
            quality: PREVIEW_JPEG_QUALITY,
        })
    }

    fn export_roots(&mut self, job: RootsExportJob<'_>) -> Vec<u8> {
        let RootsExportJob {
            roots, use_live_modifiers, base, paint_scale, device: (dw, dh), clear, format, quality,
        } = job;
        // Split the disjoint field borrows ONCE, up front. The text pre-pass and
        // the paint both need `pool`/`assets`/`fonts`/`text_layout` alongside a
        // `&Modifiers`, and a region export must not observe live gesture
        // overlays — selecting between the live map and a local empty one here
        // keeps the export deterministic without cloning gesture state per call.
        let RenderState {
            ctx,
            pool,
            modifiers: live_modifiers,
            assets,
            fonts,
            text_layout,
            text_override_layout,
            ..
        } = self;
        let no_modifiers = crate::scene::modifiers::Modifiers::new();
        let modifiers: &crate::scene::modifiers::Modifiers =
            if use_live_modifiers { live_modifiers } else { &no_modifiers };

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
        let mut stack = roots.to_vec();
        let mut export_asset_ids = std::collections::HashSet::new();
        let mut hops = 0usize;
        while let Some(nid) = stack.pop() {
            hops += 1;
            if hops > 100_000 {
                break; // malformed parent-cycle guard (mirrors the crate's other walks)
            }
            stack.extend(pool.children_of(nid).iter().copied());
            if let Some(shape) = pool.get(nid) {
                if let Some(image) = shape.image.as_ref() {
                    export_asset_ids.insert(image.asset_id);
                }
                if let Some(variant) = shape.instance_variant {
                    stack.push(variant);
                }
            }
            let Some((version, box_w, box_h, stroke)) =
                text_layout_job(pool, modifiers, nid)
            else {
                continue; // not a text node
            };
            // Reuse a hot, same-box frame-cache entry — the common on-screen export
            // pays nothing (the provider falls back to `text_layout` for these).
            if let Some(cached) = text_layout.get(&nid) {
                if cached.version == version && cached.box_w == box_w && cached.box_h == box_h {
                    continue;
                }
            }
            let Some(text) = pool.get(nid).and_then(|s| s.text.as_ref()) else {
                continue;
            };
            subtree_text.insert(
                nid,
                layout_text(fonts, text, box_w, box_h, version, stroke),
            );
        }

        // Materialize only assets reachable from the export/instance subtrees.
        // No viewport gate and no screen-sized GPU upload: ExportAssets below
        // samples these retained native rasters directly.
        for asset_id in export_asset_ids {
            if let Some(entry) = assets.get_mut(&asset_id) {
                ensure_cpu_source(entry);
            }
        }

        let Some(mut surface) = alloc_render_target(ctx, dw, dh) else {
            return Vec::new();
        };
        let images = ExportAssets(assets);
        let instances = RenderedInstances(&instance_images, &instance_hashes);
        // Local-first text provider: the export subtree's freshly-laid-out text
        // (`subtree_text`), falling back to the frame cache for any still-hot
        // on-screen node; overrides delegate to the frame override cache.
        let text = ExportTextLayouts(&subtree_text, text_layout, text_override_layout);
        paint_export_roots(surface.canvas(), pool, modifiers, &images, &instances, fonts, &text, roots, &base, paint_scale, clear);
        let image = surface.image_snapshot();
        encode_export(&image, Some(ctx), format, quality).unwrap_or_default()
    }
}
