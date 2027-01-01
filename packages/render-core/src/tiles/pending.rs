//! Schedule dirty tiles by priority, then by Chebyshev distance from the
//! viewport center. Tiles at the same distance follow row-major order.

use crate::tiles::grid::{Tile, TileRange};

/// The scheduling priority classes, in precedence order (highest first).
/// `Ord` is derived so the enum's declaration order IS the precedence: lower
/// discriminant = higher priority = scheduled earlier.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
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
struct ScheduledTile {
    tile: Tile,
    priority: TilePriority,
    edited: bool,
    cached: bool,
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
pub(crate) fn chebyshev(a: Tile, b: Tile) -> i32 {
    (a.0 - b.0).abs().max((a.1 - b.1).abs())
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

/// Classify a tile into one of the priority classes, or `None` if it is
/// outside `visible ∪ interest` (and therefore must not be scheduled).
///
/// "Visible" = inside `visible`. "Interest-only" = inside `interest` but not
/// `visible`. `interest` is expected to be a superset of `visible` (the ring
/// just outside), but the classification is robust either way: visible
/// membership is checked first, so a tile in both lands in a Visible class.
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
    /// Tiles in scheduled order; `next()` pops from the front.
    ordered: std::collections::VecDeque<ScheduledTile>,
    /// Origins of the blocks to paint tile by tile, see [`Self::paint_apart`].
    apart: Vec<Tile>,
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
    /// * `center`: the viewport center tile used to order each priority class.
    ///
    /// Rect sizes are NOT hardcoded: the caller supplies both rects.
    pub fn new(
        dirty: impl IntoIterator<Item = Tile>,
        visible: TileRange,
        interest: TileRange,
        is_edited: impl Fn(Tile) -> bool,
        is_blank: impl Fn(Tile) -> bool,
        is_cached: impl Fn(Tile) -> bool,
        center: Tile,
    ) -> Self {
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
            apart: Vec::new(),
        }
    }

    /// Paint these blocks tile by tile. A block painted over several frames starts again
    /// with every edit, wherever that is, and its blank tiles would stay blank for as long
    /// as edits go on. One tile seldom takes more than a frame.
    pub(crate) fn paint_apart(&mut self, origins: Vec<Tile>) {
        self.apart = origins;
    }

    /// The blocks that this schedule paints tile by tile.
    pub(crate) fn apart(&self) -> &[Tile] {
        &self.apart
    }

    /// Pop the next raster unit. A complete aligned 2×2 block is coalesced only
    /// when all four tiles are pending and their priorities allow it; otherwise the
    /// head tile remains a one-tile batch. A blank tile takes the rest of its block along
    /// if that is visible too, an edited one if it is also as far (all cached, or none):
    /// painted alone, it would leave the others to be painted one by one, and the view
    /// would be sharp later. This is one deterministic
    /// algorithm for every scene size and never manufactures work for a clean tile.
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
        let apart = self.apart.contains(&origin);
        let joins = |entry: &ScheduledTile| match anchor.priority {
            _ if apart => false,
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
        let entry = |tile| ScheduledTile {
            tile,
            priority: TilePriority::VisibleCached,
            edited: batch.is_edited(),
            cached: true,
        };
        self.ordered.extend(batch.tiles().map(entry));
    }

    /// All visible priorities precede prefetch, including after a batch pop.
    pub(crate) fn has_visible_work(&self) -> bool {
        self.ordered
            .front()
            .is_some_and(|entry| entry.priority < TilePriority::InterestCached)
    }

    /// The remaining tiles that an edit changed.
    pub(crate) fn edited(&self) -> impl Iterator<Item = Tile> + '_ {
        self.ordered
            .iter()
            .filter_map(|entry| entry.edited.then_some(entry.tile))
    }

    /// Remaining scheduled tiles.
    pub fn len(&self) -> usize {
        self.ordered.len()
    }

    /// Whether the schedule is drained / empty.
    pub fn is_empty(&self) -> bool {
        self.ordered.is_empty()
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
    fn next(&mut self) -> Option<Tile> {
        self.ordered.pop_front().map(|entry| entry.tile)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tiles::grid::{Tile, TileRange};

    /// Build a tile rect from inclusive bounds.
    const fn rect(min_col: i32, min_row: i32, max_col: i32, max_row: i32) -> TileRange {
        TileRange {
            min_col,
            min_row,
            max_col,
            max_row,
        }
    }

    const BLOCK: TileRange = rect(0, 0, 1, 1);
    const BLOCK_TILES: [Tile; 4] = [(0, 0), (1, 0), (0, 1), (1, 1)];

    fn queue(
        dirty: impl IntoIterator<Item = Tile>,
        visible: TileRange,
        interest: TileRange,
        cached: impl Fn(Tile) -> bool,
        center: Tile,
    ) -> PendingTiles {
        PendingTiles::new(
            dirty,
            visible,
            interest,
            |_| false,
            |_| false,
            cached,
            center,
        )
    }

    #[test]
    fn complete_same_priority_two_by_two_block_is_one_batch() {
        let mut pending = queue(BLOCK_TILES, BLOCK, BLOCK, |_| true, (0, 0));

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
        let mut mixed_priority = queue(BLOCK_TILES, BLOCK, BLOCK, |tile| tile != (1, 1), (0, 0));
        let first = mixed_priority.next_batch().expect("head tile");
        assert_eq!(first.dimensions(), (1, 1));
        assert_eq!(first.origin(), (0, 0));
        assert_eq!(mixed_priority.len(), 3);

        let mut incomplete = queue([(0, 0), (1, 0), (0, 1)], BLOCK, BLOCK, |_| true, (0, 0));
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
    fn pending_yields_by_priority_class() {
        let visible = rect(0, 0, 2, 2);
        let interest = rect(0, 0, 4, 4);
        let center = (1, 1);

        let vis_cached = (1, 1); // inside visible, cached → VisibleCached
        let vis_uncached = (2, 2); // inside visible, uncached → VisibleUncached
        let int_cached = (4, 4); // interest-only, cached → InterestCached
        let int_uncached = (3, 4); // interest-only, uncached → InterestUncached
        let outside = (10, 10); // outside visible ∪ interest → skipped

        let cached = move |t: Tile| t == vis_cached || t == int_cached;

        let dirty = [int_uncached, outside, vis_uncached, int_cached, vis_cached];
        let mut pending = queue(dirty, visible, interest, cached, center);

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

        let far = (100, 100);
        let inside = (1, 1);
        let mut pending = queue([far, inside], visible, interest, |_| false, center);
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
        let one = |tile: Tile| tile == (0, 0);
        let sizes = |cached: fn(Tile) -> bool| {
            let mut pending =
                PendingTiles::new(BLOCK.tiles(), BLOCK, BLOCK, one, |_| false, cached, (0, 0));
            pending.batches().map(|b| b.len()).collect::<Vec<_>>()
        };
        assert_eq!(sizes(|tile| tile == (0, 0)), [1, 1, 1, 1]);
        assert_eq!(sizes(|_| true), [4]);
        assert_eq!(sizes(|_| false), [4]);
    }

    #[test]
    fn a_block_to_paint_apart_goes_tile_by_tile_and_blank_tiles_first() {
        let view = rect(0, 0, 3, 1);
        let blank = |tile: Tile| tile.0 == 1;
        let mut pending =
            PendingTiles::new(view.tiles(), view, view, |_| false, blank, |_| true, (0, 0));
        pending.paint_apart(vec![(0, 0)]);
        let blocks: Vec<_> = pending.batches().map(|b| (b.origin(), b.len())).collect();
        assert_eq!(
            blocks,
            [
                ((1, 0), 1),
                ((1, 1), 1),
                ((0, 0), 1),
                ((0, 1), 1),
                ((2, 0), 4)
            ]
        );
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
        let (column, ring) = (rect(0, 0, 0, 1), BLOCK);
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
        let view = rect(0, 0, 6, 6);

        let near = (4, 4); // Chebyshev distance 1
        let far = (6, 6); // Chebyshev distance 3

        let mut pending = queue([far, near], view, view, |_| false, (3, 3));

        assert_eq!(pending.next(), Some(near), "nearer-to-center comes first");
        assert_eq!(pending.next(), Some(far));
        assert_eq!(pending.next(), None);
    }

    #[test]
    fn duplicate_dirty_tiles_are_scheduled_once() {
        let view = rect(0, 0, 2, 2);
        let mut pending = queue([(1, 1); 3], view, view, |_| true, (1, 1));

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

        let cached = |tile: Tile| (tile.0 + tile.1) % 2 == 0;
        let run = || queue(dirty, visible, interest, cached, center).collect::<Vec<_>>();
        let first = run();
        assert_eq!(first, run(), "scheduling output must be deterministic");
        assert_eq!(
            first,
            [
                (2, 2),
                (3, 3),
                (0, 0),
                (4, 0),
                (5, 5),
                (1, 4),
                (7, 7),
                (6, 1)
            ]
        );
    }
}
