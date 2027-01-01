use super::tile_space::tile_on_screen;
use super::{alloc_render_target, RenderState};
use crate::render::bleed::bake_tile_with_bleed;
use crate::render::images::ImageProvider;
use crate::render::instances::InstanceProvider;
use crate::render::paint::relevant_ids_for_tile;
use crate::render::text::TextLayoutProvider;
use crate::render::{paint_tile, LodFlags, Viewport};
use crate::scene::modifiers::Modifiers;
use crate::scene::shape::Kind;
use crate::scene::shapes_pool::ShapesPool;
use crate::tiles::grid::{tile_baked_world_rect, Tile, TileGrid, TILE_SIZE};
use crate::tiles::pool::TexturePool;
use skia_safe::{gpu, AlphaType, ColorType, ImageInfo, Surface};

/// Memoize the diagnostic fingerprint against every input that can change its
/// candidate set or effective geometry. Resource completion may change grid
/// membership without an authored edit; modifiers change painted geometry; zoom
/// may reuse a tile coordinate at a different bake factor.
#[derive(Clone, Copy, PartialEq, Eq)]
struct ContentHashInputs {
    epoch: u64,
    membership: u64,
    modifiers: u64,
    factor: u32,
}

impl ContentHashInputs {
    fn new(epoch: u64, grid: &TileGrid, modifiers: &Modifiers, factor: f32) -> Self {
        Self {
            epoch,
            membership: grid.membership_revision(),
            modifiers: modifiers.revision(),
            factor: factor.to_bits(),
        }
    }
}

#[derive(Default)]
pub(super) struct ContentHashCache {
    entries: std::collections::HashMap<Tile, (ContentHashInputs, u64)>,
}

impl ContentHashCache {
    /// Painting already needs this fingerprint. Publish the same observation to
    /// the diagnostic memo so finalization does not query/sort that tile again.
    pub(super) fn record(
        &mut self,
        tile: Tile,
        epoch: u64,
        grid: &TileGrid,
        pool: &ShapesPool,
        modifiers: &Modifiers,
        factor: f32,
    ) -> u64 {
        #[cfg(debug_assertions)]
        let _diagnostic_scope = crate::diagnostics::functions::Scope::enter(
            crate::diagnostics::functions::Function::TileFingerprint,
        );

        let hash = tile_content_hash(grid, pool, modifiers, tile, factor);
        self.entries.insert(
            tile,
            (ContentHashInputs::new(epoch, grid, modifiers, factor), hash),
        );
        hash
    }

    fn current(
        &mut self,
        tile: Tile,
        epoch: u64,
        grid: &TileGrid,
        pool: &ShapesPool,
        modifiers: &Modifiers,
        factor: f32,
    ) -> (u64, bool) {
        let inputs = ContentHashInputs::new(epoch, grid, modifiers, factor);
        if let Some(&(cached, hash)) = self.entries.get(&tile) {
            if cached == inputs {
                return (hash, false);
            }
        }
        (
            self.record(tile, epoch, grid, pool, modifiers, factor),
            true,
        )
    }

    pub(super) fn remove(&mut self, tile: Tile) {
        self.entries.remove(&tile);
    }

    pub(super) fn clear(&mut self) {
        self.entries.clear();
    }
}

#[cfg(feature = "blood")]
#[derive(Clone, Copy, Default)]
#[repr(C)]
struct FingerprintItem {
    id: u32,
    present: bool,
    geometry: [f32; 9],
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_tile_sort_ids(ids: *mut u32, len: usize);
    fn crystal_tile_fingerprint(seed: u64, items: *const FingerprintItem, len: usize) -> u64;
    fn crystal_tile_mismatches(
        a: *const u8,
        a_len: usize,
        b: *const u8,
        b_len: usize,
        threshold: i32,
    ) -> u32;
}

/// CONTENT fingerprint of a BAKE tile: the node-set covering the tile's world
/// footprint, each node's id + EFFECTIVE geometry (position / size / rotation /
/// corner radii, with drag overlays applied) folded in (FNV-1a). Stamped at bake
/// (`tile_content_versions`), recomputed at finalization, compared: a mismatch
/// means a node MOVED or its geometry CHANGED inside the tile's region but the
/// tile was never re-baked, so it is blitting STALE pixels (a drag trail /
/// smear). Geometry-only by design: that is exactly the reported "ślad" failure
/// mode; a fills/text edit is already covered by `invalidate_stale_textures` on
/// the delta path. Computed identically at bake and here so the hashes compare.
pub(super) fn tile_content_hash(
    grid: &TileGrid,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    tile: Tile,
    bake_factor: f32,
) -> u64 {
    let world_rect = tile_baked_world_rect(tile, bake_factor);
    let mut region = super::region_scratch::RegionScratch::acquire();
    region.query(grid, &world_rect, pool);
    let mut h: u64 = 0xcbf2_9ce4_8422_2325; // FNV-1a offset basis
    #[cfg(feature = "blood")]
    {
        // SAFETY: the query owns a contiguous, exclusively borrowed id buffer.
        crate::blood::checked(|| unsafe {
            crystal_tile_sort_ids(region.ids.as_mut_ptr(), region.ids.len())
        });
        // Bounded scratch even when the tile contains the entire document.
        let mut batch = [FingerprintItem::default(); 64];
        for ids in region.ids.chunks(batch.len()) {
            for (&id, item) in ids.iter().zip(&mut batch) {
                item.id = id;
                item.present = false;
                if let Some(shape) = pool.get(id) {
                    let eff = modifiers.effective_local(shape);
                    let [tl, tr, br, bl] = eff.corner_radius;
                    item.geometry = [eff.x, eff.y, eff.w, eff.h, eff.rotation, tl, tr, br, bl];
                    item.present = true;
                }
            }
            // SAFETY: only the populated prefix is lent, in sorted id order.
            h = crate::blood::checked(|| unsafe {
                crystal_tile_fingerprint(h, batch.as_ptr(), ids.len())
            });
        }
    }
    #[cfg(not(feature = "blood"))]
    {
        const FNV_PRIME: u64 = 0x0000_0100_0000_01b3;
        region.ids.sort_unstable();
        for &id in &region.ids {
            h = (h ^ id as u64).wrapping_mul(FNV_PRIME);
            if let Some(shape) = pool.get(id) {
                let eff = modifiers.effective_local(shape);
                for bits in [
                    eff.x.to_bits(),
                    eff.y.to_bits(),
                    eff.w.to_bits(),
                    eff.h.to_bits(),
                    eff.rotation.to_bits(),
                    eff.corner_radius[0].to_bits(),
                    eff.corner_radius[1].to_bits(),
                    eff.corner_radius[2].to_bits(),
                    eff.corner_radius[3].to_bits(),
                ] {
                    h = (h ^ bits as u64).wrapping_mul(FNV_PRIME);
                }
            }
        }
    }
    h
}

/// Content-staleness scan over every cached tile: returns
/// `(stale_content_tiles, visible_cached_tiles)`. For each cached tile that
/// projects onto the LIVE screen, recompute its content fingerprint and compare
/// to the value stamped when it was baked: a mismatch is a tile blitting stale
/// pixels (the drag-trail / "weird trails" signal). The visible count is the
/// denominator, so the profiler can show e.g. "3 / 28 tiles stale". Read-only.
pub(super) fn count_content_staleness(state: &mut RenderState) -> (u32, u32) {
    if state.direct_modifier_paint {
        // The screen was painted directly this frame; committed tile textures
        // were neither presented nor made stale by the transient translation.
        state.content_hash_recomputes_last = 0;
        return (0, 0);
    }
    let committed_modifiers = Modifiers::new();
    // A whole-scene compositor translation moves committed tile images without
    // changing their contents. Compare those images against committed geometry;
    // applying the overlay again in the fingerprint would report every correctly
    // reused tile as stale while still hiding the actual underlying signal.
    let fingerprint_modifiers = if state.compositor_translation.is_some() {
        &committed_modifiers
    } else {
        &state.modifiers
    };
    let live = state.content_viewport();
    let epoch = state.content_epoch;
    let mut stale = 0u32;
    let mut visible = 0u32;
    let mut recomputes = 0u32;
    for (&tile, &bf) in &state.bake_factors {
        if !tile_on_screen(tile, bf, &live) {
            continue;
        }
        visible += 1;
        if let Some(&baked) = state.tile_content_versions.get(&tile) {
            let (current, recomputed) = state.content_hash_cache.current(
                tile,
                epoch,
                &state.grid,
                &state.pool,
                fingerprint_modifiers,
                bf,
            );
            recomputes += u32::from(recomputed);
            if baked != current {
                stale += 1;
            }
        }
    }
    state.content_hash_recomputes_last = recomputes;
    (stale, visible)
}

/// True when every node covering this tile paints SYNCHRONOUSLY (plain shapes /
/// paths / fills / strokes). False if any covering node is an Image, Instance, or
/// Text node, or carries a visible Effect. Those bake through async / per-frame
/// providers (image decode, font FOUT, instance & effect-leaf snapshot caches)
/// whose CACHED state legitimately lags a fresh re-bake during the load/bake
/// window. A pixel diff on such a tile is a transient refresh, not a phantom, so
/// the phantom probe excludes them to stay false-positive-free.
fn tile_content_is_synchronous(
    relevant: &std::collections::HashSet<u32>,
    pool: &ShapesPool,
) -> bool {
    for &id in relevant {
        let Some(shape) = pool.get(id) else {
            continue;
        };
        if matches!(shape.kind, Kind::Image | Kind::Instance | Kind::Text) {
            return false;
        }
        if shape.visible_image_refs().next().is_some() {
            return false;
        }
    }
    true
}

/// GENERAL phantom-pixel probe (opt-in, at-rest only). For each visible cached
/// tile with SYNCHRONOUS content (async/image/text/instance/effect tiles are
/// excluded; see `tile_content_is_synchronous`), re-bake it FRESH into a CLEAN
/// scratch (the correct render of that tile)
/// and diff it against the resident tile texture; return the total mismatched
/// pixel count (max channel abs-diff > `PHANTOM_DIFF_THRESHOLD`). A non-zero
/// result means the screen shows tile content a clean render would NOT produce:
/// a drag/pan trail, a ghost, stale residue (or, inversely, missing content).
/// This is the PIXEL-level correctness check the scene/scale/content-hash metrics
/// can't be: those compare scene-to-stamp (all CORRECT for a residue bug); this
/// compares actual pixels. Costly (per-tile re-bake + two GPU read-backs) → only
/// runs while the `phantom_check` toggle is on and the view is at rest (a mid-zoom
/// stale-scale tile legitimately differs, so motion frames are excluded by the
/// caller to avoid false positives).
#[allow(clippy::too_many_arguments)]
pub(super) fn count_phantom_pixels(
    ctx: &mut gpu::DirectContext,
    textures: &mut TexturePool<Surface>,
    phantom_temp: &mut Option<Surface>,
    bleed: &mut super::BleedScratches,
    visible_tiles: &[(Tile, f32)],
    pool: &ShapesPool,
    grid: &TileGrid,
    modifiers: &Modifiers,
    viewport: &Viewport,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text_layouts: &dyn TextLayoutProvider,
    programs: &dyn crate::render::programs::ProgramProvider,
    lod: LodFlags,
) -> u32 {
    // Per-channel tolerance: ignore sub-pixel AA jitter at tile seams (a genuine
    // trail diverges by full opaque channels, far above this).
    const PHANTOM_DIFF_THRESHOLD: i32 = 24;

    // Lazily allocate the clean 512² reference scratch (the diff baseline).
    if phantom_temp.is_none() {
        *phantom_temp = alloc_render_target(ctx, TILE_SIZE as i32, TILE_SIZE as i32);
    }
    let Some(temp) = phantom_temp.as_mut() else {
        return 0;
    };

    let read_info = ImageInfo::new(
        (TILE_SIZE as i32, TILE_SIZE as i32),
        ColorType::RGBA8888,
        AlphaType::Unpremul,
        None,
    );
    let row_bytes = TILE_SIZE as usize * 4;
    let buf_len = row_bytes * TILE_SIZE as usize;
    let mut cached_px = vec![0u8; buf_len];
    let mut fresh_px = vec![0u8; buf_len];

    let mut phantom = 0u32;
    for &(tile, _bf) in visible_tiles {
        // Which nodes cover this tile (grid bucket ∪ ancestors).
        let candidates = grid.ids_in_world(&tile_baked_world_rect(tile, viewport.factor()));
        let mut relevant = relevant_ids_for_tile(&candidates, pool);
        // ADAPTIVE BLEED (P1): mirror production's two-phase bucket + padded
        // relevant set (see `paint_one_tile`); the probe must re-bake through
        // the SAME path or a bucket difference would read as a phantom.
        let bucket =
            super::compose::tile_bleed_bucket(pool, &relevant, viewport.factor(), modifiers);
        if bucket > 0 {
            let mut padded = tile_baked_world_rect(tile, viewport.factor());
            let pad_world = bucket as f32 / viewport.factor();
            padded.x -= pad_world;
            padded.y -= pad_world;
            padded.w += 2.0 * pad_world;
            padded.h += 2.0 * pad_world;
            relevant = relevant_ids_for_tile(&grid.ids_in_world(&padded), pool);
        }
        // SKIP tiles with ASYNC / EXTERNAL content (images decoding, text during
        // FOUT, instance / effect snapshots): there the cached tile legitimately
        // LAGS a fresh re-bake during the load/bake window, so a pixel diff is a
        // transient refresh, NOT a phantom. Only SYNCHRONOUS content (shapes / paths
        // / fills) gives a reliable residue signal. Coverage caveat: a trail under an
        // image/text region isn't counted, but the trail bug is content-agnostic
        // surface residue, so plain-shape tiles in the same drag path still catch it.
        if !tile_content_is_synchronous(&relevant, pool) {
            continue;
        }
        // Read back the resident (possibly residued) tile texture. NB: the SURFACE
        // method (not `image_snapshot().read_pixels`); the latter fails silently on
        // a GPU-backed surface; `Surface::read_pixels` does the proper context
        // read-back (same path as `read_screen_rgba_for_test`).
        if let Some(cached) = textures.get_mut(tile) {
            if !cached.read_pixels(&read_info, &mut cached_px, row_bytes, (0, 0)) {
                continue;
            }
        } else if textures.contains(tile) {
            cached_px.fill(0);
        } else {
            continue;
        }

        // Re-bake the SAME tile FRESH into `temp`: the CORRECT render of this
        // tile, through the SAME bleed bucket the production bake chose (the
        // probe must mirror the real pipeline or a bucket-path difference would
        // read as a phantom). `bake_tile_with_bleed` REPLACES the whole surface
        // (Src blend), so `temp` is a clean baseline; the cached tile is the
        // suspect. Bucket 0 / alloc failure → the direct bake, like production.
        let paint_into = |canvas: &skia_safe::Canvas| {
            paint_tile(
                canvas,
                tile,
                bucket,
                pool,
                modifiers,
                viewport,
                images,
                instances,
                text_layouts,
                programs,
                lod,
                false, // full fidelity (at rest): match the settled cached bake
                Some(&relevant),
            );
        };
        match (bucket > 0).then(|| bleed.get(ctx, bucket)).flatten() {
            Some(scratch) => {
                bake_tile_with_bleed(scratch, temp, bucket, paint_into);
            }
            None => {
                // Direct bake needs the explicit clear the scratch path's Src
                // copy provided: `temp` is reused across tiles.
                paint_into(temp.canvas());
            }
        }
        if !temp.read_pixels(&read_info, &mut fresh_px, row_bytes, (0, 0)) {
            continue;
        }

        phantom += count_mismatched_pixels(&cached_px, &fresh_px, PHANTOM_DIFF_THRESHOLD);
    }
    phantom
}

/// Count RGBA8888 pixels whose MAX per-channel absolute difference exceeds
/// `threshold` (the AA tolerance). The pure core of the phantom-pixel diff: unit-
/// tested directly with real byte buffers so a regression in the comparison is
/// caught WITHOUT a GPU round-trip or any test-only injection into the scene.
#[cfg(feature = "blood")]
fn count_mismatched_pixels(a: &[u8], b: &[u8], threshold: i32) -> u32 {
    // SAFETY: both immutable byte slices stay alive throughout the comparison.
    crate::blood::checked(|| unsafe {
        crystal_tile_mismatches(a.as_ptr(), a.len(), b.as_ptr(), b.len(), threshold)
    })
}

#[cfg(not(feature = "blood"))]
fn count_mismatched_pixels(a: &[u8], b: &[u8], threshold: i32) -> u32 {
    let n = a.len().min(b.len());
    let mut count = 0u32;
    let mut i = 0;
    while i + 4 <= n {
        let dr = (a[i] as i32 - b[i] as i32).abs();
        let dg = (a[i + 1] as i32 - b[i + 1] as i32).abs();
        let db = (a[i + 2] as i32 - b[i + 2] as i32).abs();
        let da = (a[i + 3] as i32 - b[i + 3] as i32).abs();
        if dr.max(dg).max(db).max(da) > threshold {
            count += 1;
        }
        i += 4;
    }
    count
}

#[cfg(test)]
mod content_staleness_tests {
    //! Pure (non-GPU) coverage for the drag-trail / "ślad" DETECTOR: the per-tile
    //! content fingerprint behind `stale_content_tiles`. `tile_content_hash` MUST
    //! change when a covered node's EFFECTIVE geometry changes (so a tile baked
    //! before a move but never re-baked after it is detectable as stale), and be
    //! stable for an unchanged scene (no false-positive trail storm). The grid
    //! membership is fixed at index/bake time; the geometry folded is the LIVE
    //! effective value, exactly the (baked-then ≠ live-now) comparison the
    //! frame-level `count_content_staleness` makes.

    use super::tile_content_hash;
    use crate::scene::modifiers::Modifiers;
    use crate::scene::shape::Shape;
    use crate::scene::shapes_pool::ShapesPool;
    use crate::tiles::grid::{world_to_tiles, Bounds, TileGrid, CANONICAL_INDEX_FACTOR};

    /// One rect at world (80,80) size 120×120, indexed so the bake tile (0,0) at
    /// factor 1.0 (world [0,512)) sees it via `ids_in_world`.
    fn pool_grid() -> (ShapesPool, TileGrid) {
        let mut pool = ShapesPool::new();
        pool.upsert(Shape {
            id: 1,
            x: 80.0,
            y: 80.0,
            w: 120.0,
            h: 120.0,
            ..Shape::default()
        });
        let mut grid = TileGrid::new();
        let bounds = Bounds {
            x: 80.0,
            y: 80.0,
            w: 120.0,
            h: 120.0,
        };
        grid.insert(1, world_to_tiles(&bounds, CANONICAL_INDEX_FACTOR, 1.0));
        (pool, grid)
    }

    /// Deterministic: an unchanged scene hashes identically. A flapping hash would
    /// make every tile read stale every frame (a false-positive trail storm).
    #[test]
    fn content_hash_is_stable_for_an_unchanged_scene() {
        let (pool, grid) = pool_grid();
        let mods = Modifiers::new();
        let h1 = tile_content_hash(&grid, &pool, &mods, (0, 0), 1.0);
        let h2 = tile_content_hash(&grid, &pool, &mods, (0, 0), 1.0);
        assert_eq!(
            h1, h2,
            "an unchanged scene must hash identically (no false-positive staleness)"
        );
    }

    /// Dragging the node (a translation modifier: the presence-drag path) changes
    /// its EFFECTIVE geometry. The grid still maps id 1 into tile (0,0) (indexed at
    /// the rest position), but the folded geometry is now the dragged value, so the
    /// fingerprint differs. THIS is the trail signal: a tile baked at rest but never
    /// re-baked after the drag would mismatch and count as stale content.
    #[test]
    fn content_hash_changes_when_a_node_is_dragged() {
        let (pool, grid) = pool_grid();

        let at_rest = tile_content_hash(&grid, &pool, &Modifiers::new(), (0, 0), 1.0);

        let mut dragged = Modifiers::new();
        dragged.set_modifier(1, 600.0, 0.0); // +600px right
        let after_drag = tile_content_hash(&grid, &pool, &dragged, (0, 0), 1.0);

        assert_ne!(
            at_rest, after_drag,
            "moving a node must change its tile's content fingerprint: the drag-trail \
             detector: a tile baked at rest but never re-baked after the drag mismatches"
        );
    }

    /// The phantom-pixel diff core: identical buffers → 0 mismatches.
    #[test]
    fn count_mismatched_pixels_zero_for_identical() {
        let a = [255u8, 0, 0, 255, 0, 0, 255, 255, 10, 20, 30, 40];
        assert_eq!(super::count_mismatched_pixels(&a, &a, 24), 0);
    }

    /// A full-channel divergence (opaque red vs transparent) is a phantom pixel.
    #[test]
    fn count_mismatched_pixels_counts_above_threshold() {
        let red = [255u8, 0, 0, 255];
        let clear = [0u8, 0, 0, 0];
        assert_eq!(super::count_mismatched_pixels(&red, &clear, 24), 1);
        // Two divergent pixels → 2.
        let a = [255u8, 0, 0, 255, 0, 0, 0, 255];
        let b = [0u8, 0, 0, 0, 0, 0, 0, 255];
        assert_eq!(super::count_mismatched_pixels(&a, &b, 24), 1); // only the first differs
    }

    /// Sub-threshold differences (AA jitter at tile seams) are ignored.
    #[test]
    fn count_mismatched_pixels_ignores_sub_threshold() {
        let a = [100u8, 100, 100, 255];
        let b = [110u8, 108, 92, 255]; // max channel diff = 10 < 24
        assert_eq!(super::count_mismatched_pixels(&a, &b, 24), 0);
    }

    /// A tile whose covering node-set is EMPTY folds no ids → the bare FNV-1a offset
    /// basis, regardless of the scene elsewhere (an empty region is never stale).
    #[test]
    fn empty_tile_hashes_to_the_offset_basis() {
        let (pool, grid) = pool_grid();
        // Tile (100,100) at factor 1.0 → world [51200,…), far from the rect.
        let empty = tile_content_hash(&grid, &pool, &Modifiers::new(), (100, 100), 1.0);
        assert_eq!(
            empty, 0xcbf2_9ce4_8422_2325,
            "an empty tile folds no ids → bare FNV-1a offset basis"
        );
    }
}

#[cfg(all(test, feature = "metal", target_os = "macos"))]
#[path = "staleness_tests_metal.rs"]
mod tests_metal;
