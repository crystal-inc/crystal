use super::{AssetStore, OverrideTextLayoutCache, TextLayoutCache};
use crate::render::images::ImageProvider;
use crate::render::instances::InstanceProvider;
use crate::render::text::{CachedText, TextLayoutProvider};
use crate::scene::modifiers::Modifiers;
use crate::scene::shapes_pool::{
    dependent_variant_roots, Aabb, ShapeSource, ShapesPool, ROOT_PARENT,
};
use skia_safe::{Image, Rect};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};

/// A read-only view over the decoded images of an `AssetStore`, handed to the
/// paint walk for one frame. Built by the `render()` pre-pass AFTER every
/// referenced asset has been decoded, so a lookup is a pure `&Image` borrow
/// (no `&mut` during paint: the borrow split the tile-paint closure needs).
pub(super) struct DecodedAssets<'a>(pub(super) &'a AssetStore);

impl ImageProvider for DecodedAssets<'_> {
    fn image(&self, asset_id: u32) -> Option<(&Image, bool, (u32, u32))> {
        self.0.get(&asset_id).and_then(|e| {
            let img = e.gpu_texture.as_ref()?;
            Some((img, e.mipmapped, e.native()?))
        })
    }

    fn detail(&self, asset_id: u32) -> Option<crate::render::images::ImageDetail<'_>> {
        let detail = self.0.get(&asset_id)?.detail.as_ref()?;
        Some(crate::render::images::ImageDetail {
            image: &detail.image,
            region: detail.region,
            texels_per_source_px: detail.texels_per_source_px,
        })
    }

    fn want_detail(&self, asset_id: u32, want: crate::render::images::DetailWant) {
        self.0.want_detail(asset_id, want);
    }
}

/// Export-local provider: reads the export's own retained CPU raster rather
/// than the viewport-sized GPU working-set texture. This makes export pixels
/// independent of pan/zoom/eviction. A raster export retains each source at the
/// size it draws it (never above native), so the native size it reports is the
/// source's, not the raster's.
pub(super) struct ExportAssets<'a>(pub(super) &'a AssetStore);

impl ImageProvider for ExportAssets<'_> {
    fn image(&self, asset_id: u32) -> Option<(&Image, bool, (u32, u32))> {
        let entry = self.0.get(&asset_id)?;
        let image = entry.cpu_source.as_ref()?;
        let native = entry
            .export_native_px
            .unwrap_or((image.width() as u32, image.height() as u32));
        Some((image, false, native))
    }
}

/// A read-only view over the RESOLVED-instance snapshots baked THIS frame (8d.3 +
/// B.1a), handed to the paint walk. Each entry is the extracted snapshot `Image`
/// plus the LOCAL rect it covers: the variant's box grown by its effect reach.
/// The bake is zoom-stepped, so the image's PIXEL size is that rect × step, NOT
/// the rect itself; `draw_instance` draws it into the rect, so the
/// higher-resolution band's pixels resolve sharp.
///
/// Two maps, both built by `snapshot_referenced_variants`:
/// * `.0`, `(variant_id, props_hash) → (Image, local rect)`: the baked snapshots. An
///   override GROUP gets its own entry (distinct `props_hash`); the zero-override
///   key (`props_hash == 0`) is shared across every no-override instance of the
///   variant (TS parity: one texture per variant).
/// * `.1`, `instance_id → props_hash`: the walk reads back the SAME hash the
///   pre-pass grouped/baked by, so its `(variant, props_hash)` lookup key matches
///   the bake key exactly (referenced-only digest, computed ONCE in the pre-pass).
///
/// The `Image` handles are extracted up front (a pool borrow can't coexist with
/// the read-only paint provider), so a per-tile lookup is a pure borrow with no
/// `&mut` contention.
pub(super) struct RenderedInstances<'a>(
    pub(super) &'a std::collections::HashMap<(u32, u64), (Image, Rect)>,
    pub(super) &'a std::collections::HashMap<u32, u64>,
);

impl InstanceProvider for RenderedInstances<'_> {
    fn resolved_instance_snapshot(
        &self,
        variant_id: u32,
        props_hash: u64,
    ) -> Option<(&Image, Rect)> {
        self.0
            .get(&(variant_id, props_hash))
            .map(|(img, local)| (img, *local))
    }

    fn props_hash(&self, instance_id: u32) -> u64 {
        self.1.get(&instance_id).copied().unwrap_or(0)
    }
}

/// A read-only view over a base-text `TextLayoutCache` (`.0`) + the CP-D
/// per-(node, effective-occurrence-key) `OverrideTextLayoutCache` (`.1`), handed to the
/// paint walk (mirrors `DecodedAssets` / `RenderedInstances`). Whoever laid the
/// text out did so BEFORE the walk, so a lookup is a pure `&CachedText` borrow:
/// no `&mut` during paint.
///
/// The caller chooses which base cache `.0` is, and that choice is load-bearing:
/// a FRAME passes `state.text_layout` (the viewport-culled cache its pre-pass just
/// filled), while an OFFSCREEN EXPORT passes its OWN map. An export is not
/// viewport-culled and, for the raster export, is resumable, so it must neither
/// read text the frame cache never laid out nor depend on entries the next frame's
/// pre-pass is free to evict. Passing the frame cache as a fallback would
/// reintroduce exactly that dependency, which is why there is no such fallback.
pub(super) struct TextLayouts<'a>(
    pub(super) &'a TextLayoutCache,
    pub(super) &'a OverrideTextLayoutCache,
    pub(super) Option<&'a RefCell<VariantBounds>>,
);

/// The live frame owns one bounds cache. Scene edits change its revision,
/// paragraph publication invalidates the affected source variants.
/// Per variant root: bounds by occurrence key, stamped with the pose they were measured at.
type VariantBoundsByKey = HashMap<u32, HashMap<Option<u32>, (u64, Option<Aabb>)>>;

#[derive(Default)]
pub(super) struct VariantBounds {
    scene_revision: u64,
    local: VariantBoundsByKey,
    overlay_membership: Option<(u64, u64)>,
    overlay_revision: u64,
    overlay_variants: HashSet<u32>,
    overlay_owners: HashSet<u32>,
}

impl VariantBounds {
    pub(super) fn contains(&self, variant: u32) -> bool {
        self.local.contains_key(&variant)
    }
    pub(super) fn invalidate(&mut self, variant: u32) {
        self.local.remove(&variant);
    }

    pub(super) fn invalidate_occurrence(&mut self, variant: u32, owner: u32) {
        if let Some(bounds) = self.local.get_mut(&variant) {
            bounds.remove(&Some(owner));
            if bounds.is_empty() {
                self.local.remove(&variant);
            }
        }
    }

    /// Bounds measured before the paragraphs arrived can cull paint at any
    /// enclosing instance. Evict those bounds and let the known consumers
    /// drive tile repaint and snapshot invalidation.
    pub(super) fn invalidate_text_sources(
        &mut self,
        pool: &ShapesPool,
        owners: impl Iterator<Item = u32>,
        repainting: &HashSet<u32>,
    ) {
        if self.local.is_empty() {
            return;
        }
        let mut sources: HashSet<_> = owners.collect();
        sources.retain(|&owner| {
            let Some(shape) = pool.get(owner) else {
                return false;
            };
            if let Some(variant) = shape
                .instance_variant
                .filter(|_| !repainting.contains(&owner))
            {
                self.invalidate_occurrence(variant, owner);
            }
            shape.parent != ROOT_PARENT || pool.is_variant_key(owner)
        });
        if !sources.is_empty() {
            for variant in dependent_variant_roots(pool, sources, [], |_| false) {
                self.invalidate(variant);
            }
        }
    }

    /// A fully decoded edit with unchanged instance ownership has a known
    /// reverse-use closure. Other edits use the scene-revision fallback.
    pub(super) fn advance_scene(
        &mut self,
        previous: u64,
        pool: &ShapesPool,
        changed_variants: &HashSet<u32>,
    ) {
        if self.scene_revision != previous {
            return;
        }
        for &variant in changed_variants {
            self.invalidate(variant);
            for owner in pool.instances_of(variant) {
                if let Some(base) = pool.get(owner).and_then(|s| s.instance_variant) {
                    if base != variant {
                        self.invalidate(base);
                    }
                }
            }
        }
        self.scene_revision = pool.scene_revision();
    }

    /// Descendant geometry and nested swaps can change a local footprint.
    /// Exterior instance translation cannot. The reverse-use closure depends
    /// on membership, not on how far the pointer moved.
    pub(super) fn prepare_overlays(&mut self, pool: &ShapesPool, modifiers: &Modifiers) {
        self.overlay_revision = modifiers.revision();
        let membership = (pool.scene_revision(), modifiers.membership_revision());
        if self.overlay_membership == Some(membership) {
            return;
        }
        self.overlay_membership = Some(membership);
        self.overlay_variants.clear();
        self.overlay_owners.clear();
        if modifiers.is_empty() || pool.instance_count() == 0 {
            return;
        }
        self.overlay_variants =
            dependent_variant_roots(pool, modifiers.active_ids(), [], |_| false);
        for &variant in &self.overlay_variants {
            for owner in pool.instances_of(variant) {
                if pool
                    .get(owner)
                    .is_some_and(|s| s.instance_variant != Some(variant))
                {
                    self.overlay_owners.insert(owner);
                }
            }
        }
    }
}

impl super::RenderState {
    pub(super) fn text_layouts(&self) -> TextLayouts<'_> {
        TextLayouts(
            &self.text_layout,
            &self.text_override_layout,
            Some(&self.variant_bounds),
        )
    }
}

impl TextLayoutProvider for TextLayouts<'_> {
    fn instance_bounds(
        &self,
        revision: (u64, u64),
        variant: u32,
        owner: Option<u32>,
        measure: &dyn Fn() -> Option<Aabb>,
    ) -> Option<Aabb> {
        let Some(cache) = self.2 else {
            return measure();
        };
        let mut cache = cache.borrow_mut();
        let (scene, pose) = revision;
        if cache.scene_revision != scene {
            cache.local.clear();
            cache.scene_revision = scene;
        }
        // Before frame preparation a new overlay or scene has no established
        // dependency closure. Its own pose stamp keeps that read correct.
        let shared_pose = cache.overlay_membership.is_some_and(|(s, _)| s == scene)
            && pose == cache.overlay_revision
            && !cache.overlay_variants.contains(&variant)
            && !owner.is_some_and(|id| cache.overlay_owners.contains(&id));
        let stamp = if shared_pose { 0 } else { pose };
        let entry = cache
            .local
            .entry(variant)
            .or_default()
            .entry(owner)
            .or_insert_with(|| (stamp, measure()));
        if entry.0 != stamp {
            *entry = (stamp, measure());
        }
        entry.1
    }

    fn layout(&self, node_id: u32) -> Option<&CachedText> {
        self.0.get(&node_id)
    }

    /// CP-D: the occurrence layout for `(node_id, text_hash)`, baked by
    /// the current ResourceNeeds generation. `None` (a miss) makes the walk fall back to the
    /// node's own base text, so an un-overridden node paints exactly as before.
    fn layout_override(
        &self,
        node_id: u32,
        key: crate::render::text::OccurrenceTextLayoutKey,
    ) -> Option<&CachedText> {
        self.1.get(&(node_id, key))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::render::engine::assets::AssetEntry;
    use crate::render::engine::resources::pinned_assets::AssetRegistration;
    use skia_safe::surfaces;
    use std::sync::Arc;

    #[test]
    fn text_arrival_evicts_shared_containing_bounds_through_an_instance_cycle() {
        use crate::scene::shape::{Kind, Shape};

        let mut pool = ShapesPool::new();
        for id in [10, 20, 30, 40] {
            pool.upsert(Shape {
                id,
                kind: Kind::Frame,
                ..Default::default()
            });
        }
        for (id, parent, variant) in [
            (101, 20, 10),
            (102, 20, 10),
            (103, ROOT_PARENT, 10),
            (201, 30, 20),
            (202, 30, 20),
            (301, 20, 30),
            (401, ROOT_PARENT, 40),
        ] {
            pool.upsert(Shape {
                id,
                parent,
                kind: Kind::Instance,
                instance_variant: Some(variant),
                ..Default::default()
            });
        }
        let mut bounds = VariantBounds::default();
        for (variant, owner) in [
            (10, 101),
            (10, 102),
            (10, 103),
            (20, 201),
            (20, 202),
            (30, 301),
            (40, 401),
        ] {
            bounds
                .local
                .entry(variant)
                .or_default()
                .insert(Some(owner), (0, None));
        }

        bounds.invalidate_text_sources(&pool, [101, 102, 101].into_iter(), &HashSet::new());

        assert_eq!(bounds.local[&10], HashMap::from([(Some(103), (0, None))]));
        assert!(!bounds.contains(20));
        assert!(!bounds.contains(30));
        assert_eq!(bounds.local[&40], HashMap::from([(Some(401), (0, None))]));
    }

    #[test]
    fn instance_bounds_reuse_unrelated_poses_and_measure_changed_descendants() {
        use crate::scene::shape::{Kind, Shape};
        use std::cell::Cell;

        let mut pool = ShapesPool::new();
        let shape = |id, parent| Shape {
            id,
            parent,
            w: 10.,
            h: 10.,
            ..Default::default()
        };
        for variant in [10, 20] {
            pool.upsert(Shape {
                kind: Kind::Frame,
                ..shape(variant, 0)
            });
            pool.upsert(Shape {
                x: 10.,
                ..shape(variant + 1, variant)
            });
            for id in 1..=3 {
                pool.upsert(Shape {
                    kind: Kind::Instance,
                    instance_variant: Some(variant),
                    ..shape(variant * 10 + id, 0)
                });
            }
        }
        pool.upsert(shape(1, 0));
        let cache = RefCell::new(VariantBounds::default());
        let paragraphs = Default::default();
        let overrides = Default::default();
        let layouts = TextLayouts(&paragraphs, &overrides, Some(&cache));
        let measures = Cell::new(0);
        let width = |pool: &ShapesPool, modifiers: &Modifiers, variant| {
            layouts
                .instance_bounds(
                    (pool.scene_revision(), modifiers.revision()),
                    variant,
                    None,
                    &|| {
                        measures.set(measures.get() + 1);
                        crate::render::subtree_paint_bounds::instance_content_bounds(
                            pool, variant, None, modifiers, &layouts,
                        )
                    },
                )
                .unwrap()
                .w
        };
        let mut modifiers = Modifiers::default();
        assert_eq!(width(&pool, &modifiers, 10), 20.);
        assert_eq!(width(&pool, &modifiers, 20), 20.);
        modifiers.set_translation_group(&[1], 5., 0.);
        for x in [5., 15., 25.] {
            modifiers.update_translation_group(x, 0.);
            cache.borrow_mut().prepare_overlays(&pool, &modifiers);
            assert_eq!(width(&pool, &modifiers, 10), 20.);
            assert_eq!(width(&pool, &modifiers, 20), 20.);
            assert_eq!(measures.get(), 2);
        }
        modifiers.set_translation_group(&[11], 30., 0.);
        cache.borrow_mut().prepare_overlays(&pool, &modifiers);
        assert_eq!(width(&pool, &modifiers, 10), 50.);
        assert_eq!(width(&pool, &modifiers, 20), 20.);
        assert_eq!(measures.get(), 3);
        modifiers.clean();
        cache.borrow_mut().prepare_overlays(&pool, &modifiers);
        assert_eq!(width(&pool, &modifiers, 10), 20.);
        assert_eq!(width(&pool, &modifiers, 20), 20.);
        assert_eq!(measures.get(), 4);
        let before = pool.scene_revision();
        pool.upsert(Shape {
            x: 40.,
            ..shape(21, 20)
        });
        cache
            .borrow_mut()
            .advance_scene(before, &pool, &HashSet::from([20]));
        cache.borrow_mut().prepare_overlays(&pool, &modifiers);
        assert_eq!(width(&pool, &modifiers, 20), 50.);
        assert_eq!(width(&pool, &modifiers, 10), 20.);
        assert_eq!(measures.get(), 5);
    }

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
                registration: Arc::new(AssetRegistration::rgba(vec![0; 4], 1, 1)),
                cpu_source: Some(cpu),
                native_px: (400, 300),
                cpu_levels: Vec::new(),
                detail: None,
                gpu_texture: Some(gpu),
                mipmapped: true,
                upload_px: (40, 30),
                target_px: (40, 30),
                last_used: 0,
                export_native_px: None,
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
