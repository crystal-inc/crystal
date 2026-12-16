// Budgeted snapshot pool (phase 8d.3): the ONE `makeImageSnapshot`-backed
// texture cache instance/variant snapshots allocate from. (Effect leaves were a
// second consumer until audit BLOK 4 / P4: effects now bake INTO tiles via the
// bleed scratch, so the per-leaf snapshot slot is gone.)
//
// WHAT IT CACHES. A `key → CachedSnapshot { image, step, bytes, last_used }` map.
// Each entry is a Skia GPU `Image` (`surface.image_snapshot()`) of some painted
// thing, baked at a quantized `step` (the zoom-stepped resolution, see
// `stepped_snapshot_step`), with its exact VRAM `bytes` recorded at bake (so 8b
// cross-pool eviction can sum a sub-budget without re-deriving) and a `last_used`
// frame stamp (the LRU key). A SEPARATE `content_version` field guards content
// staleness (see `get_or_bake`).
//
// ZOOM-STEPPED RESOLUTION. `makeImageSnapshot` bakes at the current size
// ignoring later scale, so a 1×-baked snapshot looks blurry once zoomed in. We
// bake HIGHER when zoomed in, but step the resolution to the coarse `ZOOM_LADDER`
// band (constant WITHIN a band → NO re-bake mid-zoom, only on a step crossing),
// clamped to `MAX_SNAPSHOT_RESOLUTION` and × dpr. Between steps the snapshot is
// blitted (scaled), so it is slightly soft when zoomed within a band.
//
// 4096² CAP (ported `MAX_CACHE_TEXTURE_PX` + `cacheBoundsWithinCap`). A snapshot's
// device dimension (the padded box × step) must be ≤ `MAX_SNAPSHOT_TEXTURE_PX`:
// above the cap the consumer FALLS BACK to the live path (no cache). `fits_cap`
// is the pure predicate the consumer checks before asking the pool to bake.
//
// BUDGET + EVICTION. The pool tracks its own `byte_usage()` (Σ entry bytes), wired
// into the 8b `VramBudget` accounting the SAME way the tile pool / instance cache
// are (their `Budgeted::Yes` surfaces already land in Skia's `resource_bytes`, the
// GATE number): `vram_report` adds a `snapshot_est` term, and 8b.2's cross-pool
// eviction sheds cold snapshots via the `Level2Layers`/snapshot hook. `evict_lru`
// drops the coldest entries until under a byte target (the priority-eviction call
// site picks which).

use std::collections::HashMap;

use skia_safe::Image;

/// Hard cap on a snapshot's device pixel dimension (Skia / the GPU clamp/fail
/// above ~4096²). A padded effect box
/// whose device size exceeds this in either axis falls back to the live filter.
pub const MAX_SNAPSHOT_TEXTURE_PX: f32 = 4096.0;

/// Clamp on the stepped snapshot resolution so a deep zoom never demands an
/// enormous texture.
pub const MAX_SNAPSHOT_RESOLUTION: f32 = 4.0;

/// The snapshot resolution for a viewport `scale` × `dpr`:
///   * invalid scale (0 / NaN / ∞) → the 1× step (a degenerate viewport never
///     demands a giant or zero-resolution texture);
///   * below 1× the snapshot is already oversampled → floor at the 1× step
///     (a downscaled blit looks good; no re-bake churn on zoom-out);
///   * at-or-above 1× the EXACT settled scale IS the step: the same anchor
///     tiles bake at after a settle re-tile, so a settled instance is exactly
///     as sharp as the tiles around it. The caller passes the DEBOUNCED
///     `bake_scale` (which moves only on settle / the mid-sweep stretch cap),
///     so a continuous zoom sweep still re-bakes nothing: the debounce lives
///     in the INPUT, not in a ladder quantization here. (The old ladder band
///     left an intra-band settle (zoom 1.5 on the [1,2) band) baked at 1.0
///     and stretched 1.5×: visibly soft against pixel-exact tiles, snapping
///     sharp only at a band crossing, the reported sharpness pulsing.)
///   * clamped to `MAX_SNAPSHOT_RESOLUTION`, then × dpr so the bake matches the
///     physical pixel grid.
///
/// The returned value is the device factor a snapshot bakes at: the SAME number
/// the entry stores as its `step` and the consumer compares against to detect a
/// step change (re-bake trigger).
pub fn stepped_snapshot_step(scale: f32, dpr: f32) -> f32 {
    let dpr = if dpr > 0.0 { dpr } else { 1.0 };
    if !scale.is_finite() || scale <= 0.0 {
        return dpr; // 1× step × dpr
    }
    let step = if scale < 1.0 { 1.0 } else { scale };
    step.min(MAX_SNAPSHOT_RESOLUTION) * dpr
}

/// Would a padded box of `padded_w × padded_h` local units, baked at device
/// `step`, stay within the GPU texture cap? The device dimension is `padded × step`, and above
/// `MAX_SNAPSHOT_TEXTURE_PX` in either axis Skia clamps/fails, so the consumer
/// falls back to the live path. The caller passes the box ALREADY padded by the
/// effect reach on every side (`+ painted_outset × 2`).
pub fn fits_cap(padded_w: f32, padded_h: f32, step: f32) -> bool {
    let dev_w = padded_w * step;
    let dev_h = padded_h * step;
    dev_w <= MAX_SNAPSHOT_TEXTURE_PX && dev_h <= MAX_SNAPSHOT_TEXTURE_PX
}

/// The key identifying a cached snapshot. One variant per consumer of the pool;
/// a future consumer (e.g. level-2 layers, 8d.2a) adds its own. Keeping them in
/// ONE enum keyed map is what makes the pool a single budgeted allocator rather
/// than independent maps.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum SnapshotKey {
    /// A RESOLVED-INSTANCE baked subtree snapshot (8d.3 + B.1a). Keyed by the
    /// interned `variant_id` an instance's `instance_variant` references AND a
    /// `props_hash`: a stable digest of the instance's component-property values
    /// over the subset ACTUALLY referenced by the variant subtree.
    ///
    /// * `props_hash == 0` (the ZERO-OVERRIDE key): every instance of the variant
    ///   with no (referenced) override SHARES this one snapshot (TS parity: one
    ///   texture per variant; today's fast path, common case UNCHANGED).
    /// * `props_hash != 0`, one distinct OVERRIDE GROUP: instances with the same
    ///   referenced values share ONE bake, instances with DIFFERENT values get
    ///   distinct snapshots (so instance A can hide a child while instance B shows
    ///   it: the whole point of B.1a).
    ///
    /// Content staleness is driven by `apply_deltas` invalidating EVERY key of a
    /// variant (`invalidate_variant`) when the variant OR any descendant is touched
    /// (ancestor-walk via `invalidated_variant_ids`), so `content_version` stays a
    /// constant 0: the `step` (zoom band) is the re-bake key (a zoom-step crossing
    /// bakes sharper).
    ResolvedInstance { variant_id: u32, props_hash: u64 },
    /// A node's subtree baked as the input of its PROGRAM EFFECTS (P3), for the
    /// canvas occurrence the tiles draw. `step` is the bake density (image
    /// pixels per node-local unit) and `content_version` the node's content
    /// stamp, or, while a live program needs it, the logical frame.
    ProgramEffect { node_id: u32 },
}

/// One cached snapshot: the baked GPU `Image`, the device `step` it was baked at
/// (a step crossing re-bakes), the `content_version` it was baked from (a content
/// change re-bakes), its exact VRAM `bytes` (the SAME `w × h × 4` RGBA8 the
/// snapshot surface occupies, for the 8b sub-budget), and the `last_used` frame
/// (the LRU key for cross-pool eviction).
struct CachedSnapshot {
    image: Image,
    step: f32,
    content_version: u64,
    bytes: usize,
    last_used: u64,
    /// Marks an authored effect input that an instance must not reuse.
    contains_component_set_outline: bool,
}

/// The unified, byte-accounted snapshot pool (decision 2). All three snapshot
/// consumers allocate from this ONE map so total snapshot VRAM has a single
/// owner the 8b budget + eviction see.
#[derive(Default)]
pub struct SnapshotPool {
    entries: HashMap<SnapshotKey, CachedSnapshot>,
    /// Running Σ of every entry's `bytes`: the pool's own byte usage, kept in
    /// lockstep with `entries` (added on insert, subtracted on remove) so
    /// `byte_usage()` is O(1) and `vram_report` can sum a snapshot sub-budget.
    bytes: usize,
}

impl SnapshotPool {
    pub fn new() -> Self {
        Self::default()
    }

    /// The pool's total byte usage (Σ entry bytes). Wired into `vram_report`'s
    /// per-pool attributed estimate (the `snapshot_est` term): the snapshots
    /// already live in Skia's `resource_bytes` (the GATE number), this is the
    /// attributed split, mirroring `tile_est` / `instance_est`.
    pub fn byte_usage(&self) -> usize {
        self.bytes
    }

    /// Number of cached snapshots (diagnostic + tests).
    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// DIAGNOSTIC: number of cached `ResolvedInstance` snapshots, the share
    /// reported as `instance_est`. Counts every override group + the zero-override
    /// key, so a variant with N distinct override groups contributes N.
    pub fn variant_count(&self) -> usize {
        self.entries
            .keys()
            .filter(|k| matches!(k, SnapshotKey::ResolvedInstance { .. }))
            .count()
    }

    /// Actual retained variant ownership, including roots with no current instance
    /// references. Multiple property groups may yield the same variant identity.
    pub(crate) fn retained_variant_ids(&self) -> impl Iterator<Item = u32> + '_ {
        self.retained_instance_groups().map(|(variant, _)| variant)
    }

    pub(crate) fn retained_instance_groups(&self) -> impl Iterator<Item = (u32, u64)> + '_ {
        self.entries.keys().filter_map(|key| match key {
            SnapshotKey::ResolvedInstance {
                variant_id,
                props_hash,
            } => Some((*variant_id, *props_hash)),
            SnapshotKey::ProgramEffect { .. } => None,
        })
    }

    /// Whether `key` has a LIVE snapshot valid at `(step, content_version)`, i.e.
    /// the next `get_or_bake` would HIT (no re-bake). The cache-hit predicate the
    /// effect-leaf test asserts: a second paint of the same tile at the same step
    /// + content is a hit.
    pub fn is_valid(&self, key: SnapshotKey, step: f32, content_version: u64) -> bool {
        self.entries
            .get(&key)
            .is_some_and(|e| e.step == step && e.content_version == content_version)
    }

    /// Get the cached snapshot for `key` if it's VALID at `(step, content_version)`,
    /// else bake a fresh one via `bake` and cache it. The re-bake decision (THIS
    /// task's correctness core):
    ///   * VALID (same `step` AND same `content_version`) → return the cached
    ///     `Image`, stamp it `last_used = frame` (LRU), NO bake (a pan/move within
    ///     the same band reuses: the snapshot translates for free at the blit);
    ///   * STALE (`step` changed, a zoom-step crossing, OR `content_version`
    ///     changed: a delta touched the node's geometry/fills/strokes/effects) →
    ///     drop the old entry, run `bake` to produce `(image, bytes)`, cache it.
    ///
    /// `bake` returns `None` when the snapshot can't be produced (GPU alloc
    /// failure): the pool then holds no entry for `key` and the caller falls back
    /// to the live path this frame, retrying next frame. Returns the cached
    /// `Image` on success (a cheap ref-counted GPU handle, not a copy), `None` on
    /// a failed bake.
    pub fn get_or_bake(
        &mut self,
        key: SnapshotKey,
        step: f32,
        content_version: u64,
        frame: u64,
        bake: impl FnOnce() -> Option<(Image, usize)>,
    ) -> Option<&Image> {
        self.get_or_bake_entry(key, step, content_version, frame, || {
            bake().map(|(image, bytes)| (image, bytes, false))
        })
        .map(|entry| &entry.image)
    }

    /// Get or bake an authored program-effect input and report whether it
    /// contains a Component Set outline.
    pub(crate) fn get_or_bake_program_effect(
        &mut self,
        node_id: u32,
        step: f32,
        content_version: u64,
        frame: u64,
        bake: impl FnOnce() -> Option<(Image, usize, bool)>,
    ) -> Option<(&Image, bool)> {
        self.get_or_bake_entry(
            SnapshotKey::ProgramEffect { node_id },
            step,
            content_version,
            frame,
            bake,
        )
        .map(|entry| (&entry.image, entry.contains_component_set_outline))
    }

    fn get_or_bake_entry(
        &mut self,
        key: SnapshotKey,
        step: f32,
        content_version: u64,
        frame: u64,
        bake: impl FnOnce() -> Option<(Image, usize, bool)>,
    ) -> Option<&CachedSnapshot> {
        if self.is_valid(key, step, content_version) {
            let entry = self.entries.get_mut(&key).expect("checked just above");
            entry.last_used = frame;
            return Some(entry);
        }

        // STALE or absent: drop the old bytes, bake fresh.
        if let Some(old) = self.entries.remove(&key) {
            self.bytes -= old.bytes;
        }
        let (image, bytes, contains_component_set_outline) = bake()?;
        self.bytes += bytes;
        self.entries.insert(
            key,
            CachedSnapshot {
                image,
                step,
                content_version,
                bytes,
                last_used: frame,
                contains_component_set_outline,
            },
        );
        Some(self.entries.get(&key).expect("just inserted"))
    }

    /// Peek the cached `Image` for `key` IGNORING step / content_version: the
    /// stale-but-present fallback for the budget-deferred + mid-zoom-sweep snapshot
    /// branches (#1-instance). When the snapshot for the CURRENT step isn't ready
    /// (a zoom band just changed and the re-bake is deferred / suppressed mid-sweep),
    /// an instance blits whatever step it LAST baked at: slightly soft, but never a
    /// BLANK flash. Stamps `last_used = frame` so the fallback we're actively showing
    /// isn't LRU-evicted out from under the pending re-bake. Crucially, unlike
    /// `get_or_bake` (which DROPS a stale entry before re-baking), `peek_any` KEEPS
    /// it, so the fallback survives until the real re-bake replaces it. `None` only
    /// when the key has NEVER baked (nothing to fall back to → genuinely blank).
    pub fn peek_any(&mut self, key: SnapshotKey, frame: u64) -> Option<&Image> {
        let entry = self.entries.get_mut(&key)?;
        entry.last_used = frame;
        Some(&entry.image)
    }

    /// Drop the cached snapshot for `key` (a content-change invalidation). No-op
    /// when absent. The delta-apply touched-set drives this: a touched variant
    /// subtree drops its snapshot.
    pub fn invalidate(&mut self, key: SnapshotKey) {
        if let Some(old) = self.entries.remove(&key) {
            self.bytes -= old.bytes;
        }
    }

    /// Drop EVERY `ResolvedInstance` entry of `variant_id` regardless of
    /// `props_hash` (B.1a: a variant content change stales ALL its override
    /// groups, not just the zero-override key). The delta-apply invalidation
    /// path drives this. Keeps the byte accounting in lockstep.
    pub fn invalidate_variant(&mut self, variant_id: u32) {
        let drop: Vec<SnapshotKey> = self
            .entries
            .keys()
            .filter(|k| matches!(k, SnapshotKey::ResolvedInstance { variant_id: v, .. } if *v == variant_id))
            .copied()
            .collect();
        for key in drop {
            if let Some(old) = self.entries.remove(&key) {
                self.bytes -= old.bytes;
            }
        }
    }

    /// Drop every `ResolvedInstance` entry whose `variant_id` FAILS `keep` (8d.3):
    /// the pre-pass passes "is this variant still referenced by some instance?", so
    /// a variant whose every instance was deleted / re-pointed drops ALL its groups
    /// in one pass (retention is by variant reference, independent of props_hash).
    /// Keeps the byte accounting in lockstep.
    pub fn retain_variants(&mut self, keep: impl Fn(u32) -> bool) {
        let drop: Vec<SnapshotKey> = self
            .entries
            .keys()
            .filter(|k| matches!(k, SnapshotKey::ResolvedInstance { variant_id, .. } if !keep(*variant_id)))
            .copied()
            .collect();
        for key in drop {
            if let Some(old) = self.entries.remove(&key) {
                self.bytes -= old.bytes;
            }
        }
    }

    /// The step `key`'s cached snapshot was baked at, if one is cached.
    pub fn step_of(&self, key: SnapshotKey) -> Option<f32> {
        self.entries.get(&key).map(|e| e.step)
    }

    /// Σ bytes of the `ProgramEffect` entries: the attributed program-effect
    /// bake VRAM share.
    pub fn program_effect_byte_usage(&self) -> usize {
        self.entries
            .iter()
            .filter(|(k, _)| matches!(k, SnapshotKey::ProgramEffect { .. }))
            .map(|(_, e)| e.bytes)
            .sum()
    }

    /// Σ bytes of the `ResolvedInstance` entries (8d.3): the attributed
    /// instance-snapshot VRAM share (with `ResolvedInstance` as the pool's one
    /// consumer this equals `byte_usage()`; kept as the explicit `instance_est`
    /// source).
    pub fn variant_byte_usage(&self) -> usize {
        self.entries
            .iter()
            .filter(|(k, _)| matches!(k, SnapshotKey::ResolvedInstance { .. }))
            .map(|(_, e)| e.bytes)
            .sum()
    }

    /// Drop EVERY cached snapshot (a BULK delta). Resets the byte accounting.
    pub fn clear(&mut self) {
        self.entries.clear();
        self.bytes = 0;
    }

    /// Evict snapshots LRU-oldest-first until at least `need` bytes are freed (or
    /// none remain), keeping every entry in `keep` (the WARM set: referenced by a
    /// visible node this frame). Returns the bytes freed + the count dropped. The
    /// 8b.2 cross-pool eviction calls this at the `Level2Layers`/snapshot priority
    /// slot. A `keep` filter that excludes nothing makes it a pure LRU sweep.
    pub fn evict_lru(
        &mut self,
        need: usize,
        keep: impl Fn(&SnapshotKey) -> bool,
        frame: u64,
    ) -> (usize, u32) {
        // Candidates: not in `keep`, oldest `last_used` first. A snapshot used
        // THIS frame (last_used == frame) is never a candidate (it's warm).
        let mut cold: Vec<(SnapshotKey, u64, usize)> = self
            .entries
            .iter()
            .filter(|(k, e)| !keep(k) && e.last_used != frame)
            .map(|(k, e)| (*k, e.last_used, e.bytes))
            .collect();
        cold.sort_by_key(|&(_, last_used, _)| last_used);

        let mut freed = 0;
        let mut dropped = 0;
        for (key, _, bytes) in cold {
            if freed >= need {
                break;
            }
            if self.entries.remove(&key).is_some() {
                self.bytes -= bytes;
                freed += bytes;
                dropped += 1;
            }
        }
        (freed, dropped)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use skia_safe::{surfaces, Color};

    /// A solid `w`×`h` snapshot of one color, standing in for a baked
    /// shape+effects image. Returns `(image, bytes)` like a real bake.
    fn solid_snapshot(w: i32, h: i32, color: Color) -> (Image, usize) {
        let mut surface = surfaces::raster_n32_premul((w, h)).expect("raster surface");
        surface.canvas().clear(color);
        let image = surface.image_snapshot();
        (image, (w as usize) * (h as usize) * 4)
    }

    // ── stepped_snapshot_step (exact settled scale; debounce lives in the input) ──

    #[test]
    fn step_below_one_floors_at_one_times_dpr() {
        // Below 1× the snapshot is already oversampled → the 1× step (× dpr).
        assert_eq!(stepped_snapshot_step(0.3, 1.0), 1.0);
        assert_eq!(stepped_snapshot_step(0.3, 2.0), 2.0);
        // A zoomed-far-out 0.05 still floors at the 1× step.
        assert_eq!(stepped_snapshot_step(0.05, 1.0), 1.0);
    }

    #[test]
    fn step_at_or_above_one_is_the_exact_scale() {
        // At-or-above 1× the EXACT scale is the step; the same anchor tiles
        // bake at after a settle re-tile, so a settled instance is exactly as
        // sharp as the tiles around it (the old ladder band left an intra-band
        // settle soft: 1.4 baked at 1.0 and stretched, the sharpness pulsing).
        assert_eq!(stepped_snapshot_step(1.0, 1.0), 1.0);
        assert_eq!(stepped_snapshot_step(1.4, 1.0), 1.4);
        assert_eq!(stepped_snapshot_step(2.5, 1.0), 2.5);
        assert_eq!(stepped_snapshot_step(5.0, 1.0), 4.0); // clamped at MAX_RES 4
        assert_eq!(stepped_snapshot_step(9.0, 1.0), 4.0);
    }

    #[test]
    fn step_multiplies_by_dpr() {
        // The (capped) scale × dpr: 2.5 on a dpr-2 display bakes at 5.
        assert_eq!(stepped_snapshot_step(2.5, 2.0), 5.0);
    }

    #[test]
    fn step_tracks_the_debounced_input_not_a_ladder() {
        // The debounce is the CALLER's (bake_scale moves only on settle / the
        // mid-sweep stretch cap): the step itself tracks the input exactly, so
        // two different settled scales give two different steps (a re-bake), and
        // the SAME settled scale gives the same step (no churn).
        assert_eq!(stepped_snapshot_step(1.5, 1.0), 1.5);
        assert_ne!(
            stepped_snapshot_step(1.5, 1.0),
            stepped_snapshot_step(1.6, 1.0)
        );
        assert_eq!(
            stepped_snapshot_step(1.5, 1.0),
            stepped_snapshot_step(1.5, 1.0)
        );
    }

    #[test]
    fn step_invalid_scale_bakes_at_one() {
        assert_eq!(stepped_snapshot_step(0.0, 1.0), 1.0);
        assert_eq!(stepped_snapshot_step(f32::NAN, 1.0), 1.0);
        assert_eq!(stepped_snapshot_step(f32::INFINITY, 2.0), 2.0);
    }

    // ── fits_cap (ported cacheBoundsWithinCap) ───────────────────────────────

    #[test]
    fn fits_cap_within_and_over_the_4096_limit() {
        // 100×100 padded box at step 1 → 100 device px, well within 4096.
        assert!(fits_cap(100.0, 100.0, 1.0));
        // 2000×2000 at step 2 → 4000 device px, just within.
        assert!(fits_cap(2000.0, 2000.0, 2.0));
        // 2049×100 at step 2 → 4098 device px wide → OVER → falls back to live.
        assert!(!fits_cap(2049.0, 100.0, 2.0));
        // Exactly 4096 device px is within (≤ cap).
        assert!(fits_cap(4096.0, 4096.0, 1.0));
    }

    // ── SnapshotPool: hit / re-bake / invalidate / byte accounting ───────────

    #[test]
    fn caches_then_rebakes_on_content_or_step_change_and_releases_the_bytes() {
        let mut pool = SnapshotPool::new();
        let key = SnapshotKey::ResolvedInstance {
            variant_id: 42,
            props_hash: 0,
        };
        let other = SnapshotKey::ResolvedInstance {
            variant_id: 2,
            props_hash: 0,
        };

        let original = pool
            .get_or_bake(key, 1.0, 0, 1, || Some(solid_snapshot(64, 64, Color::RED)))
            .expect("first bake")
            .unique_id();
        assert_eq!(pool.len(), 1);
        assert_eq!(pool.byte_usage(), 64 * 64 * 4);
        assert!(pool.is_valid(key, 1.0, 0));
        let hit = pool
            .get_or_bake(key, 1.0, 0, 2, || {
                panic!("existing content and step must not rebake")
            })
            .expect("cache hit");
        assert_eq!(hit.unique_id(), original);
        assert_eq!(pool.entries[&key].last_used, 2);

        assert!(pool
            .get_or_bake(other, 1.0, 0, 2, || Some(solid_snapshot(
                20,
                20,
                Color::BLUE
            )))
            .is_some());
        assert_eq!(pool.byte_usage(), (64 * 64 + 20 * 20) * 4);

        assert!(!pool.is_valid(key, 1.0, 1));
        let changed = pool
            .get_or_bake(key, 1.0, 1, 3, || Some(solid_snapshot(32, 32, Color::BLUE)))
            .expect("content change must rebake");
        assert_eq!(changed.width(), 32);
        assert_ne!(changed.unique_id(), original);
        assert!(pool.is_valid(key, 1.0, 1));
        assert_eq!(pool.byte_usage(), (32 * 32 + 20 * 20) * 4);

        // A live instance remains at content version 0 while the zoom step changes.
        assert!(!pool.is_valid(other, 2.0, 0));
        let zoomed = pool
            .get_or_bake(other, 2.0, 0, 4, || {
                Some(solid_snapshot(48, 48, Color::GREEN))
            })
            .expect("zoom step change must rebake");
        assert_eq!(zoomed.width(), 48);
        assert!(pool.is_valid(other, 2.0, 0));
        assert!(pool.is_valid(key, 1.0, 1));
        assert_eq!(pool.byte_usage(), (32 * 32 + 48 * 48) * 4);

        pool.invalidate(other);
        assert_eq!(pool.len(), 1);
        assert_eq!(pool.byte_usage(), 32 * 32 * 4);
        assert!(!pool.is_valid(other, 2.0, 0));
        pool.invalidate(key);
        assert_eq!(pool.len(), 0);
        assert_eq!(pool.byte_usage(), 0);
        assert!(!pool.is_valid(key, 1.0, 1));
    }

    #[test]
    fn failed_bake_caches_nothing_and_falls_back() {
        // A GPU alloc failure (bake → None) leaves no entry: the caller falls
        // back to the live path and retries next frame.
        let mut pool = SnapshotPool::new();
        let key = SnapshotKey::ResolvedInstance {
            variant_id: 3,
            props_hash: 0,
        };
        let got = pool.get_or_bake(key, 1.0, 0, 1, || None);
        assert!(got.is_none());
        assert_eq!(pool.len(), 0);
        assert!(!pool.is_valid(key, 1.0, 0));
    }

    #[test]
    fn evict_lru_sheds_coldest_first_and_keeps_warm() {
        let mut pool = SnapshotPool::new();
        // Three snapshots, stamped at increasing frames → 1 is coldest.
        pool.get_or_bake(
            SnapshotKey::ResolvedInstance {
                variant_id: 1,
                props_hash: 0,
            },
            1.0,
            0,
            1,
            || Some(solid_snapshot(50, 50, Color::RED)),
        );
        pool.get_or_bake(
            SnapshotKey::ResolvedInstance {
                variant_id: 2,
                props_hash: 0,
            },
            1.0,
            0,
            2,
            || Some(solid_snapshot(50, 50, Color::BLUE)),
        );
        pool.get_or_bake(
            SnapshotKey::ResolvedInstance {
                variant_id: 3,
                props_hash: 0,
            },
            1.0,
            0,
            3,
            || Some(solid_snapshot(50, 50, Color::GREEN)),
        );
        let entry_bytes = 50 * 50 * 4;
        // Need to free one entry; keep nothing warm; frame past all stamps.
        let (freed, dropped) = pool.evict_lru(1, |_| false, 10);
        assert_eq!(dropped, 1);
        assert_eq!(freed, entry_bytes);
        // The COLDEST (leaf 1, last_used 1) is gone; 2 and 3 remain.
        assert!(!pool.is_valid(
            SnapshotKey::ResolvedInstance {
                variant_id: 1,
                props_hash: 0
            },
            1.0,
            0
        ));
        assert!(pool.is_valid(
            SnapshotKey::ResolvedInstance {
                variant_id: 2,
                props_hash: 0
            },
            1.0,
            0
        ));
        assert!(pool.is_valid(
            SnapshotKey::ResolvedInstance {
                variant_id: 3,
                props_hash: 0
            },
            1.0,
            0
        ));
    }

    #[test]
    fn program_effect_bakes_share_the_pool_budget() {
        let mut pool = SnapshotPool::new();
        let variant = SnapshotKey::ResolvedInstance {
            variant_id: 7,
            props_hash: 0,
        };
        let effect = SnapshotKey::ProgramEffect { node_id: 7 };
        pool.get_or_bake(variant, 1.0, 0, 1, || {
            Some(solid_snapshot(4, 4, Color::RED))
        });
        pool.get_or_bake(effect, 1.0, 3, 1, || {
            Some(solid_snapshot(8, 8, Color::BLUE))
        });
        assert_eq!(pool.byte_usage(), 4 * 4 * 4 + 8 * 8 * 4);
        assert_eq!(pool.program_effect_byte_usage(), 8 * 8 * 4);
        assert_eq!(pool.retained_variant_ids().collect::<Vec<_>>(), vec![7]);
        assert_eq!(pool.variant_count(), 1);
        // A new content stamp re-bakes; the same one hits.
        assert!(pool.is_valid(effect, 1.0, 3));
        assert!(!pool.is_valid(effect, 1.0, 4));
        // The eviction slot that protects variants sheds the effect bake.
        let (freed, dropped) =
            pool.evict_lru(1, |k| matches!(k, SnapshotKey::ResolvedInstance { .. }), 2);
        assert_eq!((freed, dropped), (8 * 8 * 4, 1));
        pool.get_or_bake(effect, 1.0, 3, 3, || {
            Some(solid_snapshot(8, 8, Color::BLUE))
        });
        pool.invalidate(effect);
        assert_eq!(pool.program_effect_byte_usage(), 0);
        assert_eq!(pool.byte_usage(), 4 * 4 * 4);
    }

    #[test]
    fn program_effect_outline_metadata_follows_the_cached_image() {
        let mut pool = SnapshotPool::new();
        let (_, contains_outline) = pool
            .get_or_bake_program_effect(7, 1.0, 3, 1, || {
                let (image, bytes) = solid_snapshot(8, 8, Color::BLUE);
                Some((image, bytes, true))
            })
            .expect("effect bake");
        assert!(contains_outline);

        let (_, contains_outline) = pool
            .get_or_bake_program_effect(7, 1.0, 3, 2, || panic!("cache hit"))
            .expect("cached effect");
        assert!(contains_outline);

        let (_, contains_outline) = pool
            .get_or_bake_program_effect(7, 1.0, 4, 3, || {
                let (image, bytes) = solid_snapshot(8, 8, Color::BLUE);
                Some((image, bytes, false))
            })
            .expect("effect rebake");
        assert!(!contains_outline);
        assert_eq!(pool.byte_usage(), 8 * 8 * 4);
    }

    #[test]
    fn retain_variants_drops_unreferenced_variants_only() {
        // A variant whose instances all left (keep → false) drops; a still-
        // referenced variant AND every effect leaf are untouched.
        let mut pool = SnapshotPool::new();
        pool.get_or_bake(
            SnapshotKey::ResolvedInstance {
                variant_id: 1,
                props_hash: 0,
            },
            1.0,
            0,
            1,
            || Some(solid_snapshot(10, 10, Color::RED)),
        );
        pool.get_or_bake(
            SnapshotKey::ResolvedInstance {
                variant_id: 2,
                props_hash: 0,
            },
            1.0,
            0,
            1,
            || Some(solid_snapshot(10, 10, Color::BLUE)),
        );
        // Keep only variant 1; variant 2 is unreferenced.
        pool.retain_variants(|id| id == 1);
        assert!(
            pool.is_valid(
                SnapshotKey::ResolvedInstance {
                    variant_id: 1,
                    props_hash: 0
                },
                1.0,
                0
            ),
            "referenced variant kept"
        );
        assert!(
            !pool.is_valid(
                SnapshotKey::ResolvedInstance {
                    variant_id: 2,
                    props_hash: 0
                },
                1.0,
                0
            ),
            "unreferenced variant dropped"
        );
        assert_eq!(
            pool.byte_usage(),
            10 * 10 * 4,
            "byte accounting tracks the drop"
        );
    }

    #[test]
    fn peek_any_keeps_and_stamps_a_stale_snapshot_as_a_soft_fallback() {
        // Between zoom steps the current snapshot can be stale. Keep showing
        // the cached image and mark it in use until the replacement is ready.
        let mut pool = SnapshotPool::new();
        let key = SnapshotKey::ResolvedInstance {
            variant_id: 1,
            props_hash: 0,
        };
        let missing = SnapshotKey::ResolvedInstance {
            variant_id: 2,
            props_hash: 0,
        };
        let original = pool
            .get_or_bake(key, 1.0, 0, 1, || Some(solid_snapshot(20, 20, Color::RED)))
            .expect("first bake")
            .unique_id();

        assert!(!pool.is_valid(key, 2.0, 0), "stale at the new step");
        assert_eq!(
            pool.peek_any(key, 9)
                .expect("fallback must be visible")
                .unique_id(),
            original
        );
        assert_eq!(pool.len(), 1, "peek never evicts");
        assert_eq!(
            pool.entries[&key].last_used, 9,
            "fallback is warm this frame"
        );
        assert!(
            pool.is_valid(key, 1.0, 0),
            "entry remains valid at its old step"
        );
        assert!(pool.peek_any(missing, 9).is_none());
    }

    #[test]
    fn evict_lru_keep_filter_protects_kept_keys() {
        // The eviction `keep` closure protects selected keys (the warm-variant
        // filter) while shedding the cold rest: the cross-pool priority order.
        let mut pool = SnapshotPool::new();
        pool.get_or_bake(
            SnapshotKey::ResolvedInstance {
                variant_id: 1,
                props_hash: 0,
            },
            1.0,
            0,
            1,
            || Some(solid_snapshot(50, 50, Color::RED)),
        );
        pool.get_or_bake(
            SnapshotKey::ResolvedInstance {
                variant_id: 2,
                props_hash: 0,
            },
            1.0,
            0,
            1,
            || Some(solid_snapshot(50, 50, Color::BLUE)),
        );
        // Evict cold entries but keep variant 2 (warm). Frame past the stamps.
        let (freed, dropped) = pool.evict_lru(
            usize::MAX,
            |k| {
                matches!(
                    k,
                    SnapshotKey::ResolvedInstance {
                        variant_id: 2,
                        props_hash: 0
                    }
                )
            },
            10,
        );
        assert_eq!(
            dropped, 1,
            "only the cold unprotected variant is a candidate"
        );
        assert_eq!(freed, 50 * 50 * 4);
        assert!(
            !pool.is_valid(
                SnapshotKey::ResolvedInstance {
                    variant_id: 1,
                    props_hash: 0
                },
                1.0,
                0
            ),
            "cold variant shed"
        );
        assert!(
            pool.is_valid(
                SnapshotKey::ResolvedInstance {
                    variant_id: 2,
                    props_hash: 0
                },
                1.0,
                0
            ),
            "kept variant protected"
        );
    }

    #[test]
    fn evict_lru_never_sheds_a_warm_or_this_frame_entry() {
        let mut pool = SnapshotPool::new();
        pool.get_or_bake(
            SnapshotKey::ResolvedInstance {
                variant_id: 1,
                props_hash: 0,
            },
            1.0,
            0,
            5,
            || Some(solid_snapshot(50, 50, Color::RED)),
        );
        pool.get_or_bake(
            SnapshotKey::ResolvedInstance {
                variant_id: 2,
                props_hash: 0,
            },
            1.0,
            0,
            5,
            || Some(solid_snapshot(50, 50, Color::BLUE)),
        );
        // Both used THIS frame (5) → neither is a candidate even under pressure.
        let (freed, dropped) = pool.evict_lru(usize::MAX, |_| false, 5);
        assert_eq!(dropped, 0);
        assert_eq!(freed, 0);
        assert_eq!(pool.len(), 2);
    }
}
