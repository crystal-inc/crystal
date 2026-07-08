use skia_safe::Image;
use crate::render::images::ImageProvider;
use crate::render::instances::InstanceProvider;
use crate::render::text::{CachedText, TextLayoutProvider};
use super::{AssetStore, OverrideTextLayoutCache, TextLayoutCache};

/// A read-only view over the decoded images of an `AssetStore`, handed to the
/// paint walk for one frame. Built by the `render()` pre-pass AFTER every
/// referenced asset has been decoded, so a lookup is a pure `&Image` borrow
/// (no `&mut` during paint — the borrow split the tile-paint closure needs).
pub(super) struct DecodedAssets<'a>(pub(super) &'a AssetStore);


impl ImageProvider for DecodedAssets<'_> {
    fn image(&self, asset_id: u32) -> Option<(&Image, bool)> {
        self.0
            .get(&asset_id)
            .and_then(|e| e.gpu_texture.as_ref().map(|img| (img, e.mipmapped)))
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
