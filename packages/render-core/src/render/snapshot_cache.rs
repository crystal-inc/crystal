// Unified snapshot pool (phase 8d.1): the ONE budgeted `makeImageSnapshot`-backed
// texture cache that level-2 layer caching (8d.2a), effect-leaf caching (THIS
// task), and instance snapshots (8d.3) all allocate from — decision 2 (structural):
// NOT three independent snapshot maps.
//
// WHAT IT CACHES. A `key → CachedSnapshot { image, step, bytes, last_used }` map.
// Each entry is a Skia GPU `Image` (`surface.image_snapshot()`) of some painted
// thing, baked at a quantized `step` (the zoom-stepped resolution, see
// `stepped_snapshot_step`), with its exact VRAM `bytes` recorded at bake (so 8b
// cross-pool eviction can sum a sub-budget without re-deriving) and a `last_used`
// frame stamp (the LRU key). The KEY identifies the cached thing; for effect
// leaves (this task's consumer) it's `SnapshotKey::EffectLeaf(node_id)` and a
// SEPARATE `content_version` field guards content staleness (see `get_or_bake`).
//
// ZOOM-STEPPED RESOLUTION (ported from PixiJS `shapes/applyEffects.ts`
// `steppedCacheResolution`). `makeImageSnapshot` bakes at the CURRENT size
// ignoring later scale, so a 1×-baked snapshot looks blurry once zoomed in. We
// bake HIGHER when zoomed in — but step the resolution to the coarse `ZOOM_LADDER`
// band (constant WITHIN a band → NO re-bake mid-zoom, only on a step crossing),
// clamped to `MAX_SNAPSHOT_RESOLUTION` and × dpr. Between steps the snapshot is
// BLITTED (scaled), so it's slightly soft when zoomed within a band — exactly the
// PixiJS tradeoff (accepted).
//
// 4096² CAP (ported `MAX_CACHE_TEXTURE_PX` + `cacheBoundsWithinCap`). A snapshot's
// device dimension (the padded box × step) must be ≤ `MAX_SNAPSHOT_TEXTURE_PX` —
// above the cap the consumer FALLS BACK to the live path (no cache). `fits_cap`
// is the pure predicate the consumer checks before asking the pool to bake.
//
// BUDGET + EVICTION. The pool tracks its own `byte_usage()` (Σ entry bytes), wired
// into the 8b `VramBudget` accounting the SAME way the tile pool / instance cache
// are (their `Budgeted::Yes` surfaces already land in Skia's `resource_bytes`, the
// GATE number) — `vram_report` adds a `snapshot_est` term, and 8b.2's cross-pool
// eviction sheds cold snapshots via the `Level2Layers`/snapshot hook. `evict_lru`
// drops the coldest entries until under a byte target (the priority-eviction call
// site picks which).

use std::collections::HashMap;

use skia_safe::Image;

// ZOOM_LADDER: the generated quantized zoom ladder shared with the TS shell's
// LOD_LADDER (drift-guarded by the deltaLayoutV2 test). Used to band the snapshot
// resolution so it's constant within a band (no mid-zoom re-bake).
use crate::delta::generated_layout_v2::ZOOM_LADDER;

/// Hard cap on a snapshot's device pixel dimension (Skia / the GPU clamp/fail
/// above ~4096²). Ported from PixiJS `MAX_CACHE_TEXTURE_PX`. A padded effect box
/// whose device size exceeds this in either axis falls back to the live filter.
pub const MAX_SNAPSHOT_TEXTURE_PX: f32 = 4096.0;

/// Clamp on the stepped snapshot resolution so a deep zoom never demands an
/// enormous texture. Ported from PixiJS `MAX_CACHE_RESOLUTION`.
pub const MAX_SNAPSHOT_RESOLUTION: f32 = 4.0;

/// Snap a continuous scale to its `ZOOM_LADDER` band — the largest ladder value
/// `<= scale`, clamped to the ladder ends. The Rust twin of TS `quantizeZoom`
/// (`core/lod.ts`): idempotent within a band, so `band(band(x)) == band(x)`.
/// Non-finite / non-positive input clamps to the smallest band.
fn quantize_zoom(scale: f32) -> f32 {
    let min = ZOOM_LADDER[0];
    let max = ZOOM_LADDER[ZOOM_LADDER.len() - 1];
    if !scale.is_finite() || scale <= 0.0 {
        return min;
    }
    if scale <= min {
        return min;
    }
    if scale >= max {
        return max;
    }
    let mut step = min;
    for &rung in ZOOM_LADDER.iter() {
        if rung <= scale {
            step = rung;
        } else {
            break;
        }
    }
    step
}

/// The zoom-stepped snapshot resolution for a viewport `scale` × `dpr`. Ported
/// faithfully from PixiJS `steppedCacheResolution`:
///   * invalid scale (0 / NaN / ∞) → the 1× step (a degenerate viewport never
///     demands a giant or zero-resolution texture);
///   * below 1× the snapshot is already oversampled → floor at the 1× step;
///   * at-or-above 1× the quantized `ZOOM_LADDER` band IS the step (constant
///     within the band, so NO re-bake mid-zoom — only on a step crossing);
///   * clamped to `MAX_SNAPSHOT_RESOLUTION`, then × dpr so the bake matches the
///     physical pixel grid.
///
/// The returned value is the device factor a snapshot bakes at — the SAME number
/// the entry stores as its `step` and the consumer compares against to detect a
/// step crossing (re-bake trigger).
pub fn stepped_snapshot_step(scale: f32, dpr: f32) -> f32 {
    let dpr = if dpr > 0.0 { dpr } else { 1.0 };
    if !scale.is_finite() || scale <= 0.0 {
        return dpr; // 1× step × dpr
    }
    let band = quantize_zoom(scale);
    let step = if band < 1.0 { 1.0 } else { band };
    step.min(MAX_SNAPSHOT_RESOLUTION) * dpr
}

/// Would a padded box of `padded_w × padded_h` LOCAL units, baked at device
/// `step`, stay within the GPU texture cap? Ported from PixiJS
/// `cacheBoundsWithinCap`: the device dimension is `padded × step`, and above
/// `MAX_SNAPSHOT_TEXTURE_PX` in either axis Skia clamps/fails, so the consumer
/// falls back to the live path. The caller passes the box ALREADY padded by the
/// effect reach on every side (`+ painted_outset × 2`).
pub fn fits_cap(padded_w: f32, padded_h: f32, step: f32) -> bool {
    let dev_w = padded_w * step;
    let dev_h = padded_h * step;
    dev_w <= MAX_SNAPSHOT_TEXTURE_PX && dev_h <= MAX_SNAPSHOT_TEXTURE_PX
}

/// The key identifying a cached snapshot. One variant per consumer of the unified
/// pool (decision 2): effect leaves (8d.1) and instance/component variants (8d.3);
/// level-2 layers (8d.2a) add their own. Keeping them in ONE enum keyed map is what
/// makes the pool a single budgeted allocator rather than three independent maps.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum SnapshotKey {
    /// An effect-bearing LEAF node's baked shape+effects (8d.1). Keyed by node id;
    /// content staleness is a SEPARATE `content_version` on the entry (see
    /// `get_or_bake`), so a geometry/fill/effect edit re-bakes without a key change.
    EffectLeaf(u32),
    /// A component VARIANT's baked subtree snapshot (8d.3). Keyed by the interned
    /// variant id an instance's `instance_variant` references — so distinct
    /// instances of ONE variant SHARE a single snapshot (TS parity: one texture per
    /// variant). Content staleness is driven by `apply_deltas` invalidating the key
    /// when the variant OR any descendant is touched (ancestor-walk via
    /// `invalidated_variant_ids`), so the `content_version` stays a constant 0 — the
    /// `step` (zoom band) is the re-bake key (a zoom-step crossing bakes sharper).
    Variant(u32),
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
}

/// The unified, byte-accounted snapshot pool (decision 2). All three snapshot
/// consumers allocate from this ONE map so total snapshot VRAM has a single
/// owner the 8b budget + eviction see.
#[derive(Default)]
pub struct SnapshotPool {
    entries: HashMap<SnapshotKey, CachedSnapshot>,
    /// Running Σ of every entry's `bytes` — the pool's own byte usage, kept in
    /// lockstep with `entries` (added on insert, subtracted on remove) so
    /// `byte_usage()` is O(1) and `vram_report` can sum a snapshot sub-budget.
    bytes: usize,
}

impl SnapshotPool {
    pub fn new() -> Self {
        Self::default()
    }

    /// The pool's total byte usage (Σ entry bytes). Wired into `vram_report`'s
    /// per-pool attributed estimate (the `snapshot_est` term) — the snapshots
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

    /// DIAGNOSTIC (bake-together investigation): number of cached `EffectLeaf`
    /// snapshots — the per-element effect textures whose total bytes are reported
    /// as `snapshot_est`. Confirms how many separate effect snapshots the pool holds
    /// vs how many scene nodes actually carry effects (`effect_node_count`).
    pub fn effect_leaf_count(&self) -> usize {
        self.entries
            .keys()
            .filter(|k| matches!(k, SnapshotKey::EffectLeaf(_)))
            .count()
    }

    /// DIAGNOSTIC: number of cached `Variant` (instance) snapshots — the share
    /// reported as `instance_est`.
    pub fn variant_count(&self) -> usize {
        self.entries
            .keys()
            .filter(|k| matches!(k, SnapshotKey::Variant(_)))
            .count()
    }

    /// Whether `key` has a LIVE snapshot valid at `(step, content_version)` — i.e.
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
    ///     the same band reuses — the snapshot translates for free at the blit);
    ///   * STALE (`step` changed — a zoom-step crossing — OR `content_version`
    ///     changed — a delta touched the node's geometry/fills/strokes/effects) →
    ///     drop the old entry, run `bake` to produce `(image, bytes)`, cache it.
    ///
    /// `bake` returns `None` when the snapshot can't be produced (GPU alloc
    /// failure) — the pool then holds no entry for `key` and the caller falls back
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
        let valid = self
            .entries
            .get(&key)
            .is_some_and(|e| e.step == step && e.content_version == content_version);
        if valid {
            let entry = self.entries.get_mut(&key).expect("checked just above");
            entry.last_used = frame;
            return Some(&self.entries.get(&key).expect("present").image);
        }

        // STALE or absent — drop the old bytes, bake fresh.
        if let Some(old) = self.entries.remove(&key) {
            self.bytes -= old.bytes;
        }
        let (image, bytes) = bake()?;
        self.bytes += bytes;
        self.entries.insert(
            key,
            CachedSnapshot {
                image,
                step,
                content_version,
                bytes,
                last_used: frame,
            },
        );
        Some(&self.entries.get(&key).expect("just inserted").image)
    }

    /// Peek the cached `Image` for `key` IGNORING step / content_version — the
    /// stale-but-present fallback for the budget-deferred + mid-zoom-sweep snapshot
    /// branches (#1-instance). When the snapshot for the CURRENT step isn't ready
    /// (a zoom band just changed and the re-bake is deferred / suppressed mid-sweep),
    /// an instance blits whatever step it LAST baked at — slightly soft, but never a
    /// BLANK flash. Stamps `last_used = frame` so the fallback we're actively showing
    /// isn't LRU-evicted out from under the pending re-bake. Crucially, unlike
    /// `get_or_bake` (which DROPS a stale entry before re-baking), `peek_any` KEEPS
    /// it — so the fallback survives until the real re-bake replaces it. `None` only
    /// when the key has NEVER baked (nothing to fall back to → genuinely blank).
    pub fn peek_any(&mut self, key: SnapshotKey, frame: u64) -> Option<&Image> {
        let entry = self.entries.get_mut(&key)?;
        entry.last_used = frame;
        Some(&entry.image)
    }

    /// Drop the cached snapshot for `key` (a content-change invalidation). No-op
    /// when absent. The delta-apply touched-set drives this for effect leaves AND
    /// variants — a touched leaf / a touched variant subtree drops its snapshot.
    pub fn invalidate(&mut self, key: SnapshotKey) {
        if let Some(old) = self.entries.remove(&key) {
            self.bytes -= old.bytes;
        }
    }

    /// Drop every `SnapshotKey::Variant(id)` entry whose id FAILS `keep` (8d.3) —
    /// the pre-pass passes "is this variant still referenced by some instance?", so
    /// a variant whose every instance was deleted / re-pointed drops in one pass.
    /// `EffectLeaf` entries are untouched. Keeps the byte accounting in lockstep.
    pub fn retain_variants(&mut self, keep: impl Fn(u32) -> bool) {
        let drop: Vec<SnapshotKey> = self
            .entries
            .keys()
            .filter(|k| matches!(k, SnapshotKey::Variant(id) if !keep(*id)))
            .copied()
            .collect();
        for key in drop {
            if let Some(old) = self.entries.remove(&key) {
                self.bytes -= old.bytes;
            }
        }
    }

    /// Σ bytes of the `SnapshotKey::Variant` entries only (8d.3) — the attributed
    /// instance-snapshot VRAM share. `byte_usage()` covers ALL keys (leaves +
    /// variants); this splits out the variant portion so `vram_report` can keep
    /// reporting `instance_est` without double-counting it under `snapshot_est`.
    pub fn variant_byte_usage(&self) -> usize {
        self.entries
            .iter()
            .filter(|(k, _)| matches!(k, SnapshotKey::Variant(_)))
            .map(|(_, e)| e.bytes)
            .sum()
    }

    /// Drop EVERY cached snapshot (a BULK delta). Resets the byte accounting.
    pub fn clear(&mut self) {
        self.entries.clear();
        self.bytes = 0;
    }

    /// Drop every `SnapshotKey::EffectLeaf(_)` entry, leaving `Variant` entries
    /// intact (#1 M3). A shadows / solid-fill LOD flip stales effect-leaf snapshots
    /// (they bake those layers in), but variant snapshots don't depend on those
    /// flags — clearing them too is pure over-eviction. Keeps the byte accounting
    /// in lockstep.
    pub fn clear_effect_leaves(&mut self) {
        let drop: Vec<SnapshotKey> = self
            .entries
            .keys()
            .filter(|k| matches!(k, SnapshotKey::EffectLeaf(_)))
            .copied()
            .collect();
        for key in drop {
            if let Some(old) = self.entries.remove(&key) {
                self.bytes -= old.bytes;
            }
        }
    }

    /// Evict snapshots LRU-oldest-first until at least `need` bytes are freed (or
    /// none remain), keeping every entry in `keep` (the WARM set — referenced by a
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

    // ── stepped_snapshot_step (ported steppedCacheResolution) ────────────────

    #[test]
    fn step_below_one_floors_at_one_times_dpr() {
        // Below 1× the snapshot is already oversampled → the 1× step (× dpr).
        assert_eq!(stepped_snapshot_step(0.3, 1.0), 1.0);
        assert_eq!(stepped_snapshot_step(0.3, 2.0), 2.0);
        // A zoomed-far-out 0.05 still floors at the 1× step.
        assert_eq!(stepped_snapshot_step(0.05, 1.0), 1.0);
    }

    #[test]
    fn step_at_or_above_one_uses_the_quantized_band() {
        // At-or-above 1× the ZOOM_LADDER band is the step. The ladder is
        // [0.1, 0.25, 0.5, 1, 2, 4, 8]; a scale of 1.4 bands to 1, 2.5 → 2, 5 → 4.
        assert_eq!(stepped_snapshot_step(1.0, 1.0), 1.0);
        assert_eq!(stepped_snapshot_step(1.4, 1.0), 1.0);
        assert_eq!(stepped_snapshot_step(2.5, 1.0), 2.0);
        assert_eq!(stepped_snapshot_step(5.0, 1.0), 4.0); // clamped at MAX_RES 4
        assert_eq!(stepped_snapshot_step(9.0, 1.0), 4.0); // band 8 clamped to 4
    }

    #[test]
    fn step_multiplies_by_dpr() {
        // The band × dpr — a band-2 scale on a dpr-2 display bakes at 4.
        assert_eq!(stepped_snapshot_step(2.5, 2.0), 4.0);
    }

    #[test]
    fn step_is_constant_within_a_band_no_mid_zoom_rebake() {
        // The KEY property (no re-bake mid-zoom): every scale in [1, 2) bands to
        // the same step, so a zoom sweep within the band returns one constant value.
        let a = stepped_snapshot_step(1.0, 1.0);
        let b = stepped_snapshot_step(1.5, 1.0);
        let c = stepped_snapshot_step(1.99, 1.0);
        assert_eq!(a, b);
        assert_eq!(b, c);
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
    fn first_get_bakes_and_second_is_a_hit() {
        // A leaf-with-shadow is cached on first paint; the second paint at the
        // SAME step + content is a cache HIT (no re-bake) — the task's hit test.
        let mut pool = SnapshotPool::new();
        let key = SnapshotKey::EffectLeaf(42);
        let mut bakes = 0;
        let mut bake = || {
            bakes += 1;
            Some(solid_snapshot(64, 64, Color::RED))
        };
        // First call bakes.
        assert!(pool.get_or_bake(key, 1.0, 0, 1, &mut bake).is_some());
        // Second call at the same step + content is a HIT — no bake.
        assert!(pool.is_valid(key, 1.0, 0));
        assert!(pool.get_or_bake(key, 1.0, 0, 2, &mut bake).is_some());
        assert_eq!(bakes, 1, "second paint must be a cache hit, no re-bake");
    }

    #[test]
    fn content_version_change_rebakes() {
        // A delta touches the node's geometry/effects → its content_version bumps
        // → the next get_or_bake re-bakes (invalidate + bake).
        let mut pool = SnapshotPool::new();
        let key = SnapshotKey::EffectLeaf(7);
        let mut bakes = 0;
        let mut bake = || {
            bakes += 1;
            Some(solid_snapshot(32, 32, Color::BLUE))
        };
        pool.get_or_bake(key, 1.0, 0, 1, &mut bake);
        // Same step, NEW content version → re-bake.
        assert!(!pool.is_valid(key, 1.0, 1));
        pool.get_or_bake(key, 1.0, 1, 2, &mut bake);
        assert_eq!(bakes, 2, "content-version change must re-bake");
    }

    #[test]
    fn zoom_step_crossing_rebakes() {
        // The snapshot is baked at a quantized step; a step crossing (zoom from
        // band 1 to band 2) re-bakes at the new resolution. A pan/zoom WITHIN the
        // band reuses (covered by the hit test).
        let mut pool = SnapshotPool::new();
        let key = SnapshotKey::EffectLeaf(9);
        let mut bakes = 0;
        let mut bake = || {
            bakes += 1;
            Some(solid_snapshot(48, 48, Color::GREEN))
        };
        pool.get_or_bake(key, 1.0, 0, 1, &mut bake);
        // Same content, NEW step (zoom-step crossing) → re-bake.
        assert!(!pool.is_valid(key, 2.0, 0));
        pool.get_or_bake(key, 2.0, 0, 2, &mut bake);
        assert_eq!(bakes, 2, "zoom-step crossing must re-bake");
    }

    #[test]
    fn invalidate_drops_the_entry_and_its_bytes() {
        let mut pool = SnapshotPool::new();
        let key = SnapshotKey::EffectLeaf(5);
        pool.get_or_bake(key, 1.0, 0, 1, || Some(solid_snapshot(64, 64, Color::RED)));
        assert_eq!(pool.len(), 1);
        assert_eq!(pool.byte_usage(), 64 * 64 * 4);
        pool.invalidate(key);
        assert_eq!(pool.len(), 0);
        assert_eq!(pool.byte_usage(), 0, "byte accounting drops with the entry");
        assert!(!pool.is_valid(key, 1.0, 0));
    }

    #[test]
    fn byte_usage_sums_entries_and_rebake_replaces_not_adds() {
        let mut pool = SnapshotPool::new();
        pool.get_or_bake(SnapshotKey::EffectLeaf(1), 1.0, 0, 1, || {
            Some(solid_snapshot(10, 10, Color::RED))
        });
        pool.get_or_bake(SnapshotKey::EffectLeaf(2), 1.0, 0, 1, || {
            Some(solid_snapshot(20, 20, Color::BLUE))
        });
        assert_eq!(pool.byte_usage(), 10 * 10 * 4 + 20 * 20 * 4);
        // Re-bake leaf 1 at a new content version with a DIFFERENT size — the byte
        // accounting must REPLACE the old entry's bytes, not stack them.
        pool.get_or_bake(SnapshotKey::EffectLeaf(1), 1.0, 1, 2, || {
            Some(solid_snapshot(30, 30, Color::GREEN))
        });
        assert_eq!(pool.byte_usage(), 30 * 30 * 4 + 20 * 20 * 4);
    }

    #[test]
    fn failed_bake_caches_nothing_and_falls_back() {
        // A GPU alloc failure (bake → None) leaves no entry — the caller falls
        // back to the live path and retries next frame.
        let mut pool = SnapshotPool::new();
        let key = SnapshotKey::EffectLeaf(3);
        let got = pool.get_or_bake(key, 1.0, 0, 1, || None);
        assert!(got.is_none());
        assert_eq!(pool.len(), 0);
        assert!(!pool.is_valid(key, 1.0, 0));
    }

    #[test]
    fn evict_lru_sheds_coldest_first_and_keeps_warm() {
        let mut pool = SnapshotPool::new();
        // Three snapshots, stamped at increasing frames → 1 is coldest.
        pool.get_or_bake(SnapshotKey::EffectLeaf(1), 1.0, 0, 1, || {
            Some(solid_snapshot(50, 50, Color::RED))
        });
        pool.get_or_bake(SnapshotKey::EffectLeaf(2), 1.0, 0, 2, || {
            Some(solid_snapshot(50, 50, Color::BLUE))
        });
        pool.get_or_bake(SnapshotKey::EffectLeaf(3), 1.0, 0, 3, || {
            Some(solid_snapshot(50, 50, Color::GREEN))
        });
        let entry_bytes = 50 * 50 * 4;
        // Need to free one entry; keep nothing warm; frame past all stamps.
        let (freed, dropped) = pool.evict_lru(1, |_| false, 10);
        assert_eq!(dropped, 1);
        assert_eq!(freed, entry_bytes);
        // The COLDEST (leaf 1, last_used 1) is gone; 2 and 3 remain.
        assert!(!pool.is_valid(SnapshotKey::EffectLeaf(1), 1.0, 0));
        assert!(pool.is_valid(SnapshotKey::EffectLeaf(2), 1.0, 0));
        assert!(pool.is_valid(SnapshotKey::EffectLeaf(3), 1.0, 0));
    }

    #[test]
    fn variant_and_effect_leaf_share_one_pool_with_split_byte_accounting() {
        // 8d.3: both consumers allocate from ONE pool. `byte_usage()` covers BOTH;
        // `variant_byte_usage()` is the variant share only (so VRAM isn't
        // double-counted between `instance_est` and `snapshot_est`).
        let mut pool = SnapshotPool::new();
        pool.get_or_bake(SnapshotKey::EffectLeaf(1), 1.0, 0, 1, || {
            Some(solid_snapshot(10, 10, Color::RED))
        });
        pool.get_or_bake(SnapshotKey::Variant(2), 1.0, 0, 1, || {
            Some(solid_snapshot(20, 20, Color::BLUE))
        });
        assert_eq!(pool.byte_usage(), 10 * 10 * 4 + 20 * 20 * 4);
        assert_eq!(pool.variant_byte_usage(), 20 * 20 * 4, "variant share only");
        // The effect-leaf share = total − variant share (how `vram_report` splits).
        assert_eq!(pool.byte_usage() - pool.variant_byte_usage(), 10 * 10 * 4);
    }

    #[test]
    fn retain_variants_drops_unreferenced_variants_only() {
        // A variant whose instances all left (keep → false) drops; a still-
        // referenced variant AND every effect leaf are untouched.
        let mut pool = SnapshotPool::new();
        pool.get_or_bake(SnapshotKey::Variant(1), 1.0, 0, 1, || {
            Some(solid_snapshot(10, 10, Color::RED))
        });
        pool.get_or_bake(SnapshotKey::Variant(2), 1.0, 0, 1, || {
            Some(solid_snapshot(10, 10, Color::BLUE))
        });
        pool.get_or_bake(SnapshotKey::EffectLeaf(3), 1.0, 0, 1, || {
            Some(solid_snapshot(10, 10, Color::GREEN))
        });
        // Keep only variant 1; variant 2 is unreferenced.
        pool.retain_variants(|id| id == 1);
        assert!(pool.is_valid(SnapshotKey::Variant(1), 1.0, 0), "referenced variant kept");
        assert!(!pool.is_valid(SnapshotKey::Variant(2), 1.0, 0), "unreferenced variant dropped");
        assert!(pool.is_valid(SnapshotKey::EffectLeaf(3), 1.0, 0), "effect leaf untouched");
        assert_eq!(pool.byte_usage(), 10 * 10 * 4 * 2, "byte accounting tracks the drop");
    }

    #[test]
    fn peek_any_returns_a_stale_step_snapshot_as_a_soft_fallback() {
        // The band-cross fallback (#1-instance). A variant baked at step 1.0 is NOT
        // valid once a zoom moves it to step 2.0 (is_valid → false; get_or_bake would
        // re-bake) — but during the budget-deferred / mid-sweep settle, peek_any still
        // hands back the step-1.0 image so the instance blits it (soft) instead of
        // flashing BLANK.
        let mut pool = SnapshotPool::new();
        pool.get_or_bake(SnapshotKey::Variant(1), 1.0, 0, 1, || {
            Some(solid_snapshot(20, 20, Color::RED))
        });
        assert!(!pool.is_valid(SnapshotKey::Variant(1), 2.0, 0), "stale at the new step");
        assert!(
            pool.peek_any(SnapshotKey::Variant(1), 9).is_some(),
            "peek_any returns the stale-step image as a fallback"
        );
        // A never-baked variant has nothing to fall back to → None (genuinely blank).
        assert!(pool.peek_any(SnapshotKey::Variant(2), 9).is_none());
    }

    #[test]
    fn peek_any_keeps_the_stale_entry_and_stamps_lru() {
        // Unlike get_or_bake (which DROPS a stale entry before re-baking), peek_any
        // must KEEP the old snapshot so the pending re-bake still has it to blit next
        // frame — and it stamps last_used so the fallback we're showing isn't evicted.
        let mut pool = SnapshotPool::new();
        pool.get_or_bake(SnapshotKey::Variant(1), 1.0, 0, 1, || {
            Some(solid_snapshot(20, 20, Color::RED))
        });
        let before = pool.len();
        assert!(pool.peek_any(SnapshotKey::Variant(1), 9).is_some());
        assert_eq!(pool.len(), before, "peek_any never evicts");
        assert!(
            pool.is_valid(SnapshotKey::Variant(1), 1.0, 0),
            "the entry survives at its own step for the eventual hit"
        );
    }

    #[test]
    fn clear_effect_leaves_drops_only_effect_leaves() {
        // A LOD flip drops effect-leaf snapshots (they bake shadow / fill layers in)
        // but must LEAVE variant snapshots intact (they don't depend on those flags).
        let mut pool = SnapshotPool::new();
        pool.get_or_bake(SnapshotKey::Variant(1), 1.0, 0, 1, || {
            Some(solid_snapshot(10, 10, Color::RED))
        });
        pool.get_or_bake(SnapshotKey::EffectLeaf(2), 1.0, 0, 1, || {
            Some(solid_snapshot(10, 10, Color::BLUE))
        });
        pool.clear_effect_leaves();
        assert!(pool.is_valid(SnapshotKey::Variant(1), 1.0, 0), "variant snapshot kept");
        assert!(
            !pool.is_valid(SnapshotKey::EffectLeaf(2), 1.0, 0),
            "effect-leaf snapshot dropped"
        );
        assert_eq!(pool.byte_usage(), 10 * 10 * 4, "byte accounting tracks the drop");
    }

    #[test]
    fn evict_lru_keep_filter_protects_one_key_kind() {
        // The eviction `keep` closure can protect effect leaves while shedding cold
        // variants (the ColdInstances slot's filter) — proves the unified pool can
        // evict per-key-kind for the cross-pool priority order.
        let mut pool = SnapshotPool::new();
        pool.get_or_bake(SnapshotKey::Variant(1), 1.0, 0, 1, || {
            Some(solid_snapshot(50, 50, Color::RED))
        });
        pool.get_or_bake(SnapshotKey::EffectLeaf(2), 1.0, 0, 1, || {
            Some(solid_snapshot(50, 50, Color::BLUE))
        });
        // Evict cold variants only; keep all effect leaves. Frame past the stamps.
        let (freed, dropped) =
            pool.evict_lru(usize::MAX, |k| matches!(k, SnapshotKey::EffectLeaf(_)), 10);
        assert_eq!(dropped, 1, "only the variant is a candidate");
        assert_eq!(freed, 50 * 50 * 4);
        assert!(!pool.is_valid(SnapshotKey::Variant(1), 1.0, 0), "cold variant shed");
        assert!(pool.is_valid(SnapshotKey::EffectLeaf(2), 1.0, 0), "effect leaf protected");
    }

    #[test]
    fn evict_lru_never_sheds_a_warm_or_this_frame_entry() {
        let mut pool = SnapshotPool::new();
        pool.get_or_bake(SnapshotKey::EffectLeaf(1), 1.0, 0, 5, || {
            Some(solid_snapshot(50, 50, Color::RED))
        });
        pool.get_or_bake(SnapshotKey::EffectLeaf(2), 1.0, 0, 5, || {
            Some(solid_snapshot(50, 50, Color::BLUE))
        });
        // Both used THIS frame (5) → neither is a candidate even under pressure.
        let (freed, dropped) = pool.evict_lru(usize::MAX, |_| false, 5);
        assert_eq!(dropped, 0);
        assert_eq!(freed, 0);
        assert_eq!(pool.len(), 2);
    }
}
