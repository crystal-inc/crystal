// Cross-pool priority VRAM eviction (phase 8b.2). The APP-driven policy that
// holds total GPU memory under the soft target by shedding the LOWEST-VALUE
// pools first — BEFORE Skia's age-based LRU backstop (8b.1) has to fire.
//
// WHY THIS EXISTS. 8b.1 set `ctx.set_resource_cache_limit(cap × 0.88)` as the
// OOM backstop, but Skia's LRU is AGE-based: under pressure it might evict a
// VISIBLE tile before a COLD off-screen instance snapshot — wrong. Two pools
// also grew UNBOUNDED before 8b.2 (instance snapshots had no byte budget;
// decoded image textures had no eviction at all — a real leak over a long
// editing session). This module closes both: an explicit cross-pool priority,
// run after every frame's VRAM read, evicting in value order until back under
// the soft target (cap × 0.8, below the 0.88 backstop).
//
// PRIORITY ORDER (lowest value first — evicted first):
//   1. Cold off-screen TILES        — the tile pool already does farthest-from-
//                                      view eviction within its sub-budget; here
//                                      we additionally shed tiles fully off the
//                                      current screen so they don't hold VRAM
//                                      another pool needs.
//   2. Cold off-screen INSTANCE snapshots — re-bakeable (the snapshot pre-pass
//                                      re-snapshots on next reference), so safe.
//   3. Cold IMAGE textures          — drop the GPU texture, KEEP the decoded CPU
//                                      source (cheap re-upload, no re-decode).
//   4. Off-screen cold EFFECT-LEAF snapshots — re-bakeable (the effect-leaf bake
//                                      pre-pass re-snapshots on next reference), so
//                                      safe. The 8d.1 effect-leaf cache lives in the
//                                      same unified SnapshotPool as the variant
//                                      snapshots (slot 2); this slot sheds its
//                                      COLD-LRU entries. When 8d.2a adds level-2
//                                      layer caching it shares this pool + slot.
//   5. Near-viewport static snapshots — the last app resort before the Skia
//                                      backstop (currently same mechanism as 2,
//                                      relaxing the cold filter once 1–4 didn't
//                                      free enough; a future tightening).
//
// NEVER EVICTED (the correctness floor): VISIBLE tiles, on-screen text-atlas
// pages (Skia-managed — this module never touches them), the active gesture /
// promoted layer. The cold/warm signal is derived from the visible screen rect
// so an on-screen node's textures are always warm.

use std::collections::HashSet;

use crate::tiles::grid::{Tile, TileRange};

/// The pools 8b.2 sheds, in eviction PRIORITY ORDER (lowest value first). The
/// driver walks these in `enum` order; a future pool slots in by adding a
/// variant at its priority position. `Level2Layers` now sheds the 8d.1 effect-leaf
/// snapshots (the name is kept because 8d.2a's level-2 layers will share this
/// pool + slot); the slot's eviction does REAL work today.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EvictPool {
    /// (0) RETAINED PREVIOUS-GENERATION tile snapshots (FIX #18) — the zoom-settle
    /// anti-blank under-layer (`retained_prev`). LOWEST value of every pool, so it
    /// sheds FIRST, because: (a) it is TRANSIENT by construction — the per-frame
    /// coverage-drain drops it within a few frames regardless, so evicting it early
    /// forfeits almost nothing; (b) its content is one generation STALE (the
    /// outgoing bake scale) and already superseded wherever a fresh tile landed;
    /// (c) its loss under pressure costs at most a MOMENTARY blank at the
    /// not-yet-rebaked settle periphery, whereas shedding the cold pools below
    /// costs re-bake / re-upload churn that persists across later pans. The
    /// anti-blank guarantee of the coverage-aware retain is NOT regressed: this
    /// slot only runs when VRAM is over the soft target (genuine pressure) — the
    /// no-pressure settle path never touches it.
    RetainedPrev,
    /// (1) Cold off-screen tiles — shed beyond the tile pool's own farthest-view
    /// policy when global VRAM is over the soft target.
    ColdTiles,
    /// (2) Cold off-screen instance snapshots — re-bakeable on next reference.
    ColdInstances,
    /// (3) Cold image textures — drop the GPU texture, keep the CPU source.
    ColdImages,
    /// (3b) On-screen image textures LARGER than their current footprint needs —
    /// a zoom-out keeps the resident texture rather than re-uploading at every
    /// step, so under pressure it is resampled down to the current target. No
    /// visible loss (the target is what the footprint asks for); the cost is a
    /// CPU resample and an upload, so it runs after the free cold drops.
    OversizedImages,
    /// (4) Off-screen cold EFFECT-LEAF snapshots (8d.1) — re-bakeable on next
    /// reference, shed LRU-oldest first. Future 8d.2a level-2 layers share this
    /// slot, hence the name.
    Level2Layers,
    /// (5) Near-viewport static snapshots — last app resort before the Skia
    /// backstop. Today: relax the instance-snapshot cold filter to ANY snapshot.
    NearStatics,
}

impl EvictPool {
    /// The priority-ordered list the driver walks (lowest value → highest).
    pub const ORDER: [EvictPool; 7] = [
        EvictPool::RetainedPrev,
        EvictPool::ColdTiles,
        EvictPool::ColdInstances,
        EvictPool::ColdImages,
        EvictPool::OversizedImages,
        EvictPool::Level2Layers,
        EvictPool::NearStatics,
    ];
}

/// Per-pool eviction tally for one `run_priority_eviction` pass — diagnostic +
/// the forced-eviction test's pool-order assertion. Counts are the NUMBER of
/// entries dropped from each pool this pass.
#[derive(Default, Clone, Copy, Debug, PartialEq, Eq)]
pub struct EvictionReport {
    /// Retained previous-generation tile snapshots dropped (`RetainedPrev`, FIX #18).
    pub retained: u32,
    pub tiles: u32,
    pub instances: u32,
    pub images: u32,
    /// On-screen image textures resampled down to their current target.
    pub oversized_images: u32,
    /// Effect-leaf snapshots dropped at the `Level2Layers` slot (8d.1). Previously
    /// the slot's dropped count was discarded — invisible in diagnostics and
    /// untestable for pool order; now tallied like every other slot.
    pub leaves: u32,
    pub statics: u32,
    /// Program state buffers released at the `Level2Layers` slot.
    pub program_states: u32,
}

impl EvictionReport {
    /// Total entries evicted across every pool this pass.
    pub fn total(&self) -> u32 {
        self.retained
            + self.tiles
            + self.instances
            + self.images
            + self.oversized_images
            + self.leaves
            + self.statics
            + self.program_states
    }
}

/// The WARM signal (phase 8b.2): which asset ids and variant ids are referenced
/// by a node whose painted world AABB OVERLAPS the visible screen this frame,
/// plus the set of tiles inside the visible range. Anything referenced but NOT
/// warm is a COLD eviction candidate.
///
/// Derived from the SAME visible `TileRange` the render loop computes, so the
/// signal can never disagree with what's on screen: a node is warm iff its
/// painted-outset world AABB maps to a tile range overlapping `visible`.
pub struct WarmSet {
    /// Asset ids referenced by a visible image node.
    pub warm_assets: HashSet<u32>,
    /// Variant ids referenced by a visible instance node.
    pub warm_variants: HashSet<u32>,
    /// The visible tile range (a cold tile is one outside this).
    pub visible: TileRange,
}

impl WarmSet {
    /// Whether `tile` is inside the visible range (a warm tile).
    pub fn tile_is_visible(&self, tile: Tile) -> bool {
        self.visible.contains(tile)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evict_pool_order_is_priority_low_to_high() {
        // The driver walks this exact order — the transient retained settle
        // under-layer first (lowest value: it self-drains within frames anyway),
        // then the cold off-screen pools, near-statics last (highest value app
        // resort before the Skia backstop).
        assert_eq!(
            EvictPool::ORDER,
            [
                EvictPool::RetainedPrev,
                EvictPool::ColdTiles,
                EvictPool::ColdInstances,
                EvictPool::ColdImages,
                EvictPool::OversizedImages,
                EvictPool::Level2Layers,
                EvictPool::NearStatics,
            ]
        );
    }

    #[test]
    fn eviction_report_totals() {
        // Every slot counts toward the total — including the FIX #18 `retained`
        // slot and the previously-discarded `Level2Layers` leaves tally.
        let r = EvictionReport {
            retained: 5,
            tiles: 3,
            instances: 2,
            images: 4,
            oversized_images: 7,
            leaves: 6,
            statics: 1,
            program_states: 2,
        };
        assert_eq!(r.total(), 30);
    }
}
