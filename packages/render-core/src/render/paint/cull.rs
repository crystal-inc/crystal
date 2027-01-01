//! Per-tile / per-node culling + the tile-local recursion prune set: shape
//! local rect, sub-pixel leaf skip, AABB touch test, and
//! `relevant_ids_for_tile` (candidates ∪ ancestors).

use std::collections::HashSet;

use skia_safe::Rect;

use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::{ShapeSource, ShapesPool, ROOT_PARENT};

#[cfg(feature = "blood")]
#[repr(C)]
#[derive(Clone, Copy, Default)]
pub(super) struct BloodBounds {
    left: f32,
    top: f32,
    right: f32,
    bottom: f32,
}

#[cfg(feature = "blood")]
impl From<Rect> for BloodBounds {
    fn from(rect: Rect) -> Self {
        Self {
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
        }
    }
}

// ── Sub-pixel node skip (8c.2: geometry LOD) ────────────────────────────────
// A node whose painted DEVICE footprint is below one device pixel contributes
// nothing visible, so the paint walk skips it. This is the dominant cut on the
// flat-100k zoomed-out frame (tens of thousands of tiny leaf rects that each map
// to < 1 px on screen: every one was visited + drawn for zero visible result).
//
// DEVICE FOOTPRINT = (max(w, h) + 2·reach) × factor, where `factor = scale·dpr`
// (the SAME world→device factor `world_to_tiles`/`world_to_device` use) and
// `reach = painted_outset(s)` (stroke outset + effect padding + arrowhead reach).
// Including the reach on BOTH sides means a 1-world-px node with a 10-px shadow
// or thick stroke is NOT skipped: its painted extent is what counts, not the
// bare transform box.
//
// THRESHOLD: 1.0 device pixel, the standard "smaller than a pixel" cut, and a
// quarter pixel for line art, whose sub-pixel parts (an icon's strokes, dots and
// details) together still form a visible picture.
//
// LEAF-ONLY (containment safety: the load-bearing correctness argument): the
// skip fires ONLY for a node with NO children. Under the D10 transform model a
// child's ABSOLUTE size is independent of its parent's box (a child can be much
// larger than its parent and stick out; see `layer_blur_on_a_container_blurs_
// its_children`), so a sub-pixel CONTAINER may hold visible descendants. Skipping
// the container's subtree would wrongly drop those, so containers are NEVER
// skipped here: only true leaves, whose whole contribution IS their own body.
// A leaf has no subtree, so skipping it is provably loss-free.
//
// REVERSIBILITY: the test reads `viewport.factor` (live scale·dpr) each frame at
// the recursion site, so a node sub-pixel when zoomed out paints again the
// instant the zoom-in pushes its footprint past 1 px; no state, nothing to
// re-add. The skip is applied BEFORE the recursion (mirroring the `relevant`
// prune), so a skipped leaf is never visited → `paint_walk_nodes` drops too.
//
// NORMAL ZOOM: at scale ≥ 0.5× (and dpr ≥ 1) a node must be < ~2 world px to be
// sub-pixel (line art < ~0.5 world px); far below any real content size, so the
// skip rarely fires at normal working zoom.
const SUB_PX_THRESHOLD: f32 = 1.0;

// A drawn shape under a pixel still tints that pixel by the area it covers: a
// 0.9 px star covers 81% of it. Below a quarter pixel it is at most 6%, the
// first size that may be dropped.
const SHAPE_SUB_PX_THRESHOLD: f32 = 0.25;

#[cfg(test)]
thread_local! {
    /// Measurement-only override of `SUB_PX_THRESHOLD` (0 disables the skip).
    pub(crate) static SUB_PX_THRESHOLD_OVERRIDE: std::cell::Cell<Option<f32>> =
        const { std::cell::Cell::new(None) };
}

#[inline]
fn sub_px_threshold(kind: &Kind) -> f32 {
    #[cfg(test)]
    if let Some(value) = SUB_PX_THRESHOLD_OVERRIDE.with(std::cell::Cell::get) {
        return value;
    }
    match kind {
        Kind::Path
        | Kind::Line
        | Kind::Arrow
        | Kind::Rect
        | Kind::Ellipse
        | Kind::Polygon
        | Kind::Star => SHAPE_SUB_PX_THRESHOLD,
        _ => SUB_PX_THRESHOLD,
    }
}

/// Whether `s` is a LEAF (no children) whose painted device footprint is below
/// one device pixel at the given world→device `factor`: the 8c.2 sub-pixel skip
/// predicate. Containers (any node with children) always return `false`: a
/// sub-pixel container may hold larger descendants, so its subtree must still be
/// walked (see the module SUB-PIXEL NODE SKIP note). The footprint folds in the
/// shape's painted reach (`painted_outset`) so a tiny node with a thick stroke /
/// large shadow is not wrongly skipped.
#[inline]
pub(super) fn is_subpixel_leaf(
    s: &Shape,
    pool: &dyn ShapeSource,
    factor: f32,
    modifiers: &crate::scene::modifiers::Modifiers,
    layouts: &dyn crate::render::text::TextLayoutProvider,
) -> bool {
    if !pool.children_of(s.id).is_empty() {
        return false; // container: descendants may exceed the parent's footprint
    }
    // Both the live body and the variant root are contained by the full
    // painted footprint. A visible-sized box already rules out subpixel culling.
    let threshold = sub_px_threshold(&s.kind);
    let (w, h) = modifiers.effective_size(s);
    if device_footprint(w, h, 0.0, factor) >= threshold {
        return false;
    }
    if let Some(variant) = s
        .instance_variant
        .filter(|_| matches!(s.kind, Kind::Instance))
        .and_then(|id| pool.get(id))
    {
        let (w, h) = modifiers.effective_size(variant);
        if device_footprint(w, h, 0.0, factor) >= threshold {
            return false;
        }
    }
    // Resolved through an instance to its variant: a small instance whose
    // variant casts a large shadow is not a sub-pixel leaf.
    let reach = crate::render::instances::subtree_painted_outset(pool, s, modifiers, layouts);
    device_footprint(w, h, reach, factor) < threshold
}

// ── Gradient perceptibility (per-EFFECT device-size LOD) ─────────────────────
// A gradient fill flattens to a representative solid ONLY when the area it PAINTS
// is a near-dot on screen: below `GRADIENT_FLATTEN_MAX_DEVICE_PX` device px in its
// largest dimension. Below that the ramp spans too few pixels to read as a gradient
// (and the shape is a couple pixels from the sub-pixel cull), while the batchable
// solid is far cheaper exactly where the most tiny gradients cluster (extreme
// zoom-out).
//
// PER-EFFECT, NOT PER-SHAPE (the load-bearing distinction): the measure is the
// GRADIENT's OWN painted footprint. A gradient fills its shape and cannot exceed
// it, so the shape's fill box IS the gradient's footprint, hence the shape size is
// correct HERE. This does NOT generalize to a per-shape rule: a drop shadow / layer
// blur on the SAME 2×2 shape can paint 100×100 px (`painted_outset` = radius +
// spread + offset), so it is judged on ITS extent, never the shape's, and is NOT
// gated by this constant (that per-effect shadow/blur LOD is separate).
//
// DETERMINISTIC: the decision is a pure function of (shape size, world→device
// factor); stable per bake, no motion-state (`fast_mode`) input, so a cached tile
// is always correct at rest (no intermittent flat-vs-gradient: the failure mode a
// fast-mode-gated flatten had).
const GRADIENT_FLATTEN_MAX_DEVICE_PX: f32 = 4.0;

/// Whether a gradient painted over a shape of local size `(w, h)` is too small on
/// screen to read as a gradient: its largest dimension is below
/// `GRADIENT_FLATTEN_MAX_DEVICE_PX` device px at the world→device `factor`
/// (`scale·dpr`). When true the caller flattens the gradient to a representative
/// solid. See the module note: this is the GRADIENT's own footprint (a gradient
/// can't exceed its shape), NOT a generic per-shape size gate.
#[inline]
pub(super) fn gradient_below_perceptible(w: f32, h: f32, factor: f32) -> bool {
    device_footprint(w, h, 0.0, factor) < GRADIENT_FLATTEN_MAX_DEVICE_PX
}

// ── Shadow perceptibility (per-EFFECT device-size LOD) ───────────────────────
// A drop / inner shadow is painted while its OWN cast is at least
// `SHADOW_MIN_DEVICE_PX` device px on screen: the per-effect analogue of
// `gradient_below_perceptible`, and the fix for a global "drop ALL shadows below
// scale X" flag that killed clearly-visible shadows on zoom-out. The measure is the
// SHADOW's footprint (`radius + spread + offset`), NOT the shape's box: a 2×2 shape
// with a 486-spread shadow casts a huge dark region that stays visible far zoomed
// out, so it must keep painting even though the shape itself is a dot. A small
// shadow still drops early (imperceptible + the perf win). Blur is NOT gated here.
// It changes the shape's own appearance, not a cast shadow.
const SHADOW_MIN_DEVICE_PX: f32 = 4.0;

/// Whether ANY of `shape`'s drop / inner shadows still reaches at least
/// `SHADOW_MIN_DEVICE_PX` device px at the world→device `factor`, i.e. its cast is
/// still perceptible and must paint regardless of global zoom LOD. Footprint =
/// `radius + spread + max(|offset.x|, |offset.y|)` (the same reach `painted_outset`
/// sums), so a large shadow on a tiny shape is judged on the SHADOW, not the shape.
#[inline]
pub(super) fn shadow_perceptible(shape: &Shape, factor: f32) -> bool {
    shape
        .effects
        .iter()
        // Only the kinds the LOD gate can drop are worth asking about: an
        // always-painted effect is never at risk of being hidden, so its
        // footprint cannot justify overriding the gate.
        .filter(|e| e.visible && crate::render::effects::hidden_without_shadows(e))
        .any(|e| shadow_cast_perceptible(e.radius, e.spread, e.offset, factor))
}

#[cfg(not(feature = "blood"))]
fn device_footprint(w: f32, h: f32, reach: f32, factor: f32) -> f32 {
    let size = w.max(h);
    if reach == 0.0 {
        size * factor
    } else {
        (size + 2.0 * reach) * factor
    }
}

#[cfg(not(feature = "blood"))]
fn shadow_cast_perceptible(radius: f32, spread: f32, (x, y): (f32, f32), factor: f32) -> bool {
    let footprint = radius + spread + x.abs().max(y.abs());
    footprint * factor >= SHADOW_MIN_DEVICE_PX
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_lod_footprint(w: f32, h: f32, reach: f32, factor: f32) -> f32;
    fn crystal_paint_lod_shadow(
        radius: f32,
        spread: f32,
        x: f32,
        y: f32,
        factor: f32,
        threshold: f32,
    ) -> bool;
}

#[cfg(feature = "blood")]
fn device_footprint(w: f32, h: f32, reach: f32, factor: f32) -> f32 {
    // SAFETY: this export accepts only scalar values.
    crate::blood::checked(|| unsafe { crystal_paint_lod_footprint(w, h, reach, factor) })
}

#[cfg(feature = "blood")]
fn shadow_cast_perceptible(radius: f32, spread: f32, (x, y): (f32, f32), factor: f32) -> bool {
    // SAFETY: this export accepts only scalar values.
    crate::blood::checked(|| unsafe {
        crystal_paint_lod_shadow(radius, spread, x, y, factor, SHADOW_MIN_DEVICE_PX)
    })
}

/// Closed-interval AABB overlap, safe for ZERO-EXTENT rects (a horizontal
/// line's body box has h = 0). `skia_safe::Rect::intersects` treats empty
/// rects as intersecting nothing, which would cull a degenerate-but-real
/// shape the tile grid scheduled; see the cull note in `paint_subtree`.
/// Deliberate one-sided slack: closed on the far edge while the grid is
/// half-open (a far edge EXACTLY on a tile boundary belongs to the lower tile
/// only), at that measure-zero boundary the cull is a strict superset of the
/// indexer, which paints ~0 px into a tile the grid never dirties. Harmless.
#[inline]
pub(super) fn rects_touch(a: Rect, b: Rect) -> bool {
    a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom
}

/// Build the `relevant` id set for a tile's paint walk (C.8): the `candidates`
/// (`grid.ids_in(tile)`: every id whose reach-inflated AABB the indexer placed
/// in this tile) UNION every ancestor of each candidate, walked up the parent
/// chain to root via `pool.get(id).parent`.
///
/// WHY ANCESTORS: the paint DFS recurses into a child C only when
/// `relevant.contains(C)`. A candidate's body is in the tile, but its parent
/// chain may live in OTHER tiles. That chain must still be walked so the
/// candidate's world matrix accumulates (D10) AND any clipping ancestor frame
/// pushes its clip. Including every ancestor guarantees the DFS path from a root
/// down to each candidate is fully in `relevant`, so no candidate is unreachable.
///
/// The visited set terminates malformed cycles. Self-ids are
/// included (a candidate is trivially relevant). Pure over the pool; no Skia.
pub fn relevant_ids_for_tile(candidates: &HashSet<u32>, pool: &ShapesPool) -> HashSet<u32> {
    let mut relevant = HashSet::new();
    extend_relevant(candidates.iter().copied(), pool, &mut relevant);
    relevant
}

pub(crate) fn relevant_from_ids(
    candidates: impl ExactSizeIterator<Item = u32>,
    pool: &ShapesPool,
) -> crate::scratch::Recycled<HashSet<u32>> {
    let mut relevant = crate::scratch::ID_SETS.acquire();
    extend_relevant(candidates, pool, &mut relevant);
    relevant
}

#[cfg(not(feature = "blood"))]
fn extend_relevant(
    candidates: impl ExactSizeIterator<Item = u32>,
    pool: &ShapesPool,
    relevant: &mut HashSet<u32>,
) {
    #[cfg(debug_assertions)]
    let _function_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::AncestorClosure,
    );
    relevant.reserve(candidates.len() * 2);
    for candidate in candidates {
        let mut id = candidate;
        // Walk self → root, inserting each id. Stop at the first id already in
        // `relevant` (its ancestor chain was inserted by an earlier candidate),
        // at root or at an unknown id (forward reference).
        loop {
            if !relevant.insert(id) {
                break; // already covered (chain shared with an earlier candidate)
            }
            let Some(shape) = pool.get(id) else {
                break; // unknown id: forward reference, treat as a root
            };
            if shape.parent == ROOT_PARENT {
                break;
            }
            id = shape.parent;
        }
    }
}

#[cfg(feature = "blood")]
struct AncestorContext<'a> {
    pool: &'a ShapesPool,
    relevant: &'a mut HashSet<u32>,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_ancestor_closure(
        candidates: *const u32,
        candidates_len: usize,
        root: u32,
        context: u64,
    ) -> bool;
}

#[cfg(feature = "blood")]
#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_paint_ancestor_parents(
    context: u64,
    ids: *const u32,
    ids_len: usize,
    root: u32,
    parents: *mut u32,
    parents_len: usize,
) -> bool {
    // SAFETY: the live context and two disjoint spans are lent by Blood for this callback.
    let host = unsafe { &mut *(context as *mut crate::blood::CallbackHost<AncestorContext<'_>>) };
    host.invoke(|context| {
        assert_eq!(ids_len, parents_len);
        if ids_len != 0 {
            let ids = unsafe { std::slice::from_raw_parts(ids, ids_len) };
            let parents = unsafe { std::slice::from_raw_parts_mut(parents, parents_len) };
            for (&id, parent) in ids.iter().zip(parents) {
                *parent = context.pool.get(id).map_or(root, |node| node.parent);
            }
        }
        true
    })
}

#[cfg(feature = "blood")]
#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_paint_ancestor_publish(
    context: u64,
    ids: *const u32,
    ids_len: usize,
) -> bool {
    // SAFETY: the context is exclusive and live and the read-only slice is lent by Blood.
    let host = unsafe { &mut *(context as *mut crate::blood::CallbackHost<AncestorContext<'_>>) };
    host.invoke(|context| {
        if ids_len != 0 {
            let ids = unsafe { std::slice::from_raw_parts(ids, ids_len) };
            context.relevant.extend(ids.iter().copied());
        }
        true
    })
}

#[cfg(feature = "blood")]
fn extend_relevant(
    candidates: impl ExactSizeIterator<Item = u32>,
    pool: &ShapesPool,
    relevant: &mut HashSet<u32>,
) {
    #[cfg(debug_assertions)]
    let _function_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::AncestorClosure,
    );
    relevant.reserve(candidates.len() * 2);
    let candidates: Vec<_> = candidates.collect();
    let mut host = crate::blood::CallbackHost::new(AncestorContext { pool, relevant });
    let handle = std::ptr::from_mut(&mut host) as u64;
    // SAFETY: the input buffer spans its stated length and the callback context is live.
    let complete = crate::blood::checked(|| unsafe {
        crystal_paint_ancestor_closure(candidates.as_ptr(), candidates.len(), ROOT_PARENT, handle)
    });
    host.finish();
    assert!(
        complete,
        "Blood ancestor closure aborted without a host panic"
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gradient_below_perceptible_keys_off_device_footprint() {
        // A gradient flattens only when its largest painted dimension is below the
        // ~4 device-px near-dot threshold (max(w,h) × factor). Deterministic in
        // (size, factor): no motion-state input.
        // Perceptible: a 200-unit shape at any working zoom is far above 4 px.
        assert!(!gradient_below_perceptible(200.0, 200.0, 0.3)); // 60 px → live
        assert!(!gradient_below_perceptible(200.0, 200.0, 1.0)); // 200 px → live
                                                                 // Even a SMALL shape stays a gradient while it's still several px on screen.
        assert!(!gradient_below_perceptible(10.0, 10.0, 1.0)); // 10 px → live
                                                               // Near-dot: below ~4 device px in the largest dimension → flatten.
        assert!(gradient_below_perceptible(200.0, 200.0, 0.015)); // 3 px → flatten
        assert!(gradient_below_perceptible(2.0, 2.0, 1.0)); // 2 px dot → flatten
                                                            // A THIN-but-LONG shape keeps its gradient: the ramp runs along the long
                                                            // axis, so max(w,h) (not min) is the perceptibility measure.
        assert!(!gradient_below_perceptible(200.0, 1.0, 1.0)); // 200 px long → live
    }
}
