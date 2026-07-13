use super::{AssetStore, OverrideTextLayoutCache, TextLayoutCache};
use crate::render::images::ImageProvider;
use crate::render::instances::InstanceProvider;
use crate::render::text::{CachedText, TextLayoutProvider};
use skia_safe::Image;

/// A read-only view over the decoded images of an `AssetStore`, handed to the
/// paint walk for one frame. Built by the `render()` pre-pass AFTER every
/// referenced asset has been decoded, so a lookup is a pure `&Image` borrow
/// (no `&mut` during paint — the borrow split the tile-paint closure needs).
pub(super) struct DecodedAssets<'a>(pub(super) &'a AssetStore);

impl ImageProvider for DecodedAssets<'_> {
    fn image(&self, asset_id: u32) -> Option<(&Image, bool, (u32, u32))> {
        self.0.get(&asset_id).and_then(|e| {
            let img = e.gpu_texture.as_ref()?;
            let native = e.cpu_source.as_ref()?;
            Some((
                img,
                e.mipmapped,
                (native.width() as u32, native.height() as u32),
            ))
        })
    }
}

/// Export-local provider: reads the retained full-resolution CPU raster rather
/// than the viewport-sized GPU working-set texture. This makes export pixels
/// independent of pan/zoom/eviction and lets Skia sample at the requested scale.
pub(super) struct ExportAssets<'a>(pub(super) &'a AssetStore);

impl ImageProvider for ExportAssets<'_> {
    fn image(&self, asset_id: u32) -> Option<(&Image, bool, (u32, u32))> {
        let image = self.0.get(&asset_id)?.cpu_source.as_ref()?;
        Some((image, false, (image.width() as u32, image.height() as u32)))
    }
}

/// A read-only view over the RESOLVED-instance snapshots baked THIS frame (8d.3 +
/// B.1a), handed to the paint walk. Each entry is the extracted snapshot `Image`
/// plus the variant's LOCAL `(w, h)` — the bake is zoom-stepped, so the image's
/// PIXEL size is `w·step × h·step`, NOT the local box; `draw_instance` draws it
/// into `(0, 0, w, h)`, so the higher-resolution band's pixels resolve sharp.
///
/// Two maps, both built by `snapshot_referenced_variants`:
/// * `.0` — `(variant_id, props_hash) → (Image, w, h)`: the baked snapshots. An
///   override GROUP gets its own entry (distinct `props_hash`); the zero-override
///   key (`props_hash == 0`) is shared across every no-override instance of the
///   variant (TS parity: one texture per variant).
/// * `.1` — `instance_id → props_hash`: the walk reads back the SAME hash the
///   pre-pass grouped/baked by, so its `(variant, props_hash)` lookup key matches
///   the bake key exactly (referenced-only digest, computed ONCE in the pre-pass).
///
/// The `Image` handles are extracted up front (a pool borrow can't coexist with
/// the read-only paint provider) — so a per-tile lookup is a pure borrow with no
/// `&mut` contention.
pub(super) struct RenderedInstances<'a>(
    pub(super) &'a std::collections::HashMap<(u32, u64), (Image, f32, f32)>,
    pub(super) &'a std::collections::HashMap<u32, u64>,
);

impl InstanceProvider for RenderedInstances<'_> {
    fn resolved_instance_snapshot(
        &self,
        variant_id: u32,
        props_hash: u64,
    ) -> Option<(&Image, f32, f32)> {
        self.0
            .get(&(variant_id, props_hash))
            .map(|(img, w, h)| (img, *w, *h))
    }

    fn props_hash(&self, instance_id: u32) -> u64 {
        self.1.get(&instance_id).copied().unwrap_or(0)
    }
}

/// A read-only view over the `TextLayoutCache` (`.0`) + the CP-D per-(node,
/// override-string) `OverrideTextLayoutCache` (`.1`), handed to the paint walk for
/// one frame (mirrors `DecodedAssets` / `RenderedInstances`). Both pre-passes laid
/// out their text BEFORE the tile walk, so a lookup is a pure `&CachedText` borrow —
/// no `&mut` during paint.
pub(super) struct TextLayouts<'a>(
    pub(super) &'a TextLayoutCache,
    pub(super) &'a OverrideTextLayoutCache,
);

impl TextLayoutProvider for TextLayouts<'_> {
    fn layout(&self, node_id: u32) -> Option<&CachedText> {
        self.0.get(&node_id)
    }

    /// CP-D — the override layout for `(node_id, text_hash)`, baked by
    /// `layout_override_text_nodes`. `None` (a miss) makes the walk fall back to the
    /// node's own base text — so an un-overridden node paints exactly as before.
    fn layout_override(&self, node_id: u32, text_hash: u64) -> Option<&CachedText> {
        self.1.get(&(node_id, text_hash))
    }
}

/// A read-only text provider for the OFFSCREEN EXPORT (`RenderState::export_node`).
/// Unlike the per-frame `TextLayouts`, `layout(id)` consults a LOCAL map FIRST
/// (`.0`) — the export subtree's text, laid out ON DEMAND regardless of viewport
/// visibility — then falls back to the frame cache (`.1`). The render pre-pass
/// (`layout_text_nodes`) lays out + caches ONLY on-screen text and EVICTS the rest,
/// so an export of a node whose text is scrolled off-screen would otherwise find no
/// cached layout and paint the shape with NO glyphs; the local map fills exactly
/// that gap while a still-hot on-screen node reuses the frame cache for free.
/// `layout_override` delegates to the frame override cache (`.2`), so an exported
/// instance's characters override still paints when it was baked this frame.
pub(super) struct ExportTextLayouts<'a>(
    pub(super) &'a std::collections::HashMap<u32, CachedText>,
    pub(super) &'a TextLayoutCache,
    pub(super) &'a OverrideTextLayoutCache,
);

impl TextLayoutProvider for ExportTextLayouts<'_> {
    fn layout(&self, node_id: u32) -> Option<&CachedText> {
        self.0.get(&node_id).or_else(|| self.1.get(&node_id))
    }

    fn layout_override(&self, node_id: u32, text_hash: u64) -> Option<&CachedText> {
        self.2.get(&(node_id, text_hash))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::render::engine::assets::AssetEntry;
    use skia_safe::surfaces;

    #[test]
    fn export_assets_use_native_cpu_source_when_viewport_texture_is_missing_or_downsampled() {
        let cpu = surfaces::raster_n32_premul((400, 300))
            .unwrap()
            .image_snapshot();
        let gpu = surfaces::raster_n32_premul((40, 30))
            .unwrap()
            .image_snapshot();
        let mut assets = AssetStore::new();
        assets.insert(
            7,
            AssetEntry {
                bytes: vec![],
                cpu_source: Some(cpu),
                gpu_texture: Some(gpu),
                mipmapped: true,
                upload_px: (40, 30),
                last_used: 0,
            },
        );

        let provider = ExportAssets(&assets);
        let (image, _, native) = provider.image(7).unwrap();
        assert_eq!((image.width(), image.height()), (400, 300));
        assert_eq!(native, (400, 300));
        assets.get_mut(&7).unwrap().gpu_texture = None;
        assert!(ExportAssets(&assets).image(7).is_some());
    }
}
