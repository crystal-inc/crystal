//! Per-tile / per-node culling + the tile-local recursion prune set: shape
//! local rect, sub-pixel leaf skip, AABB touch test, tile→world rect, and
//! `relevant_ids_for_tile` (candidates ∪ ancestors).

use std::collections::HashSet;

use skia_safe::Rect;

use crate::render::effects::painted_outset;
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::shape::Shape;
use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};
use crate::tiles::grid::{Tile, TILE_SIZE};

/// A shape's body rect in LOCAL space — `(0, 0, w, h)` of the gesture-effective
/// size. D10 paints in local coordinates; the shape's world matrix lives on
/// the canvas.
#[inline]
pub(super) fn shape_rect(eff: &EffectiveLocal) -> Rect {
    Rect::from_wh(eff.w, eff.h)
}

// ── Sub-pixel node skip (8c.2 — geometry LOD) ────────────────────────────────
// A node whose painted DEVICE footprint is below one device pixel contributes
// nothing visible, so the paint walk skips it. This is the dominant cut on the
// flat-100k zoomed-out frame (tens of thousands of tiny leaf rects that each map
// to < 1 px on screen — every one was visited + drawn for zero visible result).
//
// DEVICE FOOTPRINT = (max(w, h) + 2·reach) × factor, where `factor = scale·dpr`
// (the SAME world→device factor `world_to_tiles`/`world_to_device` use) and
// `reach = painted_outset(s)` (stroke outset + effect padding + arrowhead reach).
// Including the reach on BOTH sides means a 1-world-px node with a 10-px shadow
// or thick stroke is NOT skipped — its painted extent is what counts, not the
// bare transform box.
//
// THRESHOLD: 1.0 device pixel — the standard "smaller than a pixel" cut. A node
// whose largest painted dimension is below one device pixel paints, at most, a
// fraction of a single pixel and is dropped.
//
// LEAF-ONLY (containment safety — the load-bearing correctness argument): the
// skip fires ONLY for a node with NO children. Under the D10 transform model a
// child's ABSOLUTE size is independent of its parent's box (a child can be much
// larger than its parent and stick out — see `layer_blur_on_a_container_blurs_
// its_children`), so a sub-pixel CONTAINER may hold visible descendants. Skipping
// the container's subtree would wrongly drop those, so containers are NEVER
// skipped here — only true leaves, whose whole contribution IS their own body.
// A leaf has no subtree, so skipping it is provably loss-free.
//
// REVERSIBILITY: the test reads `viewport.factor` (live scale·dpr) each frame at
// the recursion site, so a node sub-pixel when zoomed out paints again the
// instant the zoom-in pushes its footprint past 1 px — no state, nothing to
// re-add. The skip is applied BEFORE the recursion (mirroring the `relevant`
// prune), so a skipped leaf is never visited → `paint_walk_nodes` drops too.
//
// NORMAL ZOOM: at scale ≥ 0.5× (and dpr ≥ 1) a node must be < ~2 world px to be
// sub-pixel — far below any real content size, so the skip never fires at normal
// working zoom and the goldens (rendered at scale 1) stay byte-identical.
const SUB_PX_THRESHOLD: f32 = 1.0;

/// Whether `s` is a LEAF (no children) whose painted device footprint is below
/// one device pixel at the given world→device `factor` — the 8c.2 sub-pixel skip
/// predicate. Containers (any node with children) always return `false`: a
/// sub-pixel container may hold larger descendants, so its subtree must still be
/// walked (see the module SUB-PIXEL NODE SKIP note). The footprint folds in the
/// shape's painted reach (`painted_outset`) so a tiny node with a thick stroke /
/// large shadow is not wrongly skipped.
#[inline]
pub(super) fn is_subpixel_leaf(s: &Shape, pool: &ShapesPool, factor: f32) -> bool {
    if !pool.children_of(s.id).is_empty() {
        return false; // container — descendants may exceed the parent's footprint
    }
    let reach = painted_outset(s);
    let painted = s.w.max(s.h) + 2.0 * reach;
    painted * factor < SUB_PX_THRESHOLD
}

/// Closed-interval AABB overlap, safe for ZERO-EXTENT rects (a horizontal
/// line's body box has h = 0). `skia_safe::Rect::intersects` treats empty
/// rects as intersecting nothing, which would cull a degenerate-but-real
/// shape the tile grid scheduled — see the cull note in `paint_subtree`.
/// Deliberate one-sided slack: closed on the far edge while the grid is
/// half-open (a far edge EXACTLY on a tile boundary belongs to the lower tile
/// only) — at that measure-zero boundary the cull is a strict superset of the
/// indexer, which paints ~0 px into a tile the grid never dirties. Harmless.
#[inline]
pub(super) fn rects_touch(a: Rect, b: Rect) -> bool {
    a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom
}

/// The tile (device) cell `tile` covers, in WORLD coordinates, given the device
/// factor. Used to AABB-cull shapes against the tile being painted.
pub(super) fn tile_world_rect(tile: Tile, factor: f32) -> Rect {
    let (col, row) = tile;
    let inv = 1.0 / factor;
    let x0 = (col as f32 * TILE_SIZE) * inv;
    let y0 = (row as f32 * TILE_SIZE) * inv;
    let x1 = ((col + 1) as f32 * TILE_SIZE) * inv;
    let y1 = ((row + 1) as f32 * TILE_SIZE) * inv;
    Rect::new(x0, y0, x1, y1)
}

/// Build the `relevant` id set for a tile's paint walk (C.8): the `candidates`
/// (`grid.ids_in(tile)` — every id whose reach-inflated AABB the indexer placed
/// in this tile) UNION every ancestor of each candidate, walked up the parent
/// chain to root via `pool.get(id).parent`.
///
/// WHY ANCESTORS: the paint DFS recurses into a child C only when
/// `relevant.contains(C)`. A candidate's body is in the tile, but its parent
/// chain may live in OTHER tiles — that chain must still be walked so the
/// candidate's world matrix accumulates (D10) AND any clipping ancestor frame
/// pushes its clip. Including every ancestor guarantees the DFS path from a root
/// down to each candidate is fully in `relevant`, so no candidate is unreachable.
///
/// A hop cap mirrors `parent_world_affine` — a malformed parent cycle (only
/// constructible from a corrupt delta) can't wedge the walk. Self-ids are
/// included (a candidate is trivially relevant). Pure over the pool; no Skia.
pub fn relevant_ids_for_tile(candidates: &HashSet<u32>, pool: &ShapesPool) -> HashSet<u32> {
    let mut relevant: HashSet<u32> = HashSet::with_capacity(candidates.len() * 2);
    for &candidate in candidates {
        let mut id = candidate;
        let mut hops = 0usize;
        // Walk self → root, inserting each id. Stop at the first id already in
        // `relevant` (its ancestor chain was inserted by an earlier candidate),
        // at root, at an unknown id (forward reference), or at the hop cap.
        loop {
            if !relevant.insert(id) {
                break; // already covered (chain shared with an earlier candidate)
            }
            let Some(shape) = pool.get(id) else {
                break; // unknown id — forward reference, treat as a root
            };
            if shape.parent == ROOT_PARENT || hops >= 10_000 {
                break;
            }
            id = shape.parent;
            hops += 1;
        }
    }
    relevant
}
