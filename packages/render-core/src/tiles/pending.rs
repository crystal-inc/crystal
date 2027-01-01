// Tile scheduling: spiral ordering + priority classes.
//
// The renderer paints dirty tiles in an order that puts the most important
// region in front of the user first: tiles nearest the viewport center, the
// visible region before the surrounding interest ring, and (within each region)
// already-cached tiles before uncached ones. This module is the pure scheduler
// that decides WHICH tile to rasterize next: no GPU, no Skia.
//
// SPIRAL ORDER (load-bearing, documented + tested):
//   `spiral_from(center)` emits tiles in NON-DECREASING Chebyshev distance
//   `max(|dcol|, |drow|)` from `center`. Ring 0 is the center; ring `r` is the
//   square shell of tiles at Chebyshev distance exactly `r` (8·r tiles for
//   r ≥ 1). The within-ring traversal is fixed: ROW-MAJOR over the ring's
//   bounding box, filtered to the shell, for ring `r`, iterate rows
//   `center.row - r ..= center.row + r`, and within each row cols
//   `center.col - r ..= center.col + r`, emitting only tiles whose Chebyshev
//   distance equals `r`. This is stable and deterministic; callers depend on it.
//
// PRIORITY CLASSES (highest precedence first):
//   VisibleEdited → VisibleBlank → VisibleCached → VisibleUncached →
//   InterestCached → InterestUncached.
//   A dirty tile outside `visible ∪ interest` is NOT scheduled.

use crate::tiles::grid::{Tile, TileRange};

#[cfg(feature = "blood")]
use crate::tiles::grid::BloodTile;

#[cfg(feature = "blood")]
#[derive(Clone, Copy)]
#[repr(C)]
pub(crate) struct BloodWindow {
    visible: TileRange,
    ahead: TileRange,
    interest: TileRange,
    center: BloodTile,
}

#[cfg(feature = "blood")]
impl From<TileWindow> for BloodWindow {
    fn from(window: TileWindow) -> Self {
        Self {
            visible: window.visible,
            ahead: window.ahead,
            interest: window.interest,
            center: window.center.into(),
        }
    }
}

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodCandidate {
    tile: BloodTile,
    edited: bool,
    blank: bool,
    cached: bool,
}

#[cfg(feature = "blood")]
#[derive(Clone, Copy, Default)]
#[repr(C)]
struct BloodBatch {
    origin: BloodTile,
    dimension: u8,
    edited: bool,
    anchor: usize,
    first: usize,
    second: usize,
    third: usize,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    #[cfg(test)]
    fn crystal_tiles_distance(a: &BloodTile, b: &BloodTile) -> i32;
    fn crystal_tiles_spiral_step(state: &mut TileSpiral) -> BloodTile;
    fn crystal_tiles_choose_prefetch(window: &BloodWindow, capacity: usize, host: usize) -> bool;
    fn crystal_tiles_schedule(
        inputs: *const BloodCandidate,
        input_len: usize,
        visible: &TileRange,
        interest: &TileRange,
        center: &BloodTile,
        ordered: *mut ScheduledTile,
        ordered_len: usize,
    ) -> u64;
    fn crystal_tiles_plan_batches(
        ordered: *const ScheduledTile,
        ordered_len: usize,
        active: *const u8,
        active_len: usize,
        planned: *mut BloodBatch,
        planned_len: usize,
    ) -> usize;
}

/// The scheduling priority classes, in precedence order (highest first).
/// `Ord` is derived so the enum's declaration order IS the precedence: lower
/// discriminant = higher priority = scheduled earlier.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[cfg_attr(feature = "blood", repr(u8))]
pub enum TilePriority {
    /// Inside the visible rect, where the screen still shows what was there before
    /// an edit.
    VisibleEdited,
    /// Inside the visible rect, where nothing painted earlier covers for it.
    /// During a zoom-out that is the rim: the tiles of the last scale still fill
    /// the middle, and sharply.
    VisibleBlank,
    /// Inside the visible rect AND already cached: repaint these first.
    VisibleCached,
    /// Inside the visible rect, not yet cached.
    VisibleUncached,
    /// In the interest ring (just outside visible), already cached.
    InterestCached,
    /// In the interest ring, not yet cached.
    InterestUncached,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "blood", repr(C))]
struct ScheduledTile {
    #[cfg(not(feature = "blood"))]
    tile: Tile,
    #[cfg(feature = "blood")]
    tile: BloodTile,
    priority: TilePriority,
    edited: bool,
    cached: bool,
}

impl ScheduledTile {
    fn tile(&self) -> Tile {
        #[cfg(feature = "blood")]
        {
            self.tile.into()
        }
        #[cfg(not(feature = "blood"))]
        {
            self.tile
        }
    }
}

#[cfg(feature = "blood")]
impl Default for ScheduledTile {
    fn default() -> Self {
        Self {
            tile: BloodTile::default(),
            priority: TilePriority::VisibleEdited,
            edited: false,
            cached: false,
        }
    }
}

/// One rectangular unit of raster work. A batch is either one tile or a full,
/// aligned 2×2 block of compatible priorities. Keeping
/// the rectangle complete lets the renderer share one paint/effect pass without
/// pulling incompatible or already-clean tiles into the work.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TileBatch {
    origin: Tile,
    width: u8,
    height: u8,
    edited: bool,
}

impl TileBatch {
    pub fn origin(&self) -> Tile {
        self.origin
    }

    pub fn dimensions(&self) -> (u8, u8) {
        (self.width, self.height)
    }

    pub fn len(&self) -> usize {
        self.width as usize * self.height as usize
    }

    pub fn is_empty(&self) -> bool {
        self.width == 0 || self.height == 0
    }

    /// Whether an edit changed one of its tiles.
    #[cfg(test)]
    pub(crate) fn is_edited(&self) -> bool {
        self.edited
    }

    pub fn tiles(&self) -> impl Iterator<Item = Tile> + '_ {
        let cols = self.origin.0..self.origin.0 + self.width as i32;
        cols.flat_map(move |col| {
            (self.origin.1..self.origin.1 + self.height as i32).map(move |row| (col, row))
        })
    }
}

/// Chebyshev distance between two tiles: `max(|dcol|, |drow|)`. Shared with the
/// texture pool's farthest-from-view eviction (`pool.rs`): one distance metric
/// across the tile subsystem.
#[cfg(all(test, feature = "blood"))]
pub(crate) fn chebyshev(a: Tile, b: Tile) -> i32 {
    crate::blood::checked(|| unsafe { crystal_tiles_distance(&a.into(), &b.into()) })
}

#[cfg(not(feature = "blood"))]
pub(crate) fn chebyshev(a: Tile, b: Tile) -> i32 {
    (a.0 - b.0).abs().max((a.1 - b.1).abs())
}

/// An infinite iterator over tiles in non-decreasing Chebyshev distance from a
/// center. See the module-level SPIRAL ORDER note for the exact, stable
/// within-ring traversal. Callers bound it with `.take(...)` / a rect filter.
#[cfg_attr(feature = "blood", repr(C))]
pub struct TileSpiral {
    #[cfg(not(feature = "blood"))]
    center: Tile,
    #[cfg(feature = "blood")]
    center: BloodTile,
    /// Current ring radius (Chebyshev distance) being emitted.
    ring: i32,
    /// Next row offset within the current ring's bounding box, in `[-ring, ring]`.
    row: i32,
    /// Next col offset within the current ring's bounding box, in `[-ring, ring]`.
    col: i32,
}

impl Iterator for TileSpiral {
    type Item = Tile;

    #[cfg(feature = "blood")]
    fn next(&mut self) -> Option<Tile> {
        Some(crate::blood::checked(|| unsafe { crystal_tiles_spiral_step(self) }).into())
    }

    #[cfg(not(feature = "blood"))]
    fn next(&mut self) -> Option<Tile> {
        loop {
            // Ring 0 is the single center tile; emit it then advance to ring 1.
            if self.ring == 0 {
                let tile = self.center;
                self.ring = 1;
                self.row = -1;
                self.col = -1;
                return Some(tile);
            }

            // Walk the ring's bounding box row-major, emitting only shell tiles
            // (those whose Chebyshev distance equals `ring`).
            if self.row > self.ring {
                // Bounding box exhausted: advance to the next ring.
                self.ring += 1;
                self.row = -self.ring;
                self.col = -self.ring;
                continue;
            }

            let candidate = (self.center.0 + self.col, self.center.1 + self.row);
            let on_shell = self.col.abs().max(self.row.abs()) == self.ring;

            // Advance the (row, col) cursor for the next call.
            if self.col >= self.ring {
                self.col = -self.ring;
                self.row += 1;
            } else {
                self.col += 1;
            }

            if on_shell {
                return Some(candidate);
            }
        }
    }
}

/// Emit tiles in non-decreasing Chebyshev distance from `center` (infinite).
pub fn spiral_from(center: Tile) -> TileSpiral {
    TileSpiral {
        #[cfg(not(feature = "blood"))]
        center,
        #[cfg(feature = "blood")]
        center: center.into(),
        ring: 0,
        row: 0,
        col: 0,
    }
}

/// Scheduling and eviction must agree on which tiles fit. A visible corner
/// can be farther from the centre than a tile beyond the top of a wide view.
#[derive(Clone, Copy)]
pub(crate) struct TileWindow {
    pub visible: TileRange,
    pub ahead: TileRange,
    pub interest: TileRange,
    pub center: Tile,
}

impl TileWindow {
    #[cfg(not(feature = "blood"))]
    pub(crate) fn rank(self, tile: Tile) -> impl Ord {
        (
            !self.visible.contains(tile),
            !self.ahead.contains(tile),
            !self.interest.contains(tile),
            chebyshev(tile, self.center),
            tile,
        )
    }

    /// Count clean tiles too, so another frame asks for the same neighbourhood.
    #[cfg(feature = "blood")]
    pub(crate) fn admits(self, capacity: usize) -> impl Fn(Tile) -> bool {
        let mut host = crate::blood::CallbackHost::new(std::collections::HashSet::<Tile>::new());
        let bounded = crate::blood::checked(|| unsafe {
            crystal_tiles_choose_prefetch(
                &self.into(),
                capacity,
                std::ptr::from_mut(&mut host) as usize,
            )
        });
        let allowed = host.finish();
        let has_cell = |range: TileRange, (col, row)| {
            (range.min_col..=range.max_col).contains(&col)
                && (range.min_row..=range.max_row).contains(&row)
        };
        move |tile| {
            has_cell(self.visible, tile)
                || if bounded {
                    allowed.contains(&tile)
                } else {
                    has_cell(self.interest, tile)
                }
        }
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn admits(self, capacity: usize) -> impl Fn(Tile) -> bool {
        let cutoff = if self.interest.tiles().nth(capacity).is_some() {
            let spare = capacity.saturating_sub(self.visible.tiles().count());
            let mut ring: Vec<_> = self
                .interest
                .tiles()
                .filter(|&t| !self.visible.contains(t))
                .map(|t| self.rank(t))
                .collect();
            ring.sort_unstable();
            ring.into_iter().nth(spare)
        } else {
            None
        };
        move |tile| {
            self.visible.contains(tile)
                || (self.interest.contains(tile)
                    && cutoff
                        .as_ref()
                        .is_none_or(|first_out| self.rank(tile) < *first_out))
        }
    }
}

#[cfg(feature = "blood")]
#[no_mangle]
extern "C" fn crystal_tiles_publish_prefetch(host: usize, tiles: *const BloodTile, len: usize) {
    // SAFETY: admits lends this host exclusively while Blood publishes its
    // selected coordinates and the span is live for this callback.
    let host =
        unsafe { &mut *(host as *mut crate::blood::CallbackHost<std::collections::HashSet<Tile>>) };
    let tiles = unsafe { std::slice::from_raw_parts(tiles, len) };
    host.invoke(|allowed| allowed.extend(tiles.iter().copied().map(Tile::from)));
}

/// Classify a tile into one of the priority classes, or `None` if it is
/// outside `visible ∪ interest` (and therefore must not be scheduled).
///
/// "Visible" = inside `visible`. "Interest-only" = inside `interest` but not
/// `visible`. `interest` is expected to be a superset of `visible` (the ring
/// just outside), but the classification is robust either way: visible
/// membership is checked first, so a tile in both lands in a Visible class.
#[cfg(not(feature = "blood"))]
fn classify(
    tile: Tile,
    visible: &TileRange,
    interest: &TileRange,
    is_edited: bool,
    is_blank: &impl Fn(Tile) -> bool,
    is_cached: &impl Fn(Tile) -> bool,
) -> Option<TilePriority> {
    if visible.contains(tile) {
        Some(if is_blank(tile) {
            TilePriority::VisibleBlank
        } else if is_edited {
            TilePriority::VisibleEdited
        } else if is_cached(tile) {
            TilePriority::VisibleCached
        } else {
            TilePriority::VisibleUncached
        })
    } else if interest.contains(tile) {
        Some(if is_cached(tile) {
            TilePriority::InterestCached
        } else {
            TilePriority::InterestUncached
        })
    } else {
        None
    }
}

/// A scheduled, ordered list of dirty tiles ready to be rasterized.
///
/// Construction classifies every dirty tile, drops the ones outside
/// `visible ∪ interest`, and sorts the rest by `(priority class, Chebyshev
/// distance from center, stable within-ring tiebreak)`. The result is fully
/// deterministic: no `HashSet` iteration order leaks into the output.
#[derive(Default)]
pub struct PendingTiles {
    #[cfg(not(feature = "blood"))]
    ordered: std::collections::VecDeque<ScheduledTile>,
    #[cfg(feature = "blood")]
    ordered: Vec<ScheduledTile>,
    #[cfg(feature = "blood")]
    active: Vec<u8>,
    #[cfg(feature = "blood")]
    head: usize,
    #[cfg(feature = "blood")]
    remaining: usize,
    #[cfg(feature = "blood")]
    batches: std::vec::IntoIter<BloodBatch>,
}

impl PendingTiles {
    /// Build the schedule.
    ///
    /// * `dirty`: the dirty tiles to schedule (any order; deduped here).
    /// * `visible`: the viewport's visible tile rect.
    /// * `interest`: the interest tile rect (the ring just outside visible;
    ///   expected to contain `visible`).
    /// * `is_edited` (predicate): did an edit change what this tile shows?
    /// * `is_blank` (predicate): does nothing painted cover this visible tile?
    /// * `is_cached` (predicate): is this tile already cached?
    /// * `center`: the viewport center tile (drives the spiral ordering).
    ///
    /// Rect sizes are NOT hardcoded: the caller supplies both rects.
    #[cfg(feature = "blood")]
    pub fn new(
        dirty: impl IntoIterator<Item = Tile>,
        visible: TileRange,
        interest: TileRange,
        is_edited: impl Fn(Tile) -> bool,
        is_blank: impl Fn(Tile) -> bool,
        is_cached: impl Fn(Tile) -> bool,
        center: Tile,
    ) -> Self {
        // A dirty key names one tile. Sample the live inputs once per key
        // before passing immutable facts to the scheduler.
        let mut seen = std::collections::HashSet::new();
        let inputs: Vec<_> = dirty
            .into_iter()
            .filter(|&tile| seen.insert(tile))
            .map(|tile| BloodCandidate {
                tile: tile.into(),
                edited: is_edited(tile),
                blank: is_blank(tile),
                cached: is_cached(tile),
            })
            .collect();
        let mut ordered = vec![ScheduledTile::default(); inputs.len()];
        let count = crate::blood::checked(|| unsafe {
            crystal_tiles_schedule(
                inputs.as_ptr(),
                inputs.len(),
                &visible,
                &interest,
                &center.into(),
                ordered.as_mut_ptr(),
                ordered.len(),
            )
        });
        ordered.truncate(count as usize);
        Self {
            active: vec![1; ordered.len()],
            remaining: ordered.len(),
            ordered,
            ..Self::default()
        }
    }

    #[cfg(not(feature = "blood"))]
    pub fn new(
        dirty: impl IntoIterator<Item = Tile>,
        visible: TileRange,
        interest: TileRange,
        is_edited: impl Fn(Tile) -> bool,
        is_blank: impl Fn(Tile) -> bool,
        is_cached: impl Fn(Tile) -> bool,
        center: Tile,
    ) -> Self {
        // The within-ring stable tiebreak: a tile's index in the spiral
        // emission order. Building a position map up front would require
        // knowing the max distance; instead we sort by (class, distance) and
        // break ties with the ring's row-major key, which matches the spiral's
        // documented within-ring traversal (row-major over the shell).
        let mut scheduled: Vec<(i32, (i32, i32), ScheduledTile)> = Vec::new();

        // Dedup defensively so a tile listed twice in `dirty` is scheduled once.
        let mut seen = std::collections::HashSet::new();

        for tile in dirty {
            if !seen.insert(tile) {
                continue;
            }
            let edited = is_edited(tile);
            let Some(priority) = classify(tile, &visible, &interest, edited, &is_blank, &is_cached)
            else {
                continue; // outside visible ∪ interest: skip entirely.
            };
            let dist = chebyshev(tile, center);
            // Within-ring tiebreak = row-major offset key (drow, dcol), matching
            // the spiral's documented traversal order.
            let tiebreak = (tile.1 - center.1, tile.0 - center.0);
            let entry = ScheduledTile {
                tile,
                priority,
                edited,
                cached: is_cached(tile),
            };
            scheduled.push((dist, tiebreak, entry));
        }

        // Sort by class (precedence), then distance (nearest first), then the
        // stable within-ring key. `TilePriority`'s derived `Ord` makes the
        // declaration order the precedence.
        scheduled.sort_by_key(|(dist, tiebreak, entry)| (entry.priority, *dist, *tiebreak));

        PendingTiles {
            ordered: scheduled.into_iter().map(|(_, _, entry)| entry).collect(),
        }
    }

    /// Pop the next raster unit. A complete aligned 2×2 block is coalesced only
    /// when all four tiles are pending and their priorities allow it; otherwise the
    /// head tile remains a one-tile batch. A blank tile takes the rest of its block along
    /// if that is visible too, an edited one if it is also as far (all cached, or none):
    /// painted alone, it would leave the others to be painted one by one, and the view
    /// would be sharp later. This is one deterministic
    /// algorithm for every scene size and never manufactures work for a clean tile.
    #[cfg(feature = "blood")]
    pub fn next_batch(&mut self) -> Option<TileBatch> {
        if self.is_empty() {
            return None;
        }
        if self.batches.len() == 0 {
            self.plan_batches();
        }
        let batch = self.batches.next().expect("nonempty pending tile plan");
        self.active[batch.anchor] = 0;
        if batch.dimension == 2 {
            for index in [batch.first, batch.second, batch.third] {
                self.active[index] = 0;
            }
        }
        let result = TileBatch {
            origin: batch.origin.into(),
            width: batch.dimension,
            height: batch.dimension,
            edited: batch.edited,
        };
        self.remaining -= result.len();
        self.advance_head();
        Some(result)
    }

    #[cfg(feature = "blood")]
    fn plan_batches(&mut self) {
        let mut planned = vec![BloodBatch::default(); self.remaining];
        let count = crate::blood::checked(|| unsafe {
            crystal_tiles_plan_batches(
                self.ordered.as_ptr(),
                self.ordered.len(),
                self.active.as_ptr(),
                self.active.len(),
                planned.as_mut_ptr(),
                planned.len(),
            )
        });
        planned.truncate(count);
        self.batches = planned.into_iter();
    }

    #[cfg(feature = "blood")]
    fn advance_head(&mut self) {
        while self.active.get(self.head) == Some(&0) {
            self.head += 1;
        }
    }

    #[cfg(not(feature = "blood"))]
    pub fn next_batch(&mut self) -> Option<TileBatch> {
        let anchor = self.ordered.pop_front()?;
        let origin = (
            anchor.tile.0.div_euclid(2) * 2,
            anchor.tile.1.div_euclid(2) * 2,
        );
        let required = [
            origin,
            (origin.0, origin.1 + 1),
            (origin.0 + 1, origin.1),
            (origin.0 + 1, origin.1 + 1),
        ];
        let joins = |entry: &ScheduledTile| match anchor.priority {
            // The first paint of a tile can take several frames, which a repaint of what
            // is on screen does not wait for: the next edit would start it again.
            TilePriority::VisibleEdited => {
                entry.priority <= TilePriority::VisibleUncached && entry.cached == anchor.cached
            }
            TilePriority::VisibleBlank => (TilePriority::VisibleBlank
                ..=TilePriority::VisibleUncached)
                .contains(&entry.priority),
            class => entry.priority == class,
        };
        let mut remove = Vec::with_capacity(3);
        for tile in required {
            if tile == anchor.tile {
                continue;
            }
            let Some(index) = self
                .ordered
                .iter()
                .position(|entry| entry.tile == tile && joins(entry))
            else {
                return Some(TileBatch {
                    origin: anchor.tile,
                    width: 1,
                    height: 1,
                    edited: anchor.edited,
                });
            };
            remove.push(index);
        }
        remove.sort_unstable_by(|a, b| b.cmp(a));
        let mut edited = anchor.edited;
        for index in remove {
            edited |= self.ordered.remove(index).is_some_and(|entry| entry.edited);
        }
        Some(TileBatch {
            origin,
            width: 2,
            height: 2,
            edited,
        })
    }

    pub fn batches(&mut self) -> PendingTileBatches<'_> {
        PendingTileBatches { pending: self }
    }

    /// Take back a batch that was not painted to its end. The next frame orders what is
    /// left here anew, so where in the line it stands does not matter.
    pub(crate) fn give_back(&mut self, batch: TileBatch) {
        let entry = |tile: Tile| ScheduledTile {
            #[cfg(not(feature = "blood"))]
            tile,
            #[cfg(feature = "blood")]
            tile: tile.into(),
            priority: TilePriority::VisibleCached,
            edited: batch.edited,
            cached: true,
        };
        #[cfg(feature = "blood")]
        {
            self.active.resize(self.active.len() + batch.len(), 1);
            self.remaining += batch.len();
            self.batches = Default::default();
        }
        self.ordered.extend(batch.tiles().map(entry));
    }

    /// All visible priorities precede prefetch, including after a batch pop.
    pub(crate) fn has_visible_work(&self) -> bool {
        self.entries()
            .next()
            .is_some_and(|entry| entry.priority < TilePriority::InterestCached)
    }

    #[cfg(not(feature = "blood"))]
    fn entries(&self) -> impl Iterator<Item = &ScheduledTile> {
        self.ordered.iter()
    }

    #[cfg(feature = "blood")]
    fn entries(&self) -> impl Iterator<Item = &ScheduledTile> {
        self.ordered[self.head..]
            .iter()
            .zip(&self.active[self.head..])
            .filter_map(|(entry, &active)| (active != 0).then_some(entry))
    }

    pub(crate) fn tiles(&self) -> impl Iterator<Item = Tile> + '_ {
        self.entries().map(ScheduledTile::tile)
    }

    /// The remaining tiles that an edit changed.
    pub(crate) fn edited(&self) -> impl Iterator<Item = Tile> + '_ {
        self.entries()
            .filter_map(|entry| entry.edited.then_some(entry.tile()))
    }

    /// Remaining scheduled tiles.
    pub fn len(&self) -> usize {
        #[cfg(not(feature = "blood"))]
        {
            self.ordered.len()
        }
        #[cfg(feature = "blood")]
        {
            self.remaining
        }
    }

    /// Whether the schedule is drained / empty.
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

pub struct PendingTileBatches<'a> {
    pending: &'a mut PendingTiles,
}

impl Iterator for PendingTileBatches<'_> {
    type Item = TileBatch;

    fn next(&mut self) -> Option<Self::Item> {
        self.pending.next_batch()
    }
}

/// `PendingTiles` is itself the scheduling iterator: `next()` pops the
/// highest-priority remaining tile (the canonical drain order). Implementing
/// `Iterator` (rather than an inherent `next`) lets callers also use `for`,
/// `collect`, `take`, etc. over the schedule.
impl Iterator for PendingTiles {
    type Item = Tile;

    /// Pop the next tile to rasterize, in scheduled order. `None` when drained.
    #[cfg(feature = "blood")]
    fn next(&mut self) -> Option<Tile> {
        let tile = self.ordered.get(self.head)?.tile();
        self.active[self.head] = 0;
        self.remaining -= 1;
        self.batches = Default::default();
        self.advance_head();
        Some(tile)
    }

    #[cfg(not(feature = "blood"))]
    fn next(&mut self) -> Option<Tile> {
        self.ordered.pop_front().map(|entry| entry.tile())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tiles::grid::{Tile, TileRange};

    /// Build a tile rect from inclusive bounds.
    fn rect(min_col: i32, min_row: i32, max_col: i32, max_row: i32) -> TileRange {
        TileRange {
            min_col,
            min_row,
            max_col,
            max_row,
        }
    }

    #[test]
    fn spiral_emits_in_nondecreasing_chebyshev_distance() {
        // First 9 tiles: ring 0 (center) + all 8 of ring 1.
        let got: Vec<Tile> = spiral_from((0, 0)).take(9).collect();
        assert_eq!(got.len(), 9);

        // First tile is the center.
        assert_eq!(got[0], (0, 0), "first emitted tile must be the center");

        // Distances are non-decreasing.
        let dists: Vec<i32> = got.iter().map(|&t| chebyshev(t, (0, 0))).collect();
        for w in dists.windows(2) {
            assert!(
                w[0] <= w[1],
                "Chebyshev distances must be non-decreasing: {dists:?}"
            );
        }

        // The center (dist 0) then exactly the 8 ring-1 tiles (dist 1) come
        // before any ring-2 tile.
        assert_eq!(dists[0], 0);
        assert!(
            dists[1..9].iter().all(|&d| d == 1),
            "tiles 1..9 must be ring 1"
        );

        // The 8 ring-1 tiles are exactly the 8 neighbors of the origin.
        let mut ring1: Vec<Tile> = got[1..9].to_vec();
        ring1.sort_unstable();
        let mut expected = vec![
            (-1, -1),
            (0, -1),
            (1, -1),
            (-1, 0),
            (1, 0),
            (-1, 1),
            (0, 1),
            (1, 1),
        ];
        expected.sort_unstable();
        assert_eq!(ring1, expected, "ring 1 must be the 8 surrounding tiles");
    }

    #[test]
    fn complete_same_priority_two_by_two_block_is_one_batch() {
        let mut pending = PendingTiles::new(
            [(0, 0), (1, 0), (0, 1), (1, 1)],
            rect(0, 0, 1, 1),
            rect(0, 0, 1, 1),
            |_| false,
            |_| false,
            |_| true,
            (0, 0),
        );

        let batch = pending.next_batch().expect("complete block");
        assert_eq!(batch.origin(), (0, 0));
        assert_eq!(batch.dimensions(), (2, 2));
        assert_eq!(
            batch.tiles().collect::<Vec<_>>(),
            vec![(0, 0), (0, 1), (1, 0), (1, 1)],
        );
        assert!(pending.is_empty());
    }

    #[test]
    fn batching_never_pulls_a_different_priority_or_missing_tile_forward() {
        let mut mixed_priority = PendingTiles::new(
            [(0, 0), (1, 0), (0, 1), (1, 1)],
            rect(0, 0, 1, 1),
            rect(0, 0, 1, 1),
            |_| false,
            |_| false,
            |tile| tile != (1, 1),
            (0, 0),
        );
        let first = mixed_priority.next_batch().expect("head tile");
        assert_eq!(first.dimensions(), (1, 1));
        assert_eq!(first.origin(), (0, 0));
        assert_eq!(mixed_priority.len(), 3);

        let mut incomplete = PendingTiles::new(
            [(0, 0), (1, 0), (0, 1)],
            rect(0, 0, 1, 1),
            rect(0, 0, 1, 1),
            |_| false,
            |_| false,
            |_| true,
            (0, 0),
        );
        let batches: Vec<_> = std::iter::from_fn(|| incomplete.next_batch()).collect();
        assert!(batches.iter().all(|batch| batch.dimensions() == (1, 1)));
        assert_eq!(
            batches
                .iter()
                .flat_map(TileBatch::tiles)
                .collect::<Vec<_>>(),
            vec![(0, 0), (1, 0), (0, 1)],
        );
    }

    #[test]
    fn spiral_ring_two_follows_ring_one() {
        // Tiles 9..25 are ring 2 (16 tiles, all Chebyshev distance 2).
        let got: Vec<Tile> = spiral_from((0, 0)).take(25).collect();
        let ring2 = &got[9..25];
        assert_eq!(ring2.len(), 16, "ring 2 has 16 tiles");
        assert!(
            ring2.iter().all(|&t| chebyshev(t, (0, 0)) == 2),
            "tiles 9..25 must all be Chebyshev distance 2"
        );
    }

    #[test]
    fn spiral_is_deterministic() {
        let a: Vec<Tile> = spiral_from((3, 3)).take(25).collect();
        let b: Vec<Tile> = spiral_from((3, 3)).take(25).collect();
        assert_eq!(a, b, "the spiral must be reproducible run-to-run");
    }

    #[test]
    fn pending_yields_by_priority_class_then_spiral() {
        // Visible rect: cols/rows 0..=2 (center at (1,1)). Interest rect: a wider
        // box 0..=4 that contains visible; interest-only tiles are in interest
        // but not visible.
        let visible = rect(0, 0, 2, 2);
        let interest = rect(0, 0, 4, 4);
        let center = (1, 1);

        // One dirty tile in EACH of the 4 classes, plus one outside both rects.
        let vis_cached = (1, 1); // inside visible, cached → VisibleCached
        let vis_uncached = (2, 2); // inside visible, uncached → VisibleUncached
        let int_cached = (4, 4); // interest-only, cached → InterestCached
        let int_uncached = (3, 4); // interest-only, uncached → InterestUncached
        let outside = (10, 10); // outside visible ∪ interest → skipped

        let cached = move |t: Tile| t == vis_cached || t == int_cached;

        let dirty = vec![
            // Deliberately scrambled input order.
            int_uncached,
            outside,
            vis_uncached,
            int_cached,
            vis_cached,
        ];

        let mut pending = PendingTiles::new(
            dirty,
            visible,
            interest,
            |_| false,
            |_| false,
            cached,
            center,
        );

        assert_eq!(pending.next(), Some(vis_cached), "VisibleCached first");
        assert_eq!(pending.next(), Some(vis_uncached), "VisibleUncached second");
        assert_eq!(pending.next(), Some(int_cached), "InterestCached third");
        assert_eq!(
            pending.next(),
            Some(int_uncached),
            "InterestUncached fourth"
        );
        assert_eq!(pending.next(), None, "outside tile never scheduled");
        assert!(pending.is_empty());
    }

    #[test]
    fn tile_outside_visible_and_interest_is_not_scheduled() {
        let visible = rect(0, 0, 2, 2);
        let interest = rect(0, 0, 4, 4);
        let center = (1, 1);

        let far = (100, 100); // far outside both rects
        let inside = (1, 1); // a control tile that DOES get scheduled

        let dirty = vec![far, inside];
        let mut pending = PendingTiles::new(
            dirty,
            visible,
            interest,
            |_| false,
            |_| false,
            |_| false,
            center,
        );

        // Only the inside tile is yielded; `far` never appears.
        assert_eq!(pending.next(), Some(inside));
        assert_eq!(
            pending.next(),
            None,
            "out-of-bounds tile must never be yielded"
        );
    }

    /// A zoom-out leaves the middle to the sharp tiles of the last scale, and the
    /// rim to nobody.
    #[test]
    fn what_nothing_covers_comes_before_the_middle() {
        let view = rect(0, 0, 4, 2);
        let rim = |tile: Tile| tile.0 == 0 || tile.0 == 4;
        let order: Vec<Tile> =
            PendingTiles::new(view.tiles(), view, view, |_| false, rim, |_| true, (2, 1)).collect();
        assert_eq!(order.len(), 15);
        assert!(order[..6].iter().all(|&tile| rim(tile)), "{order:?}");
        assert_eq!(order[6], (2, 1));
    }

    /// An old picture misleads more than an empty place, which the overview fills.
    #[test]
    fn what_an_edit_changed_comes_first_and_is_remembered() {
        let view = rect(0, 0, 4, 2);
        let interest = rect(0, 0, 5, 2);
        let edited = |tile: Tile| [(1, 0), (3, 2), (4, 0), (5, 0)].contains(&tile);
        let rim = |tile: Tile| tile.0 == 0 || tile.0 == 4;
        let mut pending = PendingTiles::new(
            interest.tiles(),
            view,
            interest,
            edited,
            rim,
            |_| true,
            (2, 1),
        );
        // The edited tile that nothing covers shows nothing old.
        assert_eq!(
            [pending.next(), pending.next()],
            [Some((1, 0)), Some((3, 2))]
        );
        assert!(pending.next().is_some_and(rim));
        assert_eq!(pending.edited().collect::<Vec<_>>(), [(4, 0), (5, 0)]);
    }

    #[test]
    fn an_edited_tile_does_not_wait_for_neighbours_that_were_never_painted() {
        // Their first paint can take several frames, and the next edit starts it again.
        let block = rect(0, 0, 1, 1);
        let one = |tile: Tile| tile == (0, 0);
        let sizes = |cached: fn(Tile) -> bool| {
            let mut pending =
                PendingTiles::new(block.tiles(), block, block, one, |_| false, cached, (0, 0));
            pending.batches().map(|b| b.len()).collect::<Vec<_>>()
        };
        assert_eq!(sizes(|tile| tile == (0, 0)), [1, 1, 1, 1]);
        assert_eq!(sizes(|_| true), [4]);
        assert_eq!(sizes(|_| false), [4]);
    }

    #[test]
    fn a_blank_tile_does_not_split_its_block() {
        // The rim is one tile wide: its block comes first, and whole.
        let view = rect(0, 0, 3, 1);
        let rim = |tile: Tile| tile.0 == 3;
        let mut pending =
            PendingTiles::new(view.tiles(), view, view, |_| false, rim, |_| true, (1, 0));
        let blocks: Vec<_> = pending.batches().map(|b| (b.origin(), b.len())).collect();
        assert_eq!(blocks, [((2, 0), 4), ((0, 0), 4)]);

        // What is outside the view waits for its turn.
        let (column, ring) = (rect(0, 0, 0, 1), rect(0, 0, 1, 1));
        let mut pending = PendingTiles::new(
            ring.tiles(),
            column,
            ring,
            |_| false,
            |_| true,
            |_| true,
            (0, 0),
        );
        assert_eq!(pending.next_batch().map(|b| b.len()), Some(1));
    }

    #[test]
    fn within_a_class_nearer_to_center_comes_first() {
        // Two VisibleUncached tiles at different Chebyshev distances from center.
        let visible = rect(0, 0, 6, 6);
        let interest = rect(0, 0, 6, 6);
        let center = (3, 3);

        let near = (4, 4); // Chebyshev distance 1
        let far = (6, 6); // Chebyshev distance 3

        // Both uncached → both VisibleUncached; order must be near-before-far.
        // Feed far-first to prove ordering isn't input-order.
        let dirty = vec![far, near];
        let mut pending = PendingTiles::new(
            dirty,
            visible,
            interest,
            |_| false,
            |_| false,
            |_| false,
            center,
        );

        assert_eq!(pending.next(), Some(near), "nearer-to-center comes first");
        assert_eq!(pending.next(), Some(far));
        assert_eq!(pending.next(), None);
    }

    #[test]
    fn duplicate_dirty_tiles_are_scheduled_once() {
        let visible = rect(0, 0, 2, 2);
        let interest = rect(0, 0, 2, 2);
        let center = (1, 1);

        let dirty = vec![(1, 1), (1, 1), (1, 1)];
        let mut pending = PendingTiles::new(
            dirty,
            visible,
            interest,
            |_| false,
            |_| false,
            |_| true,
            center,
        );

        assert_eq!(pending.next(), Some((1, 1)));
        assert_eq!(
            pending.next(),
            None,
            "a repeated dirty tile is scheduled once"
        );
    }

    #[test]
    fn output_is_deterministic_across_runs() {
        // Same inputs (even with HashSet-deduped dirty) must give the same order.
        let visible = rect(0, 0, 5, 5);
        let interest = rect(0, 0, 7, 7);
        let center = (2, 2);
        let dirty = [
            (5, 5),
            (0, 0),
            (3, 3),
            (7, 7),
            (1, 4),
            (6, 1),
            (2, 2),
            (4, 0),
        ];

        let run = || {
            let p = PendingTiles::new(
                dirty,
                visible,
                interest,
                |_| false,
                |_| false,
                |t| (t.0 + t.1) % 2 == 0,
                center,
            );
            let mut out = Vec::new();
            for t in p {
                out.push(t);
            }
            out
        };

        assert_eq!(run(), run(), "scheduling output must be deterministic");
    }
}
