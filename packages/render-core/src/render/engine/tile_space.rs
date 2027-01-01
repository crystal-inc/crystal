// ZOOM_LADDER semantics: see `zoom_step` below (the function that consumes it).
use crate::delta::generated_layout_v2::ZOOM_LADDER;
use crate::render::Viewport;
#[cfg(any(not(feature = "blood"), test))]
use crate::tiles::grid::TILE_SIZE;
#[cfg(feature = "blood")]
use crate::tiles::grid::{BloodTile, Bounds};
use crate::tiles::grid::{Tile, TileRange};

#[cfg(feature = "blood")]
#[derive(Clone, Copy)]
#[repr(C)]
pub(super) struct BloodView {
    tx: f32,
    ty: f32,
    scale: f32,
    dpr: f32,
    w: f32,
    h: f32,
}

#[cfg(feature = "blood")]
impl From<&Viewport> for BloodView {
    fn from(view: &Viewport) -> Self {
        Self {
            tx: view.tx,
            ty: view.ty,
            scale: view.scale,
            dpr: view.dpr,
            w: view.surface_w,
            h: view.surface_h,
        }
    }
}

#[cfg(feature = "blood")]
impl From<BloodView> for Viewport {
    fn from(view: BloodView) -> Self {
        Self {
            tx: view.tx,
            ty: view.ty,
            scale: view.scale,
            dpr: view.dpr,
            surface_w: view.w,
            surface_h: view.h,
        }
    }
}

#[cfg(feature = "blood")]
pub(super) type BloodRect = skia_safe::Rect;

#[cfg(feature = "blood")]
#[derive(Clone, Copy)]
#[repr(C)]
pub(super) struct BloodStampedTile {
    pub tile: BloodTile,
    pub factor: f32,
}

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodDirtyCount {
    scheduled: u64,
    stale: u64,
}

#[cfg(feature = "blood")]
#[repr(C)]
pub(super) struct BloodPoint {
    pub x: f32,
    pub y: f32,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_tiles_bake_scale(scale: f32, dpr: f32) -> f32;
    fn crystal_tiles_retile(scale: f32, dpr: f32, bake_scale: f32, moving: bool) -> bool;
    fn crystal_tiles_zoom_step(scale: f32, ladder: *const f32, ladder_len: usize) -> u64;
    fn crystal_tiles_on_screen(col: i32, row: i32, factor: f32, view: &BloodView) -> bool;
    fn crystal_tiles_snap_view(view: &BloodView, bake_scale: f32) -> BloodView;
    fn crystal_tiles_device_pan(bake_factor: f32, view: &BloodView) -> BloodPoint;
    fn crystal_tiles_device_rect(
        col: i32,
        row: i32,
        bake_factor: f32,
        view: &BloodView,
    ) -> BloodRect;
    fn crystal_tiles_center(view: &BloodView) -> BloodTile;
    fn crystal_tiles_bake_view(view: &BloodView, bake_scale: f32) -> BloodView;
    fn crystal_tiles_visible_interest(
        view: &BloodView,
        visible: &mut TileRange,
        interest: &mut TileRange,
    );
    fn crystal_tiles_view_middle(view: &BloodView) -> BloodPoint;
    fn crystal_tiles_zoom_interest(
        view: &BloodView,
        reached: f32,
        way_x: f32,
        way_y: f32,
    ) -> TileRange;
    fn crystal_tiles_screen_world(view: &BloodView) -> Bounds;
    fn crystal_tiles_at_world(x: f32, y: f32, bake_factor: f32) -> BloodTile;
    fn crystal_tiles_blank_visible(
        visible: &TileRange,
        bake_factor: f32,
        screen: &Bounds,
        sources: *const BloodStampedTile,
        sources_len: usize,
        blanks: *mut BloodTile,
        blanks_len: usize,
    ) -> u64;
    fn crystal_tiles_project_dirty(
        canonical: *const BloodTile,
        canonical_len: usize,
        scale: f32,
        dpr: f32,
        window: &TileRange,
        cached: *const BloodStampedTile,
        cached_len: usize,
        scheduled: *mut BloodTile,
        scheduled_len: usize,
        stale: *mut BloodTile,
        stale_len: usize,
    ) -> BloodDirtyCount;
}

/// Overscan interest-ring margin, in TILES, on each side of the visible rect (see
/// `visible_interest_rects`). A small FIXED margin, NOT proportional to the visible
/// span, so `visible ∪ interest` stays ≈ visible + a constant perimeter before
/// the scheduler caps it to fit the pool. A proportional ring (the old `span/2`) made the
/// interest area ~4× the visible area, which on a retina screen (~50 visible tiles)
/// overflowed the 128-tile pool → eviction thrash (8% cache hit-rate, 98% Partial
/// frames in the live profiler). 2 tiles ≈ a 1024-device-px reveal margin each side.
#[cfg(not(feature = "blood"))]
const INTEREST_RING_TILES: i32 = 2;

/// GIANT-TILE BOUND (B3). The maximum WORLD-UNIT span a single tile cell may
/// cover. At extreme zoom-out the device-anchored grid makes one 512-device-px
/// tile span `TILE_SIZE / (bake_scale·dpr)` world units, at `bake_scale` 0.05 /
/// dpr 2 that is 5120 world units, so ONE tile's candidate set + DFS covers a
/// huge slice of the scene → a multi-hundred-ms raster (the 40–470 ms spike).
/// Clamping the BAKE scale to a floor so a tile never spans more than this many
/// world units bounds the per-tile candidate count by construction
/// (world-anchored bounded coverage). The blit re-projects the bounded-coverage
/// baked tiles DOWN to the live (tinier) scale, so the screen is unchanged: just
/// composited from finer-but-fewer-candidate tiles.
///
/// VALUE (768): tuned on the heavy-mixed bench so the worst extreme-zoom-out settle
/// frame stays UNDER the 16.7 ms budget (62 ms at 2048 → 12 ms at 768). A smaller
/// span = more, cheaper tiles; 768 is the knee where the giant-tile raster is
/// bounded without flooding the tile pool.
///
/// EFFECTIVELY DISABLED: Stage 2 (screen-anchored bake). The floor is
/// `TILE_SIZE / (MAX_TILE_WORLD_SPAN · dpr)` = `512/(1048576·2) ≈ 0.00024×` at dpr 2,
/// i.e. ~4000× zoom-out, so the clamp NEVER engages in any realistic session:
/// `clamped_bake_scale` returns the live scale → every tile bakes at the LIVE scale
/// (screen-anchored sizing, like `512/scale`).
///
/// WHY (the "tiles disappearing" root cause): a tile baked at the clamped
/// (higher-than-live) scale appears SHRUNK on screen, so covering the live screen
/// needs `bake_scale/live_scale` MORE tiles per axis, at ~114× zoom-out the old
/// 768/2048/16384 floors made that ratio reach ~71 → THOUSANDS of tiles to fill ONE
/// screen → they could never bake in time → the screen stayed BLANK. Baking at the
/// LIVE scale keeps the visible count CONSTANT (~a screen's worth, ~16–40 tiles) at
/// ANY zoom. The bigger world span does NOT raise TOTAL paint cost: the SAME shapes
/// are painted, spread over fewer-but-larger tiles, and far-zoom LOD (8c.2 sub-pixel
/// skip, a min-visible-size cull) culls the tiny ones. The screen is always
/// tiled into ~16 budgetable bakes, so there is no single scene-spanning "monster
/// tile" (the original B3 fear): the work spreads + LOD-culls. The tiny residual
/// floor (4000×) only guards a degenerate sub-pixel scale.
#[cfg(any(not(feature = "blood"), test))]
const MAX_TILE_WORLD_SPAN: f32 = 1_048_576.0;

/// The BAKE scale clamped so a tile cell spans at most `MAX_TILE_WORLD_SPAN` world
/// units (B3). A tile spans `TILE_SIZE / (scale·dpr)` world units, so the floor is
/// `scale >= TILE_SIZE / (MAX_TILE_WORLD_SPAN · dpr)`. Above the floor (working
/// zoom) the live scale passes through unchanged; below it (extreme zoom-out) the
/// bake scale is pinned to the floor and the blit stretches the result down. A
/// non-positive dpr (never with a real viewport) returns the scale unchanged.
#[cfg(feature = "blood")]
pub(super) fn clamped_bake_scale(scale: f32, dpr: f32) -> f32 {
    crate::blood::checked(|| unsafe { crystal_tiles_bake_scale(scale, dpr) })
}

#[cfg(not(feature = "blood"))]
pub(super) fn clamped_bake_scale(scale: f32, dpr: f32) -> f32 {
    if dpr <= 0.0 {
        return scale;
    }
    let floor = TILE_SIZE / (MAX_TILE_WORLD_SPAN * dpr);
    scale.max(floor)
}

/// Whether tiles are baked at another scale than the one the live view is drawn at,
/// so that they are only stretched stand-ins and a settle has to bake again. Compares
/// with the IDEAL bake scale (`clamped_bake_scale`): a zoom-out clamped at the floor
/// needs nothing, no re-tile can go finer.
///
/// The comparison is exact. A stretch of a fraction of a percent already blends
/// neighbouring pixels in bands across the whole view, for as long as it rests. A pan
/// does not touch the scale, so it never re-tiles.
#[cfg(feature = "blood")]
pub(super) fn retile_needed(scale: f32, dpr: f32, bake_scale: f32) -> bool {
    crate::blood::checked(|| unsafe { crystal_tiles_retile(scale, dpr, bake_scale, false) })
}

#[cfg(not(feature = "blood"))]
pub(super) fn retile_needed(scale: f32, dpr: f32, bake_scale: f32) -> bool {
    let target = clamped_bake_scale(scale, dpr);
    target > 0.0 && bake_scale > 0.0 && target != bake_scale
}

/// How far a scale that is still changing may leave the tiles' own behind.
#[cfg(not(feature = "blood"))]
const MOVING_RETILE_SCALE_EPS: f32 = 0.01;

/// The same while the scale is still changing, too slowly for the zoom settle to see it.
/// The exact rule would paint the whole view again at every step of such a zoom.
#[cfg(all(feature = "blood", test))]
pub(super) fn retile_due_in_motion(scale: f32, dpr: f32, bake_scale: f32) -> bool {
    crate::blood::checked(|| unsafe { crystal_tiles_retile(scale, dpr, bake_scale, true) })
}

#[cfg(not(feature = "blood"))]
pub(super) fn retile_due_in_motion(scale: f32, dpr: f32, bake_scale: f32) -> bool {
    retile_needed(scale, dpr, bake_scale)
        && (clamped_bake_scale(scale, dpr) / bake_scale).ln().abs() > MOVING_RETILE_SCALE_EPS
}

/// Snap a continuous scale to its ladder band index. Used to detect a STEP
/// crossing between `set_viewport` calls.
///
/// The quantized zoom ladder (`ZOOM_LADDER`) is GENERATED from
/// schema/delta-v2.json (shared with the TS shell's LOD_LADDER; the
/// deltaLayoutV2 test drift-guards the two). A scale that crosses from one band
/// to another is a new coordinate space (tile assignment depends on
/// `scale × dpr`), so the grid is rebuilt at the new step and the new-step
/// tiles re-bake incrementally. The old-step textures are KEPT for the
/// stale-scale blit (Chrome-cc model). Within a band, pan only changes which
/// tiles are of interest.
#[cfg(feature = "blood")]
pub(super) fn zoom_step(scale: f32) -> usize {
    crate::blood::checked(|| unsafe {
        crystal_tiles_zoom_step(scale, ZOOM_LADDER.as_ptr(), ZOOM_LADDER.len())
    }) as usize
}

#[cfg(not(feature = "blood"))]
pub(super) fn zoom_step(scale: f32) -> usize {
    // Find the last ladder value <= scale; clamp to the ends.
    let mut step = 0usize;
    for (i, &band) in ZOOM_LADDER.iter().enumerate() {
        if scale >= band {
            step = i;
        }
    }
    step
}

/// STALE-TEXTURE CONTENT INVALIDATION (C.8 step 3). A cached tile texture baked at
/// some factor shows the scene as it was WHEN it baked; the stale-scale blit keeps
/// stretching it across the screen even at a different live scale. Without this,
/// such a texture is only ever dropped by the LRU, so after a delta edits a node,
/// a stale-factor texture overlapping that node keeps showing the OUTDATED content
/// until it happens to age out. Here, for each touched id we compute its world AABB
/// (D10 hierarchical, gesture overlays folded in) and drop EVERY cached tile, at
/// ANY baked factor, whose baked WORLD footprint overlaps it, from both
/// `bake_factors` and the texture pool. The tile then re-bakes fresh on the next
/// schedule (the grid already dirtied it via `update_subtree_tiles`).
///
/// `removed` ids no longer have a pool shape, so their world region can't be
/// recomputed here, but `grid.remove` already dirtied their OLD tiles, and the
/// post-frame `bake_factors` prune + the dirty re-bake clear them. Only `upserted`
/// (still-live) ids drive this content invalidation.
/// Whether a tile baked at `bake_factor` projects to ANY part of the current
/// screen under the LIVE viewport (B2: the no-flicker visible-tile guard). This
/// is the SAME world→device projection + screen cull `blit_visible` applies (the
/// tile's baked world rect mapped by the current factor + pan, intersected with
/// the surface rect), so "this tile is drawn this frame" and "this tile is kept
/// on invalidate" agree by construction. A non-positive factor (never with a real
/// viewport) is treated as off-screen.
#[inline]
#[cfg(feature = "blood")]
pub(super) fn tile_on_screen(tile: Tile, bake_factor: f32, vp: &Viewport) -> bool {
    crate::blood::checked(|| unsafe {
        crystal_tiles_on_screen(tile.0, tile.1, bake_factor, &vp.into())
    })
}

#[cfg(not(feature = "blood"))]
#[inline]
pub(super) fn tile_on_screen(tile: Tile, bake_factor: f32, vp: &Viewport) -> bool {
    if bake_factor <= 0.0 {
        return false;
    }
    let r = tile_device_rect(tile, bake_factor, vp);
    // Same cull as blit_visible: drawn iff the dest rect overlaps the screen.
    !(r.right <= 0.0 || r.bottom <= 0.0 || r.left >= vp.surface_w || r.top >= vp.surface_h)
}

/// Match Math.round in the viewport store, including negative half pixels.
/// Otherwise a camera snapped before the host's rest event moves by another
/// whole pixel when the host publishes the same camera.
#[inline]
#[cfg(not(feature = "blood"))]
fn whole_pixel(value: f32) -> f32 {
    if value.fract() == -0.5 {
        value.ceil()
    } else {
        value.round()
    }
}

/// `viewport` with its pan on whole device pixels once tiles are drawn at the scale
/// they were baked at. A tile between two pixels is a blend of its neighbours: at half
/// a pixel a one-pixel line loses half its contrast. This is the camera of a view at
/// rest (`RenderState::rest_camera`): a moving one stays exact, so it does not tremble
/// around the pointer, and its filter softens the steps of edges painted in motion.
///
/// The editor's camera is already whole at rest; this holds for every other host too,
/// and for a rest the host has not declared yet.
#[cfg(feature = "blood")]
pub(super) fn on_device_pixels(viewport: Viewport, bake_scale: f32) -> Viewport {
    crate::blood::checked(|| unsafe { crystal_tiles_snap_view(&(&viewport).into(), bake_scale) })
        .into()
}

#[cfg(not(feature = "blood"))]
pub(super) fn on_device_pixels(mut viewport: Viewport, bake_scale: f32) -> Viewport {
    let factor = viewport.factor();
    if factor > 0.0 && viewport.scale == bake_scale {
        viewport.tx = whole_pixel(viewport.tx * factor) / factor;
        viewport.ty = whole_pixel(viewport.ty * factor) / factor;
    }
    viewport
}

/// Where pixels baked at `bake_factor` have their origin on screen. For pixels at their
/// own scale a camera on a whole device pixel is exactly there: the pan travels in world
/// units, and the f32 round trip misses the pixel by more the farther the view is from
/// the origin. A camera between two pixels stays between them.
#[inline]
#[cfg(feature = "blood")]
pub(super) fn device_pan(bake_factor: f32, vp: &Viewport) -> (f32, f32) {
    let point =
        crate::blood::checked(|| unsafe { crystal_tiles_device_pan(bake_factor, &vp.into()) });
    (point.x, point.y)
}

#[cfg(not(feature = "blood"))]
#[inline]
pub(super) fn device_pan(bake_factor: f32, vp: &Viewport) -> (f32, f32) {
    let factor = vp.factor();
    let (x, y) = (vp.tx * factor, vp.ty * factor);
    if bake_factor != factor {
        return (x, y);
    }
    let undo_round_trip = |pan: f32| {
        // A division and a multiplication, each off by at most half an ulp.
        let slack = 2.0 * f32::EPSILON * pan.abs();
        let whole = whole_pixel(pan);
        if (pan - whole).abs() <= slack {
            whole
        } else {
            pan
        }
    };
    (undo_round_trip(x), undo_round_trip(y))
}

/// The device-px destination rect a tile baked at `bake_factor` projects to under
/// `vp`: its baked world rect (`tile cell × TILE_SIZE / bake_factor`) mapped by the
/// live factor + pan. The SAME projection `blit_visible` / `tile_on_screen` / the
/// debug overlay all apply, so "drawn this frame" and "kept on invalidate" agree by
/// construction. Consumers add their own cull / inset; this returns the RAW rect.
/// Far edges use `(col + 1) · TILE_SIZE · inv_bf` DIRECTLY, never
/// `tile_baked_world_rect`'s `x + w`, whose float result can differ by an ULP and
/// shift an edge pixel on the golden-guarded blit path.
/// `#[inline]`: called per tile in the blit + cull loops; inlined so the extraction
/// adds no per-tile call overhead.
#[inline]
#[cfg(feature = "blood")]
pub(super) fn tile_device_rect(tile: Tile, bake_factor: f32, vp: &Viewport) -> skia_safe::Rect {
    crate::blood::checked(|| unsafe {
        crystal_tiles_device_rect(tile.0, tile.1, bake_factor, &vp.into())
    })
}

#[cfg(not(feature = "blood"))]
#[inline]
pub(super) fn tile_device_rect(tile: Tile, bake_factor: f32, vp: &Viewport) -> skia_safe::Rect {
    let factor = vp.factor();
    let (col, row) = tile;
    let (pan_dx, pan_dy) = device_pan(bake_factor, vp);
    if bake_factor == factor {
        let (x, y) = (col as f32 * TILE_SIZE, row as f32 * TILE_SIZE);
        return skia_safe::Rect::from_xywh(x + pan_dx, y + pan_dy, TILE_SIZE, TILE_SIZE);
    }
    let inv_bf = 1.0 / bake_factor;
    let dx0 = (col as f32 * TILE_SIZE * inv_bf) * factor + pan_dx;
    let dy0 = (row as f32 * TILE_SIZE * inv_bf) * factor + pan_dy;
    let dx1 = ((col + 1) as f32 * TILE_SIZE * inv_bf) * factor + pan_dx;
    let dy1 = ((row + 1) as f32 * TILE_SIZE * inv_bf) * factor + pan_dy;
    skia_safe::Rect::new(dx0, dy0, dx1, dy1)
}

/// Dirty every CANONICAL tile a BAKE-space tile's world footprint overlaps.
///
/// CONTRACT: `grid.dirty` (drained by `take_dirty`) is CANONICAL-space; the
/// schedule-rebuild in `frame.rs` re-reads each drained tile at
/// `CANONICAL_INDEX_FACTOR`, projects it to world, then maps that world rect
/// FORWARD to bake tiles at the live bake factor. A caller holding a BAKE-space
/// tile (`invalidate_stale_textures`, `update_lod_flags`, `restore_edges`: all
/// keyed off `bake_factors`/the bake viewport) must go through
/// the SAME projection in reverse before calling `TileGrid::mark_tile_dirty`
/// directly, or the two spaces mix: at `bake_factor != CANONICAL_INDEX_FACTOR`
/// the schedule reinterprets the mark and dirties an unrelated region (ref
/// 00-podsumowanie-i-plan.md P0 #1). This is that reverse conversion, so all
/// three call sites share one math path instead of three copies.
///
/// Covers the WHOLE bake tile's world rect, not just its center: the
/// projection can straddle more than one canonical tile depending on the ratio
/// between `bake_factor` and `CANONICAL_INDEX_FACTOR`; under-covering would
/// reproduce the same bug in a subtler form. Over-covering by a tile is
/// harmless (an extra re-bake, never a missed one).
pub(super) fn mark_bake_tile_dirty(
    rebake: &mut std::collections::HashMap<Tile, f32>,
    tile: Tile,
    bake_factor: f32,
) {
    rebake.insert(tile, bake_factor);
}

/// The viewport center tile (drives spiral scheduling + farthest eviction).
#[cfg(feature = "blood")]
pub(super) fn viewport_center_tile(vp: &Viewport) -> Tile {
    crate::blood::checked(|| unsafe { crystal_tiles_center(&vp.into()) }).into()
}

#[cfg(not(feature = "blood"))]
pub(super) fn viewport_center_tile(vp: &Viewport) -> Tile {
    let factor = vp.factor();
    // Center of the visible region in WORLD space, then mapped to a tile. Pan
    // shifts the world point under the screen center.
    let cx_dev = vp.surface_w * 0.5 - vp.tx * factor;
    let cy_dev = vp.surface_h * 0.5 - vp.ty * factor;
    (
        (cx_dev / TILE_SIZE).floor() as i32,
        (cy_dev / TILE_SIZE).floor() as i32,
    )
}

/// The BAKE-space viewport: the bake scale, the live pan/dpr, and the surface
/// span EXPRESSED IN BAKE-DEVICE PIXELS. Every tile-space query (visible/interest
/// schedule, eviction center, subtree indexer) runs against this so they agree on
/// tile coordinates regardless of the live continuous zoom.
///
/// The surface span must be rescaled: the live screen is `surface_w` LIVE-device
/// px, which is `surface_w × (bake_scale / live_scale)` BAKE-device px. At a
/// clamped zoom-out (`bake_scale > live_scale`) the live span under-states the
/// bake span, so a screen→tile range built from the raw live surface covers only
/// `live/bake` of the screen: a top-left sub-rectangle (the "tiles render in only
/// part of the screen at max zoom-out" bug). Rescaling restores full coverage; at
/// working zoom (`bake_scale == live_scale`) the ratio is 1 → identity.
#[cfg(feature = "blood")]
pub(super) fn bake_space_viewport(live: &Viewport, bake_scale: f32) -> Viewport {
    crate::blood::checked(|| unsafe { crystal_tiles_bake_view(&live.into(), bake_scale) }).into()
}

#[cfg(not(feature = "blood"))]
pub(super) fn bake_space_viewport(live: &Viewport, bake_scale: f32) -> Viewport {
    let ratio = if live.scale > 0.0 {
        bake_scale / live.scale
    } else {
        1.0
    };
    Viewport {
        scale: bake_scale,
        surface_w: live.surface_w * ratio,
        surface_h: live.surface_h * ratio,
        ..*live
    }
}

/// The visible tile rect (tiles covering the screen) and the interest rect (one
/// ring wider). Both in tile coordinates, derived from the surface size + pan.
#[cfg(feature = "blood")]
pub(super) fn visible_interest_rects(vp: &Viewport) -> (TileRange, TileRange) {
    let mut visible = TileRange::empty();
    let mut interest = TileRange::empty();
    crate::blood::checked(|| unsafe {
        crystal_tiles_visible_interest(&vp.into(), &mut visible, &mut interest)
    });
    (visible, interest)
}

#[cfg(not(feature = "blood"))]
pub(super) fn visible_interest_rects(vp: &Viewport) -> (TileRange, TileRange) {
    let factor = vp.factor();
    let pan_dx = vp.tx * factor;
    let pan_dy = vp.ty * factor;

    // Screen device span [0, surface] maps back to device-tile space by undoing
    // the pan (tiles are pan-invariant; the screen window slides over them).
    let min_x = -pan_dx;
    let min_y = -pan_dy;
    let max_x = vp.surface_w - pan_dx;
    let max_y = vp.surface_h - pan_dy;

    let min_col = (min_x / TILE_SIZE).floor() as i32;
    let min_row = (min_y / TILE_SIZE).floor() as i32;
    // Exclusive far edge: the last tile contains max - epsilon.
    //
    // `saturating_sub(1)`, NOT a raw `- 1` (P0 #15). An absurdly large but
    // FINITE `scale`/pan/surface (the audit's "1e30" case: `set_viewport`
    // rejects true NaN/inf, but a huge finite value still reaches here) can
    // saturate `(max_x / TILE_SIZE).ceil() as i32` to EXACTLY `i32::MIN` (a
    // huge finite negative float still saturates the float→int cast, same as
    // an infinity would): a raw `- 1` on that panics with "attempt to
    // subtract with overflow" in every debug build (confirmed while writing
    // the P0 #15 regression test). `saturating_sub` clamps at the i32 floor
    // instead, so an extreme-but-finite viewport degrades to a tiny
    // (possibly single-tile) range rather than crashing the render thread.
    let max_col = ((max_x / TILE_SIZE).ceil() as i32)
        .saturating_sub(1)
        .max(min_col);
    let max_row = ((max_y / TILE_SIZE).ceil() as i32)
        .saturating_sub(1)
        .max(min_row);

    let visible = TileRange {
        min_col,
        min_row,
        max_col,
        max_row,
    };
    // OVERSCAN interest ring: pre-bake a small margin BEYOND the screen so a pan /
    // zoom-out reveals ALREADY-BAKED content during the gesture instead of BLANK
    // (a doc-space atlas would cover a bit more than the viewport for exactly this).
    //
    // FIXED MARGIN, NOT PROPORTIONAL (the live retina-thrash fix). The previous ring
    // was ~half the visible span EACH side → `interest` grew to ~2× the visible span
    // per axis ≈ 4× the visible AREA. On a retina screen the visible set alone is
    // ~50 tiles, so a 4× ring → ~200 interest tiles: far past the 128-tile pool, so
    // eviction shed tiles that were needed next frame → re-bake → re-evict (the
    // measured 8% cache hit-rate, 98% Partial frames). A FIXED `INTEREST_RING_TILES`
    // margin keeps `visible ∪ interest` ≈ visible + a constant perimeter, so the
    // working set scales with the screen (not its square) and is capped to fit the pool. The ring
    // still bakes at the LOWEST priority (spare budget only) so it never steals a
    // visible-tile frame; a non-thrashing cache then fills a revealed region in 1–2
    // frames, which is what actually keeps zoom-out/pan from going blank.
    let ring_col = INTEREST_RING_TILES;
    let ring_row = INTEREST_RING_TILES;
    // `saturating_add`/`saturating_sub` (P0 #15): `min_col`/`max_col` can
    // already sit at the i32 extremes for an absurd-but-finite viewport (see
    // the guard above); a raw `±` would overflow the SAME way.
    let interest = TileRange {
        min_col: min_col.saturating_sub(ring_col),
        min_row: min_row.saturating_sub(ring_row),
        max_col: max_col.saturating_add(ring_col),
        max_row: max_row.saturating_add(ring_row),
    };
    (visible, interest)
}

/// The point of the design in the middle of the screen.
#[cfg(feature = "blood")]
pub(super) fn view_middle(vp: &Viewport) -> (f32, f32) {
    let point = crate::blood::checked(|| unsafe { crystal_tiles_view_middle(&vp.into()) });
    (point.x, point.y)
}

#[cfg(not(feature = "blood"))]
pub(super) fn view_middle(vp: &Viewport) -> (f32, f32) {
    let half = 0.5 / vp.factor();
    (vp.surface_w * half - vp.tx, vp.surface_h * half - vp.ty)
}

/// What of the interest rect a zoom needs before its next tiles: the view as it is
/// and as it will be then, at `reached` times the scale and with its middle `way`
/// farther. What a zoom-in leaves behind beyond the screen is not part of it.
#[cfg(feature = "blood")]
pub(super) fn zoom_interest_rect(vp: &Viewport, reached: f32, way: (f32, f32)) -> TileRange {
    crate::blood::checked(|| unsafe {
        crystal_tiles_zoom_interest(&vp.into(), reached, way.0, way.1)
    })
}

#[cfg(not(feature = "blood"))]
pub(super) fn zoom_interest_rect(vp: &Viewport, reached: f32, way: (f32, f32)) -> TileRange {
    let (visible, interest) = visible_interest_rects(vp);
    let wider = 1.0 / reached.clamp(0.1, 10.0);
    let (w, h) = (vp.surface_w * wider, vp.surface_h * wider);
    let half = 0.5 / vp.factor();
    let (next, _) = visible_interest_rects(&Viewport {
        tx: vp.tx + (w - vp.surface_w) * half - way.0,
        ty: vp.ty + (h - vp.surface_h) * half - way.1,
        surface_w: w,
        surface_h: h,
        ..*vp
    });
    TileRange {
        min_col: visible.min_col.min(next.min_col),
        min_row: visible.min_row.min(next.min_row),
        max_col: visible.max_col.max(next.max_col),
        max_row: visible.max_row.max(next.max_row),
    }
    .intersection(&interest)
}

/// The VISIBLE bake tiles the user currently sees as blank; a visible tile
/// whose screen region is not (fully) covered by ANY source the compose blit
/// draws: a texture at any bake factor (a stale-factor tile still blits
/// stretched) or a retained previous-generation snapshot. Coverage is sampled at
/// the tile's centre and four inset points, in WORLD space, so a tile is blank
/// as soon as any of them shows the page background. A sample outside `screen`
/// (the world rect the surface shows) is not looked at: nothing draws there, and
/// nobody sees it. Of a tile that shows no more than a strip between the samples,
/// the strip is sampled: it is blank when nothing covers any of it.
///
/// Asking "is THIS key cached" instead would count every tile of a freshly
/// bumped bake scale as blank while the previous scale's tiles still fill the
/// screen: the metric would report holes the user does not see, and could not
/// tell them from the ones the user does.
#[cfg(feature = "blood")]
pub(super) fn blank_visible_from_sources(
    visible: &TileRange,
    bake_factor: f32,
    screen: &Bounds,
    sources: &[BloodStampedTile],
) -> std::collections::HashSet<Tile> {
    let measure = |blanks: &mut [BloodTile]| {
        crate::blood::checked(|| unsafe {
            crystal_tiles_blank_visible(
                visible,
                bake_factor,
                screen,
                sources.as_ptr(),
                sources.len(),
                blanks.as_mut_ptr(),
                blanks.len(),
            )
        }) as usize
    };
    let mut blanks = vec![BloodTile::default(); 64];
    let count = measure(&mut blanks);
    if count > blanks.len() {
        blanks.resize(count, BloodTile::default());
        assert_eq!(count, measure(&mut blanks));
    }
    blanks.truncate(count);
    blanks.into_iter().map(Tile::from).collect()
}

#[cfg(any(not(feature = "blood"), test))]
pub(super) fn blank_visible(
    visible: &TileRange,
    bake_factor: f32,
    screen: &crate::tiles::grid::Bounds,
    covered: impl Fn(f32, f32) -> bool,
) -> std::collections::HashSet<Tile> {
    if bake_factor <= 0.0 {
        return Default::default();
    }
    let side = TILE_SIZE / bake_factor;
    const SAMPLES: [(f32, f32); 5] = [
        (0.5, 0.5),
        (0.125, 0.125),
        (0.875, 0.125),
        (0.125, 0.875),
        (0.875, 0.875),
    ];
    visible
        .tiles()
        .filter(|&(col, row)| {
            let (x, y) = (col as f32 * side, row as f32 * side);
            let mut on_screen = SAMPLES
                .iter()
                .map(|&(fx, fy)| (x + fx * side, y + fy * side))
                .filter(|&(px, py)| {
                    px >= screen.x
                        && px < screen.x + screen.w
                        && py >= screen.y
                        && py < screen.y + screen.h
                })
                .peekable();
            if on_screen.peek().is_some() {
                return on_screen.any(|(px, py)| !covered(px, py));
            }
            let (left, top) = (x.max(screen.x), y.max(screen.y));
            let w = (x + side).min(screen.x + screen.w) - left;
            let h = (y + side).min(screen.y + screen.h) - top;
            w > 0.0
                && h > 0.0
                && SAMPLES
                    .iter()
                    .all(|&(fx, fy)| !covered(left + fx * w, top + fy * h))
        })
        .collect()
}

/// The WORLD rect the surface shows under `vp`: the inverse of the blit's
/// `device = (world + pan) × factor` projection.
/// Where the CANONICAL tiles the grid dirtied land in BAKE space.
///
/// `scheduled` is every bake tile of `window` (the visible ∪ interest range:
/// the only tiles a frame bakes) that overlaps a dirty canonical tile.
/// `stale_cached` is every cached tile OUTSIDE that window whose region (at the
/// factor it was baked at) overlaps one: its pixels are stale and it will not
/// be re-baked until it scrolls back in, so it is dropped.
///
/// The map is clipped to `window` before it is enumerated, never after. One
/// canonical tile covers `(bake factor)²` bake tiles, so at 8000% a bulk delta
/// dirtying a 100k-node scene names tens of millions of bake tiles, almost all
/// off screen, and building that set first exhausted the wasm heap.
#[cfg(feature = "blood")]
pub(super) fn bake_tiles_for_canonical_dirty(
    canonical: &[Tile],
    bake_scale: f32,
    dpr: f32,
    window: &TileRange,
    cached: impl Iterator<Item = (Tile, f32)>,
) -> (Vec<Tile>, Vec<Tile>) {
    if canonical.is_empty() {
        return (Vec::new(), Vec::new());
    }
    let canonical: Vec<_> = canonical.iter().copied().map(BloodTile::from).collect();
    let cached: Vec<_> = cached
        .map(|(tile, factor)| BloodStampedTile {
            tile: tile.into(),
            factor,
        })
        .collect();
    let mut stale = vec![BloodTile::default(); cached.len()];
    let mut project = |scheduled: &mut [BloodTile]| {
        crate::blood::checked(|| unsafe {
            crystal_tiles_project_dirty(
                canonical.as_ptr(),
                canonical.len(),
                bake_scale,
                dpr,
                window,
                cached.as_ptr(),
                cached.len(),
                scheduled.as_mut_ptr(),
                scheduled.len(),
                stale.as_mut_ptr(),
                stale.len(),
            )
        })
    };
    let mut scheduled = vec![BloodTile::default(); 256];
    let count = project(&mut scheduled);
    if count.scheduled as usize > scheduled.len() {
        scheduled.resize(count.scheduled as usize, BloodTile::default());
        let again = project(&mut scheduled);
        assert_eq!(
            (count.scheduled, count.stale),
            (again.scheduled, again.stale)
        );
    }
    scheduled.truncate(count.scheduled as usize);
    stale.truncate(count.stale as usize);
    (
        scheduled.into_iter().map(Tile::from).collect(),
        stale.into_iter().map(Tile::from).collect(),
    )
}

#[cfg(not(feature = "blood"))]
pub(super) fn bake_tiles_for_canonical_dirty(
    canonical: &[Tile],
    bake_scale: f32,
    dpr: f32,
    window: &TileRange,
    cached: impl Iterator<Item = (Tile, f32)>,
) -> (Vec<Tile>, Vec<Tile>) {
    use crate::tiles::grid::{tile_baked_world_rect, world_to_tiles, CANONICAL_INDEX_FACTOR};
    let mut scheduled = std::collections::HashSet::new();
    for &ctile in canonical {
        let world = tile_baked_world_rect(ctile, CANONICAL_INDEX_FACTOR);
        scheduled.extend(
            world_to_tiles(&world, bake_scale, dpr)
                .intersection(window)
                .tiles(),
        );
    }
    let dirty: std::collections::HashSet<Tile> = canonical.iter().copied().collect();
    let stale_cached = cached
        .filter(|&(tile, factor)| !window.contains(tile) && factor > 0.0)
        .filter(|&(tile, factor)| {
            let covered = world_to_tiles(
                &tile_baked_world_rect(tile, factor),
                CANONICAL_INDEX_FACTOR,
                1.0,
            );
            let span = (covered.max_col - covered.min_col + 1) as i64
                * (covered.max_row - covered.min_row + 1) as i64;
            if span <= dirty.len() as i64 {
                covered.tiles().any(|c| dirty.contains(&c))
            } else {
                dirty.iter().any(|&c| covered.contains(c))
            }
        })
        .map(|(tile, _)| tile)
        .collect();
    (scheduled.into_iter().collect(), stale_cached)
}

#[cfg(feature = "blood")]
pub(super) fn screen_world_rect(vp: &Viewport) -> crate::tiles::grid::Bounds {
    crate::blood::checked(|| unsafe { crystal_tiles_screen_world(&vp.into()) })
}

#[cfg(not(feature = "blood"))]
pub(super) fn screen_world_rect(vp: &Viewport) -> crate::tiles::grid::Bounds {
    let factor = vp.factor();
    if factor <= 0.0 {
        return crate::tiles::grid::Bounds {
            x: 0.0,
            y: 0.0,
            w: 0.0,
            h: 0.0,
        };
    }
    crate::tiles::grid::Bounds {
        x: -vp.tx,
        y: -vp.ty,
        w: vp.surface_w / factor,
        h: vp.surface_h / factor,
    }
}

/// The tile a world point falls in at `bake_factor`: the key a texture baked at
/// that factor would be stored under.
#[cfg(feature = "blood")]
pub(super) fn tile_at_world(x: f32, y: f32, bake_factor: f32) -> Tile {
    crate::blood::checked(|| unsafe { crystal_tiles_at_world(x, y, bake_factor) }).into()
}

#[cfg(not(feature = "blood"))]
pub(super) fn tile_at_world(x: f32, y: f32, bake_factor: f32) -> Tile {
    (
        (x * bake_factor / TILE_SIZE).floor() as i32,
        (y * bake_factor / TILE_SIZE).floor() as i32,
    )
}

#[cfg(test)]
mod culling_tests {
    //! Pure (non-GPU) coverage tests for the viewport→tile-range math that drives
    //! the schedule. These guard the high-zoom CULLING contract directly: the
    //! visible-tile range must COVER the whole screen, and the tile a node lands in
    //! (via the grid indexer's `world_to_tiles`) must fall INSIDE that range, so a
    //! node on screen is always scheduled and painted. The bug these lock down was a
    //! coordinate-space mismatch (schedule at the live factor, grid at the bake
    //! factor); here we prove that AT ANY ONE factor the two agree by construction.

    use super::{
        bake_space_viewport, clamped_bake_scale, retile_due_in_motion, retile_needed,
        viewport_center_tile, visible_interest_rects, zoom_interest_rect, Viewport,
    };

    /// A dirty scene at 8000% schedules only the window it is seen through.
    /// Mapping every dirty canonical tile into bake space first named 6400 bake
    /// tiles per canonical tile: a 100k-node bulk delta asked the wasm heap for
    /// 1.2 GB and aborted.
    #[test]
    fn canonical_dirty_maps_only_into_the_baked_window() {
        let window = crate::tiles::grid::TileRange {
            min_col: 10,
            min_row: 10,
            max_col: 13,
            max_row: 12,
        };
        let canonical: Vec<crate::tiles::grid::Tile> =
            (0..40).flat_map(|c| (0..40).map(move |r| (c, r))).collect();
        let (scheduled, stale) = super::bake_tiles_for_canonical_dirty(
            &canonical,
            80.0,
            1.0,
            &window,
            std::iter::empty(),
        );
        assert_eq!(
            scheduled.len(),
            12,
            "every window tile, and nothing outside it"
        );
        assert!(scheduled.iter().all(|&t| window.contains(t)));
        assert!(stale.is_empty());
    }

    /// A cached tile outside the window is dropped exactly when the region it
    /// was baked over, at its own factor, was dirtied.
    #[test]
    fn stale_cached_tiles_are_judged_by_their_own_bake_factor() {
        let window = crate::tiles::grid::TileRange {
            min_col: 0,
            min_row: 0,
            max_col: 1,
            max_row: 1,
        };
        // Canonical tile (5, 5) is world [2560, 3072)².
        let canonical = [(5, 5)];
        let cached = [
            ((5, 5), 1.0),   // the same world region at factor 1: stale
            ((10, 10), 2.0), // world [2560, 2816)² at factor 2: stale
            ((5, 5), 2.0),   // world [1280, 1536)² at factor 2: untouched
            ((1, 1), 1.0),   // inside the window: re-baked in place, not dropped
        ];
        let (_scheduled, mut stale) = super::bake_tiles_for_canonical_dirty(
            &canonical,
            1.0,
            1.0,
            &window,
            cached.into_iter(),
        );
        stale.sort();
        assert_eq!(stale, vec![(5, 5), (10, 10)]);
    }
    use crate::tiles::grid::{
        tile_baked_world_rect, world_to_tiles, Bounds, TileGrid, TileRange, CANONICAL_INDEX_FACTOR,
        TILE_SIZE,
    };

    /// The eager re-tile trigger: a small in-range zoom MUST re-tile (the old 2×
    /// band gate left a sub-2× zoom permanently stretched), a pure pan must NOT, and
    /// a clamped zoom-out already at the floor must NOT (re-tiling can't go finer).
    #[test]
    fn retile_needed_fires_on_any_zoom_and_on_no_pan() {
        let dpr = 1.0;
        // 10% zoom past the baked scale → re-tile (band gate would have skipped it).
        assert!(retile_needed(1.1, dpr, 1.0));
        // No zoom (pure pan) → no re-tile.
        assert!(!retile_needed(1.0, dpr, 1.0));
        // However small, it is a stretched picture → re-tile.
        assert!(retile_needed(1.005, dpr, 1.0));
        assert!(retile_needed(1.00001, dpr, 1.0));
        // Clamped far zoom-out, already baked AT the floor → no finer tile possible.
        let floor = clamped_bake_scale(0.001, dpr);
        assert!(!retile_needed(0.001, dpr, floor));
        assert!(!retile_due_in_motion(0.001, dpr, floor));
        // A zoom under way leaves small steps to the stretch.
        assert!(!retile_due_in_motion(1.005, dpr, 1.0));
        assert!(retile_due_in_motion(1.02, dpr, 1.0) && retile_due_in_motion(0.98, dpr, 1.0));
    }

    fn vp(scale: f32, tx: f32, ty: f32) -> Viewport {
        Viewport {
            tx,
            ty,
            scale,
            dpr: 1.0,
            surface_w: 1024.0,
            surface_h: 1024.0,
        }
    }

    #[test]
    fn a_zoom_needs_only_what_it_brings_into_view() {
        let view = vp(2.0, -700.0, -900.0);
        let (visible, interest) = visible_interest_rects(&view);
        let still = (0.0, 0.0);
        for zoom_in in [1.0, 1.4, f32::INFINITY] {
            assert_eq!(zoom_interest_rect(&view, zoom_in, still), visible);
        }
        // Half the scale shows half a view more on every side.
        let grown = zoom_interest_rect(&view, 0.5, still);
        assert_eq!(
            grown,
            TileRange {
                min_col: visible.min_col - 1,
                max_col: visible.max_col + 1,
                min_row: visible.min_row - 1,
                max_row: visible.max_row + 1,
            }
        );
        assert_eq!(zoom_interest_rect(&view, 0.0, still), interest);
        // A view that travels needs what lies that way, and only that.
        let tile = TILE_SIZE / view.factor();
        assert_eq!(
            zoom_interest_rect(&view, 1.0, (tile, -9.0 * tile)),
            TileRange {
                max_col: visible.max_col + 1,
                min_row: interest.min_row,
                ..visible
            }
        );
    }

    /// The visible range must cover every device pixel of the screen: each of the
    /// four screen corners maps back to a tile that the visible range contains. A
    /// dropped corner tile = a strip of the screen culled (content vanishing).
    #[test]
    fn visible_range_covers_the_whole_screen_at_high_zoom() {
        for &scale in &[1.0f32, 2.0, 4.0, 8.0] {
            for &(tx, ty) in &[(0.0f32, 0.0f32), (-200.0, -50.0), (-1970.0, -70.0)] {
                let v = vp(scale, tx, ty);
                let (visible, _interest) = visible_interest_rects(&v);
                let factor = v.factor();
                let pan_dx = v.tx * factor;
                let pan_dy = v.ty * factor;
                // The screen's four device corners (top-left inclusive, bottom-right
                // just inside) mapped back to tile space (undo the pan).
                let corners = [
                    (0.0f32, 0.0f32),
                    (v.surface_w - 1.0, 0.0),
                    (0.0, v.surface_h - 1.0),
                    (v.surface_w - 1.0, v.surface_h - 1.0),
                ];
                for (sx, sy) in corners {
                    let col = ((sx - pan_dx) / TILE_SIZE).floor() as i32;
                    let row = ((sy - pan_dy) / TILE_SIZE).floor() as i32;
                    assert!(
                        visible.contains((col, row)),
                        "screen corner ({sx},{sy}) maps to tile ({col},{row}) but the \
                         visible range {visible:?} doesn't cover it (scale {scale}, \
                         pan ({tx},{ty})). That strip of the screen would be culled"
                    );
                }
            }
        }
    }

    /// Stage 2: the bake scale = the LIVE scale (clamp effectively disabled), so a
    /// zoom-out bakes ~a screen's worth of tiles at the live factor and the visible
    /// tile range must cover the WHOLE live screen. Regression guard for the "tiles
    /// render in only a top-left part of the screen at max zoom-out" bug: each
    /// live-screen corner, mapped screen→world→tile at the live factor, must fall
    /// inside the visible range. (Pre-Stage-2 this exercised the clamp; now bake ==
    /// live, so `bake_space_viewport` is the identity and the check is direct.)
    #[test]
    fn visible_range_covers_the_screen_at_a_zoom_out() {
        for &scale in &[0.008f32, 0.015, 0.025] {
            let bake_scale = clamped_bake_scale(scale, 1.0);
            assert_eq!(
                bake_scale, scale,
                "clamp is disabled: bake at the live scale"
            );
            for &(tx, ty) in &[(0.0f32, 0.0f32), (-3000.0, -1500.0), (1500.0, 900.0)] {
                let live = vp(scale, tx, ty);
                let bake_vp = bake_space_viewport(&live, bake_scale);
                let (visible, _) = visible_interest_rects(&bake_vp);
                let live_factor = live.factor();
                let bake_factor = bake_scale * live.dpr;
                let corners = [
                    (0.0f32, 0.0f32),
                    (live.surface_w - 1.0, 0.0),
                    (0.0, live.surface_h - 1.0),
                    (live.surface_w - 1.0, live.surface_h - 1.0),
                ];
                for (sx, sy) in corners {
                    let world_x = sx / live_factor - tx;
                    let world_y = sy / live_factor - ty;
                    let col = (world_x * bake_factor / TILE_SIZE).floor() as i32;
                    let row = (world_y * bake_factor / TILE_SIZE).floor() as i32;
                    assert!(
                        visible.contains((col, row)),
                        "live screen corner ({sx},{sy}) → bake tile ({col},{row}) not covered \
                         by {visible:?} (scale {scale}, bake {bake_scale}, pan ({tx},{ty})): \
                         that strip of the screen renders blank"
                    );
                }
            }
        }
    }

    /// A node at the viewport center must land in a tile INSIDE the visible range,
    /// when both the indexer and the schedule use the SAME factor. This is the
    /// space-agreement invariant the bake-viewport fix restores: index + schedule +
    /// paint share one factor, so an on-screen node is never scheduled into an empty
    /// bucket. (Indexing at one factor and scheduling at another, the bug, breaks
    /// exactly this.)
    #[test]
    fn centered_node_is_inside_the_visible_range_at_any_factor() {
        for &scale in &[0.5f32, 1.0, 2.0, 4.0, 8.0] {
            let v = vp(scale, -123.0, -45.0);
            let factor = v.factor();
            // World point currently under the screen center.
            let center_world_x = (v.surface_w * 0.5) / factor - v.tx;
            let center_world_y = (v.surface_h * 0.5) / factor - v.ty;
            // A small node at that world point, indexed at the SAME factor.
            let node = Bounds {
                x: center_world_x - 5.0,
                y: center_world_y - 5.0,
                w: 10.0,
                h: 10.0,
            };
            let node_range = world_to_tiles(&node, v.scale, v.dpr);
            let (visible, _) = visible_interest_rects(&v);
            // The center tile reported for eviction/spiral must also be the node's
            // tile (both derived from the same center-world point + factor).
            let center_tile = viewport_center_tile(&v);
            assert!(
                visible.contains(center_tile),
                "the viewport center tile {center_tile:?} must be inside the visible \
                 range {visible:?} (scale {scale})"
            );
            for tile in node_range.tiles() {
                assert!(
                    visible.contains(tile),
                    "a centered node's tile {tile:?} must be inside the visible range \
                     {visible:?} at scale {scale}: same factor for index + schedule"
                );
            }
        }
    }

    /// SCALE-INVARIANT CANDIDATE QUERY (text-cull regression). The text-layout
    /// pre-pass culls to the ids the grid placed in the interest range. The grid is
    /// indexed at `CANONICAL_INDEX_FACTOR` (scale-invariant), so the cull MUST query
    /// by the interest range's WORLD footprint (`ids_in_world`): NOT by a bake-device
    /// tile key (`ids_in`). A device tile key only coincides with the canonical index
    /// at scale 1; at any zoom the per-device-tile lookup misses entirely, which is
    /// the exact bug the profiler caught (`text_nodes_scanned = 0` → text blanks out
    /// on zoom-in). This proves the world query finds an on-screen node at 4× while
    /// the device-tile key does not.
    #[test]
    fn interest_world_query_finds_a_node_at_high_zoom_where_a_device_tile_key_misses() {
        // A node FAR from the origin, indexed canonically (factor 1.0) exactly as the
        // reindex does (`tiles.rs`: `world_to_tiles` at `CANONICAL_INDEX_FACTOR`).
        let mut grid = TileGrid::new();
        let node = Bounds {
            x: 2000.0,
            y: 100.0,
            w: 40.0,
            h: 40.0,
        };
        grid.insert(7, world_to_tiles(&node, CANONICAL_INDEX_FACTOR, 1.0));

        // Zoom to 4× and pan so the node's world centre (2020,120) lands near device
        // (200,200); the same framing as the Metal `in_view_node_paints_at_high_
        // unsettled_zoom` test: tx = 200/4 − 2020, ty = 200/4 − 120.
        let v = vp(4.0, 200.0 / 4.0 - 2020.0, 200.0 / 4.0 - 120.0);
        let (_visible, interest) = visible_interest_rects(&v);
        let factor = v.factor();

        // NEW (fixed) cull path: query the interest range's WORLD footprint. The
        // world rect spans the min→max interest tile, projected back to world by the
        // bake factor: the node must be found.
        let tl = tile_baked_world_rect((interest.min_col, interest.min_row), factor);
        let br = tile_baked_world_rect((interest.max_col, interest.max_row), factor);
        let world = Bounds {
            x: tl.x,
            y: tl.y,
            w: (br.x + br.w) - tl.x,
            h: (br.y + br.h) - tl.y,
        };
        assert!(
            grid.ids_in_world(&world).contains(&7),
            "the interest WORLD query must find the on-screen node at 4× (interest \
             world {world:?}); a miss is the `text_nodes_scanned = 0` blank-on-zoom bug"
        );

        // OLD (buggy) cull path: per bake-device interest tile → `ids_in`. The grid is
        // canonical, so at 4× NO device tile key matches → the node is never found.
        // Asserting the miss documents the regression the world query closes.
        let found_via_device_tile = interest
            .tiles()
            .any(|t| grid.ids_in(t).is_some_and(|ids| ids.contains(&7)));
        assert!(
            !found_via_device_tile,
            "per-device-tile `ids_in` unexpectedly matched at 4×: the canonical index \
             and the bake-device tile key are NOT expected to coincide off scale 1; if \
             they now do, this regression guard has gone stale"
        );
    }

    /// The blank-visible metric counts VISIBLE tiles whose region no drawn
    /// source covers: computable from just the range + a world coverage
    /// predicate (so the frame loop can run it EVERY frame, including carried
    /// `Partial` settle frames).
    #[test]
    fn blank_visible_finds_uncovered_visible_tiles() {
        // A 3×2 visible range = 6 tiles at factor 1 (512 world units each).
        let visible = crate::tiles::grid::TileRange {
            min_col: 0,
            min_row: 0,
            max_col: 2,
            max_row: 1,
        };
        // Cover 4 of the 6 at the same factor → 2 blank.
        let cached: std::collections::HashSet<(i32, i32)> =
            [(0, 0), (1, 0), (2, 0), (0, 1)].into_iter().collect();
        let at = |x: f32, y: f32| super::tile_at_world(x, y, 1.0);
        let screen = crate::tiles::grid::Bounds {
            x: 0.0,
            y: 0.0,
            w: 1536.0,
            h: 1024.0,
        };
        assert_eq!(
            super::blank_visible(&visible, 1.0, &screen, |x, y| cached.contains(&at(x, y))).len(),
            2
        );
        assert_eq!(
            super::blank_visible(&visible, 1.0, &screen, |_, _| true).len(),
            0
        );
        assert_eq!(
            super::blank_visible(&visible, 1.0, &screen, |_, _| false).len(),
            6
        );
        // A tile the screen shows none of is never blank.
        let half = crate::tiles::grid::Bounds {
            x: 0.0,
            y: 0.0,
            w: 1536.0,
            h: 400.0,
        };
        assert_eq!(
            super::blank_visible(&visible, 1.0, &half, |_, _| false).len(),
            3
        );
        // One it shows a narrow strip of is.
        let strip = crate::tiles::grid::Bounds { h: 520.0, ..half };
        assert_eq!(
            super::blank_visible(&visible, 1.0, &strip, |_, y| y < 512.0).len(),
            3
        );
    }

    /// A tile of a newly bumped bake scale is NOT blank while a texture of the
    /// previous scale still covers its region, and IS blank once part of its
    /// region is covered by nothing.
    #[test]
    fn a_previous_scale_texture_covers_the_new_scale_tile() {
        // New factor 2 → tiles are 256 world units; the old factor-1 tile (0,0)
        // covers world [0, 512)², i.e. new tiles (0..=1, 0..=1).
        let visible = crate::tiles::grid::TileRange {
            min_col: 0,
            min_row: 0,
            max_col: 2,
            max_row: 1,
        };
        let old_cover = |x: f32, y: f32| super::tile_at_world(x, y, 1.0) == (0, 0);
        let screen = crate::tiles::grid::Bounds {
            x: 0.0,
            y: 0.0,
            w: 768.0,
            h: 512.0,
        };
        assert_eq!(
            super::blank_visible(&visible, 2.0, &screen, old_cover).len(),
            2
        );
    }

    // ── P0 #15: `visible_interest_rects` never panics on an extreme viewport ──

    /// A `Viewport` whose fields are individually finite but whose PRODUCTS
    /// (`pan_dx = tx · scale · dpr`, etc.) saturate the tile-space float→i32
    /// casts to the SAME extreme on both `min`/`max` sides: the exact
    /// pre-fix repro (`scale = 1e30` panicked "attempt to subtract with
    /// overflow" at this file's `max_col` line; the `INTEREST_RING_TILES`
    /// expansion then panicked "attempt to add with overflow" one line later).
    /// This function's OWN contract (post-fix) is narrow, NEVER PANIC, not
    /// "always return a small range": bounding the input to something sane is
    /// `RenderState::set_viewport`'s job (`MAX_SANE_SCALE` / `MAX_SANE_SURFACE_
    /// PX`), exercised by `tests/viewport_finite_cap_metal.rs`. Calling this
    /// pure function directly (as this unit test does) bypasses that gate on
    /// purpose, to pin the narrower guarantee this file alone is responsible
    /// for.
    #[test]
    fn visible_interest_rects_does_not_panic_on_an_extreme_finite_viewport() {
        for v in [
            // Absurd scale, nonzero pan (the audit's own "1e30" case).
            Viewport {
                tx: 50.0,
                ty: 30.0,
                scale: 1.0e30,
                dpr: 1.0,
                surface_w: 256.0,
                surface_h: 256.0,
            },
            Viewport {
                tx: 50.0,
                ty: 30.0,
                scale: -1.0e30,
                dpr: 1.0,
                surface_w: 256.0,
                surface_h: 256.0,
            },
            // Absurd pan alone, with an otherwise-sane scale: the case a
            // `scale`-only sanity gate at `set_viewport` can't catch; only
            // this function's own saturating arithmetic protects it.
            Viewport {
                tx: 1.0e30,
                ty: 30.0,
                scale: 1.0,
                dpr: 1.0,
                surface_w: 256.0,
                surface_h: 256.0,
            },
            Viewport {
                tx: 30.0,
                ty: -1.0e30,
                scale: 1.0,
                dpr: 1.0,
                surface_w: 256.0,
                surface_h: 256.0,
            },
            // Absurd surface size alone. UNLIKE the scale/pan cases above, this
            // one does NOT stay small: `max_x = surface_w - pan_dx` inflates
            // ONLY the max side, so `min_col`/`max_col` diverge instead of
            // saturating together (a `TileRange` genuinely spanning ~2 BILLION
            // tiles). No panic either way (that's this test's assertion), but
            // bounding SURFACE SIZE specifically is `set_viewport`'s
            // `MAX_SANE_SURFACE_PX` gate, not this function's job.
            Viewport {
                tx: 0.0,
                ty: 0.0,
                scale: 1.0,
                dpr: 1.0,
                surface_w: 1.0e30,
                surface_h: 256.0,
            },
        ] {
            // The call itself must not panic. That is this test's entire
            // assertion (a `for` loop over a non-panicking call has nothing
            // else to check without also asserting a stronger contract this
            // function doesn't own; see the doc comment above).
            let _ = visible_interest_rects(&v);
        }
    }

    /// The narrower companion to the test above: for the two cases that DO
    /// stay bounded by construction (scale-driven and pan-driven corruption,
    /// where the SAME `pan_dx` shifts `min_x` and `max_x` together so they
    /// saturate to the same i32 extreme), pin that the range is ALSO small,
    /// not just non-panicking. Span is checked via `i64` subtraction (never
    /// overflows for `i32` operands), never by calling `.tiles()`: actually
    /// iterating a still-broken multi-billion-tile range would defeat the
    /// point of a fast unit test.
    #[test]
    fn visible_interest_rects_stays_bounded_when_min_and_max_saturate_together() {
        let span = |r: crate::tiles::grid::TileRange| {
            (
                r.max_col as i64 - r.min_col as i64,
                r.max_row as i64 - r.min_row as i64,
            )
        };
        const MAX_SANE_SPAN: i64 = 1_000_000;
        for v in [
            Viewport {
                tx: 50.0,
                ty: 30.0,
                scale: 1.0e30,
                dpr: 1.0,
                surface_w: 256.0,
                surface_h: 256.0,
            },
            Viewport {
                tx: 1.0e30,
                ty: 30.0,
                scale: 1.0,
                dpr: 1.0,
                surface_w: 256.0,
                surface_h: 256.0,
            },
        ] {
            let (visible, interest) = visible_interest_rects(&v);
            let (vw, vh) = span(visible);
            let (iw, ih) = span(interest);
            assert!(
                vw.abs() < MAX_SANE_SPAN && vh.abs() < MAX_SANE_SPAN,
                "visible span exploded: {visible:?}"
            );
            assert!(
                iw.abs() < MAX_SANE_SPAN && ih.abs() < MAX_SANE_SPAN,
                "interest span exploded: {interest:?}"
            );
        }
    }
}

#[cfg(test)]
mod interaction_tests {
    //! Pure (non-GPU) coverage for the B1/B2/B3 interaction fast-paths:
    //!   * B3: `clamped_bake_scale` bounds a tile's world coverage at extreme
    //!     zoom-out and is INERT at working zoom (so goldens stay byte-identical).
    //!   * B2: `tile_on_screen` classifies a tile against the live viewport with
    //!     the SAME projection `blit_visible` uses (so "drawn this frame" and "kept
    //!     on invalidate" agree).

    use super::{clamped_bake_scale, tile_on_screen, Viewport, MAX_TILE_WORLD_SPAN};
    use crate::tiles::grid::TILE_SIZE;

    fn vp(scale: f32, tx: f32, ty: f32, dpr: f32) -> Viewport {
        Viewport {
            tx,
            ty,
            scale,
            dpr,
            surface_w: 1600.0,
            surface_h: 1000.0,
        }
    }

    // ── B3: giant-tile bound ─────────────────────────────────────────────────

    /// The clamped bake scale must keep a tile's world span at or under
    /// `MAX_TILE_WORLD_SPAN` at ANY zoom-out (including the bench's extreme 0.05).
    /// A tile spans `TILE_SIZE / (scale·dpr)` world units.
    #[test]
    fn clamped_bake_scale_bounds_tile_world_span() {
        for &dpr in &[1.0f32, 2.0] {
            for &scale in &[0.05f32, 0.01, 0.0008, 0.2, 0.35] {
                let baked = clamped_bake_scale(scale, dpr);
                let world_span = TILE_SIZE / (baked * dpr);
                assert!(
                    world_span <= MAX_TILE_WORLD_SPAN + 1e-3,
                    "tile world span {world_span} exceeds the bound \
                     {MAX_TILE_WORLD_SPAN} (scale {scale}, dpr {dpr}, baked {baked})"
                );
                // The clamp never INCREASES detail beyond the live scale (it only
                // raises a too-small scale to the floor).
                assert!(baked >= scale, "clamp must not lower the scale");
            }
        }
    }

    /// INERT at working zoom: `clamped_bake_scale` returns the live scale
    /// unchanged at any scale at/above the floor, so the bake space (and every
    /// golden rendered at scale 1) is untouched. The floor is well below the 0.5–2×
    /// working-zoom band at the production dpr (≥1), so normal zoom never clamps.
    #[test]
    fn clamped_bake_scale_inert_at_working_zoom() {
        for &dpr in &[1.0f32, 2.0] {
            let floor = TILE_SIZE / (MAX_TILE_WORLD_SPAN * dpr);
            // The full working-zoom band (1×–4×) is above the floor at any dpr ≥ 1
            // (floor ≤ 0.03 at dpr 1, ≤ 0.0156 at dpr 2) → passes through unchanged.
            for &scale in &[1.0f32, 2.0, 4.0] {
                assert_eq!(
                    clamped_bake_scale(scale, dpr),
                    scale,
                    "clamp must be a no-op at working zoom (scale {scale}, dpr {dpr})"
                );
            }
            // A scale at the floor passes through unchanged; one just below is raised.
            assert_eq!(clamped_bake_scale(floor, dpr), floor);
            assert_eq!(
                clamped_bake_scale(floor * 0.5, dpr),
                floor,
                "a scale below the floor is raised to it (dpr {dpr})"
            );
        }
    }

    // ── B2: visible-tile classification ──────────────────────────────────────

    /// `tile_on_screen` must agree with the blit's cull: a tile whose projected
    /// device rect overlaps the surface is on-screen; one fully past the surface is
    /// off-screen. The tile (0,0) baked at the live factor sits at the top-left.
    #[test]
    fn tile_on_screen_matches_blit_cull() {
        let v = vp(1.0, 0.0, 0.0, 1.0);
        let bf = v.factor();
        // (0,0) at the origin is on-screen.
        assert!(tile_on_screen((0, 0), bf, &v), "origin tile is on-screen");
        // A tile far to the right (beyond surface_w / TILE_SIZE columns) is off.
        let far_col = (v.surface_w / TILE_SIZE).ceil() as i32 + 4;
        assert!(
            !tile_on_screen((far_col, 0), bf, &v),
            "a tile past the right edge is off-screen"
        );
        // A negative-column tile fully left of the screen is off.
        assert!(
            !tile_on_screen((-4, 0), bf, &v),
            "a tile fully left of the screen is off-screen"
        );
    }

    /// A pan brings an off-screen tile on-screen: `tile_on_screen` tracks the
    /// LIVE pan (the no-flicker guard must follow the camera so a tile scrolled
    /// into view is treated as visible and kept on invalidate).
    #[test]
    fn tile_on_screen_follows_pan() {
        let bf = 1.0;
        // Tile at column 4 (device x ∈ [2048, 2560]) is fully past the 1600-wide
        // surface at pan 0 → off-screen.
        let no_pan = vp(1.0, 0.0, 0.0, 1.0);
        assert!(!tile_on_screen((4, 0), bf, &no_pan));
        // Pan left by 700 world units (factor 1) shifts content +(-700) device px:
        // pan_dx = tx·factor = -700, so tile 4 now spans device x ∈ [1348, 1860],
        // overlapping the 1600-wide surface → on-screen.
        let panned = vp(1.0, -700.0, 0.0, 1.0);
        assert!(
            tile_on_screen((4, 0), bf, &panned),
            "a pan that scrolls a tile into view marks it on-screen"
        );
    }

    /// A non-positive factor is treated as off-screen (degenerate guard).
    #[test]
    fn tile_on_screen_guards_bad_factor() {
        let v = vp(1.0, 0.0, 0.0, 1.0);
        assert!(!tile_on_screen((0, 0), 0.0, &v));
        assert!(!tile_on_screen((0, 0), -1.0, &v));
    }
}

#[cfg(test)]
#[test]
fn negative_half_pixels_agree_with_the_host_on_settle() {
    for dpr in [1., 2.] {
        let v = Viewport {
            tx: -390.5 / dpr,
            ty: 77.5 / dpr,
            scale: 1.,
            dpr,
            ..Default::default()
        };
        let snapped = on_device_pixels(v, 1.);
        assert_eq!(device_pan(dpr, &snapped), (-390., 78.));
        assert_eq!(device_pan(dpr, &v), (-390.5, 77.5));
    }
}
