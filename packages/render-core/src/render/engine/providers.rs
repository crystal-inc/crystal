use skia_safe::Image;
use crate::render::effect_cache::EffectSnapshotProvider;
use crate::render::images::ImageProvider;
use crate::render::instances::InstanceProvider;
use crate::render::text::{CachedText, TextLayoutProvider};
use super::{AssetStore, TextLayoutCache};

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


/// A read-only view over the variant snapshots baked THIS frame (8d.3), handed to
/// the paint walk. Each entry is the extracted snapshot `Image` plus the variant's
/// LOCAL `(w, h)` — the bake is zoom-stepped, so the image's PIXEL size is
/// `w·step × h·step`, NOT the local box; `draw_instance` draws it into `(0, 0, w,
/// h)`, so the higher-resolution band's pixels resolve sharp. SHARED across every
/// instance of one variant (TS parity: one texture per variant).
///
/// Built by the `render()` pre-pass (`snapshot_referenced_variants`), which bakes
/// each referenced variant into the unified `SnapshotPool` keyed
/// `SnapshotKey::Variant(id)` and extracts the immutable `Image` handles up front
/// (a pool borrow can't coexist with the read-only paint provider) — so a per-tile
/// lookup is a pure borrow with no `&mut` contention.
pub(super) struct RenderedInstances<'a>(pub(super) &'a std::collections::HashMap<u32, (Image, f32, f32)>);


impl InstanceProvider for RenderedInstances<'_> {
    fn variant_snapshot(&self, variant_id: u32) -> Option<(&Image, f32, f32)> {
        self.0.get(&variant_id).map(|(img, w, h)| (img, *w, *h))
    }
}


/// A read-only view over the effect-leaf snapshots baked THIS frame (8d.1), handed
/// to the paint walk (mirrors `RenderedInstances`). The render pre-pass
/// `bake_effect_leaves` bakes every eligible visible effect leaf into the shared
/// `SnapshotPool` and extracts the `Image` handles into a map up front (a pool
/// borrow can't coexist with the read-only paint provider), so a per-tile lookup is
/// a pure `&Image` borrow with no `&mut` contention. A node ABSENT from the map
/// (ineligible, over the 4096² cap, gesturing, or a failed bake) → the paint walk
/// takes the live filter path for it.
pub(super) struct EffectSnapshots<'a>(pub(super) &'a std::collections::HashMap<u32, Image>);


impl EffectSnapshotProvider for EffectSnapshots<'_> {
    fn effect_snapshot(&self, node_id: u32) -> Option<&Image> {
        self.0.get(&node_id)
    }
}


/// A read-only view over the `TextLayoutCache`, handed to the paint walk for one
/// frame (mirrors `DecodedAssets` / `RenderedInstances`). The pre-pass laid out
/// every text node BEFORE the tile walk, so a lookup is a pure `&CachedText`
/// borrow — no `&mut` during paint.
pub(super) struct TextLayouts<'a>(pub(super) &'a TextLayoutCache);


impl TextLayoutProvider for TextLayouts<'_> {
    fn layout(&self, node_id: u32) -> Option<&CachedText> {
        self.0.get(&node_id)
    }
}
