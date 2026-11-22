//! Temporary membership of one grid query. An id spanning several cells is
//! appended once. Dense slots are only read while the shape pool is borrowed.

use crate::scene::shapes_pool::ShapesPool;
use crate::scratch::{scratch_pool, Recycled, Reusable, MAX_RETAINED};
use crate::tiles::grid::{Bounds, TileGrid};
use std::collections::HashSet;

#[derive(Default)]
pub(super) struct RegionScratch {
    pub(super) ids: Vec<u32>,
    marks: Vec<u32>,
    epoch: u32,
    // Missing ids (forward references) have no slot. High slots in a sparse
    // query must not force retention of a scene-sized mark array.
    sparse: HashSet<u32>,
}

scratch_pool!(REGION_SCRATCH: RegionScratch);

impl Reusable for RegionScratch {
    fn reset(&mut self) {
        self.ids.clear();
        self.sparse.clear();
        self.epoch = self.epoch.wrapping_add(1);
        if self.epoch == 0 {
            self.marks.fill(0);
            self.epoch = 1;
        }
    }

    fn retained(&self) -> usize {
        self.ids
            .capacity()
            .max(self.marks.capacity())
            .max(self.sparse.capacity())
    }
}

impl RegionScratch {
    pub(super) fn acquire() -> Recycled<Self> {
        REGION_SCRATCH.acquire()
    }

    pub(super) fn query(&mut self, grid: &TileGrid, bounds: &Bounds, pool: &ShapesPool) {
        self.reset();
        grid.visit_occupied_cells(bounds, |ids| {
            for &id in ids {
                self.insert(pool, id);
            }
        });
    }

    pub(super) fn insert(&mut self, pool: &ShapesPool, id: u32) {
        let fresh = match pool.slot_of(id).filter(|&slot| slot < MAX_RETAINED) {
            Some(slot) => {
                if slot >= self.marks.len() {
                    self.marks.resize((slot + 1).next_power_of_two(), 0);
                }
                std::mem::replace(&mut self.marks[slot], self.epoch) != self.epoch
            }
            None => self.sparse.insert(id),
        };
        if fresh {
            self.ids.push(id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::shape::Shape;

    #[test]
    fn a_wrapped_epoch_and_reused_shape_slot_are_fresh_again() {
        let mut pool = ShapesPool::new();
        let mut grid = TileGrid::new();
        let world = Bounds {
            x: 0.,
            y: 0.,
            w: 1024.,
            h: 512.,
        };
        let range = TileGrid::index_range(&world);
        pool.upsert(Shape {
            id: 15,
            ..Default::default()
        });
        grid.insert(15, range);
        let mut scratch = RegionScratch::default();
        scratch.query(&grid, &world, &pool);
        assert_eq!(scratch.ids, [15]);
        // Preserve an indexed forward reference. A different live shape now
        // occupies its former dense slot. Both ids span both canonical cells.
        pool.remove(15);
        pool.upsert(Shape {
            id: u32::MAX,
            ..Default::default()
        });
        grid.insert(u32::MAX, range);
        scratch.epoch = u32::MAX;
        scratch.query(&grid, &world, &pool);
        scratch.ids.sort_unstable();
        assert_eq!(scratch.ids, [15, u32::MAX]);
    }
}
