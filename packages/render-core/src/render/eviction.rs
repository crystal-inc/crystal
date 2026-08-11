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

use crate::scene::modifiers::Modifiers;
use crate::scene::shape::Kind;
use crate::scene::shapes_pool::ShapesPool;
use crate::tiles::grid::{world_to_tiles, Bounds, Tile, TileRange};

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
    pub const ORDER: [EvictPool; 6] = [
        EvictPool::RetainedPrev,
        EvictPool::ColdTiles,
        EvictPool::ColdInstances,
        EvictPool::ColdImages,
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
    /// Effect-leaf snapshots dropped at the `Level2Layers` slot (8d.1). Previously
    /// the slot's dropped count was discarded — invisible in diagnostics and
    /// untestable for pool order; now tallied like every other slot.
    pub leaves: u32,
    pub statics: u32,
}

impl EvictionReport {
    /// Total entries evicted across every pool this pass.
    pub fn total(&self) -> u32 {
        self.retained + self.tiles + self.instances + self.images + self.leaves + self.statics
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

/// Build the WARM set for this frame: walk every image / instance node, map its
/// painted-outset world AABB to a tile range, and if that overlaps `visible`,
/// record the node's asset / variant id as warm. O(image + instance nodes), one
/// AABB per node, no allocation per node beyond the result sets.
pub fn compute_warm_set(
    pool: &ShapesPool,
    modifiers: &Modifiers,
    visible: TileRange,
    scale: f32,
    dpr: f32,
) -> WarmSet {
    let mut warm_assets = HashSet::new();
    let mut warm_variants = HashSet::new();

    let ids: Vec<u32> = pool.ids().collect();
    for id in ids {
        let Some(shape) = pool.get(id) else { continue };
        // Only image + instance nodes hold a pool we evict; skip everything else.
        let asset = match shape.kind {
            Kind::Image => shape.image.as_ref().map(|img| img.asset_id),
            _ => None,
        };
        let variant = match shape.kind {
            Kind::Instance => shape.instance_variant,
            _ => None,
        };
        if asset.is_none() && variant.is_none() {
            continue;
        }
        // Painted world AABB → tile range; warm iff it overlaps the visible range.
        let Some(aabb) = pool.world_aabb(id, modifiers) else {
            continue;
        };
        // Resolved through an instance to its variant, matching the bake gate:
        // if the two disagree, the pre-pass bakes a group the eviction pass then
        // sheds as cold, and the next frame bakes it again.
        let reach = crate::render::instances::resolved_painted_outset(pool, shape);
        let aabb = aabb.outset(reach);
        let range = world_to_tiles(
            &Bounds {
                x: aabb.x,
                y: aabb.y,
                w: aabb.w,
                h: aabb.h,
            },
            scale,
            dpr,
        );
        if !ranges_overlap(&range, &visible) {
            continue;
        }
        if let Some(a) = asset {
            warm_assets.insert(a);
        }
        if let Some(v) = variant {
            warm_variants.insert(v);
        }
    }

    WarmSet {
        warm_assets,
        warm_variants,
        visible,
    }
}

/// Whether two inclusive tile ranges overlap (share at least one tile). An empty
/// range overlaps nothing.
fn ranges_overlap(a: &TileRange, b: &TileRange) -> bool {
    if a.is_empty() || b.is_empty() {
        return false;
    }
    a.min_col <= b.max_col
        && a.max_col >= b.min_col
        && a.min_row <= b.max_row
        && a.max_row >= b.min_row
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::shape::Shape;

    fn range(min_col: i32, min_row: i32, max_col: i32, max_row: i32) -> TileRange {
        TileRange {
            min_col,
            min_row,
            max_col,
            max_row,
        }
    }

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
                EvictPool::Level2Layers,
                EvictPool::NearStatics,
            ]
        );
    }

    #[test]
    fn ranges_overlap_detects_touching_and_disjoint() {
        let v = range(0, 0, 4, 4);
        assert!(ranges_overlap(&range(4, 4, 6, 6), &v), "corner touch overlaps");
        assert!(ranges_overlap(&range(2, 2, 3, 3), &v), "contained overlaps");
        assert!(!ranges_overlap(&range(5, 0, 6, 4), &v), "right-of is disjoint");
        assert!(!ranges_overlap(&range(0, 5, 4, 6), &v), "below is disjoint");
        assert!(!ranges_overlap(&TileRange::empty(), &v), "empty overlaps nothing");
    }

    fn img(id: u32, x: f32, y: f32, w: f32, h: f32, asset_id: u32) -> Shape {
        use crate::scene::paint_data::{ImageFit, ImageRef};
        Shape {
            id,
            parent: 0,
            kind: Kind::Image,
            x,
            y,
            w,
            h,
            image: Some(ImageRef {
                asset_id,
                fit: ImageFit::Fill,
                ..Default::default()
            }),
            ..Shape::default()
        }
    }

    fn inst(id: u32, x: f32, y: f32, w: f32, h: f32, variant: u32) -> Shape {
        Shape {
            id,
            parent: 0,
            kind: Kind::Instance,
            x,
            y,
            w,
            h,
            instance_variant: Some(variant),
            ..Shape::default()
        }
    }

    #[test]
    fn on_screen_node_is_warm_off_screen_is_cold() {
        // Visible range covers tiles (0,0)..(2,2) (world 0..1536 at scale 1, dpr 1).
        // An image at the origin is warm; one far off to the right is cold.
        let mut pool = ShapesPool::new();
        pool.upsert(img(1, 10.0, 10.0, 100.0, 100.0, 7)); // on-screen
        pool.upsert(img(2, 100_000.0, 0.0, 100.0, 100.0, 8)); // far off-screen
        pool.upsert(inst(3, 50.0, 50.0, 80.0, 80.0, 20)); // on-screen instance
        pool.upsert(inst(4, 100_000.0, 0.0, 80.0, 80.0, 21)); // off-screen instance

        let visible = range(0, 0, 2, 2);
        let warm = compute_warm_set(&pool, &Modifiers::new(), visible, 1.0, 1.0);

        assert!(warm.warm_assets.contains(&7), "on-screen image asset is warm");
        assert!(!warm.warm_assets.contains(&8), "off-screen image asset is cold");
        assert!(warm.warm_variants.contains(&20), "on-screen variant is warm");
        assert!(!warm.warm_variants.contains(&21), "off-screen variant is cold");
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
            leaves: 6,
            statics: 1,
        };
        assert_eq!(r.total(), 21);
    }
}
