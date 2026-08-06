//! Raster (PNG/JPEG) export entry: `RenderState::export_node` + `encode_export`.
//! Shares the bounds/size/matrix helpers in the parent `export` module.

use std::collections::HashSet;

use skia_safe::{gpu, Canvas, Color, Image, Matrix};

use super::{
    compute_node_export_geometry, export_encoded_format, parent_world_matrix, EXPORT_FORMAT_JPEG,
};
use crate::render::effects::{draw_backdrop_pass_with_device, is_backdrop_node};
use crate::render::engine::providers::{ExportAssets, ExportTextLayouts, RenderedInstances};
use crate::render::engine::raster::ensure_cpu_source;
use crate::render::engine::text_nodes::text_layout_job;
use crate::render::engine::{alloc_render_target, RenderState};
use crate::render::images::ImageProvider;
use crate::render::instances::InstanceProvider;
use crate::render::paint::paint_export_subtree;
use crate::render::text::{layout_text, CachedText, TextLayoutProvider};
use crate::scene::modifiers::Modifiers;
use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};
use crate::text::fonts::FontStore;

/// Defense-in-depth cap for the ordinary selected export subtree. The wire
/// boundary already rejects parent cycles; this preflight also protects direct
/// pool callers and future bugs before any surface is allocated or painted.
pub(super) const MAX_EXPORT_SUBTREE_NODES: usize = 100_000;

pub(super) struct ExportBackdropPlan {
    ids: Vec<u32>,
}

/// Execute post-preflight export work only for a fully valid graph. Keeping the
/// gate and callback in one helper makes it impossible for production callers
/// to accidentally run allocation, paint, snapshot, or encoding after a
/// rejected preflight.
pub(super) fn with_export_backdrop_preflight<T>(
    pool: &ShapesPool,
    id: u32,
    max_nodes: usize,
    run: impl FnOnce(ExportBackdropPlan) -> T,
) -> Option<T> {
    let backdrops = prepare_export_backdrops_with_limit(pool, id, max_nodes)?;
    Some(run(backdrops))
}

/// Validate the selected ordinary subtree and collect its backdrop ids in the
/// same sorted-id order live composition uses. Any unknown/repeated id or cap
/// breach rejects the whole export rather than allowing a partial image.
#[cfg(test)]
pub(super) fn prepare_export_backdrops(pool: &ShapesPool, id: u32) -> Option<ExportBackdropPlan> {
    prepare_export_backdrops_with_limit(pool, id, MAX_EXPORT_SUBTREE_NODES)
}

/// Limit-parameterized core kept internal so tests can exercise the cap branch
/// without constructing a 100,001-node scene. Production passes the named
/// constant through the causal preflight gate below.
pub(super) fn prepare_export_backdrops_with_limit(
    pool: &ShapesPool,
    id: u32,
    max_nodes: usize,
) -> Option<ExportBackdropPlan> {
    let mut stack = vec![id];
    let mut visited = HashSet::new();
    let mut ids = Vec::new();

    while let Some(current) = stack.pop() {
        if !visited.insert(current) || visited.len() > max_nodes {
            return None;
        }
        let shape = pool.get(current)?;
        if is_backdrop_node(shape) {
            ids.push(current);
        }
        stack.extend(pool.children_of(current).iter().copied());
    }

    // The selected subtree can be structurally valid while its parent chain is
    // not (for example, a leaf below a 1 ↔ 2 ancestor cycle). Export geometry
    // consumes that chain, so validate it under the same cap before any work.
    let mut parent = pool.get(id)?.parent;
    while parent != ROOT_PARENT {
        if !visited.insert(parent) || visited.len() > max_nodes {
            return None;
        }
        parent = pool.get(parent)?.parent;
    }

    ids.sort_unstable();
    Some(ExportBackdropPlan { ids })
}

/// Exact detached-raster paint orchestration: ordinary subtree first, then the
/// shared backdrop pass on the same composited surface. The helper owns both
/// export matrices so tests exercise the production S·T and full-world wiring.
#[allow(clippy::too_many_arguments)]
pub(super) fn paint_raster_export_subtree(
    canvas: &Canvas,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    fonts: &FontStore,
    text_layout: &dyn TextLayoutProvider,
    id: u32,
    origin_x: f32,
    origin_y: f32,
    scale: f32,
    clear: Color,
    backdrops: &ExportBackdropPlan,
) -> u32 {
    let device = Matrix::scale((scale, scale)) * Matrix::translate((-origin_x, -origin_y));
    let base = device * parent_world_matrix(pool, modifiers, id);
    paint_export_subtree(
        canvas,
        pool,
        modifiers,
        images,
        instances,
        fonts,
        text_layout,
        id,
        &base,
        scale,
        clear,
    );
    draw_backdrop_pass_with_device(canvas, pool, modifiers, &device, &backdrops.ids)
}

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

impl RenderState {
    /// Return the exact outward-aligned device rectangle used by raster export.
    /// Consumers must place the encoded bitmap at `(device_left, device_top)`;
    /// recomputing placement from world floats would reintroduce seams.
    pub fn node_export_geometry(
        &self,
        id: u32,
        scale: f32,
        contents_only: bool,
    ) -> Option<(i32, i32, i32, i32)> {
        compute_node_export_geometry(&self.pool, &self.modifiers, id, scale, contents_only)
    }

    /// Render node `id`'s subtree to an OFFSCREEN Skia surface at `scale`× its
    /// world visual bounds, encode it (`format`: 0 = PNG, 1 = JPEG @ `quality`),
    /// and return the encoded bytes. The bake REUSES `paint_export_subtree` (the
    /// same `paint_subtree` walk the tile raster runs) and then the shared
    /// backdrop pass, with the LIVE image / instance / text providers so images,
    /// component instances, text, and background blur paint — so the export is
    /// pixel-identical to the canvas under the renderer's documented v1 backdrop
    /// semantics.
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

        with_export_backdrop_preflight(pool, id, MAX_EXPORT_SUBTREE_NODES, |backdrops| {
            let Some((device_left, device_top, dw, dh)) =
                compute_node_export_geometry(pool, modifiers, id, scale, contents_only)
            else {
                return Vec::new();
            };
            let origin_x = device_left as f32 / scale;
            let origin_y = device_top as f32 / scale;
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
            // text node into a LOCAL map, reusing a FRESH hot-cache entry when one exists.
            let mut subtree_text: std::collections::HashMap<u32, CachedText> =
                std::collections::HashMap::new();
            let mut stack = vec![id];
            let mut export_asset_ids = std::collections::HashSet::new();
            let mut preparation_hops = 0usize;
            while let Some(nid) = stack.pop() {
                preparation_hops += 1;
                if preparation_hops > MAX_EXPORT_SUBTREE_NODES {
                    return Vec::new();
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
                let Some((version, box_w, box_h, stroke)) = text_layout_job(pool, modifiers, nid)
                else {
                    continue;
                };
                if let Some(cached) = text_layout.get(&nid) {
                    if cached.version == version && cached.box_w == box_w && cached.box_h == box_h {
                        continue;
                    }
                }
                let Some(text) = pool.get(nid).and_then(|s| s.text.as_ref()) else {
                    continue;
                };
                subtree_text.insert(nid, layout_text(fonts, text, box_w, box_h, version, stroke));
            }

            // Materialize only assets reachable from the export/instance subtrees.
            for asset_id in export_asset_ids {
                if let Some(entry) = assets.get_mut(&asset_id) {
                    ensure_cpu_source(entry);
                }
            }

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
            let text = ExportTextLayouts(&subtree_text, text_layout, text_override_layout);
            let _drawn_backdrops = paint_raster_export_subtree(
                surface.canvas(),
                pool,
                modifiers,
                &images,
                &instances,
                fonts,
                &text,
                id,
                origin_x,
                origin_y,
                scale,
                clear,
                &backdrops,
            );
            let image = surface.image_snapshot();
            encode_export(&image, Some(ctx), format, quality).unwrap_or_default()
        })
        .unwrap_or_default()
    }
}
