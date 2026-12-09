//! A tile shows its old pixels until its images are ready. After a zoom
//! settles, every tile on screen is baked again at the new factor while the
//! previous generation keeps showing under it (`retained_tiles`). An image's
//! texture is resized for the new factor too, but it is prepared off the render
//! thread, so a tile baked at once would draw the image from its old texture
//! and be baked a second time when the new one lands: the image would sharpen
//! in two steps, behind the vectors around it. Instead such a tile waits,
//! still showing the previous generation, and the whole tile changes once.
//!
//! The wait is the reveal gate's (`reveal_hold`): only a tile the previous
//! generation still covers waits, never a blank one, and the wait ends after
//! `MAX_HELD_FRAMES` frames at one bake factor, whatever is ready by then.

use std::collections::HashSet;

use crate::tiles::grid::{tile_baked_world_rect, Bounds, Tile, TileGrid, TileRange};

use super::reveal_hold::MAX_HELD_FRAMES;

#[derive(Default)]
pub(super) struct ImageHold {
    /// The bake factor the frames are counted at.
    factor: f32,
    /// Frames at `factor` that held a tile.
    frames: u32,
    /// Whether the last frame held a tile.
    holding: bool,
}

impl ImageHold {
    /// Whether a tile was held back on the last frame: its images are still
    /// owed, so the loop stays awake for them.
    pub(super) fn is_holding(&self) -> bool {
        self.holding
    }

    /// The tiles of `window`, at `factor`, that wait this frame: the ones a
    /// user of an image in `awaiting` paints into (`user_ranges`, in index
    /// space) and that `covered` reports the previous generation still shows.
    /// Nothing waits once the frame allowance at `factor` is spent.
    pub(super) fn held_tiles(
        &mut self,
        factor: f32,
        window: TileRange,
        user_ranges: &[TileRange],
        covered: impl Fn(f32, f32) -> bool,
    ) -> HashSet<Tile> {
        if (self.factor - factor).abs() > 1e-3 {
            self.factor = factor;
            self.frames = 0;
        }
        let mut held = HashSet::new();
        if self.frames < MAX_HELD_FRAMES && !user_ranges.is_empty() {
            for tile in window.tiles() {
                let world = tile_baked_world_rect(tile, factor);
                let index = TileGrid::index_range(&world);
                if user_ranges
                    .iter()
                    .any(|range| !range.intersection(&index).is_empty())
                    && fully_covered(&world, &covered)
                {
                    held.insert(tile);
                }
            }
        }
        self.holding = !held.is_empty();
        if self.holding {
            self.frames += 1;
        }
        held
    }
}

/// Whether `covered` holds across `world`: its centre and four points near its
/// corners, the samples the blank-tile count uses.
fn fully_covered(world: &Bounds, covered: &impl Fn(f32, f32) -> bool) -> bool {
    const SAMPLES: [(f32, f32); 5] = [
        (0.5, 0.5),
        (0.125, 0.125),
        (0.875, 0.125),
        (0.125, 0.875),
        (0.875, 0.875),
    ];
    SAMPLES
        .iter()
        .all(|&(fx, fy)| covered(world.x + fx * world.w, world.y + fy * world.h))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn range(min: i32, max: i32) -> TileRange {
        TileRange {
            min_col: min,
            min_row: min,
            max_col: max,
            max_row: max,
        }
    }

    #[test]
    fn a_covered_tile_of_an_awaited_image_waits_until_the_allowance_is_spent() {
        let mut hold = ImageHold::default();
        let window = range(0, 3);
        let users = [TileGrid::index_range(&tile_baked_world_rect((1, 1), 1.0))];
        for _ in 0..MAX_HELD_FRAMES {
            let held = hold.held_tiles(1.0, window, &users, |_, _| true);
            assert!(held.contains(&(1, 1)));
            assert!(
                !held.contains(&(3, 3)),
                "a tile no awaited image paints bakes"
            );
            assert!(hold.is_holding());
        }
        assert!(hold.held_tiles(1.0, window, &users, |_, _| true).is_empty());
        assert!(!hold.is_holding());
        // A new factor is a new settle, with its own allowance.
        assert!(!hold.held_tiles(2.0, window, &users, |_, _| true).is_empty());
    }

    #[test]
    fn a_tile_nothing_older_covers_never_waits() {
        let mut hold = ImageHold::default();
        let users = [TileGrid::index_range(&tile_baked_world_rect((1, 1), 1.0))];
        let held = hold.held_tiles(1.0, range(0, 3), &users, |x, _| x < 600.0);
        assert!(!held.contains(&(1, 1)), "half of it would be blank");
    }
}
