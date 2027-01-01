// Tile texture pool: a byte-budgeted cache of per-tile GPU textures with
// farthest-from-view eviction. Pure bookkeeping: the texture handle `T` is an
// opaque marker here; the real GPU `Surface` per slot is wired in D.5.
//
// ATLAS vs PER-SLOT (architectural note):
//   An ATLAS design caches tiles in a single texture: one big render target sliced
//   into tile-sized cells, so there is ONE GPU texture object to manage and bind.
//   This spike deliberately uses PER-SLOT textures: each cached tile owns its own
//   independent texture handle (N separate render targets). Per-slot trades the
//   atlas's single-allocation efficiency (one bind, no per-tile texture churn) for
//   simpler bookkeeping: no sub-rect allocator, no atlas defragmentation, eviction
//   is just dropping a handle from a map. Chosen for spike simplicity; an atlas is
//   the path to fewer GPU objects / binds if this proves a bottleneck later.
//
// BYTE BUDGET (load-bearing):
//   The budget is in BYTES, not a tile count. A fixed 1024-tile cache ≈ 1 GiB of
//   VRAM is unacceptable for this product; we cap by bytes (256 MiB default = 256
//   slots) and DERIVE the slot capacity = budget_bytes / TILE_BYTES. The pool's
//   `byte_usage()` MUST NEVER exceed the budget: eviction runs BEFORE an insert
//   that would overflow.
//
// EVICTION POLICY (farthest-from-view, NOT time-LRU):
//   When the pool is full and a new tile must be cached, we keep visible tiles
//   first, then those ahead of a zoom, then the rest of the interest ring.
//   Within each group we evict the cached tile FARTHEST (by Chebyshev distance
//   `max(|dcol|, |drow|)`: the same metric the tiling and the spiral scheduler
//   use) from the CURRENT viewport center. The
//   center is recomputed each frame, so a pan moves it and the "farthest" tile
//   changes accordingly. This keeps the on-screen / near-screen region resident and
//   sheds the tiles the user is least likely to look at next. An evicted tile
//   becomes UNCACHED (`contains == false`), so D.2's scheduler reclassifies it from
//   *Cached → *Uncached and re-rasterizes it when it re-enters the interest ring.
//
//   TIEBREAK among equidistant farthest tiles: the largest `(col, row)` key
//   (col first, then row), for DETERMINISM. The scheduler uses the same
//   tiebreak so the last tile admitted stays ahead of every excluded tile.

use std::collections::HashMap;

use crate::tiles::grid::{Tile, TileRange};
use crate::tiles::pending::TileWindow;

#[cfg(feature = "blood")]
use crate::tiles::grid::BloodTile;
#[cfg(feature = "blood")]
use crate::tiles::pending::BloodWindow;

#[cfg(feature = "blood")]
#[repr(C)]
struct TilePoolEdit {
    tile: BloodTile,
    kind: u8,
}

#[cfg(feature = "blood")]
#[repr(C)]
struct TilePoolReclaimed {
    count: usize,
    resident: usize,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_tile_pool_new() -> u64;
    fn crystal_tile_pool_drop(handle: u64);
    fn crystal_tile_pool_clear(handle: u64);
    fn crystal_tile_pool_edit(handle: u64, edits: *const TilePoolEdit, len: usize) -> usize;
    fn crystal_tile_pool_reclaim(
        handle: u64,
        window: &BloodWindow,
        capacity: usize,
        evicted: *mut BloodTile,
        len: usize,
    ) -> TilePoolReclaimed;
}

/// Bytes one cached tile texture occupies in VRAM: 512×512 RGBA8 = 1 MiB.
pub const TILE_BYTES: usize = 512 * 512 * 4;

/// VRAM budget for the tile pool: 256 MiB ⇒ 256 resident tile slots; the natural
/// 50% of the 512 MiB desktop global cap (`tile_pool_bytes` takes the min of this and
/// `global × 0.5`, so this no longer CLAMPS desktop below that half; it just bounds
/// a pathologically huge global cap). RAISED from 128 MiB: a retina canvas
/// (`visible ∪ interest` working set) exceeded 128 tiles, so eviction shed tiles
/// needed next frame → re-bake → re-evict (the measured 8% cache hit-rate / 98%
/// Partial-frame thrash). 256 slots hold a retina screen's visible set + the
/// fixed-margin interest ring with headroom; still FAR below ~1 GiB, and ≤
/// half the global cap so tiles can't starve text/image/instance pools.
pub const TILE_POOL_BYTES: usize = 256 * 1024 * 1024;

/// A byte-budgeted cache of per-tile texture handles with farthest-from-view
/// eviction. `T` is the opaque texture handle (a GPU `Surface` in D.5; a simple
/// marker like `u32` in tests).
pub struct TexturePool<T> {
    /// Cached tile → its texture handle. Size is bounded by `capacity`.
    textures: HashMap<Tile, Option<T>>,
    #[cfg(feature = "blood")]
    handle: u64,
    /// Allocated texture handles. Transparent coverage has no backing surface.
    resident_textures: usize,
    /// VRAM budget in BYTES. The derived slot capacity is `budget_bytes / TILE_BYTES`.
    budget_bytes: usize,
    /// The current bake-space ranges and viewport center used for eviction.
    window: TileWindow,
}

impl<T> TexturePool<T> {
    /// Build a pool with an explicit BYTE budget. The slot capacity is derived as
    /// `budget_bytes / TILE_BYTES`: the pool will never hold more than that many
    /// tiles, and `byte_usage()` will never exceed `budget_bytes`.
    pub fn with_budget_bytes(budget_bytes: usize) -> Self {
        Self {
            textures: HashMap::new(),
            #[cfg(feature = "blood")]
            handle: crate::blood::checked(|| unsafe { crystal_tile_pool_new() }),
            resident_textures: 0,
            budget_bytes,
            window: TileWindow {
                center: (0, 0),
                visible: TileRange::empty(),
                ahead: TileRange::empty(),
                interest: TileRange::empty(),
            },
        }
    }

    /// The VRAM byte budget this pool caps at.
    pub fn budget_bytes(&self) -> usize {
        self.budget_bytes
    }

    /// Move the byte target. Existing surfaces stay owned until normal
    /// acquisition/pressure eviction; setting a target is not proof of release.
    pub(crate) fn set_budget_bytes(&mut self, bytes: usize) {
        self.budget_bytes = bytes;
    }

    /// The derived slot capacity = `budget_bytes / TILE_BYTES`. The number of tiles
    /// the pool can hold resident at once.
    pub fn capacity(&self) -> usize {
        self.budget_bytes / TILE_BYTES
    }

    /// Set the viewport center used for farthest-from-view eviction distance. A pan
    /// moves the center, so the next eviction targets the tile now-farthest from
    /// the NEW center.
    pub fn set_viewport_center(&mut self, center: Tile) {
        self.window.center = center;
    }

    /// Use the same bake-space coordinates as the texture keys. The live
    /// scale would misplace the center during a zoom and evict on-screen tiles.
    pub(crate) fn set_window(&mut self, window: TileWindow) {
        self.window = window;
    }

    /// Acquire the texture handle for `tile`, building it with `make` if absent.
    /// If adding a NEW tile would exceed the byte budget, the last tile in the
    /// scheduler's order is evicted FIRST, so the byte usage never
    /// exceeds the budget. Returns a reference to the (existing or freshly inserted)
    /// handle.
    #[cfg(feature = "blood")]
    pub fn acquire(&mut self, tile: Tile, make: impl FnOnce() -> T) -> &T {
        if self.get(tile).is_none() {
            if !self.contains(tile) {
                self.mark_transparent(tile);
            }
            let surface = make();
            self.insert_directly(tile, surface);
        }
        self.get(tile).expect("acquired tile texture")
    }

    #[cfg(not(feature = "blood"))]
    pub fn acquire(&mut self, tile: Tile, make: impl FnOnce() -> T) -> &T {
        if !self.contains(tile) {
            self.reclaim_slot();
        }
        self.textures
            .entry(tile)
            .or_default()
            .get_or_insert_with(|| {
                let texture = make();
                self.resident_textures += 1;
                texture
            })
    }

    /// Whether this tile has a drawable result, including known transparency.
    pub fn contains(&self, tile: Tile) -> bool {
        self.textures.contains_key(&tile)
    }

    /// No drawing can reach this cell. Keep its coverage and discard its GPU
    /// allocation. Empty entries share the ordinary eviction and invalidation rules.
    pub(crate) fn mark_transparent(&mut self, tile: Tile) {
        if !self.contains(tile) {
            self.reclaim_slot();
        }
        #[cfg(feature = "blood")]
        {
            self.edit(&[TilePoolEdit {
                tile: tile.into(),
                kind: 1,
            }]);
            self.textures.insert(tile, None);
        }
        #[cfg(not(feature = "blood"))]
        if self.textures.insert(tile, None).flatten().is_some() {
            self.resident_textures -= 1;
        }
    }

    /// Explicitly drop `tile`'s cached texture, returning the evicted handle if it
    /// was present. Unlike `evict_farthest` (the budget-driven policy), this is a
    /// CONTENT invalidation: C.8 step 3 calls it when a delta touches a node so a
    /// stale-factor texture showing outdated content is dropped immediately, not
    /// just LRU-aged. No-op (returns `None`) for an untracked tile.
    pub fn remove(&mut self, tile: Tile) -> Option<T> {
        #[cfg(feature = "blood")]
        {
            if self.contains(tile) {
                self.edit(&[TilePoolEdit {
                    tile: tile.into(),
                    kind: 0,
                }]);
            }
            self.textures.remove(&tile).flatten()
        }
        #[cfg(not(feature = "blood"))]
        {
            let texture = self.textures.remove(&tile).flatten();
            if texture.is_some() {
                self.resident_textures -= 1;
            }
            texture
        }
    }

    #[cfg(feature = "blood")]
    fn edit(&mut self, edits: &[TilePoolEdit]) {
        self.resident_textures = crate::blood::checked(|| unsafe {
            crystal_tile_pool_edit(self.handle, edits.as_ptr(), edits.len())
        });
    }

    /// Remove a batch of selected cells and surrender their native handles.
    #[cfg(feature = "blood")]
    pub(crate) fn remove_tiles(&mut self, tiles: &[Tile]) -> Vec<Option<T>> {
        if tiles.is_empty() {
            return Vec::new();
        }
        let edits: Vec<_> = tiles
            .iter()
            .map(|&tile| TilePoolEdit {
                tile: tile.into(),
                kind: 0,
            })
            .collect();
        self.edit(&edits);
        tiles
            .iter()
            .map(|tile| self.textures.remove(tile).flatten())
            .collect()
    }

    /// Drop EVERY cached texture handle. The handles are owned (a GPU `Surface` in
    /// D.5), so dropping them releases the backing VRAM. Called on a BULK reset (a
    /// page switch / document load = a new scene), where the old scene's tiles can
    /// never be valid for the new one, keeping them would ghost the previous page
    /// (same `(col,row)` + bake factor → the factor-only ghost-prune can't drop them).
    pub fn clear(&mut self) {
        #[cfg(feature = "blood")]
        crate::blood::checked(|| unsafe { crystal_tile_pool_clear(self.handle) });
        self.textures.clear();
        self.resident_textures = 0;
    }

    /// Read the cached handle for `tile`, if present.
    pub fn get(&self, tile: Tile) -> Option<&T> {
        self.textures.get(&tile).and_then(Option::as_ref)
    }

    /// Mutably read the cached handle for `tile`, if present. Needed by D.5's
    /// paint/blit, where the handle is a GPU `Surface` whose canvas + `draw` both
    /// take `&mut self`. Does NOT acquire/evict: the tile must already be cached
    /// (acquire first).
    pub fn get_mut(&mut self, tile: Tile) -> Option<&mut T> {
        self.textures.get_mut(&tile).and_then(Option::as_mut)
    }

    /// Number of cached tiles. Always `<= capacity()`.
    pub fn len(&self) -> usize {
        self.textures.len()
    }

    /// Whether the pool holds no cached tiles.
    pub fn is_empty(&self) -> bool {
        self.textures.is_empty()
    }

    /// GPU texture bytes. Known-transparent cells use only bounded map entries.
    pub fn byte_usage(&self) -> usize {
        self.resident_textures * TILE_BYTES
    }

    /// Evict the last tile in the same order used to admit prefetch.
    /// No-op if the pool is empty. The evicted tile becomes uncached.
    #[cfg(not(feature = "blood"))]
    fn evict_farthest(&mut self) -> Option<T> {
        // The map is bounded by the tile budget, so a linear scan needs no heap.
        let victim = self
            .textures
            .keys()
            .copied()
            .max_by_key(|&tile| self.window.rank(tile));
        victim.and_then(|victim| {
            // METRICS (8a.1): one farthest-from-view eviction this frame. Pure
            // observability: same contract as the save-layer tally.
            crate::metrics::bump_evictions();
            self.remove(victim)
        })
    }

    /// Make room for ONE new tile and HAND BACK the evicted tile's surface for
    /// REUSE: the anti-FBO-churn primitive. Returns `Some(surface)` when the pool
    /// was full (the farthest tile's GPU surface, for the caller to `clear` +
    /// repaint instead of allocating a fresh render target: allocating one per new
    /// tile during a pan is an implicit `glFinish` FBO-creation stall that dominated
    /// the flush, ~2 ms PER PLAIN tile). Returns `None` when the pool has a free slot
    /// (warming up), then the caller allocates. If the budget shrank below `len`,
    /// the FIRST evicted surface is returned for reuse and the rest are dropped
    /// (truly freeing VRAM). Budget-clean: `len` ends `< capacity`, so the
    /// subsequent `insert_directly` lands the new tile within budget.
    #[cfg(feature = "blood")]
    pub fn reclaim_slot(&mut self) -> Option<T> {
        let capacity = self.capacity().max(1);
        let count = self.len().saturating_sub(capacity - 1);
        if count == 0 {
            return None;
        }
        let mut single = [BloodTile::default()];
        let mut batch;
        let evicted = if count == 1 {
            &mut single[..]
        } else {
            batch = vec![BloodTile::default(); count];
            batch.as_mut_slice()
        };
        let reclaimed = crate::blood::checked(|| unsafe {
            crystal_tile_pool_reclaim(
                self.handle,
                &self.window.into(),
                capacity,
                evicted.as_mut_ptr(),
                evicted.len(),
            )
        });
        self.resident_textures = reclaimed.resident;
        let mut handles = evicted[..reclaimed.count].iter().map(|&coord| {
            crate::metrics::bump_evictions();
            self.textures
                .remove(&coord.into())
                .expect("evicted tile slot")
        });
        let reused = handles.next().flatten();
        if handles.len() > 0 {
            drop(handles.collect::<Vec<_>>());
        }
        reused
    }

    #[cfg(not(feature = "blood"))]
    pub fn reclaim_slot(&mut self) -> Option<T> {
        let cap = self.capacity().max(1);
        if self.textures.len() < cap {
            return None;
        }
        let reused = self.evict_farthest();
        while self.textures.len() >= cap {
            self.evict_farthest(); // budget shrank: drop extras (free VRAM)
        }
        reused
    }

    /// Insert a tile's surface WITHOUT running the eviction loop: the caller already
    /// made room via [`reclaim_slot`]. Pairs with the recycle path so a reused
    /// surface re-enters the map under its new tile key.
    pub fn insert_directly(&mut self, tile: Tile, surface: T) {
        #[cfg(feature = "blood")]
        {
            self.edit(&[TilePoolEdit {
                tile: tile.into(),
                kind: 2,
            }]);
            self.textures.insert(tile, Some(surface));
        }
        #[cfg(not(feature = "blood"))]
        if self
            .textures
            .insert(tile, Some(surface))
            .flatten()
            .is_none()
        {
            self.resident_textures += 1;
        }
    }
}

#[cfg(feature = "blood")]
impl<T> Drop for TexturePool<T> {
    fn drop(&mut self) {
        crate::blood::checked(|| unsafe { crystal_tile_pool_drop(self.handle) });
    }
}

impl<T> Default for TexturePool<T> {
    /// A pool capped at the default `TILE_POOL_BYTES` (256 MiB ⇒ 256 slots).
    fn default() -> Self {
        Self::with_budget_bytes(TILE_POOL_BYTES)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tiles::grid::Tile;

    /// A small test pool: 8 slots (8 × TILE_BYTES budget).
    fn pool8() -> TexturePool<u32> {
        TexturePool::with_budget_bytes(8 * TILE_BYTES)
    }

    #[test]
    fn a_fresh_tile_pool_reuses_hits_and_recycles_at_capacity() {
        let mut p = pool8();
        assert!(p.is_empty());
        assert_eq!(p.len(), 0);
        assert_eq!(p.byte_usage(), 0);
        assert!(!p.contains((0, 0)));
        p.set_viewport_center((0, 0));
        // Not full → no surface handed back (caller allocates).
        assert_eq!(
            p.reclaim_slot(),
            None,
            "a non-full pool allocates, no recycle"
        );
        // Fill to capacity (8 tiles along a row; (7,0) is farthest from center (0,0)).
        p.acquire((1, 0), || 11);
        assert_eq!(
            *p.acquire((1, 0), || panic!("a hit must return the old handle")),
            11
        );
        assert_eq!(p.len(), 1);
        for col in [0, 2, 3, 4, 5, 6, 7] {
            p.acquire((col, 0), || col as u32);
        }
        assert_eq!(p.len(), 8);
        // Full → reclaim hands back the FARTHEST tile's handle for reuse, and the
        // pool now has exactly one free slot (len == cap - 1), NOT over budget.
        let recycled = p.reclaim_slot();
        assert_eq!(
            recycled,
            Some(7),
            "the farthest tile's surface is handed back"
        );
        assert_eq!(p.len(), 7, "reclaim freed exactly one slot");
        assert!(!p.contains((7, 0)), "the farthest tile was evicted");
        // The recycled surface re-enters under a new key via insert_directly.
        p.insert_directly((8, 0), recycled.unwrap());
        assert_eq!(p.len(), 8);
        assert!(p.contains((8, 0)));
    }

    #[test]
    fn capacity_is_budget_bytes_div_tile_bytes() {
        assert_eq!(pool8().capacity(), 8);
        // Default budget is 256 MiB ⇒ 256 one-MiB tiles.
        assert_eq!(
            TexturePool::<u32>::default().capacity(),
            TILE_POOL_BYTES / TILE_BYTES
        );
        assert_eq!(TexturePool::<u32>::default().capacity(), 256);
        // The byte budget is exposed alongside the derived capacity.
        assert_eq!(pool8().budget_bytes(), 8 * TILE_BYTES);
    }

    #[test]
    fn acquire_beyond_capacity_evicts_farthest_from_center() {
        let mut p = pool8();
        p.set_viewport_center((0, 0));

        // Eight tiles along a row at increasing Chebyshev distance from (0,0):
        // distances 1,2,3,4,5,6,7,8. (8,0) is unambiguously the farthest.
        let tiles: [Tile; 8] = [
            (1, 0),
            (2, 0),
            (3, 0),
            (4, 0),
            (5, 0),
            (6, 0),
            (7, 0),
            (8, 0),
        ];
        for (i, &t) in tiles.iter().enumerate() {
            p.acquire(t, || i as u32);
        }
        assert_eq!(p.len(), 8, "pool is full at capacity");
        assert!(
            p.contains((8, 0)),
            "farthest tile cached before the overflow"
        );

        // The 9th acquire overflows: the farthest existing tile (8,0) is evicted.
        p.acquire((1, 1), || 99);

        assert!(
            !p.contains((8, 0)),
            "farthest-from-center tile (8,0) was evicted"
        );
        assert!(p.contains((1, 1)), "the newly acquired tile is present");
        assert_eq!(p.len(), 8, "size stays at capacity after evict-then-insert");
        // Every nearer tile survives.
        for &t in &tiles[..7] {
            assert!(p.contains(t), "nearer tile {t:?} must survive eviction");
        }
    }

    #[test]
    fn evicted_tile_becomes_uncached() {
        let mut p = pool8();
        p.set_viewport_center((0, 0));

        // Fill 8 tiles; (100, 0) is by far the farthest and will be evicted.
        let far = (100, 0);
        p.acquire(far, || 0);
        for c in 1..=7 {
            p.acquire((c, 0), || c as u32);
        }
        assert!(p.contains(far));
        assert_eq!(p.len(), 8);

        // Overflow → the far tile is evicted and is no longer cached, so the
        // scheduler will reclassify it as uncached and re-rasterize it.
        p.acquire((0, 1), || 42);
        assert!(!p.contains(far), "evicted tile is uncached");
    }

    #[test]
    fn byte_usage_tracks_surface_transitions_and_replacements() {
        let mut p = TexturePool::with_budget_bytes(2 * TILE_BYTES);
        p.mark_transparent((0, 0));
        assert_eq!(p.byte_usage(), 0);
        p.acquire((0, 0), || 1);
        p.insert_directly((0, 0), 2);
        assert_eq!(p.byte_usage(), TILE_BYTES);
        p.mark_transparent((0, 0));
        p.mark_transparent((0, 0));
        p.insert_directly((0, 0), 3);
        p.acquire((1, 0), || 4);
        assert_eq!(p.reclaim_slot(), Some(4));
        assert_eq!(p.byte_usage(), TILE_BYTES);
        p.clear();
        assert_eq!(p.byte_usage(), 0);
    }

    #[test]
    fn byte_usage_never_exceeds_budget() {
        let mut p = pool8();
        p.set_viewport_center((0, 0));

        // Acquire far more tiles than the pool can hold; the invariant must hold
        // at every step: byte_usage <= budget AND len <= capacity.
        for i in 0..100 {
            p.acquire((i, i), || i as u32);
            assert!(
                p.byte_usage() <= p.budget_bytes(),
                "byte_usage {} must never exceed budget {}",
                p.byte_usage(),
                p.budget_bytes()
            );
            assert!(p.len() <= p.capacity(), "len must never exceed capacity");
        }
        // After saturating, the pool sits exactly at the budget.
        assert_eq!(p.len(), 8);
        assert_eq!(p.byte_usage(), 8 * TILE_BYTES);
    }

    #[test]
    fn pan_changes_which_tile_is_farthest() {
        let mut p = pool8();
        p.set_viewport_center((0, 0));

        // Fill with tiles spread on a line. From center (0,0) the farthest is
        // (10, 0); from a panned center (20, 0) the farthest becomes (0, 0).
        let tiles: [Tile; 8] = [
            (0, 0),
            (2, 0),
            (4, 0),
            (5, 0),
            (6, 0),
            (7, 0),
            (8, 0),
            (10, 0),
        ];
        for (i, &t) in tiles.iter().enumerate() {
            p.acquire(t, || i as u32);
        }
        assert_eq!(p.len(), 8);

        // Pan the center far to the right; (0,0) is now the farthest tile.
        p.set_viewport_center((20, 0));

        // Acquire a fresh tile NEAR the new center → it overflows and evicts the
        // tile now-farthest from the NEW center, which is (0,0), NOT (10,0).
        p.acquire((20, 0), || 77);

        assert!(
            !p.contains((0, 0)),
            "after pan, (0,0) is farthest and is evicted"
        );
        assert!(
            p.contains((10, 0)),
            "(10,0) is now near the panned center and survives"
        );
        assert!(p.contains((20, 0)), "the freshly acquired tile is present");
        assert_eq!(p.len(), 8);
    }

    #[test]
    fn remove_drops_a_specific_tile_and_returns_its_handle() {
        // C.8 step 3: explicit content invalidation drops exactly the named tile,
        // returns its handle, and is a no-op for an untracked tile.
        let mut p = pool8();
        p.acquire((1, 0), || 11);
        p.acquire((2, 0), || 22);
        assert_eq!(p.len(), 2);

        assert_eq!(
            p.remove((1, 0)),
            Some(11),
            "removed tile returns its handle"
        );
        assert!(!p.contains((1, 0)), "removed tile is uncached");
        assert!(p.contains((2, 0)), "the other tile survives");
        assert_eq!(p.len(), 1);

        assert_eq!(
            p.remove((9, 9)),
            None,
            "removing an untracked tile is a no-op"
        );
        assert_eq!(p.len(), 1);
    }
}
