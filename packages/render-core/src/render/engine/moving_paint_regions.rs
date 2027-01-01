//! Live painted footprints for a raster presentation. The canonical tile grid
//! remains at committed geometry throughout a direct translation.

use super::compose::tile_bleed_bucket;
use super::paint_bounds::ContextMemo;
use super::tiles::projected_paint_bounds;
use super::RenderState;
use crate::render::paint::relevant_from_ids;
use crate::scratch::{scratch_pool, Recycled};
use crate::tiles::grid::{Bounds, TileGrid, TileRange};
use std::collections::HashSet;

#[cfg_attr(feature = "blood", repr(C))]
struct MovingFootprint(TileRange, u32);

scratch_pool!(MOVING_RANGES: Vec<MovingFootprint>);

pub(super) struct MovingPaintRegions {
    ranges: Recycled<Vec<MovingFootprint>>,
    pub(super) bleed: i32,
}

impl MovingPaintRegions {
    pub(super) fn new(state: &RenderState, moving: &HashSet<u32>, factor: f32) -> Self {
        // Preserve the margin of the original all-moving query. Filter reach
        // on an ancestor-closed union is the maximum of the two closures'
        // reaches. Position culling only removes work from the paint tree.
        let bleed = if !moving.is_empty() && state.pool.effect_node_count() > 0 {
            let relevant = relevant_from_ids(moving.iter().copied(), &state.pool);
            tile_bleed_bucket(&state.pool, &relevant, factor, &state.modifiers)
        } else {
            0
        };
        let mut ranges = MOVING_RANGES.acquire();
        let mut contexts = ContextMemo::new(&state.pool, &state.modifiers);
        for &id in moving {
            if let Some(node) = contexts.projected_node(id) {
                let bounds = projected_paint_bounds(state, &node, &state.modifiers);
                ranges.push(MovingFootprint(TileGrid::index_range(&bounds), id));
            }
        }
        ranges.sort_unstable_by_key(|entry| entry.0.min_col);
        Self { ranges, bleed }
    }

    #[cfg(feature = "blood")]
    pub(super) fn extend(&self, bounds: &Bounds, mut add: impl FnMut(u32)) {
        unsafe extern "C" {
            fn crystal_moving_hits(
                entries: *const MovingFootprint,
                len: usize,
                query: *const TileRange,
                hits: *mut u32,
                capacity: usize,
            ) -> usize;
        }
        if self.ranges.is_empty() {
            return;
        }
        let query = TileGrid::index_range(bounds);
        let mut hits = crate::scratch::ID_VECS.acquire();
        hits.resize(self.ranges.len(), 0);
        // SAFETY: one slot per footprint, distinct from both readonly inputs.
        let count = crate::blood::checked(|| unsafe {
            crystal_moving_hits(
                self.ranges.as_ptr(),
                self.ranges.len(),
                &query,
                hits.as_mut_ptr(),
                hits.len(),
            )
        });
        for &id in &hits[..count] {
            add(id);
        }
    }

    #[cfg(not(feature = "blood"))]
    pub(super) fn extend(&self, bounds: &Bounds, mut add: impl FnMut(u32)) {
        let query = TileGrid::index_range(bounds);
        let end = self
            .ranges
            .partition_point(|entry| entry.0.min_col <= query.max_col);
        for &MovingFootprint(range, id) in &self.ranges[..end] {
            if !range.intersection(&query).is_empty() {
                add(id);
            }
        }
    }
}
