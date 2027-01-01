//! Previous bake GENERATIONS kept under the live tiles across zoom settles.
//!
//! A zoom settle moves `bake_scale`, so every visible tile has to be baked again
//! at the new factor, and until it is the screen shows whatever the previous
//! factors left behind. One settle can follow the next faster than a dense view
//! re-bakes (a mouse wheel lands a notch every ~50 ms, and a notch is a settle)
//! so at any moment the screen can be covered by SEVERAL partly finished
//! generations at once. Keeping only the newest of them threw away the
//! coverage the older ones still provided, and the screen showed the page
//! background wherever the newest had not reached yet.
//!
//! So every generation is kept until it is no longer visible: a tile leaves once
//! it is off screen, or once its world region is covered by the current factor's
//! textures or by one newer generation. Until an edit, coarser tiles painted
//! ahead of a zoom-out only fill gaps in sharper coverage. Each draws only its part
//! (`tile_layers`), so a screen region composes exactly one source (no doubled
//! shadows or halos).
//!
//! Generic over the stored image so the coverage rules are testable without a
//! GPU context.

use super::tile_space::tile_at_world as tile_at;
#[cfg(feature = "blood")]
use crate::tiles::grid::BloodTile;
use crate::tiles::grid::Tile;
#[cfg(any(not(feature = "blood"), test))]
use crate::tiles::grid::{tile_baked_world_rect, world_to_tiles, Bounds};

#[cfg(feature = "blood")]
use super::tile_space::BloodView;
#[cfg(feature = "blood")]
use crate::render::Viewport;

#[cfg(feature = "blood")]
#[derive(Clone, Copy)]
#[repr(C)]
struct BloodRetainedCell {
    tile: BloodTile,
    generation: u64,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    #[cfg(test)]
    fn crystal_tiles_stands_in(factor: f32, view: f32, outdated: bool) -> bool;
    fn crystal_tile_retain_generation(
        factor: f32,
        incoming: *const BloodTile,
        incoming_len: usize,
        factors: *const f32,
        factors_len: usize,
        cells: *const BloodRetainedCell,
        cells_len: usize,
        limit: usize,
        keep: *mut bool,
        keep_len: usize,
    );
    fn crystal_tiles_drain_retained(
        view: &BloodView,
        bake_scale: f32,
        outdated: bool,
        current: *const BloodTile,
        current_len: usize,
        factors: *const f32,
        factors_len: usize,
        cells: *const BloodRetainedCell,
        cells_len: usize,
        keep: *mut bool,
        keep_len: usize,
    );
}
use std::collections::HashMap;

/// Most generations retained at once. A settle that would exceed it drops the
/// OLDEST, which is also the one most likely to be covered already.
pub(super) const MAX_RETAINED_GENERATIONS: usize = 6;

pub(super) struct RetainedGeneration<I> {
    pub(super) factor: f32,
    pub(super) tiles: HashMap<Tile, Option<I>>,
    snapshots: usize,
}

impl<I> RetainedGeneration<I> {
    /// Empty tiles still cover older generations, but only images consume VRAM.
    #[cfg(any(not(feature = "blood"), test))]
    fn retain(&mut self, mut keep: impl FnMut(Tile) -> bool) {
        self.tiles.retain(|&tile, image| {
            let keep = keep(tile);
            if !keep && image.is_some() {
                self.snapshots -= 1;
            }
            keep
        });
    }

    /// Whether this generation holds a tile at every key `world` overlaps, i.e.
    /// it paints the whole region.
    #[cfg(any(not(feature = "blood"), test))]
    fn covers_rect(&self, world: &Bounds) -> bool {
        world_to_tiles(world, self.factor, 1.0)
            .tiles()
            .all(|tile| self.tiles.contains_key(&tile))
    }

    fn covers_point(&self, x: f32, y: f32) -> bool {
        self.tiles.contains_key(&tile_at(x, y, self.factor))
    }
}

/// Oldest generation first.
pub(super) struct RetainedTiles<I> {
    generations: Vec<RetainedGeneration<I>>,
    /// The scene has changed since they were painted, or since the zoom began.
    outdated: bool,
}

impl<I> Default for RetainedTiles<I> {
    fn default() -> Self {
        Self {
            generations: Vec::new(),
            outdated: false,
        }
    }
}

impl<I> RetainedTiles<I> {
    pub(super) fn is_empty(&self) -> bool {
        self.generations.is_empty()
    }

    /// Bounded by MAX_RETAINED_GENERATIONS, independent of the covered area.
    pub(super) fn snapshot_count(&self) -> usize {
        self.generations.iter().map(|g| g.snapshots).sum()
    }

    pub(super) fn clear(&mut self) {
        *self = Self::default();
    }

    /// An edit shows as soon as it is painted, at whatever scale: until the zoom
    /// rests, nothing newer waits for these.
    pub(super) fn scene_changed(&mut self) {
        self.outdated = true;
    }

    pub(super) fn is_outdated(&self) -> bool {
        self.outdated
    }

    /// The next zoom starts afresh, unless some of these still show what was there
    /// before an edit.
    pub(super) fn zoom_rests(&mut self) {
        self.outdated &= !self.is_empty();
    }

    /// A zoom-out paints its tiles for the scale it is about to reach. Until it is
    /// there they are coarser than the view, and only stand in where there is no
    /// tile that is not.
    #[cfg(all(feature = "blood", test))]
    pub(super) fn stands_in(&self, factor: f32, view: f32) -> bool {
        crate::blood::checked(|| unsafe { crystal_tiles_stands_in(factor, view, self.outdated) })
    }

    #[cfg(not(feature = "blood"))]
    pub(super) fn stands_in(&self, factor: f32, view: f32) -> bool {
        factor < view && !self.outdated
    }

    fn forget_empty(&mut self) {
        self.generations.retain(|g| !g.tiles.is_empty());
    }

    pub(super) fn generations(&self) -> &[RetainedGeneration<I>] {
        &self.generations
    }

    /// Every retained `(factor, tile, image)`, oldest generation first.
    pub(super) fn entries(&self) -> impl Iterator<Item = (f32, Tile, &Option<I>)> {
        self.generations.iter().flat_map(|g| {
            g.tiles
                .iter()
                .map(move |(&tile, image)| (g.factor, tile, image))
        })
    }

    /// Retain the outgoing generation, baked at `factor`, as the NEWEST one. A
    /// zoom that comes back to a factor it already retained replaces those keys
    /// in the older copy: the same key at the same factor is the same world
    /// rect, and the newer bake is the one to keep.
    pub(super) fn push_generation(
        &mut self,
        factor: f32,
        tiles: impl IntoIterator<Item = (Tile, Option<I>)>,
    ) {
        let tiles: HashMap<Tile, Option<I>> = tiles.into_iter().collect();
        if tiles.is_empty() {
            return;
        }
        #[cfg(feature = "blood")]
        if !self.generations.is_empty() {
            let incoming: Vec<_> = tiles.keys().copied().map(BloodTile::from).collect();
            let factors: Vec<_> = self.generations.iter().map(|g| g.factor).collect();
            let cells = self.cell_snapshot();
            let mut keep = vec![false; cells.len()];
            crate::blood::checked(|| unsafe {
                crystal_tile_retain_generation(
                    factor,
                    incoming.as_ptr(),
                    incoming.len(),
                    factors.as_ptr(),
                    factors.len(),
                    cells.as_ptr(),
                    cells.len(),
                    MAX_RETAINED_GENERATIONS,
                    keep.as_mut_ptr(),
                    keep.len(),
                )
            });
            self.apply_coverage(cells, keep);
        }
        #[cfg(not(feature = "blood"))]
        {
            for older in &mut self.generations {
                if older.factor == factor {
                    older.retain(|tile| !tiles.contains_key(&tile));
                }
            }
            self.forget_empty();
        }
        let snapshots = tiles.values().flatten().count();
        self.generations.push(RetainedGeneration {
            factor,
            tiles,
            snapshots,
        });
        #[cfg(not(feature = "blood"))]
        while self.generations.len() > MAX_RETAINED_GENERATIONS {
            self.generations.remove(0);
        }
    }

    /// Whether any retained tile paints the world point.
    pub(super) fn covers_point(&self, x: f32, y: f32) -> bool {
        self.generations.iter().any(|g| g.covers_point(x, y))
    }

    /// Drop every tile that can no longer show: `keep_visible(tile, factor)`
    /// false (off screen), or its world region painted by the tiles at `current`
    /// (`current_covers`) or by any single NEWER generation, unless what covers it
    /// only stands in for it.
    #[cfg(feature = "blood")]
    pub(super) fn drain_for_view(
        &mut self,
        view: &Viewport,
        bake_scale: f32,
        current: impl Iterator<Item = Tile>,
    ) {
        if self.generations.is_empty() {
            return;
        }
        let current: Vec<_> = current.map(BloodTile::from).collect();
        let factors: Vec<_> = self.generations.iter().map(|g| g.factor).collect();
        let cells = self.cell_snapshot();
        let mut keep = vec![false; cells.len()];
        crate::blood::checked(|| unsafe {
            crystal_tiles_drain_retained(
                &view.into(),
                bake_scale,
                self.outdated,
                current.as_ptr(),
                current.len(),
                factors.as_ptr(),
                factors.len(),
                cells.as_ptr(),
                cells.len(),
                keep.as_mut_ptr(),
                keep.len(),
            )
        });
        self.apply_coverage(cells, keep);
    }

    #[cfg(feature = "blood")]
    fn cell_snapshot(&self) -> Vec<BloodRetainedCell> {
        self.generations
            .iter()
            .enumerate()
            .flat_map(|(index, generation)| {
                generation.tiles.keys().map(move |&tile| BloodRetainedCell {
                    tile: tile.into(),
                    generation: index as u64,
                })
            })
            .collect()
    }

    #[cfg(feature = "blood")]
    fn apply_coverage(&mut self, cells: Vec<BloodRetainedCell>, keep: Vec<bool>) {
        for (cell, keep) in cells.into_iter().zip(keep) {
            if !keep {
                let generation = &mut self.generations[cell.generation as usize];
                if generation
                    .tiles
                    .remove(&cell.tile.into())
                    .flatten()
                    .is_some()
                {
                    generation.snapshots -= 1;
                }
            }
        }
        self.forget_empty();
    }

    #[cfg(any(not(feature = "blood"), test))]
    pub(super) fn drain(
        &mut self,
        view: f32,
        current: f32,
        keep_visible: impl Fn(Tile, f32) -> bool,
        current_covers: impl Fn(&Bounds) -> bool,
    ) {
        let mut generations = std::mem::take(&mut self.generations);
        let replaces =
            |newer: f32, older: f32| !self.stands_in(newer, view) || self.stands_in(older, view);
        for index in (0..generations.len()).rev() {
            let (older, newer) = generations.split_at_mut(index + 1);
            let generation = &mut older[index];
            let factor = generation.factor;
            generation.retain(|tile| {
                if !keep_visible(tile, factor) {
                    return false;
                }
                let world = tile_baked_world_rect(tile, factor);
                !(replaces(current, factor) && current_covers(&world)
                    || newer
                        .iter()
                        .any(|g| replaces(g.factor, factor) && g.covers_rect(&world)))
            });
        }
        self.generations = generations;
        self.forget_empty();
    }

    /// Remove one retained tile (VRAM eviction).
    #[cfg(any(not(feature = "blood"), test))]
    pub(super) fn remove(&mut self, factor: f32, tile: Tile) {
        self.remove_tiles([(factor, tile)]);
    }

    pub(super) fn remove_tiles(&mut self, keys: impl IntoIterator<Item = (f32, Tile)>) {
        for (factor, tile) in keys {
            for generation in &mut self.generations {
                if generation.factor == factor && generation.tiles.remove(&tile).flatten().is_some()
                {
                    generation.snapshots -= 1;
                }
            }
        }
        self.forget_empty();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn full(range: std::ops::RangeInclusive<i32>) -> Vec<(Tile, Option<()>)> {
        range
            .clone()
            .flat_map(|c| range.clone().map(move |r| ((c, r), Some(()))))
            .collect()
    }

    /// The defect this module exists for: a second settle before the first
    /// generation re-baked must not discard the coverage the OLDER generation
    /// still provides.
    #[test]
    fn a_settle_keeps_the_generations_still_covering_the_screen() {
        let mut retained = RetainedTiles::default();
        // Generation at factor 1 covers world [0, 1024)².
        retained.push_generation(1.0, full(0..=1));
        // The next settle only got ONE tile baked at factor 2 before moving on.
        retained.push_generation(2.0, vec![((0, 0), Some(()))]);
        // World (700, 700) is only covered by the factor-1 generation.
        assert!(retained.covers_point(700.0, 700.0));
        assert_eq!(retained.generations().len(), 2);
    }

    #[test]
    fn a_tile_drains_once_something_newer_paints_its_region() {
        let mut retained = RetainedTiles::default();
        retained.push_generation(1.0, vec![((0, 0), Some(()))]);
        // Factor 2: (0..=1, 0..=1) is exactly world [0, 512)², the factor-1 tile.
        retained.push_generation(2.0, full(0..=1));
        retained.drain(1.0, 1.0, |_, _| true, |_| false);
        assert_eq!(retained.generations().len(), 1);
        assert_eq!(retained.generations()[0].factor, 2.0);

        // Current-factor coverage drains the rest.
        retained.drain(1.0, 1.0, |_, _| true, |_| true);
        assert!(retained.is_empty());
    }

    #[test]
    fn a_partly_covered_tile_stays() {
        let mut retained = RetainedTiles::default();
        retained.push_generation(1.0, vec![((0, 0), Some(()))]);
        retained.push_generation(2.0, vec![((0, 0), Some(()))]);
        retained.drain(1.0, 1.0, |_, _| true, |_| false);
        assert_eq!(retained.snapshot_count(), 2);
    }

    /// Tiles painted for the scale a zoom-out is about to reach are coarser than the
    /// view until it is there.
    #[test]
    fn a_tile_coarser_than_the_view_replaces_no_finer_one() {
        let mut retained = RetainedTiles::default();
        retained.push_generation(2.0, vec![((0, 0), Some(()))]);
        retained.push_generation(1.0, vec![((0, 0), Some(()))]);
        // The view is at 1.5, the tiles painted now at 0.5.
        retained.drain(1.5, 0.5, |_, _| true, |_| true);
        assert_eq!(retained.generations().len(), 1);
        assert_eq!(retained.generations()[0].factor, 2.0);
        // The zoom has come down to them.
        retained.drain(0.5, 0.5, |_, _| true, |_| true);
        assert!(retained.is_empty());

        // An edit does not wait for that.
        retained.push_generation(2.0, vec![((0, 0), Some(()))]);
        assert!(retained.stands_in(0.5, 1.5));
        retained.scene_changed();
        assert!(!retained.stands_in(0.5, 1.5));
        retained.drain(1.5, 0.5, |_, _| true, |_| true);
        assert!(retained.is_empty());
        assert!(!retained.stands_in(0.5, 1.5), "it is still the same zoom");
        retained.zoom_rests();
        assert!(retained.stands_in(0.5, 1.5), "the next zoom starts afresh");
    }

    #[test]
    fn an_off_screen_tile_drains() {
        let mut retained = RetainedTiles::default();
        retained.push_generation(1.0, full(0..=1));
        retained.drain(1.0, 1.0, |tile, _| tile == (0, 0), |_| false);
        assert_eq!(retained.snapshot_count(), 1);
    }

    #[test]
    fn returning_to_a_factor_replaces_its_older_keys() {
        let mut retained = RetainedTiles::default();
        retained.push_generation(1.0, vec![((0, 0), Some(1)), ((1, 0), Some(1))]);
        retained.push_generation(1.0, vec![((0, 0), Some(2))]);
        let mut entries: Vec<_> = retained.entries().map(|(_, t, &i)| (t, i)).collect();
        entries.sort();
        assert_eq!(entries, vec![((0, 0), Some(2)), ((1, 0), Some(1))]);
    }

    #[test]
    fn transparent_coverage_outlives_its_superseded_snapshot() {
        let mut retained = RetainedTiles::default();
        retained.push_generation(1.0, vec![((0, 0), Some(())), ((1, 0), Some(()))]);
        retained.push_generation(1.0, vec![((0, 0), None)]);
        assert_eq!(retained.snapshot_count(), 1);
        retained.remove(1.0, (1, 0));
        assert_eq!(retained.snapshot_count(), 0);
        assert!(retained.covers_point(0., 0.));
    }

    #[test]
    fn the_generation_count_is_bounded() {
        let mut retained = RetainedTiles::default();
        for step in 0..(MAX_RETAINED_GENERATIONS + 3) {
            retained.push_generation(1.0 + step as f32, vec![((0, 0), Some(()))]);
        }
        assert_eq!(retained.generations().len(), MAX_RETAINED_GENERATIONS);
        assert_eq!(retained.generations()[0].factor, 4.0);
    }
}
