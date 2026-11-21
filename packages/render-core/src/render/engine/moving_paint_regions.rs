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

scratch_pool!(MOVING_RANGES: Vec<(TileRange, u32)>);

pub(super) struct MovingPaintRegions {
    ranges: Recycled<Vec<(TileRange, u32)>>,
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
                ranges.push((TileGrid::index_range(&bounds), id));
            }
        }
        ranges.sort_unstable_by_key(|(range, _)| range.min_col);
        Self { ranges, bleed }
    }

    pub(super) fn extend(&self, bounds: &Bounds, mut add: impl FnMut(u32)) {
        let query = TileGrid::index_range(bounds);
        let end = self
            .ranges
            .partition_point(|(range, _)| range.min_col <= query.max_col);
        for &(range, id) in &self.ranges[..end] {
            if !range.intersection(&query).is_empty() {
                add(id);
            }
        }
    }
}
