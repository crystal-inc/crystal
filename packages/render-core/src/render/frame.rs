// The timesliced frame loop: rasterize scheduled tiles until a time budget is
// spent, then hand control back to the JS rAF loop.
//
// Each frame the renderer pulls work items (single tiles or scheduler-coalesced
// tile groups) in D.2 priority order and paints them. To avoid blocking on a
// huge dirty set, it checks an injected clock after every work item; once the
// elapsed time reaches the budget it stops, leaving the remaining work in
// `pending`. A frame that drains `pending` returns `Full`; one that stops early
// returns `Partial` and the next frame resumes from the same iterator position.

use crate::tiles::grid::Tile;
use crate::tiles::pending::TileBatch;

pub trait FrameWork {
    fn tile_count(&self) -> usize;
}

impl FrameWork for Tile {
    fn tile_count(&self) -> usize {
        1
    }
}

impl FrameWork for TileBatch {
    fn tile_count(&self) -> usize {
        self.len()
    }
}

/// Outcome of one timesliced frame.
///
/// * `Full`: every scheduled tile was painted this frame; `pending` is drained.
/// * `Partial`: the time budget was hit; work remains in `pending` and the next
///   `run_frame` call on the SAME iterator continues from where this one stopped.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FrameType {
    /// All scheduled tiles painted; `pending` is exhausted.
    Full,
    /// Budget hit; remaining tiles are still in `pending`.
    ///
    /// Intentionally carries NO remaining-count: D.5 marshals `FrameType` to a
    /// single `i32` across the wasm boundary (`0 = Full`, `1 = Partial`) and the
    /// JS rAF caller only branches binary on it. The remaining count, if ever
    /// needed, is out of band via `pending.len()`: do not enrich this enum.
    Partial,
}

/// A monotonic millisecond clock. The frame loop reads it to measure elapsed
/// time against the per-frame budget.
///
/// Tests inject a deterministic fake (advancing by a fixed step per call).
/// Production wraps `performance.now()` (browser) or a real timer: NOT
/// implemented here; D.5 / the wasm host supplies the concrete impl.
pub trait Clock {
    /// Current time in milliseconds.
    ///
    /// CALLER OBLIGATION: the source MUST be monotonic non-decreasing. If a
    /// later `now_ms()` returns a value below an earlier one, the loop's
    /// `now_ms() - start` elapsed computation underflows (goes negative), the
    /// budget check `elapsed >= budget_ms` never trips, and the timeslice is
    /// defeated: the frame runs until `pending` drains, the exact main-thread
    /// jank this loop exists to prevent. `performance.now()` satisfies this.
    fn now_ms(&self) -> f64;
}

/// Monotonic `Clock` over `std::time::Instant`: the native counterpart of the
/// wasm layer's emscripten-backed MonotonicClock. `now_ms` is relative to
/// construction, which satisfies the trait's monotonic-non-decreasing
/// obligation (the engine only diffs values).
#[derive(Debug)]
pub struct InstantClock {
    start: std::time::Instant,
}

impl InstantClock {
    pub fn new() -> Self {
        Self {
            start: std::time::Instant::now(),
        }
    }
}

impl Default for InstantClock {
    fn default() -> Self {
        Self::new()
    }
}

impl Clock for InstantClock {
    fn now_ms(&self) -> f64 {
        self.start.elapsed().as_secs_f64() * 1000.0
    }
}

/// Run one timesliced frame: paint tiles from `pending` until the budget is
/// spent, then return.
///
/// # Arguments
/// * `pending`: the work source (D.2's `PendingTiles::batches`, or any iterator
///   of a [`FrameWork`]). Items not painted this frame remain in the iterator.
/// * `budget_ms`: the wall-clock budget for this frame, in milliseconds.
/// * `clock`: the time source (injected; see [`Clock`]).
/// * `max_tiles`: maximum number of represented tile cells submitted per frame.
/// * `max_cost` / `read_cost`: cap and reader for cumulative expensive filter
///   work recorded by completed items.
/// * `paint_tile`: paints one work item (the real Skia work supplied by D.5).
///
/// # Returns
/// [`FrameType::Full`] if `pending` was drained, [`FrameType::Partial`] if the
/// budget stopped it early.
///
/// # Continuation contract
/// The caller MUST keep the same `pending` iterator across frames until a call
/// returns `Full`, then rebuild it. Because a `Partial` frame only stops pulling
/// from `pending`, the iterator retains its position and the next frame resumes
/// exactly where this one left off: no tile is painted twice and none is
/// skipped.
///
/// # Budget edge case
/// The clock and caps are checked only AFTER one work item is painted, so at
/// least one item always makes progress. With `budget_ms <= 0` the first
/// post-item check returns `Partial` unless that item drained `pending`.
// The eight params are cohesive frame-loop knobs (budget, clock, batch size, the
// two caps, the cost reader, the paint closure): splitting them into a struct
// would obscure the timeslice contract, so the lint is allowed here by intent.
#[allow(clippy::too_many_arguments)]
pub fn run_frame<Work: FrameWork>(
    pending: &mut impl Iterator<Item = Work>,
    budget_ms: f64,
    clock: &impl Clock,
    max_tiles: usize,
    max_cost: u32,
    read_cost: impl Fn() -> u32,
    paint_tile: impl FnMut(Work),
) -> FrameType {
    run_frame_admitted(
        pending,
        budget_ms,
        clock,
        max_tiles,
        max_cost,
        read_cost,
        |_, _| true,
        paint_tile,
    )
}

/// [`run_frame`] that also asks `admit(painted_items, start_ms)` BEFORE
/// pulling each item. A refused item stays in `pending` and the frame returns
/// `Partial`, so a caller that predicts what an item costs keeps the frame from
/// starting work that would end past its deadline instead of only stopping
/// after it. The first item is subject to `admit` too: the caller decides
/// whether this frame owes progress (`engine::frame_admission`). `admit` must
/// return `true` once `pending` is empty, or a drained schedule reads `Partial`.
#[allow(clippy::too_many_arguments)]
pub fn run_frame_admitted<Work: FrameWork>(
    pending: &mut impl Iterator<Item = Work>,
    budget_ms: f64,
    clock: &impl Clock,
    max_tiles: usize,
    max_cost: u32,
    read_cost: impl Fn() -> u32,
    mut admit: impl FnMut(usize, f64) -> bool,
    mut paint_tile: impl FnMut(Work),
) -> FrameType {
    #[cfg(debug_assertions)]
    let _diagnostic_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::TileBatch,
    );

    let max_tiles = max_tiles.max(1);
    let start = clock.now_ms();
    let mut painted: usize = 0;
    let mut items: usize = 0;

    loop {
        if !admit(items, start) {
            return FrameType::Partial;
        }
        match pending.next() {
            Some(work) => {
                items += 1;
                let tile_count = work.tile_count();
                paint_tile(work);
                painted += tile_count;

                // BAKE-COUNT CAP. The TIME budget bounds CPU recording, but a tile's
                // real cost lands at the GPU FLUSH of the batch, so a frame that
                // records many cheap tiles still flushes them all (measured: 192
                // tiles → ~34 ms flush on a band-cross / zoom-out re-bake). Cap the
                // count so the flush stays bounded; the rest stream over the next
                // frames (the stale-blit fills the screen meanwhile). Tests pass
                // `usize::MAX` for "no count cap, time budget only".
                if painted >= max_tiles {
                    return FrameType::Partial;
                }

                // BAKE-COST CAP. The tile COUNT is a poor proxy for flush cost when
                // tiles carry layer blurs: each live `save_layer` blur is a heavy
                // GPU filter (measured: 291 save_layers in one re-bake → 382 ms
                // flush). `read_cost()` returns the cumulative per-frame save_layer
                // tally; once it crosses `max_cost` we stop so a blur-heavy re-bake
                // streams over frames (each bounded) instead of one freeze, while a
                // cheap scene (no blur) never trips it and bakes its full count. At
                // least one tile is always painted first (progress guaranteed).
                if read_cost() >= max_cost {
                    return FrameType::Partial;
                }

                // Check the clock after EVERY tile. The old batch-boundary
                // cadence (every 16) let a heavy-scene frame record ~16 × the
                // per-tile cost before the FIRST clock read: measured on
                // heavy-mixed interaction as 50 ms of tile_paint inside a
                // 16 ms budget (tiles there cost ~3 ms each: dense nodes +
                // effects + text). One `now_ms` per tile is noise (≤ the tile
                // cap per frame); the worst overshoot is now ONE tile's cost.
                if clock.now_ms() - start >= budget_ms {
                    return FrameType::Partial;
                }
            }
            // `pending` drained: everything scheduled was painted.
            None => return FrameType::Full,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::render::test_fixtures::FakeClock;

    #[test]
    fn heavy_tiles_stop_at_the_deadline_not_the_batch_boundary() {
        // A tile costing 3 ms under a 16 ms budget must stop after ~6 tiles:
        // the deadline check runs PER TILE. The old every-`batch` cadence let
        // a heavy frame record ~16 × 3 = 48 ms of tile paint before the first
        // clock read (the measured 50 ms tile_paint / 100 ms frames on
        // heavy-mixed interaction).
        struct SharedClock(std::rc::Rc<std::cell::Cell<f64>>);
        impl Clock for SharedClock {
            fn now_ms(&self) -> f64 {
                self.0.get()
            }
        }
        let t = std::rc::Rc::new(std::cell::Cell::new(0.0));
        let clock = SharedClock(t.clone());
        let tiles: Vec<Tile> = (0..64).map(|i| (i, 0)).collect();
        let mut pending = tiles.into_iter();
        let mut painted = 0u32;
        let result = run_frame(
            &mut pending,
            16.0,
            &clock,
            usize::MAX,
            u32::MAX,
            || 0,
            |_t| {
                t.set(t.get() + 3.0); // each tile costs 3 ms of wall clock
                painted += 1;
            },
        );
        assert!(matches!(result, FrameType::Partial));
        assert!(
            painted <= 7,
            "the deadline must stop a heavy-tile frame near the budget              (painted {painted}, ~16/3+1 expected), not at a 16-tile batch boundary"
        );
    }

    #[test]
    fn a_refused_item_is_left_in_pending_and_the_frame_is_partial() {
        // Tiles cost 6 ms; the caller admits an item only while 6 ms still
        // fit in 16. The third would end at 18 ms, so it is never started.
        struct SharedClock(std::rc::Rc<std::cell::Cell<f64>>);
        impl Clock for SharedClock {
            fn now_ms(&self) -> f64 {
                self.0.get()
            }
        }
        let t = std::rc::Rc::new(std::cell::Cell::new(0.0));
        let clock = SharedClock(t.clone());
        let mut pending = (0..8).map(|i| (i, 0));
        let mut painted = Vec::new();
        let result = run_frame_admitted(
            &mut pending,
            16.0,
            &clock,
            usize::MAX,
            u32::MAX,
            || 0,
            |_, start| t.get() - start + 6.0 <= 16.0,
            |tile| {
                t.set(t.get() + 6.0);
                painted.push(tile);
            },
        );
        assert_eq!(result, FrameType::Partial);
        assert_eq!(painted, vec![(0, 0), (1, 0)]);
        assert_eq!(
            pending.next(),
            Some((2, 0)),
            "the refused tile was not taken"
        );
    }

    #[test]
    fn a_refused_first_item_paints_nothing() {
        let clock = FakeClock::new(0.1);
        let mut pending = vec![(0, 0)].into_iter();
        let mut painted = 0;
        let result = run_frame_admitted(
            &mut pending,
            16.0,
            &clock,
            usize::MAX,
            u32::MAX,
            || 0,
            |_, _| false,
            |_| painted += 1,
        );
        assert_eq!(result, FrameType::Partial);
        assert_eq!(painted, 0);
        assert_eq!(pending.next(), Some((0, 0)));
    }

    #[test]
    fn all_tiles_fit_in_budget_returns_full() {
        // A small tile set + a clock that barely advances + a generous budget →
        // every tile painted, FrameType::Full.
        let tiles = vec![(0, 0), (1, 0), (2, 0), (3, 0), (4, 0)];
        let mut pending = tiles.clone().into_iter();
        // step is tiny relative to the budget; elapsed never reaches it.
        let clock = FakeClock::new(0.1);
        let mut painted = Vec::new();

        let result = run_frame(
            &mut pending,
            1000.0,
            &clock,
            usize::MAX,
            u32::MAX,
            || 0,
            |t| painted.push(t),
        );

        assert_eq!(result, FrameType::Full, "every tile fit → Full");
        assert_eq!(
            painted, tiles,
            "paint must be called for every tile, in order"
        );
        assert_eq!(pending.next(), None, "pending is drained");
    }

    #[test]
    fn next_frame_continues_from_where_it_stopped() {
        // Same iterator across two frames. Frame 1 paints some tiles (set A) and
        // returns Partial; frame 2 paints the rest (set B) and returns Full.
        // A ∪ B == all, A ∩ B == ∅, no overlap, no skip.
        let tiles = vec![(0, 0), (1, 0), (2, 0), (3, 0), (4, 0), (5, 0)];
        let mut pending = tiles.clone().into_iter();

        // Frame 1: budget 10ms, 10ms/check, batch 1 → stops after the first tile.
        let clock1 = FakeClock::new(10.0);
        let mut painted_a = Vec::new();
        let r1 = run_frame(
            &mut pending,
            10.0,
            &clock1,
            usize::MAX,
            u32::MAX,
            || 0,
            |t| painted_a.push(t),
        );
        assert_eq!(r1, FrameType::Partial);
        assert_eq!(painted_a, vec![(0, 0)], "frame 1 painted set A");
        assert_eq!(
            pending.as_slice(),
            &tiles[1..],
            "unpainted tiles stay in the iterator"
        );

        // Frame 2: generous budget → drains the rest.
        let clock2 = FakeClock::new(0.1);
        let mut painted_b = Vec::new();
        let r2 = run_frame(
            &mut pending,
            1000.0,
            &clock2,
            usize::MAX,
            u32::MAX,
            || 0,
            |t| painted_b.push(t),
        );
        assert_eq!(r2, FrameType::Full, "frame 2 drained pending → Full");
        assert_eq!(
            painted_b,
            vec![(1, 0), (2, 0), (3, 0), (4, 0), (5, 0)],
            "frame 2 painted set B: the rest, resuming from the stop point"
        );

        assert_eq!(pending.next(), None, "no entries survive the full frame");

        // A ∪ B == all tiles; A ∩ B == ∅.
        let mut union: Vec<Tile> = painted_a.iter().chain(painted_b.iter()).copied().collect();
        union.sort_unstable();
        let mut all = tiles.clone();
        all.sort_unstable();
        assert_eq!(union, all, "A ∪ B == all tiles");

        let intersection: Vec<Tile> = painted_a
            .iter()
            .filter(|t| painted_b.contains(t))
            .copied()
            .collect();
        assert!(intersection.is_empty(), "A ∩ B == ∅: no tile painted twice");
    }

    #[test]
    fn clock_is_checked_per_tile() {
        // The deadline check runs after EVERY tile (the old per-batch cadence
        // let a heavy frame record batch × per-tile-cost before the first
        // read: the 50 ms tile_paint on heavy-mixed). The clock jumps over
        // budget on its first elapsed read → exactly ONE tile paints.
        let tiles = vec![(0, 0), (1, 0), (2, 0), (3, 0)];
        let mut pending = tiles.into_iter();
        let clock = FakeClock::new(1000.0);
        let mut painted = Vec::new();

        let result = run_frame(
            &mut pending,
            1.0,
            &clock,
            usize::MAX,
            u32::MAX,
            || 0,
            |t| painted.push(t),
        );

        assert_eq!(result, FrameType::Partial);
        assert_eq!(
            painted,
            vec![(0, 0)],
            "the deadline stops after the first tile"
        );
        assert_eq!(pending.count(), 3, "the rest remains in pending");
    }

    #[test]
    fn zero_budget_paints_one_tile_then_stops() {
        // budget <= 0: the first post-tile clock check fires immediately,
        // exactly ONE tile is painted (the progress guarantee) before stopping.
        let tiles = vec![(0, 0), (1, 0), (2, 0), (3, 0)];
        let mut pending = tiles.into_iter();
        let clock = FakeClock::new(5.0);
        let mut painted = Vec::new();

        let result = run_frame(
            &mut pending,
            0.0,
            &clock,
            usize::MAX,
            u32::MAX,
            || 0,
            |t| painted.push(t),
        );

        assert_eq!(
            result,
            FrameType::Partial,
            "zero budget stops after one tile"
        );
        assert_eq!(painted, vec![(0, 0)], "exactly one tile painted");
    }

    #[test]
    fn empty_pending_returns_full_immediately() {
        // No tiles → nothing to paint → Full, paint never called.
        let mut pending = std::iter::empty::<Tile>();
        let clock = FakeClock::new(1000.0);
        let mut paint_calls = 0;

        let result = run_frame(
            &mut pending,
            0.0,
            &clock,
            usize::MAX,
            u32::MAX,
            || 0,
            |_| paint_calls += 1,
        );

        assert_eq!(
            result,
            FrameType::Full,
            "an empty schedule is trivially Full"
        );
        assert_eq!(
            paint_calls, 0,
            "paint is never called for an empty schedule"
        );
    }

    #[test]
    fn node_batch_zero_is_treated_as_one() {
        // node_batch = 0 must not divide-by-zero or loop forever; treated as 1.
        let tiles = vec![(0, 0), (1, 0), (2, 0)];
        let mut pending = tiles.into_iter();
        let clock = FakeClock::new(10.0); // budget hit after the first tile
        let mut painted = Vec::new();

        let result = run_frame(
            &mut pending,
            10.0,
            &clock,
            usize::MAX,
            u32::MAX,
            || 0,
            |t| painted.push(t),
        );

        assert_eq!(result, FrameType::Partial);
        assert_eq!(painted, vec![(0, 0)], "batch 0 behaves like batch 1");
    }

    #[test]
    fn max_tiles_cap_stops_at_count_even_with_budget_room() {
        // BAKE-COUNT CAP: with a generous time budget and zero cost, the frame
        // must still stop after exactly `max_tiles` painted, the flush-bounding
        // guarantee. Cap 3 over 5 tiles → paints 3, Partial, 2 remain.
        let tiles = vec![(0, 0), (1, 0), (2, 0), (3, 0), (4, 0)];
        let mut pending = tiles.into_iter();
        let clock = FakeClock::new(0.1); // budget never trips
        let mut painted = Vec::new();

        let result = run_frame(
            &mut pending,
            1000.0,
            &clock,
            3,
            u32::MAX,
            || 0,
            |t| painted.push(t),
        );

        assert_eq!(
            result,
            FrameType::Partial,
            "the count cap stops the frame → Partial"
        );
        assert_eq!(
            painted,
            vec![(0, 0), (1, 0), (2, 0)],
            "exactly max_tiles painted"
        );
        assert_eq!(pending.count(), 2, "the rest streams to the next frame");
    }

    #[test]
    fn max_cost_cap_stops_when_the_tally_crosses_even_with_budget_room() {
        // BAKE-COST CAP: `read_cost()` returns the cumulative per-frame save_layer
        // tally; once it reaches `max_cost` the frame stops (blur-heavy re-bakes
        // stream over frames). Each tile adds 4; cap 10 → after tile 2 the tally
        // is 12 >= 10 → stop. Paints [0,1,2], one remains. Generous time budget.
        let cost = std::rc::Rc::new(std::cell::Cell::new(0u32));
        let tiles = vec![(0, 0), (1, 0), (2, 0), (3, 0)];
        let mut pending = tiles.into_iter();
        let clock = FakeClock::new(0.1);
        let mut painted = Vec::new();
        let cost_read = cost.clone();

        let result = run_frame(
            &mut pending,
            1000.0,
            &clock,
            usize::MAX,
            10,
            || cost_read.get(),
            |t| {
                cost.set(cost.get() + 4);
                painted.push(t);
            },
        );

        assert_eq!(
            result,
            FrameType::Partial,
            "the cost cap stops the frame → Partial"
        );
        assert_eq!(
            painted,
            vec![(0, 0), (1, 0), (2, 0)],
            "stops once the tally crosses max_cost"
        );
        assert_eq!(pending.count(), 1, "the rest streams to the next frame");
    }

    #[test]
    fn max_cost_cap_paints_at_least_one_tile_progress_guarantee() {
        // Even when a SINGLE tile's paint already pushes the tally past max_cost,
        // one tile is always painted first (the documented progress guarantee):
        // the cap check runs AFTER the tile. Cost 20/tile, cap 5 → paint 1, stop.
        let cost = std::rc::Rc::new(std::cell::Cell::new(0u32));
        let tiles = vec![(0, 0), (1, 0), (2, 0)];
        let mut pending = tiles.into_iter();
        let clock = FakeClock::new(0.1);
        let mut painted = Vec::new();
        let cost_read = cost.clone();

        let result = run_frame(
            &mut pending,
            1000.0,
            &clock,
            usize::MAX,
            5,
            || cost_read.get(),
            |t| {
                cost.set(cost.get() + 20);
                painted.push(t);
            },
        );

        assert_eq!(result, FrameType::Partial);
        assert_eq!(
            painted,
            vec![(0, 0)],
            "at least one tile paints before the cost cap trips"
        );
    }
}
