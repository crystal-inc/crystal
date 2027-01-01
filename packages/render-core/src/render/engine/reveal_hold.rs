//! The atomic reveal gate. A subtree streamed in hidden becomes visible with one
//! small delta, but its tiles re-bake in place a budget at a time, so without a
//! gate it would appear in tile waves. When a delta reveals a node, the tiles on
//! screen its indexed paint reaches keep presenting the pixels they held before
//! it, until those tiles and the resources they wait on are ready; then all of
//! them change in the same presented frame. Other tiles keep updating.
//!
//! The held pixels are copy-on-write snapshots of the tile textures, taken at
//! the reveal: a tile that is never rewritten costs nothing, one that re-bakes
//! keeps one extra texture until release. The gate holds at most the tiles on
//! screen at one bake factor, and lets go after `MAX_HELD_FRAMES` frames, a
//! bake-factor change or a new scene, whatever is ready by then.

use std::collections::HashMap;

use skia_safe::Image;

use crate::tiles::grid::{Tile, TileRange};

/// Rendered frames a reveal may wait for its tiles before it is shown anyway.
pub(super) const MAX_HELD_FRAMES: u32 = 30;

/// What a held tile keeps presenting.
pub(super) enum HeldPixels {
    /// The tile showed nothing (transparent, or nothing older under it).
    Empty,
    /// The tile's own texture, baked at the hold's factor.
    Tile(Image),
    /// Older tiles stretched over a tile not yet re-baked at the hold's
    /// factor, composed into one image. Those older tiles still draw until it
    /// bakes, so this stands in only once it has.
    StandIn(Image),
}

#[derive(Default)]
pub(super) struct RevealHold {
    /// The bake factor every held tile was cached at.
    factor: f32,
    tiles: HashMap<Tile, HeldPixels>,
    frames: u32,
}

impl RevealHold {
    pub(super) fn is_active(&self) -> bool {
        !self.tiles.is_empty()
    }

    /// Hold `tiles`, cached at `factor`, at the pixels they show now. A tile
    /// already held keeps its older snapshot: that is what is on screen. The
    /// frame allowance counts from the first hold, so repeated reveals cannot
    /// keep old pixels on screen indefinitely.
    pub(super) fn hold(
        &mut self,
        factor: f32,
        tiles: impl IntoIterator<Item = (Tile, HeldPixels)>,
    ) {
        if self.is_active() && self.factor != factor {
            self.release();
        }
        self.factor = factor;
        for (tile, image) in tiles {
            self.tiles.entry(tile).or_insert(image);
        }
    }

    /// The held pixels of `tile`, when it is held at `factor`; `Some(None)`
    /// when it is held empty.
    pub(super) fn image(&self, tile: Tile, factor: f32) -> Option<Option<&Image>> {
        if self.factor != factor {
            return None;
        }
        self.tiles.get(&tile).map(|held| match held {
            HeldPixels::Empty => None,
            HeldPixels::Tile(image) | HeldPixels::StandIn(image) => Some(image),
        })
    }

    /// The smallest tile range covering every held tile.
    pub(super) fn range(&self) -> TileRange {
        let mut tiles = self.tiles.keys();
        let Some(&(col, row)) = tiles.next() else {
            return TileRange::empty();
        };
        let start = TileRange {
            min_col: col,
            min_row: row,
            max_col: col,
            max_row: row,
        };
        tiles.fold(start, |r, &(col, row)| TileRange {
            min_col: r.min_col.min(col),
            min_row: r.min_row.min(row),
            max_col: r.max_col.max(col),
            max_row: r.max_row.max(row),
        })
    }

    /// Held tile textures with their factor, for the ones no live texture
    /// draws. A stand-in is left out: what it stands in for still draws.
    pub(super) fn tiles(&self) -> impl Iterator<Item = (Tile, f32, &Image)> {
        self.tiles.iter().filter_map(|(&tile, held)| match held {
            HeldPixels::Tile(image) => Some((tile, self.factor, image)),
            HeldPixels::Empty | HeldPixels::StandIn(_) => None,
        })
    }

    /// Count one rendered frame of the hold and decide whether it ends: the
    /// new pixels are `ready`, the frame allowance is spent, or the camera now
    /// bakes at another factor (the held tiles no longer cover the view).
    pub(super) fn settle(&mut self, ready: bool, bake_factor: f32) {
        if !self.is_active() {
            return;
        }
        #[cfg(feature = "blood")]
        let release = {
            unsafe extern "C" {
                fn crystal_reveal_settle(
                    frames: *mut u32,
                    allowance: u32,
                    ready: bool,
                    held: f32,
                    current: f32,
                ) -> bool;
            }
            // SAFETY: frames is exclusively borrowed for the synchronous update.
            crate::blood::checked(|| unsafe {
                crystal_reveal_settle(
                    &mut self.frames,
                    MAX_HELD_FRAMES,
                    ready,
                    self.factor,
                    bake_factor,
                )
            })
        };
        #[cfg(not(feature = "blood"))]
        let release = {
            self.frames = self.frames.saturating_add(1);
            ready || self.frames >= MAX_HELD_FRAMES || self.factor != bake_factor
        };
        if release {
            self.release();
        }
    }

    pub(super) fn release(&mut self) {
        self.tiles.clear();
        self.frames = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_hold_ends_when_ready_or_after_its_frame_allowance() {
        let mut hold = RevealHold::default();
        hold.hold(1.0, [((0, 0), HeldPixels::Empty)]);
        hold.settle(true, 1.0);
        assert!(!hold.is_active());

        hold.hold(1.0, [((0, 0), HeldPixels::Empty)]);
        for _ in 1..MAX_HELD_FRAMES {
            hold.settle(false, 1.0);
            assert!(hold.is_active());
        }
        hold.settle(false, 1.0);
        assert!(
            !hold.is_active(),
            "a reveal that never gets ready still shows"
        );
    }

    #[test]
    fn a_new_bake_factor_ends_the_hold() {
        let mut hold = RevealHold::default();
        hold.hold(1.0, [((0, 0), HeldPixels::Empty)]);
        assert!(hold.image((0, 0), 1.0).is_some());
        assert!(
            hold.image((0, 0), 2.0).is_none(),
            "another band's tile is not held"
        );
        hold.settle(false, 2.0);
        assert!(!hold.is_active());
    }

    #[test]
    fn holding_again_keeps_the_older_pixels_within_the_first_allowance() {
        let mut hold = RevealHold::default();
        hold.hold(1.0, [((0, 0), HeldPixels::Empty)]);
        for _ in 1..MAX_HELD_FRAMES {
            hold.settle(false, 1.0);
        }
        hold.hold(1.0, [((0, 1), HeldPixels::Empty)]);
        assert!(hold.image((0, 0), 1.0).is_some() && hold.image((0, 1), 1.0).is_some());
        hold.settle(false, 1.0);
        assert!(
            !hold.is_active(),
            "a repeated reveal does not extend the hold"
        );

        hold.hold(1.0, [((0, 0), HeldPixels::Empty)]);
        hold.settle(false, 1.0);
        assert!(
            hold.is_active(),
            "a hold after release starts a fresh allowance"
        );
    }
}
