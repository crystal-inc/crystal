// Bidirectional tile↔shape grid with invalidation.
//
// COORDINATE-SPACE RULE (load-bearing):
//   tile = floor(world_bounds × scale × dpr / TILE_SIZE)
//
// There is NO viewport translation (pan) in this formula. Pan changes only
// WHICH tiles are of interest (what to draw), NEVER a shape's tile assignment.
// `world_to_tiles` takes only `(bounds, scale, dpr)`: pan is intentionally
// absent from the signature, so pan-invariance holds by construction. A change
// of the quantized scale STEP is a new coordinate space (full invalidation),
// but that is the caller's concern; `world_to_tiles` just uses the scale given.
//
// EDGE CONVENTION (exclusive far edge):
//   A shape covers the half-open device interval [min, max) on each axis. A far
//   edge landing EXACTLY on a tile boundary belongs to the LOWER tile, so a
//   512-wide box at the origin (device span [0, 512)) covers tile 0 ONLY, not
//   tiles 0 and 1. The near edge is inclusive: a box starting exactly on a
//   boundary belongs to the tile it opens. A degenerate (zero-size) box still
//   covers the single tile containing its origin.

#[cfg(feature = "blood")]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
#[repr(C)]
pub(crate) struct BloodTile {
    pub col: i32,
    pub row: i32,
}

#[cfg(feature = "blood")]
impl From<Tile> for BloodTile {
    fn from((col, row): Tile) -> Self {
        Self { col, row }
    }
}

#[cfg(feature = "blood")]
impl From<BloodTile> for Tile {
    fn from(tile: BloodTile) -> Self {
        (tile.col, tile.row)
    }
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_tiles_world_range(bounds: &Bounds, scale: f32, dpr: f32) -> TileRange;
    fn crystal_tiles_world_bounds(col: i32, row: i32, bake_factor: f32) -> Bounds;
    fn crystal_tiles_bounds_overlap(a: &Bounds, b: &Bounds) -> bool;
    fn crystal_tiles_range_intersection(a: &TileRange, b: &TileRange) -> TileRange;
    fn crystal_tiles_range_contains(range: &TileRange, col: i32, row: i32) -> bool;
}

use std::collections::{BTreeMap, HashMap, HashSet};

/// Tile edge length in device pixels. A shape's device-space AABB is divided by
/// this to find the covered tiles.
pub const TILE_SIZE: f32 = 512.0;

/// The FIXED device factor the tile→shape index is keyed at (scale 1 × dpr 1):
/// SCALE-INVARIANT. The schedule/bake run at the live bake factor; the index never
/// re-keys on zoom, so a zoom no longer triggers an O(scene) reindex (only deltas
/// mutate it). Queried by world footprint via `ids_in_world`.
pub const CANONICAL_INDEX_FACTOR: f32 = 1.0;

/// A tile coordinate: `(col, row)`. Tiles may be negative on an infinite canvas
/// (a shape at negative world coordinates maps to negative tile indices).
pub type Tile = (i32, i32);

/// A world-space axis-aligned bounding box. Kept standalone (rather than reusing
/// the shape record) so the grid stays a pure spatial primitive.
#[cfg_attr(feature = "blood", repr(C))]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bounds {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

/// The inclusive rect of tiles a bounds covers. A shape spanning a tile boundary
/// covers multiple tiles; the range iterates every `(col, row)` it touches.
#[cfg_attr(feature = "blood", repr(C))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TileRange {
    pub min_col: i32,
    pub min_row: i32,
    pub max_col: i32,
    pub max_row: i32,
}

impl TileRange {
    /// An empty range that covers NO tiles. Represented as `max < min`, so the
    /// inclusive `min..=max` iteration in `tiles()` yields nothing. Used as the
    /// fail-safe sentinel for non-finite / garbage bounds (see `world_to_tiles`).
    pub fn empty() -> Self {
        TileRange {
            min_col: 0,
            min_row: 0,
            max_col: -1,
            max_row: -1,
        }
    }

    /// Whether this range covers zero tiles (either axis collapsed to `max < min`).
    pub fn is_empty(&self) -> bool {
        self.max_col < self.min_col || self.max_row < self.min_row
    }

    /// Iterate every `(col, row)` tile in the inclusive range, row-major. An empty
    /// range (`max < min` on either axis) yields nothing.
    pub fn tiles(&self) -> impl Iterator<Item = Tile> + '_ {
        let cols = self.min_col..=self.max_col;
        cols.flat_map(move |col| (self.min_row..=self.max_row).map(move |row| (col, row)))
    }

    /// The tiles both ranges cover; empty when they do not overlap.
    #[cfg(feature = "blood")]
    pub fn intersection(&self, other: &TileRange) -> TileRange {
        crate::blood::checked(|| unsafe { crystal_tiles_range_intersection(self, other) })
    }

    #[cfg(not(feature = "blood"))]
    pub fn intersection(&self, other: &TileRange) -> TileRange {
        let range = TileRange {
            min_col: self.min_col.max(other.min_col),
            min_row: self.min_row.max(other.min_row),
            max_col: self.max_col.min(other.max_col),
            max_row: self.max_row.min(other.max_row),
        };
        if range.is_empty() {
            TileRange::empty()
        } else {
            range
        }
    }

    /// Whether `tile` falls inside this inclusive range.
    #[cfg(feature = "blood")]
    pub fn contains(&self, tile: Tile) -> bool {
        crate::blood::checked(|| unsafe { crystal_tiles_range_contains(self, tile.0, tile.1) })
    }

    #[cfg(not(feature = "blood"))]
    pub fn contains(&self, tile: Tile) -> bool {
        let (col, row) = tile;
        col >= self.min_col && col <= self.max_col && row >= self.min_row && row <= self.max_row
    }
}

/// Lower tile index for a near (inclusive) device coordinate.
#[cfg(not(feature = "blood"))]
fn floor_tile(coord: f32) -> i32 {
    (coord / TILE_SIZE).floor() as i32
}

/// Upper tile index for a far (exclusive) device coordinate. A far edge landing
/// exactly on a boundary belongs to the lower tile, so we take the tile
/// containing `far - epsilon`. We never return below `min` (handled by the
/// caller via `max`), so a degenerate box collapses onto its near tile.
#[cfg(not(feature = "blood"))]
fn ceil_exclusive_tile(near: f32, far: f32) -> i32 {
    if far <= near {
        // Degenerate / zero-size on this axis: just the near tile.
        floor_tile(near)
    } else {
        // `far` is exclusive: the last covered tile contains `far` minus a
        // sliver. `ceil(far / TILE_SIZE) - 1` maps an exact boundary back to the
        // lower tile while a far edge strictly inside a tile keeps that tile.
        (far / TILE_SIZE).ceil() as i32 - 1
    }
}

/// Map a world-space bounds to the inclusive tile range it covers, in DEVICE
/// space (`world × scale × dpr`, NO pan). `scale` and `dpr` both multiply and
/// compose; they are kept distinct in the signature but combined in the formula.
#[cfg(feature = "blood")]
pub fn world_to_tiles(bounds: &Bounds, scale: f32, dpr: f32) -> TileRange {
    crate::blood::checked(|| unsafe { crystal_tiles_world_range(bounds, scale, dpr) })
}

#[cfg(not(feature = "blood"))]
pub fn world_to_tiles(bounds: &Bounds, scale: f32, dpr: f32) -> TileRange {
    // Fail safe on garbage input: a non-finite (±inf / NaN) coordinate would
    // saturate `(coord / TILE_SIZE).floor() as i32` to i32::{MIN,MAX} (or 0 for
    // NaN), producing a range spanning ~i32::MIN..=i32::MAX whose `tiles()` would
    // try to iterate ~4 billion² tiles and wedge the render thread. A non-finite
    // shape occupies no tiles instead (it won't render: correct for garbage).
    if !bounds.x.is_finite()
        || !bounds.y.is_finite()
        || !bounds.w.is_finite()
        || !bounds.h.is_finite()
    {
        return TileRange::empty();
    }

    let factor = scale * dpr;
    let dev_x = bounds.x * factor;
    let dev_y = bounds.y * factor;
    let dev_w = bounds.w * factor;
    let dev_h = bounds.h * factor;

    let near_x = dev_x;
    let far_x = dev_x + dev_w;
    let near_y = dev_y;
    let far_y = dev_y + dev_h;

    let min_col = floor_tile(near_x);
    let min_row = floor_tile(near_y);
    let max_col = ceil_exclusive_tile(near_x, far_x).max(min_col);
    let max_row = ceil_exclusive_tile(near_y, far_y).max(min_row);

    TileRange {
        min_col,
        min_row,
        max_col,
        max_row,
    }
}

/// The WORLD-space rect a tile `(col, row)` baked at device factor `bake_factor`
/// covers: the inverse of the indexer's `world × factor / TILE_SIZE` mapping. A
/// 512-device-px tile at factor `bf` spans `512 / bf` world units, so the tile's
/// world rect is `[col·TILE/bf, (col+1)·TILE/bf)` on each axis. This is the SAME
/// projection the stale-scale blit uses (`wasm_api::blit_visible`): kept here as
/// a pure helper so the C.8 step-3 stale-texture invalidation can reconstruct a
/// baked tile's world footprint without Skia. A non-positive factor (never with a
/// real dpr/scale) yields a degenerate zero rect at the origin.
#[cfg(feature = "blood")]
pub fn tile_baked_world_rect(tile: Tile, bake_factor: f32) -> Bounds {
    crate::blood::checked(|| unsafe { crystal_tiles_world_bounds(tile.0, tile.1, bake_factor) })
}

#[cfg(not(feature = "blood"))]
pub fn tile_baked_world_rect(tile: Tile, bake_factor: f32) -> Bounds {
    if bake_factor <= 0.0 {
        return Bounds {
            x: 0.0,
            y: 0.0,
            w: 0.0,
            h: 0.0,
        };
    }
    let (col, row) = tile;
    let inv = 1.0 / bake_factor;
    Bounds {
        x: col as f32 * TILE_SIZE * inv,
        y: row as f32 * TILE_SIZE * inv,
        w: TILE_SIZE * inv,
        h: TILE_SIZE * inv,
    }
}

/// Closed-interval AABB overlap of two world `Bounds` (touching edges count as
/// overlap; a deliberate one-sided superset, matching the paint cull's
/// `rects_touch`: invalidating one extra edge-adjacent tile is harmless, missing
/// one would leave stale content). Used by C.8 step-3 stale-texture invalidation.
#[cfg(feature = "blood")]
pub fn bounds_overlap(a: &Bounds, b: &Bounds) -> bool {
    crate::blood::checked(|| unsafe { crystal_tiles_bounds_overlap(a, b) })
}

#[cfg(not(feature = "blood"))]
pub fn bounds_overlap(a: &Bounds, b: &Bounds) -> bool {
    a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h
}

static NEXT_GRID_ORIGIN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Membership changes a grid remembers for consumers catching up (4 bytes each).
#[cfg(any(not(feature = "blood"), test))]
const MEMBERSHIP_LOG_LIMIT: usize = 1 << 16;

#[cfg(feature = "blood")]
#[derive(Clone, Copy)]
#[repr(C)]
pub(crate) struct TileGridEdit {
    id: u32,
    kind: u8,
    range: TileRange,
    bounds: Bounds,
}

#[cfg(feature = "blood")]
impl TileGridEdit {
    fn range(id: u32, range: TileRange) -> Self {
        Self {
            id,
            kind: 0,
            range,
            bounds: Bounds {
                x: 0.0,
                y: 0.0,
                w: 0.0,
                h: 0.0,
            },
        }
    }

    pub(crate) fn remove(id: u32) -> Self {
        Self {
            kind: 1,
            ..Self::range(id, TileRange::empty())
        }
    }

    pub(crate) fn projected(id: u32, bounds: Bounds) -> Self {
        Self {
            kind: 2,
            bounds,
            ..Self::range(id, TileRange::empty())
        }
    }
}

#[cfg(feature = "blood")]
#[derive(Clone, Copy)]
#[repr(C)]
struct TileGridChange {
    range: TileRange,
    kind: u8,
    reset_log: bool,
}

#[cfg(feature = "blood")]
impl Default for TileGridChange {
    fn default() -> Self {
        Self {
            range: TileRange::empty(),
            kind: 0,
            reset_log: false,
        }
    }
}

#[cfg(feature = "blood")]
#[repr(C)]
struct TileGridCellEdit {
    tile: BloodTile,
    id: u32,
    insert: bool,
}

#[cfg(feature = "blood")]
#[repr(C)]
struct TileGridSummary {
    revision: u64,
    log_base: u64,
    dirty: usize,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_tile_grid_new(origin: u64) -> u64;
    fn crystal_tile_grid_drop(handle: u64);
    fn crystal_tile_grid_apply(
        handle: u64,
        host: usize,
        edits: *const TileGridEdit,
        edits_len: usize,
        changes: *mut TileGridChange,
        changes_len: usize,
    ) -> TileGridSummary;
    fn crystal_tile_grid_mark_dirty(handle: u64, tile: &BloodTile) -> usize;
    fn crystal_tile_grid_drain(handle: u64, tiles: *mut BloodTile, len: usize);
}

/// Bidirectional tile↔shape grid. Two maps are kept consistent on every op:
///
///   * `tile_to_ids`: which shape ids occupy a tile (paint-phase lookup).
///   * `id_to_tiles`: which tiles a shape occupies (invalidation lookup).
///
/// Dirty tiles accumulate across ops and are drained via `take_dirty`.
pub struct TileGrid {
    membership_revision: u64,
    // The id behind each membership revision since `log_base`, so a consumer
    // that derived something from an older revision can catch up over the
    // ids that moved instead of re-querying the region. Bounded: past
    // `MEMBERSHIP_LOG_LIMIT` entries it restarts and older revisions are
    // answered `None`.
    membership_log: Vec<u32>,
    log_base: u64,
    // Ordered occupied columns/cells let every range query skip empty space.
    tile_to_ids: BTreeMap<i32, BTreeMap<i32, HashSet<u32>>>,
    id_to_tiles: HashMap<u32, TileRange>,
    #[cfg(not(feature = "blood"))]
    dirty: HashSet<Tile>,
    #[cfg(feature = "blood")]
    handle: u64,
    #[cfg(feature = "blood")]
    dirty_count: usize,
}

impl TileGrid {
    pub fn new() -> Self {
        // Each grid counts from its own origin, so a revision read from a
        // replaced grid never names a state of this one.
        let origin = NEXT_GRID_ORIGIN.fetch_add(1, std::sync::atomic::Ordering::Relaxed) << 32;
        Self {
            membership_revision: origin,
            membership_log: Vec::new(),
            log_base: origin,
            // Ordered occupied columns/cells let every range query skip empty space.
            tile_to_ids: BTreeMap::new(),
            id_to_tiles: HashMap::new(),
            #[cfg(not(feature = "blood"))]
            dirty: HashSet::new(),
            #[cfg(feature = "blood")]
            handle: crate::blood::checked(|| unsafe { crystal_tile_grid_new(origin) }),
            #[cfg(feature = "blood")]
            dirty_count: 0,
        }
    }

    /// Read-only readiness witness; scheduling remains the only dirty drain.
    pub(crate) fn has_dirty(&self) -> bool {
        #[cfg(not(feature = "blood"))]
        {
            !self.dirty.is_empty()
        }
        #[cfg(feature = "blood")]
        {
            self.dirty_count != 0
        }
    }

    pub(crate) fn membership_revision(&self) -> u64 {
        self.membership_revision
    }

    /// The ids whose membership changed after `revision`, one per revision
    /// (an id may repeat), or `None` once the log no longer reaches back there.
    pub(crate) fn membership_changes_since(&self, revision: u64) -> Option<&[u32]> {
        let offset = usize::try_from(revision.checked_sub(self.log_base)?).ok()?;
        self.membership_log.get(offset..)
    }

    #[cfg(not(feature = "blood"))]
    fn note_membership(&mut self, id: u32) {
        if self.membership_log.len() >= MEMBERSHIP_LOG_LIMIT {
            self.membership_log.clear();
            self.log_base = self.membership_revision;
        }
        self.membership_revision = self.membership_revision.wrapping_add(1);
        self.membership_log.push(id);
    }

    /// Record a shape's tiles in both maps and mark them dirty. If the id already
    /// exists, this behaves like `update` (old∪new dirtied).
    #[cfg(feature = "blood")]
    pub fn insert(&mut self, id: u32, range: TileRange) {
        self.apply_edits(&[TileGridEdit::range(id, range)]);
    }

    #[cfg(not(feature = "blood"))]
    pub fn insert(&mut self, id: u32, range: TileRange) {
        if self.id_to_tiles.contains_key(&id) {
            self.update(id, range);
            return;
        }
        self.note_membership(id);
        self.add_to_tiles(id, range);
        self.id_to_tiles.insert(id, range);
        self.mark_dirty(range);
    }

    /// Replace a shape's tiles. The UNION of the OLD tiles and the NEW tiles is
    /// dirtied: both the vacated and the newly-covered tiles need
    /// re-rasterization. No-op-equivalent if the range is unchanged (the union
    /// is still dirtied, which is correct: the shape itself changed).
    #[cfg(feature = "blood")]
    pub fn update(&mut self, id: u32, range: TileRange) {
        self.apply_edits(&[TileGridEdit::range(id, range)]);
    }

    #[cfg(not(feature = "blood"))]
    pub fn update(&mut self, id: u32, range: TileRange) {
        if let Some(&old) = self.id_to_tiles.get(&id) {
            // Common hot case: a shape whose appearance changed (recolor / opacity
            // / fill) but whose AABB is unchanged. The tiles still need
            // re-rasterization, but the map membership is identical: skip the
            // remove-all + add-all churn (re-hashing every tile of a large
            // multi-tile shape every frame) and just re-dirty the range.
            if old == range {
                self.mark_dirty(range);
                return;
            }
            self.remove_from_tiles(id, old);
            self.mark_dirty(old);
        }
        self.note_membership(id);
        self.add_to_tiles(id, range);
        self.id_to_tiles.insert(id, range);
        self.mark_dirty(range);
    }

    /// Drop a shape; its OLD tiles become dirty. No-op if the id is unknown.
    #[cfg(feature = "blood")]
    pub fn remove(&mut self, id: u32) {
        self.apply_edits(&[TileGridEdit::remove(id)]);
    }

    #[cfg(not(feature = "blood"))]
    pub fn remove(&mut self, id: u32) {
        if let Some(old) = self.id_to_tiles.remove(&id) {
            self.note_membership(id);
            self.remove_from_tiles(id, old);
            self.mark_dirty(old);
        }
    }

    /// Drain the accumulated dirty tiles since the last drain. Order is
    /// unspecified (HashSet): callers that need determinism sort the result.
    #[cfg(feature = "blood")]
    pub fn take_dirty(&mut self) -> Vec<Tile> {
        if self.dirty_count == 0 {
            return Vec::new();
        }
        let mut tiles = vec![BloodTile::default(); self.dirty_count];
        crate::blood::checked(|| unsafe {
            crystal_tile_grid_drain(self.handle, tiles.as_mut_ptr(), tiles.len())
        });
        self.dirty_count = 0;
        tiles.into_iter().map(Tile::from).collect()
    }

    #[cfg(not(feature = "blood"))]
    pub fn take_dirty(&mut self) -> Vec<Tile> {
        self.dirty.drain().collect()
    }

    /// Mark ONE individual tile dirty (B2). Used by the no-flicker invalidation
    /// paths (`update_lod_flags`, `invalidate_stale_textures`) to force a still-on-
    /// screen cached tile to re-bake IN PLACE: its texture is kept (drawn stale)
    /// until the re-bake overwrites it, never dropped to a blank. Distinct from the
    /// range-based `mark_dirty` (which dirties a whole shape's tile span).
    #[cfg(feature = "blood")]
    pub fn mark_tile_dirty(&mut self, tile: Tile) {
        self.dirty_count = crate::blood::checked(|| unsafe {
            crystal_tile_grid_mark_dirty(self.handle, &tile.into())
        });
    }

    #[cfg(not(feature = "blood"))]
    pub fn mark_tile_dirty(&mut self, tile: Tile) {
        self.dirty.insert(tile);
    }

    #[cfg(feature = "blood")]
    pub(crate) fn apply_edits(&mut self, edits: &[TileGridEdit]) {
        if edits.is_empty() {
            return;
        }
        // Keep single edits on the stack, with the same ABI as a forest batch.
        let mut single = [TileGridChange::default()];
        let mut batch;
        let changes = if edits.len() == 1 {
            &mut single[..]
        } else {
            batch = vec![TileGridChange::default(); edits.len()];
            batch.as_mut_slice()
        };
        let mut host = crate::blood::CallbackHost::new(&mut self.tile_to_ids);
        let summary = crate::blood::checked(|| unsafe {
            crystal_tile_grid_apply(
                self.handle,
                std::ptr::from_mut(&mut host) as usize,
                edits.as_ptr(),
                edits.len(),
                changes.as_mut_ptr(),
                changes.len(),
            )
        });
        host.finish();

        for (edit, change) in edits.iter().zip(changes) {
            match change.kind {
                0 => continue,
                1 => {
                    self.id_to_tiles.insert(edit.id, change.range);
                }
                2 => {
                    self.id_to_tiles.remove(&edit.id);
                }
                _ => unreachable!("invalid tile membership transition"),
            }
            if change.reset_log {
                self.membership_log.clear();
            }
            self.membership_log.push(edit.id);
        }
        self.membership_revision = summary.revision;
        self.log_base = summary.log_base;
        self.dirty_count = summary.dirty;
    }

    /// Shape ids occupying `tile`. Empty set if none.
    pub fn ids_in(&self, tile: Tile) -> Option<&HashSet<u32>> {
        self.tile_to_ids
            .get(&tile.0)
            .and_then(|column| column.get(&tile.1))
    }

    pub(crate) fn index_range(bounds: &Bounds) -> TileRange {
        world_to_tiles(bounds, CANONICAL_INDEX_FACTOR, 1.0)
    }

    /// Candidate ids for a WORLD-space rect against the CANONICALLY-indexed grid:
    /// the union of the id sets of every canonical cell the rect overlaps. The grid
    /// is indexed at the fixed `CANONICAL_INDEX_FACTOR` (scale-invariant), but the
    /// schedule paints BAKE-scale tiles, so it queries by a bake tile's WORLD
    /// footprint (`tile_baked_world_rect`) instead of a same-space tile key. This
    /// decouples the index scale from the bake scale: a zoom no longer re-keys the
    /// index, so it no longer triggers an O(scene) reindex (only deltas mutate it).
    pub fn ids_in_world(&self, bounds: &Bounds) -> HashSet<u32> {
        let mut out = HashSet::new();
        self.visit_occupied_cells(bounds, |ids| out.extend(ids.iter().copied()));
        out
    }

    /// Visit only occupied canonical cells, leaving deduplication and storage
    /// to the caller (owned sets or a reusable dense-slot query).
    pub(crate) fn visit_occupied_cells(
        &self,
        bounds: &Bounds,
        mut visit: impl FnMut(&HashSet<u32>),
    ) {
        #[cfg(debug_assertions)]
        let _function_scope = crate::diagnostics::functions::Scope::enter(
            crate::diagnostics::functions::Function::GridQuery,
        );
        let range = Self::index_range(bounds);
        if range.is_empty() {
            return;
        }
        for (_, column) in self.tile_to_ids.range(range.min_col..=range.max_col) {
            for (_, ids) in column.range(range.min_row..=range.max_row) {
                visit(ids);
            }
        }
    }

    /// Tiles a shape currently occupies, if tracked.
    pub fn tiles_of(&self, id: u32) -> Option<TileRange> {
        self.id_to_tiles.get(&id).copied()
    }

    #[cfg(not(feature = "blood"))]
    fn add_to_tiles(&mut self, id: u32, range: TileRange) {
        for tile in range.tiles() {
            self.tile_to_ids
                .entry(tile.0)
                .or_default()
                .entry(tile.1)
                .or_default()
                .insert(id);
        }
    }

    #[cfg(not(feature = "blood"))]
    fn remove_from_tiles(&mut self, id: u32, range: TileRange) {
        for tile in range.tiles() {
            if let Some(column) = self.tile_to_ids.get_mut(&tile.0) {
                if let Some(ids) = column.get_mut(&tile.1) {
                    ids.remove(&id);
                    if ids.is_empty() {
                        column.remove(&tile.1);
                    }
                }
                if column.is_empty() {
                    self.tile_to_ids.remove(&tile.0);
                }
            }
        }
    }

    #[cfg(not(feature = "blood"))]
    fn mark_dirty(&mut self, range: TileRange) {
        for tile in range.tiles() {
            self.dirty.insert(tile);
        }
    }
}

#[cfg(feature = "blood")]
impl Drop for TileGrid {
    fn drop(&mut self) {
        crate::blood::checked(|| unsafe { crystal_tile_grid_drop(self.handle) });
    }
}

#[cfg(feature = "blood")]
type TileCellView = BTreeMap<i32, BTreeMap<i32, HashSet<u32>>>;

#[cfg(feature = "blood")]
#[no_mangle]
extern "C" fn crystal_tile_grid_apply_cells(
    host: usize,
    edits: *const TileGridCellEdit,
    len: usize,
) -> bool {
    // SAFETY: apply_edits lends this host for the call and Blood owns the
    // immutable cell stream until this callback returns.
    let host = unsafe { &mut *(host as *mut crate::blood::CallbackHost<&mut TileCellView>) };
    let edits = unsafe { std::slice::from_raw_parts(edits, len) };
    host.invoke(|cells| {
        for edit in edits {
            let BloodTile { col, row } = edit.tile;
            if edit.insert {
                cells
                    .entry(col)
                    .or_default()
                    .entry(row)
                    .or_default()
                    .insert(edit.id);
            } else if let Some(column) = cells.get_mut(&col) {
                if let Some(ids) = column.get_mut(&row) {
                    ids.remove(&edit.id);
                    if ids.is_empty() {
                        column.remove(&row);
                    }
                }
                if column.is_empty() {
                    cells.remove(&col);
                }
            }
        }
        true
    })
}

impl Default for TileGrid {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_membership_log_answers_only_revisions_of_its_own_grid() {
        let range = TileRange {
            min_col: 0,
            min_row: 0,
            max_col: 1,
            max_row: 1,
        };
        let mut grid = TileGrid::new();
        let start = grid.membership_revision();
        grid.insert(1, range);
        grid.update(1, range); // unchanged membership: not a revision
        grid.update(
            1,
            TileRange {
                max_col: 2,
                ..range
            },
        );
        grid.remove(1);
        assert_eq!(grid.membership_changes_since(start), Some(&[1, 1, 1][..]));
        assert_eq!(
            grid.membership_changes_since(grid.membership_revision()),
            Some(&[][..])
        );
        let mut replaced = TileGrid::new();
        for id in 0..8 {
            replaced.insert(id, range);
        }
        assert_eq!(replaced.membership_changes_since(start), None);
        assert_eq!(replaced.membership_changes_since(start + 1), None);
        for id in 0..MEMBERSHIP_LOG_LIMIT as u32 {
            replaced.insert(100 + id, range);
        }
        assert_eq!(
            replaced.membership_changes_since(replaced.membership_revision() - 9),
            None,
            "a restarted log cannot reach back past its restart"
        );
    }

    proptest::proptest! {
        #[test]
        fn range_queries_match_membership_after_mutations(
            ops in proptest::collection::vec((0u8..3, 0u32..40, -20i32..20, -20i32..20, 0i32..5, 0i32..5), 1..100),
            queries in proptest::collection::vec((-25i32..25, -25i32..25, 0i32..35, 0i32..35), 1..20),
        ) {
            let mut grid = TileGrid::new();
            for (op, id, x, y, w, h) in ops {
                let range = TileRange { min_col: x, min_row: y, max_col: x+w, max_row: y+h };
                match op { 0 => grid.insert(id, range), 1 => grid.update(id, range), _ => grid.remove(id) }
                assert_invariant(&grid);
                for &(x, y, w, h) in &queries {
                    let bounds = Bounds { x: x as f32*512., y:y as f32*512., w:w as f32*512., h:h as f32*512. };
                    let q = world_to_tiles(&bounds, 1., 1.);
                    let expected: HashSet<_> = grid.id_to_tiles.iter().filter(|(_, r)| {
                        !r.is_empty() && r.min_col <= q.max_col && r.max_col >= q.min_col
                            && r.min_row <= q.max_row && r.max_row >= q.min_row
                    }).map(|(&id, _)| id).collect();
                    proptest::prop_assert_eq!(grid.ids_in_world(&bounds), expected);
                }
            }
        }
    }

    #[test]
    fn sparse_queries_cover_negative_cells_extremes_and_empty_ranges() {
        let mut grid = TileGrid::new();
        grid.insert(1, one(-10, -20));
        grid.insert(2, one(100, 200));
        let all = Bounds {
            x: -1e12,
            y: -1e12,
            w: 2e12,
            h: 2e12,
        };
        assert_eq!(grid.ids_in_world(&all), [1, 2].into_iter().collect());
        assert!(grid.ids_in_world(&Bounds { x: f32::NAN, ..all }).is_empty());
        grid.remove(1);
        grid.remove(2);
        assert!(grid.ids_in_world(&all).is_empty());
        assert_invariant(&grid);
    }

    /// Convenience: a single-tile range.
    fn one(col: i32, row: i32) -> TileRange {
        TileRange {
            min_col: col,
            min_row: row,
            max_col: col,
            max_row: row,
        }
    }

    #[test]
    fn world_to_tiles_maps_a_512_box_at_origin_to_one_tile() {
        // Device span on each axis is [0, 512). Exclusive far-edge convention:
        // the edge landing exactly on the (1,1) boundary belongs to the lower
        // tile, so the box covers tile (0,0) ONLY.
        let bounds = Bounds {
            x: 0.0,
            y: 0.0,
            w: 512.0,
            h: 512.0,
        };
        let range = world_to_tiles(&bounds, 1.0, 1.0);
        assert_eq!(range, one(0, 0));
        let tiles: Vec<Tile> = range.tiles().collect();
        assert_eq!(tiles, vec![(0, 0)]);
    }

    #[test]
    fn a_box_straddling_a_tile_boundary_covers_multiple_tiles() {
        // Device span [400, 700) on each axis → cols 0..=1, rows 0..=1 (4 tiles).
        let bounds = Bounds {
            x: 400.0,
            y: 400.0,
            w: 300.0,
            h: 300.0,
        };
        let range = world_to_tiles(&bounds, 1.0, 1.0);
        assert_eq!(
            range,
            TileRange {
                min_col: 0,
                min_row: 0,
                max_col: 1,
                max_row: 1,
            }
        );
        let mut tiles: Vec<Tile> = range.tiles().collect();
        tiles.sort_unstable();
        assert_eq!(tiles, vec![(0, 0), (0, 1), (1, 0), (1, 1)]);
    }

    #[test]
    fn pan_does_not_change_tile_assignment() {
        // THE load-bearing test. `world_to_tiles` has no pan parameter, by
        // construction the assignment depends only on world × scale × dpr. Two
        // calls with the same args are identical regardless of any viewport pan
        // the caller might be applying elsewhere.
        let bounds = Bounds {
            x: 123.0,
            y: 456.0,
            w: 200.0,
            h: 80.0,
        };
        let a = world_to_tiles(&bounds, 1.0, 1.0);
        let b = world_to_tiles(&bounds, 1.0, 1.0);
        assert_eq!(a, b);
        // Pan is intentionally absent from the signature: there is no third
        // translation argument to pass, so panning can never re-assign tiles.
    }

    #[test]
    fn moving_and_removing_a_shape_dirty_its_occupied_tiles() {
        let mut grid = TileGrid::new();
        grid.insert(1, one(0, 0));
        // Drain the insert's dirty so we isolate the update's contribution.
        let _ = grid.take_dirty();

        grid.update(1, one(5, 5));
        let mut dirty = grid.take_dirty();
        dirty.sort_unstable();
        assert!(dirty.contains(&(0, 0)), "old tile must be dirty");
        assert!(dirty.contains(&(5, 5)), "new tile must be dirty");

        // The shape is now in (5,5) and no longer in (0,0).
        assert!(grid.ids_in((5, 5)).unwrap().contains(&1));
        assert!(grid.ids_in((0, 0)).is_none());

        grid.insert(
            2,
            TileRange {
                min_col: 0,
                min_row: 0,
                max_col: 0,
                max_row: 1,
            },
        );
        let _ = grid.take_dirty();

        grid.remove(2);
        let mut dirty = grid.take_dirty();
        dirty.sort_unstable();
        assert_eq!(dirty, vec![(0, 0), (0, 1)]);

        // Id no longer present in either tile.
        assert!(grid.ids_in((0, 0)).is_none());
        assert!(grid.ids_in((0, 1)).is_none());
        assert!(grid.tiles_of(2).is_none());
        assert_eq!(grid.tiles_of(1), Some(one(5, 5)));
    }

    #[test]
    fn maps_stay_consistent_after_a_sequence_of_ops() {
        // Bidirectional invariant: for every (id, range) in id_to_tiles, every
        // tile in range lists id in tile_to_ids; and no tile lists an id whose
        // id_to_tiles range doesn't cover that tile.
        let mut grid = TileGrid::new();

        let ops: &[(&str, u32, TileRange)] = &[
            ("insert", 1, one(0, 0)),
            (
                "insert",
                2,
                TileRange {
                    min_col: 1,
                    min_row: 0,
                    max_col: 2,
                    max_row: 1,
                },
            ),
            ("insert", 3, one(0, 0)),
            ("update", 1, one(5, 5)),
            (
                "update",
                2,
                TileRange {
                    min_col: 0,
                    min_row: 0,
                    max_col: 0,
                    max_row: 0,
                },
            ),
            ("remove", 3, one(0, 0)),
            ("insert", 4, one(-2, -3)),
            ("update", 4, one(-2, -3)), // same range: still consistent
            ("remove", 1, one(0, 0)),
        ];

        for (op, id, range) in ops {
            match *op {
                "insert" => grid.insert(*id, *range),
                "update" => grid.update(*id, *range),
                "remove" => grid.remove(*id),
                _ => unreachable!(),
            }
            assert_invariant(&grid);
        }
    }

    /// Forward + reverse consistency check between the two maps.
    fn assert_invariant(grid: &TileGrid) {
        // Forward: every shape's range tiles list the shape.
        for (id, range) in &grid.id_to_tiles {
            for tile in range.tiles() {
                let ids = grid
                    .ids_in(tile)
                    .unwrap_or_else(|| panic!("tile {tile:?} missing for id {id}"));
                assert!(
                    ids.contains(id),
                    "tile {tile:?} should list id {id}, has {ids:?}"
                );
            }
        }
        // Reverse: every (tile, id) entry is backed by a covering range, and no
        // empty buckets linger.
        for (tile, ids) in grid.tile_to_ids.iter().flat_map(|(&col, rows)| {
            assert!(!rows.is_empty());
            rows.iter().map(move |(&row, ids)| ((col, row), ids))
        }) {
            assert!(!ids.is_empty(), "empty bucket left at {tile:?}");
            for id in ids {
                let range = grid
                    .id_to_tiles
                    .get(id)
                    .unwrap_or_else(|| panic!("id {id} listed in tile {tile:?} but untracked"));
                assert!(
                    range.contains(tile),
                    "id {id} listed in tile {tile:?} but its range {range:?} doesn't cover it"
                );
            }
        }
    }

    #[test]
    fn scale_changes_tile_coverage() {
        // Same world bounds: at scale 1 it fits in one tile; at scale 2 the
        // device AABB is twice as large and spans more tiles.
        let bounds = Bounds {
            x: 0.0,
            y: 0.0,
            w: 400.0,
            h: 400.0,
        };
        let at1 = world_to_tiles(&bounds, 1.0, 1.0);
        // Device span [0, 400) → tile 0 only on each axis.
        assert_eq!(at1, one(0, 0));

        let at2 = world_to_tiles(&bounds, 2.0, 1.0);
        // Device span [0, 800) → cols/rows 0..=1.
        assert_eq!(
            at2,
            TileRange {
                min_col: 0,
                min_row: 0,
                max_col: 1,
                max_row: 1,
            }
        );

        let count1 = at1.tiles().count();
        let count2 = at2.tiles().count();
        assert!(
            count2 > count1,
            "scale 2 ({count2} tiles) must cover more than scale 1 ({count1} tiles)"
        );
    }

    #[test]
    fn dpr_composes_with_scale_in_the_formula() {
        // Sanity that dpr multiplies just like scale: scale=1,dpr=2 matches
        // scale=2,dpr=1 (the formula is world × scale × dpr).
        let bounds = Bounds {
            x: 0.0,
            y: 0.0,
            w: 400.0,
            h: 400.0,
        };
        let scale2 = world_to_tiles(&bounds, 2.0, 1.0);
        let dpr2 = world_to_tiles(&bounds, 1.0, 2.0);
        assert_eq!(scale2, dpr2);
    }

    #[test]
    fn same_range_update_skips_map_churn() {
        // A shape spanning multiple tiles whose appearance changed but AABB did
        // not. The same-range guard skips the remove-all + add-all churn but MUST
        // still dirty the range (re-rasterization) and leave the maps untouched.
        let mut grid = TileGrid::new();
        let range = TileRange {
            min_col: 0,
            min_row: 0,
            max_col: 2,
            max_row: 2,
        };
        grid.insert(1, range);
        let _ = grid.take_dirty(); // isolate the update's contribution

        grid.update(1, range);

        // The whole range is re-dirtied so the tiles get re-rasterized.
        let mut dirty = grid.take_dirty();
        dirty.sort_unstable();
        let mut expected: Vec<Tile> = range.tiles().collect();
        expected.sort_unstable();
        assert_eq!(dirty, expected, "same-range update must re-dirty the range");

        // The stored range is untouched and the maps stay consistent: proof the
        // guard avoided the churn (TileRange: PartialEq lets us check this).
        assert_eq!(grid.tiles_of(1), Some(range));
        assert_invariant(&grid);
    }

    #[test]
    fn non_finite_bounds_produce_no_tiles() {
        // Garbage bounds (±inf / NaN) must fail safe to an EMPTY range covering
        // zero tiles, NOT a near-full i32 range that would hang `tiles()`.
        for bad in [f32::INFINITY, f32::NEG_INFINITY, f32::NAN] {
            let bounds = Bounds {
                x: bad,
                y: 0.0,
                w: 100.0,
                h: 100.0,
            };
            let range = world_to_tiles(&bounds, 1.0, 1.0);
            assert!(
                range.is_empty(),
                "non-finite bounds must yield an empty range"
            );
            assert_eq!(
                range.tiles().count(),
                0,
                "empty range must yield zero tiles"
            );
        }

        // A NaN in another field (w) is caught too.
        let bounds = Bounds {
            x: 0.0,
            y: 0.0,
            w: f32::NAN,
            h: 100.0,
        };
        let range = world_to_tiles(&bounds, 1.0, 1.0);
        assert_eq!(range.tiles().count(), 0);

        // Inserting an empty range adds the id to no tiles and dirties nothing.
        let mut grid = TileGrid::new();
        grid.insert(7, range);
        assert!(
            grid.take_dirty().is_empty(),
            "empty range must dirty nothing"
        );
        assert_invariant(&grid);
        // No tile bucket references the id. It occupies no tiles.
        assert_eq!(range.tiles().next(), None);
    }

    // ── C.8 step 3: stale-texture invalidation geometry ─────────────────

    #[test]
    fn tile_baked_world_rect_inverts_the_indexer_mapping() {
        // At factor 1, tile (1,1) covers world [512,1024) on each axis.
        let r = tile_baked_world_rect((1, 1), 1.0);
        assert_eq!((r.x, r.y, r.w, r.h), (512.0, 512.0, 512.0, 512.0));
        // At factor 2 (zoomed in 2×), a tile covers half the world span: 256 units.
        let r2 = tile_baked_world_rect((1, 1), 2.0);
        assert_eq!((r2.x, r2.y, r2.w, r2.h), (256.0, 256.0, 256.0, 256.0));
        // A garbage factor yields a degenerate rect (guarded, never panics).
        let bad = tile_baked_world_rect((1, 1), 0.0);
        assert_eq!((bad.w, bad.h), (0.0, 0.0));
    }

    #[test]
    fn bounds_overlap_detects_touch_and_disjoint() {
        let a = Bounds {
            x: 0.0,
            y: 0.0,
            w: 100.0,
            h: 100.0,
        };
        // Overlapping.
        assert!(bounds_overlap(
            &a,
            &Bounds {
                x: 50.0,
                y: 50.0,
                w: 100.0,
                h: 100.0
            }
        ));
        // Edge-touching counts as overlap (closed interval: deliberate superset).
        assert!(bounds_overlap(
            &a,
            &Bounds {
                x: 100.0,
                y: 0.0,
                w: 10.0,
                h: 10.0
            }
        ));
        // Clearly disjoint.
        assert!(!bounds_overlap(
            &a,
            &Bounds {
                x: 200.0,
                y: 200.0,
                w: 10.0,
                h: 10.0
            }
        ));
    }

    #[test]
    fn stale_tile_at_other_factor_overlaps_a_touched_world_region() {
        // A node touched at world (560, 560) 50×50. A tile baked at factor 1 that
        // covers that region (tile (1,1) → world [512,1024)) overlaps and must be
        // invalidated; a far tile (tile (5,5) → world [2560,3072)) does not.
        let node = Bounds {
            x: 560.0,
            y: 560.0,
            w: 50.0,
            h: 50.0,
        };
        assert!(
            bounds_overlap(&tile_baked_world_rect((1, 1), 1.0), &node),
            "covering tile overlaps"
        );
        assert!(
            !bounds_overlap(&tile_baked_world_rect((5, 5), 1.0), &node),
            "far tile disjoint"
        );
    }

    #[test]
    fn negative_world_coords_map_to_negative_tiles() {
        // A box at negative world coordinates maps to negative tile indices:
        // tiles are unbounded on an infinite canvas. Device span [-600, -100)
        // → cols/rows -2..=-1 (floor(-600/512) = -2, exclusive far at -100 is in
        // tile -1).
        let bounds = Bounds {
            x: -600.0,
            y: -600.0,
            w: 500.0,
            h: 500.0,
        };
        let range = world_to_tiles(&bounds, 1.0, 1.0);
        assert_eq!(
            range,
            TileRange {
                min_col: -2,
                min_row: -2,
                max_col: -1,
                max_row: -1,
            }
        );
    }
}
