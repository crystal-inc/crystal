// Tile painting: rasterize one 512² tile's worth of the scene into a Skia
// canvas. This is the testable core of D.5 — given a `ShapesPool`, the tile
// grid, and the viewport, it paints the solid rect/frame fills that fall in a
// tile, in the correct world transform, with frame clipping.
//
// COORDINATE MODEL (load-bearing — matches `tiles/grid.rs`, NOT generic Skia):
//   A shape's tile assignment is `floor(world × scale × dpr / TILE_SIZE)` with
//   NO viewport pan (pan-invariance by construction — see grid.rs). Painting a
//   tile therefore maps WORLD content into the tile's own DEVICE cell:
//
//     device = world × scale × dpr           (the "factor" below)
//     tile cell origin = (col, row) × TILE_SIZE   (device space)
//
//   So a tile canvas is set up as:
//     translate(-col·TILE_SIZE, -row·TILE_SIZE) ∘ scale(factor)
//   and shapes are then drawn at their raw world (x, y, w, h). PAN is NOT
//   applied here — it only shifts WHERE a finished tile is blitted on screen
//   (the compose step in `wasm_api`), never a shape's position within a tile.
//   This keeps a cached tile texture valid across pans (Chrome-cc model).
//
// TRANSFORM (parity matrix §1 / D10 — hierarchical composition):
//   Transforms compose HIERARCHICALLY, Figma / PixiJS nested-container
//   semantics (`absoluteTransform = parent × relative`). A shape's stored
//   (x, y) is LOCAL — parent-relative, the UNROTATED top-left. Its node-local
//   matrix is
//
//     T(x + w/2, y + h/2) · R(rotation°) · F(flipH: scale(-1,1)) · T(-w/2, -h/2)
//
//   — pivot at the shape's own center (exactly today's PixiJS
//   `pivot.set(w/2,h/2); position.set(x+w/2, y+h/2)`), rotation in DEGREES.
//   World matrix = product down the ancestor chain (parent_world · local), so
//   a child of a rotated frame ORBITS and rotates with it — its POSITION
//   rotates too, not just its body. Scale through ancestors stays 1 (no scale
//   on the wire yet).
//
// PRESENCE OVERLAY (modifiers):
//   A gesture-in-flight is a per-id overlay (`Modifiers`): translation (drag),
//   box (resize/rotate/scale — replaces x/y/w/h/rotation) and corner radii.
//   `Modifiers::effective_local` merges them onto the base shape (box first,
//   translation added on top); the local matrix + body geometry read those
//   effective values, shifting the node's whole coordinate system —
//   descendants ride along, as before D10.
//
// DRAW ORDER:
//   Shapes are drawn PARENTS-BEFORE-CHILDREN via a roots→children DFS over the
//   pool, restricted to shapes whose device AABB intersects the tile. A frame
//   with `clip_content` pushes a clip — the frame's `geometry::silhouette`
//   (sharp rect / rounded / squircle, rotated with the frame; C.3) — that
//   bounds the painting of its subtree; the clip is popped when the DFS
//   leaves the frame. This is the simplest correct ordering: a child whose
//   parent lives in another tile still inherits the parent's clip because we
//   walk the whole relevant subtree per tile, gated by AABB intersection for
//   the actual draw.
//
//   TILE-LOCAL WALK (C.8 — formerly the O(pool)-per-tile gap): the recursion is
//   PRUNED to the `relevant` set = `grid.ids_in(tile)` (the candidates whose AABB
//   touches the tile) ∪ all their ANCESTORS. The DFS recurses into a child C iff
//   `relevant.contains(C)` — so a subtree with no candidate inside it is never
//   visited, and per-tile cost stops scaling with total scene size. The ancestor
//   inclusion is REQUIRED for correctness: a candidate under a clipping frame
//   whose body lives in another tile must still reach the frame so its clip +
//   world-matrix accumulation apply. A node's own body still DRAWS only when its
//   reach-inflated AABB intersects the tile (the unchanged per-node cull) — an
//   ancestor in `relevant` but not itself a candidate pushes its clip/matrix and
//   recurses, but its body is gated as before. `relevant == None` (tests +
//   instance snapshots) walks the full subtree (the pre-C.8 behavior).
//
// PAINT SCOPE (B.3 + B.4): the FULL fill list per shape — every visible fill
// in ARRAY order (bottom-to-top, matrix §2 "kolejność"; NOT PixiJS's grouping
// by blend mode, a known gap this pass fixes), per-fill blend mode, fill
// geometry from `geometry::silhouette` (rect/rrect/squircle/ellipse/path share
// ONE outline source), node opacity, frame clipping, and the LOD solid-fills
// flatten (matrix §14 — Rust computes the flag from `viewport.scale` against
// the GENERATED `LOD_SOLID_FILLS` threshold; zero push channel from TS).
// Then the stroke pass (B.4, `render/strokes.rs`) — TS parity: BaseShape.
// redraw draws fills then strokes, and children are separate display objects
// added after, so the order is fills → strokes → children. A frame's own
// stroke is NOT clipped by its own clip (PixiJS masks only the child
// container), so strokes draw BEFORE the clip is pushed.
// SLICE (B.6) takes a dedicated marker pass instead of fills/strokes — see
// `draw_slice_marker`. No text yet.
//
// EFFECTS (C.1, `render/effects.rs`): drop shadows paint UNDER the body
// (before fills/strokes, in effect-array order — TS parity: applyEffects.ts
// inserts each shadow container before the main graphics) and are LOD-gated
// (`viewport.scale < LOD_SHADOWS` strict → skipped; blur is NOT gated). Layer
// blur wraps the node's WHOLE scope — shadows, body, AND children — in a
// `save_layer` whose paint carries a Gaussian image filter (σ = radius/2).
// BLUR-CHILDREN DECISION (TS evidence): applyEffects.ts sets
// `container.filters` on the shape's ROOT container, and ClipRegion.ts adds a
// frame's childContainer INTO that same root container — so PixiJS today
// blurs the children (and the shadow children) along with the body. The
// save_layer here mirrors that exactly. InnerShadow is task C.2;
// BackgroundBlur is post-flip (design doc C.6) — both silently skipped.
//
// PAINTED-REACH CULL (C.1 step 1b — the former KNOWN CULLING GAP, now
// closed; arrowheads included): the per-tile AABB cull inflates each shape's
// mapped body rect by `effects::painted_outset` (stroke outset + engine-
// formula effect padding SUMMED, then max'd with arrowhead reach) — the SAME
// function the
// tile-INDEXING twin (`wasm_api::update_subtree_tiles`) uses, so a stroke
// band / shadow / arrowhead overhang both schedules its tiles AND paints
// into them.

use std::cell::Cell;
use std::collections::HashSet;

use skia_safe::{canvas::SaveLayerRec, Canvas, Color, Matrix, Paint, PathBuilder, PathDirection, Rect};

use crate::render::effect_cache::{
    blit_effect_leaf, should_cache_effect_leaf, EffectSnapshotProvider,
};
use crate::render::effects::{
    draw_drop_shadows, draw_inner_shadows, is_backdrop_node, painted_outset, push_layer_blurs,
};
use crate::render::lod::{path_simplify_threshold, LodFlags};
use crate::render::geometry::{clamp_radii_figma, rrect_with_radii, silhouette, silhouette_lod};
use crate::render::images::{draw_image, ImageProvider};
use crate::render::instances::{draw_instance, InstanceProvider};
use crate::render::paints::{skia_blend, skia_paint};
use crate::render::strokes::{draw_shape_strokes, set_stroke_geometry, DashPattern};
use crate::render::text::{paint_text, paint_text_shadows, TextLayoutProvider};
use crate::scene::modifiers::{EffectiveLocal, Modifiers};
use crate::scene::paint_data::{AutoResize, BlendMode, VerticalAlign};
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};
use crate::text::fonts::FontStore;

// ── Step 1b telemetry: save_layer counter ────────────────────────────────────
// A per-thread tally of how many `save_layer` calls the paint walk made this
// frame — the spike HUD reads it to surface group-composition cost (a high
// count means many isolated/flattened subtrees, the thing tiling is meant to
// keep cheap). Counts the D2 alpha-flatten layers, the D4 container-blend
// layers, AND the C.1 layer-blur layers (all routed through `tracked_save_layer`
// / the post-`push_layer_blurs` bump below). NOT a render correctness signal —
// purely observability, reset per frame by `wasm_api::render`.
thread_local! {
    static SAVE_LAYER_COUNT: Cell<u32> = const { Cell::new(0) };
}

/// Reset the per-frame `save_layer` tally to 0. Called by `wasm_api::render` at
/// frame start (before the tile walk) so the count reflects ONE frame's work.
pub fn reset_save_layer_count() {
    SAVE_LAYER_COUNT.with(|c| c.set(0));
}

/// Read the current per-frame `save_layer` tally (the HUD getter behind the
/// wasm `saved_layer_count` export).
pub fn save_layer_count() -> u32 {
    SAVE_LAYER_COUNT.with(|c| c.get())
}

/// Add `n` to the per-frame `save_layer` tally. `push_layer_blurs` returns its
/// pushed count so the blur layers fold into the same tally as the D2/D4 ones.
///
/// PHASE 8a.1: also folds the same `n` into `FrameMetrics.save_layers`, so the
/// generalized per-frame metrics carry the save-layer count without a second
/// counting site. The legacy `save_layer_count()` getter (behind the wasm
/// `saved_layer_count` export) stays the source of truth for the HUD; this keeps
/// the two in lockstep by construction.
fn bump_save_layer_count(n: u32) {
    SAVE_LAYER_COUNT.with(|c| c.set(c.get().saturating_add(n)));
    crate::metrics::bump_save_layers(n);
}

/// Tally one painted node into the per-frame `PaintBreakdown` by its `Kind` — the
/// "what made this tile-paint expensive" attribution. Called once per node that
/// paints its body into a tile (so per-(node, tile), matching the cost).
fn bump_paint_kind(kind: &Kind) {
    crate::metrics::with_paint(|p| {
        let c = match kind {
            Kind::Rect => &mut p.rect,
            Kind::Frame => &mut p.frame,
            Kind::Ellipse => &mut p.ellipse,
            Kind::Line => &mut p.line,
            Kind::Arrow => &mut p.arrow,
            Kind::Path => &mut p.path,
            Kind::Slice => &mut p.slice,
            Kind::Section => &mut p.section,
            Kind::Image => &mut p.image,
            Kind::Instance => &mut p.instance,
            Kind::Text => &mut p.text,
        };
        *c = c.saturating_add(1);
    });
}

/// Push one tracked `save_layer` carrying `paint` (the telemetry counterpart of
/// a bare `canvas.save_layer`) — the D2 alpha-flatten and D4 container-blend
/// layers go through here so they're counted. Returns nothing; the caller pairs
/// it with a `canvas.restore()`.
fn tracked_save_layer(canvas: &Canvas, paint: &Paint) {
    canvas.save_layer(&SaveLayerRec::default().paint(paint));
    bump_save_layer_count(1);
}
use crate::tiles::grid::{Tile, TILE_SIZE};

/// Viewport state the paint + compose steps read. Pan (`tx`, `ty`) is in WORLD
/// units; `scale` is the zoom factor; `dpr` the device-pixel ratio; `surface_w`
/// / `surface_h` the backing surface size in device pixels.
///
/// NOTE: `paint_tile` uses ONLY `scale` + `dpr` (the device factor) — pan is
/// deliberately absent from the per-tile transform so a cached tile stays valid
/// across pans. Pan is consumed by the compose/blit step in `wasm_api`.
#[derive(Clone, Copy, Debug)]
pub struct Viewport {
    /// Pan translation in WORLD units (applied at compose/blit time, not here).
    pub tx: f32,
    /// Pan translation in WORLD units.
    pub ty: f32,
    /// Zoom factor (world → screen scale before dpr).
    pub scale: f32,
    /// Device-pixel ratio.
    pub dpr: f32,
    /// Backing surface width in device pixels.
    pub surface_w: f32,
    /// Backing surface height in device pixels.
    pub surface_h: f32,
}

impl Viewport {
    /// The world→device scale factor (`scale × dpr`). Both the tile grid and the
    /// per-tile paint transform use this; pan is separate.
    pub fn factor(&self) -> f32 {
        self.scale * self.dpr
    }
}

impl Default for Viewport {
    fn default() -> Self {
        Self {
            tx: 0.0,
            ty: 0.0,
            scale: 1.0,
            dpr: 1.0,
            surface_w: 0.0,
            surface_h: 0.0,
        }
    }
}

/// A shape's body rect in LOCAL space — `(0, 0, w, h)` of the gesture-effective
/// size. D10 paints in local coordinates; the shape's world matrix lives on
/// the canvas.
fn shape_rect(eff: &EffectiveLocal) -> Rect {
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
fn is_subpixel_leaf(s: &Shape, pool: &ShapesPool, factor: f32) -> bool {
    if !pool.children_of(s.id).is_empty() {
        return false; // container — descendants may exceed the parent's footprint
    }
    let reach = painted_outset(s);
    let painted = s.w.max(s.h) + 2.0 * reach;
    painted * factor < SUB_PX_THRESHOLD
}

/// The node-local transform per D10 (parity matrix §1):
/// `T(x + w/2, y + h/2) · R(rotation°) · F(flipH) · T(-w/2, -h/2)`
/// — pivot at the shape's center, position stored as unrotated top-left.
/// Geometry comes from the gesture-effective values (`Modifiers::
/// effective_local`): a box override replaces x/y/w/h/rotation, a drag
/// translation is already folded into `eff.x`/`eff.y` — composing BEFORE the
/// local matrix, so descendants ride along. Flip stays the shape's own (no
/// flip overlay exists). Skia `a * b` = `Matrix::concat(a, b)` applies `b`
/// FIRST — rightmost factor innermost, matching the formula left-to-right.
/// TWIN: `scene/shapes_pool.rs::local_affine` is the tile-indexing twin of
/// this function — the two MUST stay in lockstep (pinned by the
/// `world_aabb_matches_skia_*` parity test) or dirty tiles desync from pixels.
fn local_matrix(s: &Shape, eff: &EffectiveLocal) -> Matrix {
    let flip_x = if s.flip_horizontal { -1.0 } else { 1.0 };
    Matrix::translate((eff.x + eff.w * 0.5, eff.y + eff.h * 0.5))
        * Matrix::rotate_deg(eff.rotation)
        * Matrix::scale((flip_x, 1.0))
        * Matrix::translate((-eff.w * 0.5, -eff.h * 0.5))
}

/// Closed-interval AABB overlap, safe for ZERO-EXTENT rects (a horizontal
/// line's body box has h = 0). `skia_safe::Rect::intersects` treats empty
/// rects as intersecting nothing, which would cull a degenerate-but-real
/// shape the tile grid scheduled — see the cull note in `paint_subtree`.
/// Deliberate one-sided slack: closed on the far edge while the grid is
/// half-open (a far edge EXACTLY on a tile boundary belongs to the lower tile
/// only) — at that measure-zero boundary the cull is a strict superset of the
/// indexer, which paints ~0 px into a tile the grid never dirties. Harmless.
fn rects_touch(a: Rect, b: Rect) -> bool {
    a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom
}

/// The tile (device) cell `tile` covers, in WORLD coordinates, given the device
/// factor. Used to AABB-cull shapes against the tile being painted.
fn tile_world_rect(tile: Tile, factor: f32) -> Rect {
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

/// Read-only inputs shared by every node of one tile's paint walk (bundled so
/// the recursion's signature stays within clippy's argument budget).
struct PaintPass<'a> {
    pool: &'a ShapesPool,
    modifiers: &'a Modifiers,
    /// The tile's world-space cell, for AABB culling.
    tile_world: Rect,
    /// The world→device factor (`viewport.scale × dpr`) — the SAME factor the
    /// tile grid + `world_to_device` use. Drives the 8c.2 sub-pixel leaf skip
    /// (`is_subpixel_leaf`): a leaf whose painted footprint × factor is below one
    /// device pixel is skipped before the recursion reaches it. A snapshot passes
    /// its bake factor (full detail — the bake factor keeps every variant glyph
    /// above 1 px), so the skip stays scale-correct there too.
    factor: f32,
    /// LOD solid-fills flag (matrix §14). Now HELD: derived once per frame in
    /// `render()` from `LodFlags::solid_fills` (`scale < LOD_SOLID_FILLS` WITH
    /// hysteresis) and threaded in, so a scale jittering at the threshold doesn't
    /// flip gradients↔solid every frame. The threshold is the generated constant,
    /// so TS and Rust can't drift. When set, gradients paint as their first stop.
    flatten_gradients: bool,
    /// LOD shadows flag (HELD, same model — `LodFlags::show_shadows`,
    /// `scale >= LOD_SHADOWS` with hysteresis): drop/inner shadows are SKIPPED
    /// when off. Layer blur is NOT gated — it changes the shape's own appearance
    /// materially (TS parity: BaseShape.applyNodeEffects filters only shadow
    /// kinds, keeps blur).
    show_shadows: bool,
    /// The viewport zoom factor WITHOUT dpr — the slice marker pass divides
    /// its SCREEN-pixel (CSS px) constants by this to get world units, so the
    /// dashed outline stays screen-stable across zoom AND reads the same
    /// logical size on any dpr (TS parity: SliceShape.ts divides by
    /// `viewport.scale` only; PixiJS resolution handles dpr — matrix §1
    /// "w px ekranu"). B.6.
    screen_scale: f32,
    /// Decoded image assets, keyed by interned asset id (C.5). A `Kind::Image`
    /// node resolves its `ImageRef.asset_id` here; a miss (no asset registered
    /// yet, or a decode failure) paints the gray placeholder. The `wasm_api`
    /// asset channel owns the store + the decode-on-first-paint pre-pass and
    /// passes a read-only provider in; tests pass an `EmptyImageProvider`.
    images: &'a dyn ImageProvider,
    /// Rendered variant snapshots, keyed by interned variant id (C.7). A
    /// `Kind::Instance` node resolves its `instance_variant` here; a miss (no
    /// snapshot baked yet, or a missing/unresolvable variant) paints nothing.
    /// The `wasm_api` layer owns the `InstanceCache` + snapshot pre-pass and
    /// passes a read-only provider in; tests pass an `EmptyInstanceProvider`.
    instances: &'a dyn InstanceProvider,
    /// TILE-LOCAL RECURSION PRUNE (C.8): the `relevant` id set for this tile —
    /// `grid.ids_in(tile)` ∪ their ancestors (see `relevant_ids_for_tile`). The
    /// DFS recurses into a child C iff `relevant.contains(C)`, so a subtree with
    /// no candidate inside it is never walked. `None` disables the prune (the
    /// full-subtree walk): instance snapshots want the whole variant, and the
    /// unit tests have no grid. The per-node DRAW gate (reach-inflated AABB ∩
    /// tile) is UNCHANGED regardless — pruning only skips recursion.
    relevant: Option<&'a HashSet<u32>>,
    /// The font registry (B.1). Threaded so `paint_text` can resolve list-marker
    /// prefixes (B.6); the glyph runs themselves are already shaped into the
    /// cached `Paragraph`s, so paint reuses those blobs without touching fonts.
    fonts: &'a FontStore,
    /// PER-NODE LAID-OUT TEXT (B.1). A `Kind::Text` node resolves its CachedText
    /// here; a miss (not yet laid out / greeked) paints nothing. The layout
    /// itself runs ONCE in the `wasm_api` render PRE-PASS — `paint_text` NEVER
    /// lays out, it only blits the cached paragraphs (the speed mechanism).
    text_layout: &'a dyn TextLayoutProvider,
    /// PATH GEOMETRY LOD (8c.3): the held zoom-band doubled-area threshold for
    /// Visvalingam-Whyatt path simplification. A `Kind::Path` node's FILL
    /// silhouette drops every precomputed-weight vertex below this cutoff (pure
    /// O(n) filter over the cached weights), so a >100-vertex pen-drawn path
    /// tessellates fewer segments when zoomed far enough out that the dropped
    /// detail is sub-pixel. `0.0` (the normal-zoom / golden value) is the identity
    /// — no vertex is dropped, so the painted path is byte-identical to the full
    /// one. Held with hysteresis in `render()` (mirrors the other LOD flags), so a
    /// scale jittering at a band edge doesn't pop vertices in/out. Consumed ONLY by
    /// the fill silhouette: strokes/clips/shadows/snapshots keep the EXACT contour.
    path_simplify_area: f32,
    /// EFFECT-LEAF SNAPSHOT CACHE (8d.1). The per-frame baked-snapshot provider: a
    /// HIT for an eligible effect leaf is BLITTED (one image draw) instead of
    /// rebuilding the live drop/inner-shadow filter chain in EVERY tile the leaf
    /// touches — the biggest single perf win on the shadow-heavy effects-2k scene.
    /// The render pre-pass bakes each eligible visible leaf into the `SnapshotPool`
    /// and exposes the extracted images here; a MISS (ineligible, over the 4096²
    /// cap, gesturing, or no pre-pass — instance snapshots + unit tests pass
    /// `EmptyEffectSnapshotProvider`) falls through to the unchanged live path, so
    /// behavior is byte-identical when the cache is absent.
    effect_snapshots: &'a dyn EffectSnapshotProvider,
    /// INTERACTION FAST-MODE (B1, Penpot `is_fast_mode()` parity). `true` ONLY
    /// while a pan/zoom/drag is in flight; the tile raster then SKIPS the expensive
    /// per-frame work that Penpot also skips during a gesture — drop + inner shadows
    /// (the live image-filter chain), layer-blur `save_layer`s, and edge anti-
    /// aliasing on fills/strokes (threaded into `skia_paint`). Gradients stay (cheap),
    /// group-composition (opacity/blend) layers stay (correctness, not a perf-only
    /// effect). When motion STOPS the settle re-tile re-bakes at full fidelity, so
    /// this is `false` at rest — every golden (rendered at rest) stays byte-identical,
    /// and an effect leaf only ever skips its shadows for the brief window the user is
    /// actively moving. A snapshot bake always passes `false` (it IS the crisp result
    /// a settled tile blits).
    fast_mode: bool,
}

// ── Slice marker (B.6) — TS parity source: SliceShape.ts ─────────────────────
// The dashed outline is an INTERNAL painting rule, not wire data: the wire
// sends no fills/strokes for slices, and the marker pass ignores any that
// arrive. All constants are SCREEN pixels (CSS px — matrix §1 "w px ekranu"):
// at zoom 2× a dash still reads as 10 CSS px, and on a dpr-2 display it spans
// 20 device px exactly like today's PixiJS output (which divides by
// `viewport.scale` only; resolution handles dpr). Each constant is divided by
// the zoom factor (NOT ×dpr) before drawing in world/local space.

/// SliceShape.ts `SLICE_OUTLINE_COLOR` — subtle gray, readable but
/// unobtrusive on the default canvas.
const SLICE_OUTLINE_COLOR: Color = Color::new(0xFF_BB_BB_BB);
/// SliceShape.ts `SLICE_DASH_PX` / `SLICE_GAP_PX` / `SLICE_THICKNESS_PX` /
/// `SLICE_CORNER_RADIUS_PX` — device-pixel sizes.
const SLICE_DASH_PX: f32 = 10.0;
const SLICE_GAP_PX: f32 = 5.0;
const SLICE_THICKNESS_PX: f32 = 1.0;
const SLICE_CORNER_RADIUS_PX: f32 = 6.0;

/// Paint a slice's screen-stable dashed rounded outline — the ONLY thing a
/// slice paints (no fills, no effects; no LOD rule either — it's a marker, so
/// it keeps painting at any zoom, matching TS where only labels have LOD).
///
/// v2 KILLS the TS hand-tessellation (helpers.ts `drawDashedRoundedPath`:
/// KAPPA quarter-circle cubics + per-segment dash walking + tangent-tail
/// tapers, matrix §1 — "Cała ręczna tessellacja znika"): one rounded-rect
/// path + Skia `dash_path_effect` over the nominal contour (the D7 dash
/// machinery from `render/strokes.rs`).
///
/// DETERMINISTIC DASH ORIGIN: `PathBuilder::add_rrect(rrect, CW, Some(0))` —
/// start_index 0 is the LEFT END OF THE TOP EDGE (just past the TL arc; Skia
/// `RRectPointIterator` point 0 = `(left + tl.rx, top)`), winding clockwise,
/// and `(index & 1) != (dir == CW)` means the contour opens with the top-edge
/// LINE. Phase 0 therefore starts the first dash at a fixed, symmetric spot —
/// no phase correction (matrix §1, slice row). The dash pattern is measured
/// along the path in LOCAL space, so it is identical in every tile (no seams)
/// and under any pan.
fn draw_slice_marker(
    canvas: &Canvas,
    eff: &EffectiveLocal,
    world_opacity: f32,
    screen_scale: f32,
    anti_alias: bool,
) {
    // TS parity: SliceShape.redraw bails on a degenerate box.
    if eff.w <= 0.0 || eff.h <= 0.0 || screen_scale <= 0.0 {
        return;
    }
    let inv = 1.0 / screen_scale;
    // The fixed 6-device-px radius still respects the Figma per-edge clamp so
    // a tiny slice degrades like every other rounded rect.
    let radii = clamp_radii_figma(eff.w, eff.h, [SLICE_CORNER_RADIUS_PX * inv; 4]);
    let rrect = rrect_with_radii(Rect::from_wh(eff.w, eff.h), radii);
    let path = PathBuilder::new()
        .add_rrect(rrect, PathDirection::CW, Some(0))
        .detach();

    let mut paint = Paint::default();
    paint.set_anti_alias(anti_alias);
    paint.set_color(SLICE_OUTLINE_COLOR);
    // Same accumulated-ancestor-opacity chain as fills/strokes; the marker
    // itself is fully opaque (TS draws it at alpha 1).
    paint.set_alpha_f(paint.alpha_f() * world_opacity);
    let intervals = [SLICE_DASH_PX * inv, SLICE_GAP_PX * inv];
    set_stroke_geometry(
        &mut paint,
        SLICE_THICKNESS_PX * inv,
        Some(DashPattern { intervals: &intervals, phase: 0.0 }),
    );
    canvas.draw_path(&path, &paint);
}

/// Draw every VISIBLE fill of one shape into `canvas` (whose matrix already
/// carries the tile transform AND the shape's world matrix) in LOCAL space.
///
/// ORDER (parity matrix §2 "kolejność" — anti-regression vs PixiJS): fills
/// paint in ARRAY order, bottom-to-top, each with ITS OWN blend mode. Never
/// grouped by blend mode — PixiJS batches same-blend fills together (a known
/// gap), which reorders e.g. `[multiply, normal]` and changes the composite.
///
/// GEOMETRY: one `silhouette` path per shape (geometry.rs — the single LOCAL
/// outline source: Figma corner clamp, squircle, ellipse, bezier), shared by
/// all its fills. Built fresh per shape per tile — threading the mutable
/// `SilhouetteCache` through the walk is deferred perf work (C.8), noted
/// there. Kinds without fillable data (a line without points) yield no path
/// and skip naturally.
///
/// STROKE-ONLY KINDS (B.5): fills are SUPPRESSED on line/arrow — TS parity
/// (LineShape/ArrowShape draw strokes only); their silhouette is an OPEN
/// polyline, and a fill paint would have Skia implicitly close + fill the
/// contour, painting a region PixiJS never painted.
///
/// KNOWN SCOPE EDGE (owned by the `path` kind's parity pass): `skia_paint`
/// resolves gradient geometry against `eff.w`/`eff.h`. For line/arrow that IS
/// the contract (B.5 decision — the engine transform box, the same box TS's
/// BaseShape gradient strokes resolve against); for the `path` kind the
/// silhouette's bounds may not equal the box — decided when path painting
/// gets its parity pass.
///
/// OPACITY CHAIN: `skia_paint` folds `color alpha × fill.opacity` into the
/// paint (solid: into the color; gradient: as the paint's shader-multiplying
/// alpha); the accumulated node opacity multiplies ON TOP via
/// `alpha_f × world_opacity` — replicating the pre-B.3 chain
/// `color.a × fill.opacity × world_opacity` for solids and extending it to
/// gradients.
fn draw_shape_fills(
    canvas: &Canvas,
    s: &Shape,
    eff: &EffectiveLocal,
    world_opacity: f32,
    flatten_gradients: bool,
    anti_alias: bool,
    path_simplify_area: f32,
) {
    if matches!(s.kind, Kind::Line | Kind::Arrow) {
        return; // stroke-only kinds — see the doc note above
    }
    if !s.fills.iter().any(|f| f.visible) {
        return; // cheap skip before building the silhouette
    }
    // GEOMETRY LOD (8c.3): the FILL silhouette is the one consumer of path
    // simplification — `silhouette_lod` drops sub-threshold path vertices (0.0 =
    // full path for every non-path kind and at normal zoom). Strokes/clips/shadows
    // keep the exact contour (they call the full `silhouette`).
    let Some(path) = silhouette_lod(s, eff, path_simplify_area) else {
        return;
    };
    for fill in s.fills.iter().filter(|f| f.visible) {
        let mut paint =
            skia_paint(&fill.paint, fill.opacity, eff.w, eff.h, flatten_gradients, anti_alias);
        paint.set_blend_mode(skia_blend(fill.blend_mode));
        paint.set_alpha_f(paint.alpha_f() * world_opacity);
        canvas.draw_path(&path, &paint);
        // PAINT BREAKDOWN: a flattened gradient paints as a solid (its first stop),
        // so it costs like a solid — attribute it as solid when `flatten_gradients`.
        let is_gradient = !flatten_gradients
            && !matches!(fill.paint, crate::scene::paint_data::Paint::Solid { .. });
        crate::metrics::with_paint(|p| {
            if is_gradient {
                p.gradient_fills = p.gradient_fills.saturating_add(1);
            } else {
                p.solid_fills = p.solid_fills.saturating_add(1);
            }
        });
    }
}

/// Paint a leaf's BODY (fills then strokes) into `canvas` for the effect-leaf
/// snapshot cache (8d.1), at FULL opacity and FULL detail (no LOD flatten, no path
/// simplify). This is the body portion of the live paint sequence the bake
/// reproduces between drop shadows (under) and inner shadows (over) — `effect_cache::
/// bake_effect_leaf` calls it so the cached snapshot is visually equal to the live
/// path. Node opacity rides on the BLIT, so the bake stays opacity-neutral.
pub(crate) fn draw_shape_fills_and_strokes_for_cache(
    canvas: &Canvas,
    s: &Shape,
    eff: &EffectiveLocal,
) {
    // Full detail: flatten_gradients = false, anti_alias = true, path_simplify_area
    // = 0.0 (identity). A cache bake is full-fidelity by definition (it's the crisp
    // snapshot a settled tile blits), so it never takes the fast-mode AA-off path.
    draw_shape_fills(canvas, s, eff, 1.0, false, true, 0.0);
    draw_shape_strokes(canvas, s, eff, 1.0, false, true);
}

/// Effective overlapping drawables in `id`'s subtree, capped at 2 — the only
/// distinction the group-opacity alpha-layer decision needs: 0/1 means the parent's
/// `opacity` folds down per-drawable exactly (no layer), >= 2 means the subtree MUST
/// be isolated into one layer or overlapping children leak through each other.
/// Short-circuits the instant the count reaches 2.
///
/// Bias is ONE-DIRECTIONAL (it can only OVER-count, never under): a child that pushes
/// its OWN whole-scope composition layer — own `opacity < 1` or a real blend
/// (≠ `PassThrough`/`Normal`) — flattens to exactly ONE composite before the parent
/// sees it, so it counts as 1; everything else recurses to its ACTUAL count. A
/// `Kind::Text` node returns the cap (its kerned glyphs self-overlap, so per-glyph
/// alpha is wrong — Flutter #122266). Clip and drop/inner shadows do NOT push a
/// whole-scope layer here, so they are NOT treated as self-isolating — they recurse
/// (a layer-blur child also isolates, but we conservatively recurse it: at worst a
/// needless parent layer). So the only possible error is a NEEDLESS `save_layer`
/// (slow but correct), never an elided layer that was needed (the leak).
fn effective_drawables(pool: &ShapesPool, id: u32) -> usize {
    let Some(s) = pool.get(id) else {
        return 0;
    };
    if !s.visible {
        return 0;
    }
    if matches!(s.kind, Kind::Text) {
        return 2;
    }
    let mut count = s.fills.iter().filter(|f| f.visible).count()
        + s.strokes.iter().filter(|st| st.visible && st.width > 0.0).count();
    if count >= 2 {
        return 2;
    }
    for &child in pool.children_of(id) {
        let Some(c) = pool.get(child) else {
            continue;
        };
        if !c.visible {
            continue;
        }
        let self_isolating =
            c.opacity < 1.0 || !matches!(c.blend_mode, BlendMode::PassThrough | BlendMode::Normal);
        count += if self_isolating {
            1
        } else {
            effective_drawables(pool, child)
        };
        if count >= 2 {
            return 2;
        }
    }
    count
}

/// Recursively paint a shape and its subtree into the tile canvas.
///
/// * `pass` — the walk-wide read-only inputs (pool, modifiers, tile cell,
///   LOD flatten flag).
/// * `parent_matrix` — the parent's accumulated WORLD matrix (D10: matrices
///   compose hierarchically; includes any dragged ancestor's overlay).
/// * `world_opacity` — accumulated ancestor opacity (multiplicative).
///
/// The node's WHOLE scope — body, clip, children — runs under one
/// `save()` + `concat(local)`, so a frame's clip naturally rotates with the
/// frame and bounds its subtree; `restore()` pops both matrix and clip when
/// the DFS leaves the node. Geometry is drawn in LOCAL space (0, 0, w, h) —
/// the canvas matrix carries placement.
fn paint_subtree(
    canvas: &Canvas,
    pass: &PaintPass,
    id: u32,
    parent_matrix: &Matrix,
    world_opacity: f32,
) {
    let Some(s) = pass.pool.get(id) else {
        return;
    };

    // Skip invisible subtrees entirely (children inherit invisibility).
    if !s.visible {
        return;
    }

    // METRICS (8a.1): count this node as VISITED by the per-tile paint walk —
    // summed over every painted tile this frame. The number that validates the
    // tiling hypothesis (must stay ~flat as scene size grows). Counted AFTER the
    // existence + visibility checks, so it tracks nodes the DFS actually
    // processes; the recursion is `relevant`-pruned by the caller, so a subtree
    // with no candidate in the tile is never reached here.
    crate::metrics::bump_paint_walk_nodes();

    let eff = pass.modifiers.effective_local(s);
    let local = local_matrix(s, &eff);
    let world_matrix = *parent_matrix * local;
    let next_opacity = world_opacity * s.opacity;

    // ── C.4 GROUP COMPOSITION (D2 flatten-opacity + D4 pass-through) ──────────
    // A container (a node WITH children) composes its subtree as a UNIT under
    // two conditions, each pushing ONE `save_layer` around the whole scope
    // (own fills/strokes + children + inner shadows):
    //
    //   D2 flatten-opacity (Figma "nested layer opacity"): when the container's
    //   opacity < 1, the layer's alpha halves the FLATTENED result, so
    //   overlapping children do NOT show through one another (the layer makes
    //   the group one half-transparent sheet). Without it, each child's paint
    //   alpha is multiplied independently (the B.7 baseline this REPLACES) and
    //   overlaps composite wrong.
    //   OPTIMIZATION (Flutter `Layer.alpha`): a container that is a SINGLE
    //   drawable — 0 or 1 direct child AND no own visible fill/stroke — needs
    //   no layer: there's nothing to flatten against, so propagating alpha down
    //   the normal chain produces identical pixels. Pinned by a golden-equality
    //   test against the always-layer path. (Disjoint-children detection is the
    //   richer Flutter opt; costly, so v1 stops at the single-drawable case.)
    //
    //   D4 container blend: `blend_mode == PassThrough` (the wire default for a
    //   "normal" frame/section — see DeltaSerializerV2 `coreBlendMode`) means NO
    //   isolation — children blend against the backdrop BENEATH the container
    //   (just recurse, each child carries its own blend). A REAL blend
    //   (multiply/screen/…) isolates the subtree into one unit that composites
    //   with that blend against the backdrop → a layer whose paint carries the
    //   Skia blend. `Normal` (byte 1) means ISOLATE-without-blend (a plain
    //   layer); the wire never produces it on a container today (normal →
    //   pass-through), so the explicit force-normal-isolation case is the
    //   DEFERRED model-change follow-up — but the dispatch below handles it
    //   correctly regardless (PassThrough → no layer; anything else → layer).
    //   For a LEAF, a real node-level blend likewise isolates it as a unit
    //   (leaf `Normal` → no layer; per-fill blends are already handled in B.3).
    //
    // INTERACTION: opacity < 1 AND a real blend ⇒ ONE combined layer carrying
    // both the alpha and the blend on its paint (never two stacked layers).
    //
    // CONTAINER DEFINITION (cross-link — keep consistent): here "container" =
    // a node WITH children (structural). The wire's container→pass-through
    // blend mapping (`DeltaSerializerV2.coreBlendMode`) defines it by KIND
    // (frame || section) instead. The two converge today (only frame/section
    // hold children), but if a new container KIND is added it must be reflected
    // in BOTH places — `coreBlendMode`'s kind list AND any kind-specific
    // container logic here — or a "normal" container would isolate-instead-of-
    // pass-through (or vice versa).
    let is_container = !pass.pool.children_of(id).is_empty();
    // GROUP OPACITY = isolation (SVG/CSS semantics: render the subtree to one offscreen
    // layer, then composite it at the alpha). The layer can be safely ELIDED — folding
    // the opacity per-drawable down the normal chain — only when the whole SUBTREE is a
    // single drawable (`effective_drawables <= 1`). Counting DIRECT children was the #5
    // bug: a lone child that is itself a multi-drawable sub-group leaked (its
    // overlapping leaves each took the alpha independently → the overlap doubled).
    let needs_alpha_layer =
        is_container && s.opacity < 1.0 && effective_drawables(pass.pool, id) > 1;
    // D4: PassThrough (container default) and Normal-on-a-LEAF need no blend
    // layer; any other blend (a real blend on any kind, or an explicit Normal
    // ISOLATION on a container — the deferred model-change follow-up) gets one.
    let needs_blend_layer = !matches!(s.blend_mode, BlendMode::PassThrough | BlendMode::Normal);
    let needs_group_layer = needs_alpha_layer || needs_blend_layer;
    // When the group layer carries the opacity, it fades the FLATTENED result by the
    // FULL ACCUMULATED opacity (`next_opacity` = ancestor × own, set on the layer
    // below), so the body + children paint OPAQUE (1.0): overlapping children flatten
    // correctly, AND a faded ANCESTOR reaches this layer instead of folding per-leaf
    // into the children (the nested-group-opacity bleed). Without an alpha layer (a
    // single drawable, no overlap) the normal chain folds `next_opacity` per drawable,
    // which is exact for one drawable.
    let body_opacity = if needs_alpha_layer { 1.0 } else { next_opacity };
    let child_opacity = body_opacity;

    // Whether THIS node's body draws: its world AABB (the local rect mapped
    // through the composed matrix — rotation-exact), inflated by the shape's
    // PAINTED reach (stroke outset + effect padding + arrowhead reach — the
    // indexing twin uses the same `painted_outset`, see the module
    // PAINTED-REACH CULL note), must intersect the tile.
    // A NON-clipping frame still recurses even if its own body misses the
    // tile — a child may land inside. Closed-interval overlap, NOT
    // `Rect::intersects` (which is false for empty rects): a horizontal
    // line/arrow legitimately has h = 0 (its transform box is the points'
    // bbox), and the tile-INDEXING twin (`world_to_tiles`) DOES schedule a
    // zero-extent AABB onto its tile — the cull must agree or the shape's
    // stroke never paints. The outset is in local = world units (ancestor
    // scale is 1 on the wire) and the reach is rotation-invariant (a uniform
    // band), so inflating the mapped AABB is exact.
    let reach = painted_outset(s);
    let aabb = world_matrix
        .map_rect(shape_rect(&eff))
        .0
        .with_outset((reach, reach));
    let intersects = rects_touch(aabb, pass.tile_world);

    let clips = matches!(s.kind, Kind::Frame) && s.clip_content;

    // EARLY-OUT: a clipping frame whose mapped AABB misses the tile bounds its
    // ENTIRE subtree (children are clipped to the body, which is a subset of
    // the reach-inflated AABB; the frame's OWN stroke/shadow overhang is
    // inside the inflation), so nothing inside can paint into this tile —
    // skip the recursion.
    if clips && !intersects {
        return;
    }

    // Enter the node's coordinate space. The canvas already carries the tile
    // transform (and the ancestors' matrices, concat'd by the recursion), so
    // CONCAT — never set_matrix — preserves it.
    canvas.save();
    canvas.concat(&local);

    // GROUP COMPOSITION LAYER (C.4 — D2/D4): pushed OUTSIDE the blur layer so a
    // group's opacity/blend applies to the FINAL (already-blurred) result. One
    // layer carries both the alpha and any real blend.
    if needs_group_layer {
        let mut layer_paint = Paint::default();
        if needs_alpha_layer {
            layer_paint.set_alpha_f(next_opacity.clamp(0.0, 1.0));
        }
        if needs_blend_layer {
            // PassThrough/Normal are filtered out above; skia_blend maps the
            // real blend. (Normal would map to SrcOver — a plain isolation
            // layer — but the wire never reaches here with Normal today.)
            layer_paint.set_blend_mode(skia_blend(s.blend_mode));
        }
        tracked_save_layer(canvas, &layer_paint);
    }

    // LAYER BLUR (C.1): one save_layer per visible blur effect, wrapping the
    // node's WHOLE scope — shadows, body, AND children (see the module
    // BLUR-CHILDREN DECISION note: PixiJS puts the filter on the root
    // container which holds the child container, so children blur today).
    // Pushed even when the body misses the tile — a child inside the tile
    // must still paint blurred. NOT LOD-gated (blur ≠ shadow). Counted into the
    // same per-frame save_layer tally as the D2/D4 layers (step 1b telemetry).
    //
    // FAST-MODE (B1, Penpot `skip_effects`): a layer blur's `save_layer` + Gaussian
    // image filter is one of the heaviest per-frame costs, so it is SKIPPED while a
    // pan/zoom/drag is in flight. `blur_layers` stays 0, so the matching `restore()`
    // loop below pops nothing — the node paints sharp (un-blurred) for the brief
    // motion window, then the settle re-bake restores the blur at full fidelity.
    // EFFECT-LEAF CACHE eligibility — computed HERE (before the blur push) so a
    // cached leaf SKIPS the live `push_layer_blurs`: its layer blur is now baked
    // INTO the snapshot (`bake_effect_leaf`), so applying it live too would
    // double-blur AND re-introduce the per-tile clipping (the rectangular-blob bug +
    // the 3.3ms/tile flush). The full eligibility doc is on the blit below.
    // NOTE: a cached snapshot IS used during fast-mode (no `!fast_mode` term). The
    // snapshot is pre-baked (drop+inner shadows + layer blur baked in), so blitting
    // it is ONE cheap texture draw — NOT the expensive live filter chain fast-mode
    // exists to skip. Dropping it during a gesture only to re-show it at rest is what
    // made effects FLICKER on every pan/zoom ("blur, no blur, blur"); keeping the
    // cheap blit holds the effect steady through motion (a zoom blits the last-baked
    // step stretched — slightly soft, never absent). Only an UNCACHED effect leaf
    // (no snapshot — e.g. a frame WITH children) still drops live in fast-mode.
    let effect_cached = intersects
        && pass.show_shadows
        && should_cache_effect_leaf(s, pass.pool, pass.modifiers)
        && pass.effect_snapshots.effect_snapshot(id).is_some();

    // A CACHED leaf skips the live blur (baked into its snapshot, blitted below).
    // Otherwise apply it LIVE — INCLUDING in fast-mode. The tile bake writes the
    // CACHE, so dropping the blur here bakes a blur-LESS tile that persists until the
    // settle re-bake → the "blur, no blur" FLICKER on every pan/zoom. Penpot keeps
    // cached tiles full-fidelity (it only drops effects on a transient target it
    // never caches); we have no transient path, so the bake stays full-fidelity and
    // motion-speed comes from the stale-blit + the per-frame tile-bake cap instead.
    let blur_layers = if effect_cached {
        0
    } else {
        push_layer_blurs(canvas, s)
    };
    bump_save_layer_count(blur_layers as u32);
    crate::metrics::with_paint(|p| {
        p.blur_layers = p.blur_layers.saturating_add(blur_layers as u32)
    });
    // METRICS (8d.1): the layer-blur `save_layer`s are NOT counted as effect
    // re-bakes — `effect_rebakes` now counts actual snapshot bakes in the
    // effect-leaf cache pre-pass (`engine::bake_effect_leaves`), and a layer blur
    // wraps the node's whole scope live (it's not cached by the leaf path). The
    // save-layer tally above still tracks the group-composition + blur layers.

    // EFFECT-LEAF SNAPSHOT CACHE (8d.1): an eligible effect leaf with a baked
    // snapshot this frame is BLITTED ONCE — drop shadows + body (fills/strokes) +
    // inner shadows in a single image draw — instead of rebuilding the live filter
    // chain in EVERY tile it touches. The blit replaces the whole drop→body→inner
    // sequence below (and the separate inner-shadow pass after the child loop), so
    // an `effect_cached` leaf skips them. A MISS (ineligible, over the 4096² cap,
    // gesturing, or no pre-pass) leaves `effect_cached` false → the live path runs
    // unchanged. The eligibility gate excludes containers/image/text/instance/slice
    // and a gesturing leaf, so a cached leaf's body is exactly fills+strokes —
    // matching what `bake_effect_leaf` reproduced.
    // FAST-MODE (B1): a cached effect-leaf snapshot BAKES IN the drop + inner shadows
    // (+ the layer blur), and blitting it is ONE texture draw — cheap enough to keep
    // ON during a gesture. We deliberately DO blit it in fast-mode (the `!fast_mode`
    // term was removed from `effect_cached` above): dropping the cheap cached effect
    // only to re-show it at rest is exactly the per-motion FLICKER the user reported.
    // Only an UNCACHED effect (no snapshot) still falls to the live path, which is
    // gated below to fills/strokes only in fast-mode (the expensive filter stays off).

    // BACKGROUND BLUR (C.6): a backdrop node's OWN body (fills/strokes/shadows)
    // is NOT baked into any tile — it reads the composited backdrop beneath it,
    // which a tile never holds, so it's painted in the SCREEN-SPACE
    // `draw_backdrop_pass` after the blit (see effects.rs). Skipping the body here
    // keeps the sharp (un-frosted) fill out of the tile texture. The node's clip +
    // children walk still run below (a backdrop node may be a non-clipping frame
    // with children — those are normal tile content). v1: backdrop nodes are
    // typically leaf frosted panels, so the body is the whole node.
    let is_backdrop = is_backdrop_node(s);

    if intersects && !is_backdrop {
        // PAINT BREAKDOWN: this node paints its body into this tile — tally its kind.
        bump_paint_kind(&s.kind);
        if matches!(s.kind, Kind::Slice) {
            // SLICE (B.6): a dedicated marker pass INSTEAD of fills/strokes —
            // the dashed outline is an internal painting rule (the wire sends
            // no fills/strokes for slices; any that arrive are ignored). A
            // slice paints no effects either — it's a marker.
            draw_slice_marker(canvas, &eff, body_opacity, pass.screen_scale, !pass.fast_mode);
        } else if effect_cached {
            // CACHE HIT: one blit of the pre-baked shape+effects snapshot,
            // positioned by the canvas's world matrix, with node opacity folded in.
            // No live filter chain is built this tile (the whole win).
            let snapshot = pass
                .effect_snapshots
                .effect_snapshot(id)
                .expect("checked in effect_cached");
            blit_effect_leaf(canvas, snapshot, s, &eff, body_opacity);
        } else {
            // Drop shadows UNDER the body (TS parity: shadow containers sit
            // before the main graphics), LOD-gated. InnerShadow (C.2) and
            // BackgroundBlur (C.6) are skipped inside.
            // OPACITY: `body_opacity` — the ancestor accumulation WITHOUT this
            // node's own factor when a D2 alpha layer is consuming it (the
            // layer applies s.opacity once on the flattened result), else the
            // full per-drawable chain (`next_opacity`).
            // Drop shadows render in the bake REGARDLESS of fast-mode — a cached tile
            // must be full-fidelity, else a gesture bakes a shadow-less tile that
            // persists until settle (the flicker). Only `show_shadows` (LOD) gates it.
            if pass.show_shadows {
                draw_drop_shadows(canvas, s, &eff, body_opacity);
            }
            // IMAGE (C.5): an image node paints its decoded asset (or the gray
            // placeholder when unregistered) UNDER its fills/strokes — TS
            // parity: ImageLoader adds the sprite, then `drawFillsAndStrokes`
            // paints over it. The asset resolves via `pass.images`; fit + mask
            // + mipmaps live in `render/images.rs`.
            if matches!(s.kind, Kind::Image) {
                if let Some(image) = &s.image {
                    draw_image(
                        canvas,
                        &eff,
                        pass.images.image(image.asset_id),
                        image.fit,
                        s.corner_smoothing,
                        body_opacity,
                    );
                    crate::metrics::with_paint(|p| {
                        p.image_draws = p.image_draws.saturating_add(1)
                    });
                }
            }
            // INSTANCE (C.7, §14.5): an instance node paints its active variant's
            // SNAPSHOT (rendered once to an offscreen surface in the render
            // pre-pass) at the instance ORIGIN, at the variant's natural size —
            // TS parity: InstanceRenderer puts a Sprite of the variant texture at
            // the instance's childContainer (0,0). The snapshot resolves via
            // `pass.instances`; a missing/unresolved variant paints nothing.
            // An instance has no own fills/strokes/effects/children (a frame with
            // the `instance` component carries none on the wire), so the fill/
            // stroke passes below are no-ops and the child loop is empty.
            if matches!(s.kind, Kind::Instance) {
                if let Some(variant) = s.instance_variant {
                    draw_instance(canvas, pass.instances.variant_snapshot(variant), body_opacity);
                }
            }
            draw_shape_fills(
                canvas,
                s,
                &eff,
                body_opacity,
                pass.flatten_gradients,
                // FAST-MODE (B1): edge AA off while moving (Penpot `antialias =
                // !fast_mode`); on at rest so goldens stay byte-identical.
                !pass.fast_mode,
                pass.path_simplify_area,
            );
            // TEXT (B.1): blit the node's already-laid-out paragraphs. The
            // EXPENSIVE layout ran ONCE in the render pre-pass and is cached by
            // node id; `paint_text` only calls `paragraph.paint()`, clipped to
            // this tile by the canvas — it does NO layout (the speed mechanism).
            // A miss (not yet laid out / greeked this frame) paints nothing.
            // Drawn in node-local space, like fills (the world matrix is on the
            // canvas). `v_offset` is the vertical-align shift — 0.0 in B.1
            // (B.7 fills it). Painted AFTER fills so a text node's fill (e.g. a
            // highlight) sits under the glyphs.
            if matches!(s.kind, Kind::Text) {
                // Text always renders real glyphs at every zoom — there is NO
                // greek-bar fallback (it read as an ugly solid box; reference
                // renderers keep real text instead) and NO sub-pixel LOD cull. At
                // extreme zoom-out a glyph just collapses into a cheap sub-pixel
                // smudge (Skia clips it) — never a box. A cache miss (text not laid
                // out yet) simply paints nothing.
                if let Some(cached) = pass.text_layout.layout(id) {
                    // Vertical-align shift (B.7) — CHEAP, computed here per frame,
                    // NO layout (reads the cached `total_height`). Only a FIXED box
                    // has slack to distribute; auto modes hug content so the box
                    // height tracks the text and vertical-align is a no-op (Figma
                    // semantics). Clamp to >= 0 so overflowing text never shifts up.
                    // Use the EFFECTIVE box height (`eff.h`, modifier-aware) — the
                    // same height the cached layout keyed on — so centering tracks a
                    // live resize gesture instead of lagging on the committed `s.h`.
                    // At rest `eff.h == s.h`, so goldens are unchanged.
                    let v_offset = match s.text.as_ref().map(|t| t.auto_resize) {
                        Some(AutoResize::Fixed) => {
                            match s.text.as_ref().map(|t| t.vertical_align).unwrap_or_default() {
                                VerticalAlign::Top => 0.0,
                                VerticalAlign::Middle => {
                                    ((eff.h - cached.total_height) / 2.0).max(0.0)
                                }
                                VerticalAlign::Bottom => (eff.h - cached.total_height).max(0.0),
                            }
                        }
                        _ => 0.0,
                    };
                    // TEXT DROP SHADOW (B.9): a text node's `silhouette` is None,
                    // so `draw_drop_shadows` (above) casts nothing for it — the
                    // shadow of TEXT is the shadow of its GLYPHS. `paint_text_shadows`
                    // re-paints the cached paragraphs through a `drop_shadow_only`
                    // image-filter layer so the blurred + offset glyph silhouette
                    // lands UNDER the fill/stroke glyphs. LOD-gated like every
                    // other drop shadow (`show_shadows`). Renders in fast-mode too —
                    // a cached tile must carry it (no flicker on motion).
                    if pass.show_shadows {
                        paint_text_shadows(
                            canvas,
                            cached,
                            0.0,
                            0.0,
                            v_offset,
                            &s.effects,
                            body_opacity,
                        );
                    }
                    paint_text(canvas, pass.fonts, cached, 0.0, 0.0, v_offset);
                }
            }
            // Strokes after fills (TS parity — see the module PAINT SCOPE
            // note), and BEFORE the frame clip below: a frame's own stroke
            // straddles its outline, so clipping it to its own bounds would
            // halve it.
            // FAST-MODE (B1): stroke edge AA off while moving (matches the fill pass).
            draw_shape_strokes(canvas, s, &eff, body_opacity, pass.flatten_gradients, !pass.fast_mode);
        }
    }

    // Frame clip: pushed inside this node's matrix scope, so it rotates WITH
    // the frame and bounds the subtree (popped by the restore below).
    //
    // C.3 (re-baseline, matrix §5 "clip Figma-correct: z promieniami/squircle"):
    // route the clip through the SAME `geometry::silhouette` the fills use,
    // instead of a bare `clip_rrect`/`clip_rect`. This fixes today's TS bug
    // where `ClipRegion` masks the child container with a SHARP rect
    // (`traits/ClipRegion.ts:25` is `rect(0,0,w,h)` — radii ignored), AND adds
    // squircle clipping that `clip_rrect` could never express (it has no
    // cornerSmoothing channel). The silhouette reads the gesture-effective
    // `eff` (live size during a resize) and already applies the Figma per-edge
    // corner clamp. For a radius-0 frame `silhouette` returns a plain rect path
    // — `clip_path` over a rect path is equivalent to `clip_rect`, so radius-0
    // clipping (the tile_paint golden's frame) stays binary-identical. AA on
    // the clip matches today's PixiJS mask (anti-aliased fill).
    if clips {
        if let Some(path) = silhouette(s, &eff) {
            canvas.clip_path(&path, skia_safe::ClipOp::Intersect, true);
            crate::metrics::with_paint(|p| p.clips = p.clips.saturating_add(1));
        }
    }

    for &child in pass.pool.children_of(id) {
        // TILE-LOCAL PRUNE (C.8): skip a child subtree that contains no candidate
        // for this tile. `relevant` = candidates ∪ their ancestors, so a child in
        // `relevant` is either a candidate (its own body may be in the tile) or an
        // ancestor of one (must be walked so its clip/matrix reach the candidate).
        // A child NOT in `relevant` has no descendant touching this tile — pruning
        // it is exact, never a missed paint. `None` (snapshots / tests) walks all.
        if let Some(relevant) = pass.relevant {
            if !relevant.contains(&child) {
                continue;
            }
        }
        // SUB-PIXEL LEAF SKIP (8c.2 — geometry LOD): drop a LEAF child whose
        // painted device footprint is below one device pixel at the current
        // scale·dpr. Skipped BEFORE descending, so the child is never visited
        // (paint_walk_nodes drops too). Leaf-only — a sub-pixel container may
        // hold larger descendants, so `is_subpixel_leaf` returns false for it and
        // the recursion proceeds. Per-frame + scale-driven ⇒ the leaf paints
        // again on zoom-in. See the module SUB-PIXEL NODE SKIP note.
        if let Some(child_shape) = pass.pool.get(child) {
            if is_subpixel_leaf(child_shape, pass.pool, pass.factor) {
                continue;
            }
        }
        // `child_opacity` == `body_opacity`: when a D2 alpha layer wraps this
        // subtree, children paint at the ancestor opacity (the layer applies
        // s.opacity once on the flattened group), so overlapping children no
        // longer multiply their alphas independently — that's the flatten.
        paint_subtree(canvas, pass, child, &world_matrix, child_opacity);
    }

    // INNER SHADOWS (C.2): OVER the body AND over the children — TS parity:
    // applyEffects.ts APPENDS each innerShadow container via addChild, so it
    // lands after the graphics AND after ClipRegion's childContainer (a
    // frame's children) — see the effects.rs EFFECT ORDER note. Still inside
    // this node's matrix scope (local space) and inside any clip pushed above,
    // so the SrcIn-clipped shadow can't escape the silhouette. LOD-gated on the
    // same `show_shadows` flag as drops (inner shadows are shadows — matrix:
    // "drop/inner znikają, blur zostaje"). Painted only when this node's own
    // body is in the tile (`intersects`) — the inner shadow is the shape's own
    // silhouette, never a child's. A non-slice kind only (slices are markers).
    // SKIPPED when `effect_cached` — the blit above already baked this leaf's
    // inner shadows OVER its body (a leaf has no children, so there's nothing
    // between the body and the inner shadow that the snapshot misses).
    // Renders in fast-mode too — a cached tile must carry its inner shadow.
    if intersects
        && pass.show_shadows
        && !effect_cached
        && !is_backdrop
        && !matches!(s.kind, Kind::Slice)
    {
        draw_inner_shadows(canvas, s, &eff, body_opacity);
    }

    // Pop the blur layers (each restore composites one blurred layer), then the
    // group composition layer (D2/D4 — composites the flattened/blended unit),
    // then the node's matrix/clip scope.
    for _ in 0..blur_layers {
        canvas.restore();
    }
    if needs_group_layer {
        canvas.restore();
    }
    canvas.restore();
}

/// Paint one tile of the scene into `canvas`.
///
/// Clears the tile to transparent, sets up the world→tile-device transform
/// (`translate(-tile_origin) ∘ scale(scale·dpr)`, NO pan), then walks the pool
/// roots→children DFS painting each shape's fill list — composing each shape's
/// WORLD matrix hierarchically (D10) from its ancestors' local matrices + the
/// `modifiers` drag overlay — gated by mapped-AABB intersection with the tile
/// and honoring frame `clip_content`. The LOD flags (`solid_fills`,
/// `show_shadows`, greeking) are HELD — computed once per frame in `render()`
/// with hysteresis (matrix §14 — Rust-owned) and threaded in via `lod`, so a
/// scale jittering at a threshold doesn't flip them per frame.
///
/// TILE-LOCAL WALK (C.8): `relevant` is the prune set (`grid.ids_in(tile)` ∪
/// ancestors — see `relevant_ids_for_tile`); the DFS only descends into subtrees
/// containing a candidate, so per-tile cost stops scaling with total scene size.
/// `None` walks the full pool (the pre-C.8 behavior; used by the unit tests,
/// which have no grid). The per-node DRAW gate (reach-inflated AABB ∩ tile) is
/// unchanged, so pruning is a pure optimization — same pixels, fewer visits.
#[allow(clippy::too_many_arguments)]
pub fn paint_tile(
    canvas: &Canvas,
    tile: Tile,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    viewport: &Viewport,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    fonts: &FontStore,
    text_layout: &dyn TextLayoutProvider,
    effect_snapshots: &dyn EffectSnapshotProvider,
    lod: LodFlags,
    fast_mode: bool,
    relevant: Option<&HashSet<u32>>,
) {
    let factor = viewport.factor();
    let (col, row) = tile;

    // A fresh tile cell starts fully transparent so the compose blit composites
    // it over whatever is already on screen.
    canvas.clear(Color::TRANSPARENT);

    canvas.save();
    // Map world → this tile's device cell. (No pan — see module note.)
    canvas.translate((-(col as f32) * TILE_SIZE, -(row as f32) * TILE_SIZE));
    canvas.scale((factor, factor));

    let pass = PaintPass {
        pool,
        modifiers,
        tile_world: tile_world_rect(tile, factor),
        factor,
        // HELD LOD flags (computed once per frame in `render()` WITH hysteresis,
        // see render/lod.rs). The held flags replace the old raw per-tile
        // `scale </>= threshold` checks so a flag flip is stable across the
        // dead-band (no gradient↔solid / shadow on↔off / glyphs↔bar thrash).
        flatten_gradients: lod.solid_fills,
        // Drop/inner shadows draw when the held flag is on, off below. Layer blur
        // is NOT gated (changes the shape's own appearance — TS parity).
        show_shadows: lod.show_shadows,
        screen_scale: viewport.scale,
        images,
        instances,
        relevant,
        fonts,
        text_layout,
        // PATH GEOMETRY LOD (8c.3): derive the world-space doubled-area threshold
        // from the held `simplify_paths` flag + this frame's device factor. 0.0
        // when the flag is off (normal/golden zoom) → the fill silhouette draws
        // the full path. A snapshot bake passes `factor = bake_factor` (full
        // detail), so its variants never simplify.
        path_simplify_area: path_simplify_threshold(lod, factor),
        // EFFECT-LEAF SNAPSHOT CACHE (8d.1): the per-frame baked-snapshot provider.
        effect_snapshots,
        // INTERACTION FAST-MODE (B1): threaded from `render()` — true ONLY while a
        // pan/zoom/drag is in flight, so this tile's raster skips shadows/blur/AA.
        fast_mode,
    };

    let identity = Matrix::new_identity();
    for &root in pool.children_of(ROOT_PARENT) {
        // TILE-LOCAL PRUNE (C.8): skip a root subtree with no candidate inside it
        // (mirrors the per-child prune in `paint_subtree`). `None` walks all roots.
        if let Some(relevant) = relevant {
            if !relevant.contains(&root) {
                continue;
            }
        }
        // SUB-PIXEL LEAF SKIP (8c.2) — mirrors the per-child prune in
        // `paint_subtree`: a root-level leaf below one device pixel is dropped
        // before it's visited.
        if let Some(root_shape) = pool.get(root) {
            if is_subpixel_leaf(root_shape, pool, factor) {
                continue;
            }
        }
        paint_subtree(canvas, &pass, root, &identity, 1.0);
    }

    canvas.restore();
}

/// Render ONE variant subtree into `canvas` for an instance snapshot (C.7,
/// §14.5). CTX-AGNOSTIC: the caller provides the canvas (a GPU offscreen surface
/// in `wasm_api`, a raster surface in tests), so this never touches the GPU
/// context — the snapshot cache + surface allocation live in `wasm_api`.
///
/// The variant's body is rendered at the surface ORIGIN: `snapshot_base_matrix`
/// cancels the variant's stored `(x, y)` and applies the bake `factor`, so the
/// variant occupies `(0, 0, w·factor, h·factor)` in surface space and its
/// descendants ride along. The walk reuses the SAME `paint_subtree` as a tile
/// paint, so nested fills/strokes/effects/clips/images all render correctly.
///
/// NESTED INSTANCES (v1 limitation): an instance INSIDE the variant subtree
/// gets an `EmptyInstanceProvider` here, so it snapshots nothing — instance-of-
/// instance nesting isn't supported in v1 (it would need a recursive snapshot
/// pre-pass; deferred). Nested IMAGES render normally via the passed `images`.
/// NO LOD / pan: a snapshot is the variant's full content at bake scale.
#[allow(clippy::too_many_arguments)]
pub fn snapshot_variant(
    canvas: &Canvas,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    images: &dyn ImageProvider,
    fonts: &FontStore,
    variant_id: u32,
    variant_x: f32,
    variant_y: f32,
    factor: f32,
) {
    canvas.clear(Color::TRANSPARENT);
    let pass = PaintPass {
        pool,
        modifiers,
        // A snapshot has no tile cell — the variant's whole content is wanted,
        // so the cull rect spans everything.
        tile_world: Rect::new(f32::MIN, f32::MIN, f32::MAX, f32::MAX),
        // A snapshot bakes the variant at full detail; the bake `factor` keeps
        // every variant element above 1 px, so the sub-pixel skip is inert here
        // (and stays scale-correct rather than disabled).
        factor,
        // A snapshot bakes the variant's full detail (no LOD flatten/skip): it's
        // a fixed-resolution intermediate, not a zoom-dependent tile.
        flatten_gradients: false,
        show_shadows: true,
        screen_scale: 1.0,
        images,
        instances: &crate::render::instances::EmptyInstanceProvider,
        // A snapshot wants the WHOLE variant subtree (no tile prune).
        relevant: None,
        fonts,
        // Text inside an instance snapshot is deferred (v1 limitation, mirrors
        // nested instances) — an empty provider so any variant text paints
        // nothing rather than reaching into the live node's layout cache.
        text_layout: &crate::render::text::EmptyTextLayoutProvider,
        // A snapshot bakes the variant's full path detail (no geometry LOD) —
        // 0.0 is the identity threshold (8c.3).
        path_simplify_area: 0.0,
        // A variant snapshot bakes the variant's full content directly (no nested
        // effect-leaf cache) — an empty provider so every effect leaf inside the
        // variant paints live into the snapshot.
        effect_snapshots: &crate::render::effect_cache::EmptyEffectSnapshotProvider,
        // A snapshot IS the crisp result a settled tile blits — always full fidelity
        // (shadows / blur / AA on), never the fast-mode path.
        fast_mode: false,
    };
    let base = crate::render::instances::snapshot_base_matrix(variant_x, variant_y, factor);
    paint_subtree(canvas, &pass, variant_id, &base, 1.0);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::paint_data::{
        BlendMode, Effect, EffectKind, Fill, GradientStop, Paint as PaintData,
    };
    use crate::scene::shape::{Kind, Shape};
    use crate::testing::{assert_image_close, golden_update_requested};
    use skia_safe::{surfaces, EncodedImageFormat};
    use std::path::PathBuf;

    /// One full-opacity solid fill, or no fill at all when `rgba == 0`
    /// (the test scenes use 0 to mean "unfilled").
    fn solid_fills(rgba: u32) -> Vec<Fill> {
        if rgba == 0 {
            return Vec::new();
        }
        vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: PaintData::Solid { rgba },
        }]
    }

    fn rect(id: u32, parent: u32, x: f32, y: f32, w: f32, h: f32, fill: u32) -> Shape {
        Shape {
            id,
            parent,
            kind: Kind::Rect,
            x,
            y,
            w,
            h,
            fills: solid_fills(fill),
            ..Shape::default()
        }
    }

    fn frame(id: u32, parent: u32, x: f32, y: f32, w: f32, h: f32, fill: u32) -> Shape {
        Shape {
            id,
            parent,
            kind: Kind::Frame,
            x,
            y,
            w,
            h,
            fills: solid_fills(fill),
            ..Shape::default()
        }
    }

    fn golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("tile_paint.png")
    }

    /// The default 512² tile-(0,0) viewport used by every test here.
    fn test_viewport() -> Viewport {
        Viewport {
            tx: 0.0,
            ty: 0.0,
            scale: 1.0,
            dpr: 1.0,
            surface_w: 512.0,
            surface_h: 512.0,
        }
    }

    /// Build a small scene: a clipping frame with a colored body + 2 child rects
    /// (one of which has a per-corner radius), plus a free-standing rounded red
    /// rect. Child coordinates are LOCAL (parent-relative) — their WORLD
    /// positions (frame origin + local) are identical to the original golden
    /// scene, so the committed golden image is unchanged by the local→world
    /// accumulation. All within tile (0,0) at scale 1, dpr 1.
    fn build_scene() -> (ShapesPool, Viewport) {
        let mut pool = ShapesPool::new();
        let vp = test_viewport();

        // Clipping frame (light gray body) at (40,40) 200×200.
        let mut f = frame(1, 0, 40.0, 40.0, 200.0, 200.0, 0xE8E8E8FF);
        f.clip_content = true;
        pool.upsert(f);

        // Child rect (solid blue), LOCAL (80,80) → WORLD (120,120); partly
        // outside the frame — clip trims it.
        pool.upsert(rect(2, 1, 80.0, 80.0, 200.0, 60.0, 0x0D99FFFF));

        // Child rect (solid green), LOCAL (20,20) → WORLD (60,60); fully inside
        // the frame, rounded corners.
        let mut g = rect(3, 1, 20.0, 20.0, 80.0, 80.0, 0x33CC66FF);
        g.corner_radius = [20.0, 0.0, 20.0, 0.0];
        pool.upsert(g);

        // Free-standing rounded red rect, half-opacity (node opacity 0.5).
        let mut r = rect(4, 0, 300.0, 300.0, 150.0, 120.0, 0xFF3344FF);
        r.corner_radius = [30.0; 4];
        r.opacity = 0.5;
        pool.upsert(r);

        (pool, vp)
    }

    use skia_safe::Surface;

    /// Rasterize tile (0,0) of `pool` into a fresh 512² surface and return it.
    fn paint_to_surface(pool: &ShapesPool, modifiers: &Modifiers, vp: &Viewport) -> Surface {
        let mut surface = surfaces::raster_n32_premul((512, 512)).expect("raster surface");
        paint_tile(
            surface.canvas(),
            (0, 0),
            pool,
            modifiers,
            vp,
            &crate::render::images::EmptyImageProvider,
            &crate::render::instances::EmptyInstanceProvider,
            &crate::text::fonts::FontStore::new(),
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::effect_cache::EmptyEffectSnapshotProvider,
            // Seed flags from the test viewport scale (no hysteresis) so the held
            // flags match the old raw `scale </>= threshold` checks exactly.
            crate::render::lod::lod_flags_for(vp.scale),
            false, // fast_mode off — full fidelity
            None,
        );
        surface
    }

    /// Rasterize tile (0,0) with an explicit `fast_mode` flag (B1). At `true` the
    /// tile raster skips drop/inner shadows, layer blur, and edge AA — the
    /// interaction fast path.
    fn paint_to_surface_fast(
        pool: &ShapesPool,
        modifiers: &Modifiers,
        vp: &Viewport,
        fast_mode: bool,
    ) -> Surface {
        let mut surface = surfaces::raster_n32_premul((512, 512)).expect("raster surface");
        paint_tile(
            surface.canvas(),
            (0, 0),
            pool,
            modifiers,
            vp,
            &crate::render::images::EmptyImageProvider,
            &crate::render::instances::EmptyInstanceProvider,
            &crate::text::fonts::FontStore::new(),
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::effect_cache::EmptyEffectSnapshotProvider,
            crate::render::lod::lod_flags_for(vp.scale),
            fast_mode,
            None,
        );
        surface
    }

    /// Read one RGBA pixel (unpremultiplied) from the surface.
    fn read_px(surface: &mut Surface, x: i32, y: i32) -> [u8; 4] {
        let image = surface.image_snapshot();
        let info = skia_safe::ImageInfo::new(
            (1, 1),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let mut px = [0u8; 4];
        assert!(image.read_pixels(
            &info,
            &mut px,
            4,
            (x, y),
            skia_safe::image::CachingHint::Allow
        ));
        px
    }

    /// Per-channel closeness — blend/gradient composites are device-computed
    /// (premul round-trips), so pixel pins carry a small tolerance.
    fn assert_px_close(got: [u8; 4], want: [u8; 4], tol: i16, ctx: &str) {
        for (i, (&g, &w)) in got.iter().zip(want.iter()).enumerate() {
            let d = (g as i16 - w as i16).abs();
            assert!(
                d <= tol,
                "{ctx}: channel {i} differs by {d} (got {got:?}, want {want:?})"
            );
        }
    }

    fn render_to_png() -> Vec<u8> {
        let (pool, vp) = build_scene();
        // `paint_tile` clears the tile to transparent itself; the golden is the
        // tile's own (transparent-background) raster — exactly what the compose
        // step blits over the screen.
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &vp);

        let image = surface.image_snapshot();
        let data = image
            .encode(None, EncodedImageFormat::PNG, None)
            .expect("png");
        data.as_bytes().to_vec()
    }

    #[test]
    fn paint_tile_matches_golden() {
        let png = render_to_png();
        let path = golden_path();
        if golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("paint_tile_matches_golden: wrote baseline to {}", path.display());
            return;
        }
        // A missing golden FAILS (it is committed); regenerate explicitly with
        // UPDATE_GOLDEN=1 — never silently, so a deleted baseline can't pass.
        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        // Raster (no GPU) → near-exact; allow a tiny AA tolerance.
        assert_image_close(&png, &expected, 2, 0.01);
    }

    // ── 8c.2: sub-pixel leaf node skip (geometry LOD) ────────────────────

    #[test]
    fn subpixel_leaf_is_skipped_at_low_scale_and_paints_at_normal_scale() {
        // A 0.6×0.6 world-unit red rect at world (10,10) — a tiny leaf. The
        // bench's flat-100k scene is thousands of these; zoomed far out each
        // maps to a fraction of a device pixel and contributes nothing visible.
        //
        // At the SETTLE scale 0.05 (dpr 1): device footprint = 0.6 × 0.05 =
        // 0.03 px < 1.0 → SKIPPED. The paint walk must never VISIT it
        // (paint_walk_nodes stays 0) and never DRAW it.
        let mut pool = ShapesPool::new();
        pool.upsert(rect(1, 0, 10.0, 10.0, 0.6, 0.6, 0xFF0000FF));

        let low = Viewport { scale: 0.05, ..test_viewport() };
        crate::metrics::reset_frame_metrics();
        let mut surface = surfaces::raster_n32_premul((512, 512)).expect("raster surface");
        paint_tile(
            surface.canvas(),
            (0, 0),
            &pool,
            &Modifiers::new(),
            &low,
            &crate::render::images::EmptyImageProvider,
            &crate::render::instances::EmptyInstanceProvider,
            &crate::text::fonts::FontStore::new(),
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::effect_cache::EmptyEffectSnapshotProvider,
            crate::render::lod::lod_flags_for(low.scale),
            false, // fast_mode off — full fidelity
            None,
        );
        assert_eq!(
            crate::metrics::frame_metrics().paint_walk_nodes,
            0,
            "sub-pixel leaf must not be visited by the paint walk at low scale",
        );
        // Its device pixel (≈ (0.5, 0.5)) is empty — nothing painted.
        assert_eq!(read_px(&mut surface, 0, 0), [0, 0, 0, 0], "sub-pixel leaf not drawn");

        // SAME scene at normal scale 1: the rect now spans 0.6 device px — still
        // below 1 px, so this very small node is skipped at scale 1 too. Bump it
        // to a normal-sized node to prove the skip is reversible / scale-driven.
        let mut pool = ShapesPool::new();
        pool.upsert(rect(1, 0, 100.0, 100.0, 50.0, 50.0, 0xFF0000FF));
        crate::metrics::reset_frame_metrics();
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        assert_eq!(
            crate::metrics::frame_metrics().paint_walk_nodes,
            1,
            "a normal-sized leaf at scale 1 is visited + painted",
        );
        assert_eq!(read_px(&mut surface, 125, 125), [255, 0, 0, 255], "normal leaf drawn");
    }

    #[test]
    fn subpixel_node_with_large_shadow_is_not_skipped() {
        // A 0.6×0.6 leaf at world (10,10), but with a drop shadow radius 100
        // (reach ≈ 100 world units). Its PAINTED footprint = 0.6 + 2·100 ≈ 200.6
        // world px → 200.6 × 0.05 ≈ 10 device px ≫ 1 → must NOT be skipped: the
        // shadow is visible even when the body is sub-pixel.
        let mut s = rect(1, 0, 10.0, 10.0, 0.6, 0.6, 0xFF0000FF);
        s.effects = vec![Effect {
            kind: EffectKind::DropShadow,
            visible: true,
            rgba: 0x000000FF,
            offset: (0.0, 0.0),
            radius: 100.0,
            spread: 0.0,
        }];
        let mut pool = ShapesPool::new();
        pool.upsert(s);

        let low = Viewport { scale: 0.05, ..test_viewport() };
        crate::metrics::reset_frame_metrics();
        let mut surface = surfaces::raster_n32_premul((512, 512)).expect("raster surface");
        paint_tile(
            surface.canvas(),
            (0, 0),
            &pool,
            &Modifiers::new(),
            &low,
            &crate::render::images::EmptyImageProvider,
            &crate::render::instances::EmptyInstanceProvider,
            &crate::text::fonts::FontStore::new(),
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::effect_cache::EmptyEffectSnapshotProvider,
            crate::render::lod::lod_flags_for(low.scale),
            false, // fast_mode off — full fidelity
            None,
        );
        let _ = &mut surface;
        assert_eq!(
            crate::metrics::frame_metrics().paint_walk_nodes,
            1,
            "a tiny node with a large shadow is NOT sub-pixel (reach folds in)",
        );
    }

    #[test]
    fn subpixel_container_with_large_child_is_not_skipped() {
        // CONTAINMENT-SAFETY pin: a 0.6×0.6 sub-pixel FRAME at world (10,10) with
        // a child rect LOCAL (0,0) 50×50 (world (10,10)-(60,60)) — far larger than
        // the parent. The frame's own footprint is sub-pixel at scale 1, but it is
        // a CONTAINER, so it must NOT be skipped: the recursion proceeds and the
        // large child paints. (`is_subpixel_leaf` returns false for any node with
        // children.) The child itself is a normal-sized leaf → painted.
        let mut pool = ShapesPool::new();
        let mut f = frame(1, 0, 10.0, 10.0, 0.6, 0.6, 0);
        f.clip_content = false;
        pool.upsert(f);
        pool.upsert(rect(2, 1, 0.0, 0.0, 50.0, 50.0, 0x00FF00FF));

        crate::metrics::reset_frame_metrics();
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        // The frame (container) AND the child are both visited.
        assert_eq!(
            crate::metrics::frame_metrics().paint_walk_nodes,
            2,
            "a sub-pixel container is walked so its larger child still paints",
        );
        assert_eq!(read_px(&mut surface, 30, 30), [0, 255, 0, 255], "large child drawn");
    }

    #[test]
    fn nested_child_paints_at_accumulated_world_position() {
        // Frame at (100,100) (no clip, no fill), child rect LOCAL (10,10) 50×50
        // → painted at WORLD (110,110)-(160,160), NOT at its raw local coords.
        let mut pool = ShapesPool::new();
        pool.upsert(frame(1, 0, 100.0, 100.0, 200.0, 200.0, 0));
        pool.upsert(rect(2, 1, 10.0, 10.0, 50.0, 50.0, 0xFF0000FF));

        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        assert_eq!(read_px(&mut surface, 130, 130), [255, 0, 0, 255]);
        // The raw local position must be empty (the pre-fix behavior painted here).
        assert_eq!(read_px(&mut surface, 30, 30), [0, 0, 0, 0]);
    }

    #[test]
    fn child_under_rotated_parent_composes_hierarchically_d10() {
        // Parent frame at (0,0) 100×100 rotated 90° (pivot = its center (50,50));
        // child rect LOCAL (150,0) 80×20, rotation 0. D10 (Figma semantics): the
        // child's POSITION rotates with the parent. Local center of child = (190,10) ->
        // rotate 90° CW around (50,50) -> world (90, 190). The child also
        // RENDERS rotated 90°. So pixels at world (90,190)±(10,40) are blue.
        let mut pool = ShapesPool::new();
        let mut f = frame(1, 0, 0.0, 0.0, 100.0, 100.0, 0);
        f.rotation = 90.0;
        pool.upsert(f);
        pool.upsert(rect(2, 1, 150.0, 0.0, 80.0, 20.0, 0x0000FFFF));
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        assert_eq!(read_px(&mut surface, 90, 190), [0, 0, 255, 255]);
        // The OLD engine-math location (child at unrotated (150..230, 0..20),
        // rotated only around its own center) must now be EMPTY:
        assert_eq!(read_px(&mut surface, 190, 40), [0, 0, 0, 0]);
    }

    #[test]
    fn flip_horizontal_mirrors_geometry_about_shape_center() {
        // Rect at (100,100) 80×80 with ONLY the top-left corner rounded (r=40).
        // flip_horizontal mirrors about the vertical center line x=140, so the
        // rounded cut moves to the TOP-RIGHT: the original tl-cut pixel
        // (102,102) becomes painted, and its mirror (178,102) becomes empty.
        let mut pool = ShapesPool::new();
        let mut r = rect(1, 0, 100.0, 100.0, 80.0, 80.0, 0xFF0000FF);
        r.corner_radius = [40.0, 0.0, 0.0, 0.0];
        r.flip_horizontal = true;
        pool.upsert(r);

        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        assert_eq!(read_px(&mut surface, 102, 102), [255, 0, 0, 255]);
        assert_eq!(read_px(&mut surface, 178, 102), [0, 0, 0, 0]);
    }

    #[test]
    fn rotation_and_flip_compose_on_same_shape() {
        // BOTH rotation and flip on one shape: rect at (100,100) 80×80,
        // rotation 90°, flip_horizontal, ONLY the top-left corner rounded
        // (r=40). Local matrix (center c = (40,40)):
        //   T(140,140) · R(90°) · F(-1,1) · T(-40,-40)
        // A local point (px,py) maps step by step:
        //   T(-40,-40): (px-40, py-40)
        //   F(-1,1):    (40-px, py-40)
        //   R(90°), (u,v)→(-v,u): (40-py, 40-px)
        //   T(140,140): (180-py, 180-px)
        // So the rounded LOCAL top-left corner (0,0) lands at WORLD (180,180):
        // the cut shows at the world BOTTOM-RIGHT. Pixel (178,178) samples
        // local ≈ (1.5,1.5) — outside the r=40 arc (distance from (40,40) ≈
        // 54 > 40) → EMPTY. With rotation ONLY (no flip) the same pixel maps
        // to local ≈ (78.5,1.5) — painted — so this pins the flip×rotation
        // COMPOSITION, not either transform alone. The world bottom-left
        // (102,178) maps to local ≈ (1.5,77.5) — an unrounded corner —
        // painted; the center stays painted.
        let mut pool = ShapesPool::new();
        let mut r = rect(1, 0, 100.0, 100.0, 80.0, 80.0, 0xFF0000FF);
        r.rotation = 90.0;
        r.flip_horizontal = true;
        r.corner_radius = [40.0, 0.0, 0.0, 0.0];
        pool.upsert(r);

        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        assert_eq!(read_px(&mut surface, 178, 178), [0, 0, 0, 0]);
        assert_eq!(read_px(&mut surface, 102, 178), [255, 0, 0, 255]);
        assert_eq!(read_px(&mut surface, 140, 140), [255, 0, 0, 255]);
    }

    #[test]
    fn flip_under_rotated_parent_mirrors_gradient_in_local_space() {
        // B.7 golden (a): pins the R·F order of the A.4 local matrix on an
        // ASYMMETRIC fill, under a rotated parent — the full chain
        // `parent_R · T·R_child·F·T⁻¹` at once. Parent frame (100,150)
        // 200×200 rotated 30° (center (200,250)), unfilled; child rect LOCAL
        // (20,80) 160×40 with rotation 90°, flip_horizontal, and a linear 0°
        // red→blue gradient (t = local_x / w).
        //
        // Flip is INNERMOST after the centering translate (F right of R): the
        // gradient mirrors in the shape's OWN space FIRST, then the child's
        // 90° and the parent's 30° rotate the mirrored result. Child local
        // map: (px,py) →F→ (80−px, py−20) →R(90)→ (20−py, 80−px) →T→ parent
        // (120−py, 180−px). Parent map: R(30°) about (200,250), y-down
        // (positive = CW).
        //
        // Probe 1 (red end) device (162,314), center (162.5,314.5):
        //   → parent (99.774, 174.608) → child local (5.392, 20.226)
        //   → t = 0.0337 → [246, 0, 9].
        //   DISCRIMINATOR: an F·R-ordered local matrix (flip OUTSIDE the
        //   child rotation, T·F·R·T⁻¹) inverts to local x = 154.6 →
        //   t ≈ 0.966 → near-BLUE at this very pixel (ends swapped); a
        //   no-flip chain reads the same swapped t. Only R·F paints red.
        // Probe 2 (blue end) device (237,184), center (237.5,184.5):
        //   → parent (99.726, 24.527) → local (155.473, 20.274)
        //   → t = 0.9717 → [7, 0, 248].
        let mut pool = ShapesPool::new();
        let mut f = frame(1, 0, 100.0, 150.0, 200.0, 200.0, 0);
        f.rotation = 30.0;
        pool.upsert(f);
        let mut child = rect(2, 1, 20.0, 80.0, 160.0, 40.0, 0);
        child.rotation = 90.0;
        child.flip_horizontal = true;
        child.fills = vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: PaintData::Linear {
                stops: vec![
                    GradientStop { position: 0.0, rgba: 0xFF0000FF },
                    GradientStop { position: 1.0, rgba: 0x0000FFFF },
                ],
                angle: 0.0,
            },
        }];
        pool.upsert(child);

        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        assert_px_close(
            read_px(&mut surface, 162, 314),
            [246, 0, 9, 255],
            3,
            "red end mirrored in local space before both rotations (R·F order)",
        );
        assert_px_close(
            read_px(&mut surface, 237, 184),
            [7, 0, 248, 255],
            3,
            "blue end on the opposite rotated side",
        );
    }

    #[test]
    fn group_opacity_flattens_overlapping_children_d2() {
        // C.4 D2 (Figma "nested layer opacity"), REPLACING the B.7 per-child
        // multiply baseline: a container at opacity < 1 with >1 child composes
        // its subtree as ONE half-transparent sheet via `save_layer` with
        // alpha = s.opacity, so overlapping children do NOT show through each
        // other — the layer applies opacity ONCE on the flattened result.
        //
        // Frame (50,50) 100×100, green fill, opacity 0.5, NO clip; child rect
        // LOCAL (40,40) 100×40 red, opacity 1 → world (90,90)-(190,130),
        // sticking out past the frame's right edge (150).
        //
        // Overlap pixel (100,100): INSIDE the layer (transparent start) green
        // paints opaque, then red paints opaque OVER it → red. The layer then
        // composites at α 0.5 onto the transparent tile → red premul
        // (.5, 0, 0; a .5) → unpremul [255, 0, 0, 128]. The green NO LONGER
        // shows through (the discriminating pixel vs the old [170,85,0,191]
        // multiply baseline).
        let mut pool = ShapesPool::new();
        let mut f = frame(1, 0, 50.0, 50.0, 100.0, 100.0, 0x00FF00FF);
        f.opacity = 0.5;
        pool.upsert(f);
        pool.upsert(rect(2, 1, 40.0, 40.0, 100.0, 40.0, 0xFF0000FF));

        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        assert_px_close(
            read_px(&mut surface, 100, 100),
            [255, 0, 0, 128],
            3,
            "overlap: opaque red over green INSIDE the layer, halved once (flatten)",
        );
        // Frame-fill-only pixel: green opaque inside the layer, halved once.
        assert_px_close(read_px(&mut surface, 70, 70), [0, 255, 0, 128], 2, "frame fill at 0.5");
        // Child-only pixel OUTSIDE the frame body (no clip): red opaque inside
        // the layer, halved once by the group layer — same 0.5 as the body.
        assert_px_close(
            read_px(&mut surface, 170, 110),
            [255, 0, 0, 128],
            2,
            "child outside the frame body flattened at the group opacity",
        );
    }

    #[test]
    fn group_opacity_flattens_through_single_subgroup_child_bug5() {
        // BUG #5: the single-drawable opt counted DIRECT children, so a container with
        // ONE child that is itself a multi-drawable SUB-GROUP wrongly skipped the
        // isolation layer → the sub-group's overlapping children composited per-leaf
        // (the overlap doubled) instead of flatten-then-fade.
        //
        // Frame id=1 (50,50) 100×100, NO fill, opacity 0.5 — exactly the old
        // `single_drawable_container` trap (1 direct child, no own drawable). Its one
        // child id=2 is a sub-group (no fill) of TWO OVERLAPPING opaque rects:
        //   green id=3 LOCAL (0,0) 80×80   → world (50..130)
        //   red   id=4 LOCAL (30,30) 80×80 → world (80..160)
        // The subtree therefore has 2 effective drawables → the frame MUST isolate.
        let mut pool = ShapesPool::new();
        let mut f = frame(1, 0, 50.0, 50.0, 100.0, 100.0, 0); // no fill
        f.opacity = 0.5;
        pool.upsert(f);
        pool.upsert(frame(2, 1, 0.0, 0.0, 100.0, 100.0, 0)); // sub-group, no fill
        pool.upsert(rect(3, 2, 0.0, 0.0, 80.0, 80.0, 0x00FF00FF));
        pool.upsert(rect(4, 2, 30.0, 30.0, 80.0, 80.0, 0xFF0000FF));

        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        // OVERLAP world (100,100): inside the isolated layer green paints opaque then
        // red opaque OVER it → red; the layer composites ONCE at 0.5 → [255,0,0,128].
        // WITHOUT the fix (per-leaf double composite) this is [170,85,0,191].
        assert_px_close(
            read_px(&mut surface, 100, 100),
            [255, 0, 0, 128],
            3,
            "overlap flattened once (red over green inside the layer), not per-leaf doubled",
        );
        // Green-only (60,60) and red-only (150,150): each halved exactly once.
        assert_px_close(read_px(&mut surface, 60, 60), [0, 255, 0, 128], 3, "green-only at 0.5");
        assert_px_close(read_px(&mut surface, 150, 150), [255, 0, 0, 128], 3, "red-only at 0.5");
    }

    #[test]
    fn nested_group_opacity_composes_without_overlap_bleed() {
        // NESTED isolation must COMPOSE (SVG/CSS isolation, matching Penpot): an outer group at
        // opacity 0.5 holding a single inner group at opacity 0.5 (with two OVERLAPPING
        // rects) shows the overlap as the TOP shape at the accumulated 0.25 — NO
        // bleed-through. The outer's opacity must reach the inner's FLATTENED result,
        // not fold per-leaf into the inner's overlapping children (which would
        // composite green-through-red at ~0.75 before the fade).
        //   green id=3 LOCAL (0,0) 80×80   → world (50..130)
        //   red   id=4 LOCAL (30,30) 80×80 → world (80..160)
        let mut pool = ShapesPool::new();
        let mut outer = frame(1, 0, 50.0, 50.0, 100.0, 100.0, 0); // no fill
        outer.opacity = 0.5;
        pool.upsert(outer);
        let mut inner = frame(2, 1, 0.0, 0.0, 100.0, 100.0, 0); // no fill
        inner.opacity = 0.5;
        pool.upsert(inner);
        pool.upsert(rect(3, 2, 0.0, 0.0, 80.0, 80.0, 0x00FF00FF));
        pool.upsert(rect(4, 2, 30.0, 30.0, 80.0, 80.0, 0xFF0000FF));

        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        // Overlap (100,100): red over green flattened OPAQUE, faded ONCE by the
        // accumulated 0.5×0.5 = 0.25 → [255,0,0,64]. The leak (per-leaf fold of the
        // outer 0.5 into the inner's children) reads [170,85,0,~96] (green bleeds).
        assert_px_close(
            read_px(&mut surface, 100, 100),
            [255, 0, 0, 64],
            4,
            "nested overlap: top shape at the accumulated 0.25, no green bleed-through",
        );
        // Green-only (60,60) and red-only (150,150): each at the accumulated 0.25.
        assert_px_close(read_px(&mut surface, 60, 60), [0, 255, 0, 64], 4, "green-only at 0.25");
        assert_px_close(read_px(&mut surface, 150, 150), [255, 0, 0, 64], 4, "red-only at 0.25");
    }

    #[test]
    fn single_child_opacity_optimization_matches_always_layer_d2() {
        // D2 single-drawable OPTIMIZATION (Flutter `Layer.alpha`): a container
        // with ONE child and NO own visible fill/stroke is a single drawable —
        // alpha propagates down the normal chain WITHOUT a layer, and the
        // result must be PIXEL-IDENTICAL to a (hypothetical) always-layer path.
        // We pin the equivalence by comparing against the SAME child painted
        // standalone at the product opacity (which is what both paths reduce to
        // for a lone drawable): frame opacity 0.5 over a red child opacity 1
        // → red at α 0.5 everywhere it paints.
        //
        // Frame (50,50) 100×100, NO fill, opacity 0.5; one child rect covering
        // the body, red, opacity 1.
        let mut opt_pool = ShapesPool::new();
        let mut f = frame(1, 0, 50.0, 50.0, 100.0, 100.0, 0); // no fill → single drawable
        f.opacity = 0.5;
        opt_pool.upsert(f);
        opt_pool.upsert(rect(2, 1, 0.0, 0.0, 100.0, 100.0, 0xFF0000FF));
        let mut opt = paint_to_surface(&opt_pool, &Modifiers::new(), &test_viewport());

        // Reference: the lone red child at the product opacity 0.5, no group.
        let mut ref_pool = ShapesPool::new();
        let mut r = rect(1, 0, 50.0, 50.0, 100.0, 100.0, 0xFF0000FF);
        r.opacity = 0.5;
        ref_pool.upsert(r);
        let mut reference = paint_to_surface(&ref_pool, &Modifiers::new(), &test_viewport());

        // Equivalence across body + interior + edge — the opt path used no
        // layer, the reference is the same single drawable at 0.5.
        for &(x, y) in &[(100, 100), (60, 60), (140, 140)] {
            let a = read_px(&mut opt, x, y);
            let b = read_px(&mut reference, x, y);
            assert_px_close(a, b, 1, "single-drawable opt == lone child at product opacity");
        }
        // The product alpha is exactly 0.5 (128) — neither path double-applies.
        assert_px_close(read_px(&mut opt, 100, 100), [255, 0, 0, 128], 2, "single child at 0.5");
    }

    #[test]
    fn pass_through_container_children_blend_against_backdrop_d4() {
        // C.4 D4 pass-through (the wire default for a "normal" frame/section):
        // NO isolation layer — a child's blend composites against the content
        // BENEATH the container, not an isolated group.
        //
        // Backdrop: opaque white rect covering the tile. Container: a frame
        // (50,50) 200×200, NO fill, blend_mode PassThrough (default). Child:
        // a red rect with fill blend MULTIPLY. multiply(red, white) = red — the
        // child blends directly with the white backdrop through the
        // pass-through frame (no isolation breaks the blend).
        let mut pool = ShapesPool::new();
        pool.upsert(rect(1, 0, 0.0, 0.0, 400.0, 400.0, 0xFFFFFFFF)); // white backdrop
        let mut f = frame(2, 0, 50.0, 50.0, 200.0, 200.0, 0);
        f.blend_mode = BlendMode::PassThrough; // default; explicit for the pin
        pool.upsert(f);
        let mut child = rect(3, 2, 0.0, 0.0, 100.0, 100.0, 0);
        child.fills = vec![Fill {
            visible: true,
            blend_mode: BlendMode::Multiply,
            opacity: 1.0,
            paint: PaintData::Solid { rgba: 0xFF0000FF },
        }];
        pool.upsert(child);
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

        // Child over white via multiply through the pass-through frame → red.
        assert_px_close(read_px(&mut surface, 100, 100), [255, 0, 0, 255], 2, "multiply vs backdrop");
        // Backdrop outside the child stays white.
        assert_px_close(read_px(&mut surface, 300, 300), [255, 255, 255, 255], 1, "backdrop");
    }

    #[test]
    fn container_blend_isolates_the_subtree_as_one_unit_d4() {
        // C.4 D4 real container blend: a frame with blend_mode MULTIPLY
        // composites its WHOLE subtree as ONE isolated unit, then multiplies
        // that unit against the backdrop.
        //
        // Backdrop: opaque mid-gray (128,128,128). Container: frame (50,50)
        // 200×200, NO fill, blend MULTIPLY. Child: opaque red rect covering the
        // container body. The subtree flattens to opaque red in its layer, then
        // multiply(red, gray): R = 255·128/255 = 128, G = 0, B = 0 → (128,0,0).
        let mut pool = ShapesPool::new();
        pool.upsert(rect(1, 0, 0.0, 0.0, 400.0, 400.0, 0x808080FF)); // gray backdrop
        let mut f = frame(2, 0, 50.0, 50.0, 200.0, 200.0, 0);
        f.blend_mode = BlendMode::Multiply;
        pool.upsert(f);
        pool.upsert(rect(3, 2, 0.0, 0.0, 200.0, 200.0, 0xFF0000FF)); // opaque red child
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

        // Inside the container: multiply(red unit, gray) = (128, 0, 0).
        assert_px_close(read_px(&mut surface, 100, 100), [128, 0, 0, 255], 3, "unit × backdrop");
        // Outside the container the backdrop is untouched.
        assert_px_close(read_px(&mut surface, 300, 300), [128, 128, 128, 255], 1, "backdrop");
    }

    #[test]
    fn container_blend_and_opacity_combine_in_one_layer_d2_d4() {
        // INTERACTION: opacity < 1 AND a real blend ⇒ ONE combined layer
        // carrying both. Frame blend MULTIPLY, opacity 0.5, two opaque children
        // over a white backdrop. The subtree flattens to opaque red in the
        // layer; the layer paint multiplies AND halves alpha:
        //   src = multiply(red, white) = red, premul × layer α 0.5 → (.5,0,0; .5)
        //   over white (1,1,1; 1): out = src + dst·(1−.5) =
        //   (.5+.5, 0+.5, 0+.5; 1) = (1, .5, .5; 1) → [255, 128, 128, 255].
        let mut pool = ShapesPool::new();
        pool.upsert(rect(1, 0, 0.0, 0.0, 400.0, 400.0, 0xFFFFFFFF)); // white backdrop
        let mut f = frame(2, 0, 50.0, 50.0, 200.0, 200.0, 0);
        f.blend_mode = BlendMode::Multiply;
        f.opacity = 0.5;
        pool.upsert(f);
        // Two overlapping opaque red children (forces the flatten path, >1 child).
        pool.upsert(rect(3, 2, 0.0, 0.0, 150.0, 150.0, 0xFF0000FF));
        pool.upsert(rect(4, 2, 20.0, 20.0, 150.0, 150.0, 0xFF0000FF));
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

        // Overlap region: one combined multiply+0.5 layer over white → pink.
        assert_px_close(read_px(&mut surface, 100, 100), [255, 128, 128, 255], 4, "combined layer");
    }

    #[test]
    fn save_layer_telemetry_counts_d2_d4_and_blur_layers() {
        use crate::scene::paint_data::{Effect, EffectKind};

        // Step 1b telemetry: the per-frame tally counts ONE layer per D2
        // flatten, ONE per D4 blend, and ONE per C.1 blur. This test owns the
        // counter for its scope (reset → paint → read) — the thread_local is
        // process-global, so we reset immediately before painting.
        let mut pool = ShapesPool::new();
        // (a) D2 flatten: frame opacity 0.5 with TWO children (>1 → layer).
        let mut flatten = frame(1, 0, 0.0, 0.0, 100.0, 100.0, 0x00FF00FF);
        flatten.opacity = 0.5;
        pool.upsert(flatten);
        pool.upsert(rect(2, 1, 10.0, 10.0, 40.0, 40.0, 0xFF0000FF));
        pool.upsert(rect(3, 1, 20.0, 20.0, 40.0, 40.0, 0x0000FFFF));
        // (b) D4 blend: a multiply frame with one child (blend layer, no alpha).
        let mut blended = frame(4, 0, 150.0, 0.0, 100.0, 100.0, 0);
        blended.blend_mode = BlendMode::Multiply;
        pool.upsert(blended);
        pool.upsert(rect(5, 4, 0.0, 0.0, 80.0, 80.0, 0xFF0000FF));
        // (c) C.1 blur layer on a leaf.
        let mut blurred = rect(6, 0, 300.0, 0.0, 80.0, 80.0, 0xFF0000FF);
        blurred.effects = vec![Effect {
            kind: EffectKind::Blur,
            visible: true,
            rgba: 0,
            offset: (0.0, 0.0),
            radius: 8.0,
            spread: 0.0,
        }];
        pool.upsert(blurred);

        reset_save_layer_count();
        let _ = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        // Exactly: 1 (D2 flatten) + 1 (D4 blend) + 1 (blur) = 3. Single-drawable
        // containers and the pass-through default push none.
        assert_eq!(save_layer_count(), 3, "one layer each for D2, D4, blur");

        // A second frame with NO group/blur layers resets to 0.
        let mut plain = ShapesPool::new();
        plain.upsert(rect(1, 0, 0.0, 0.0, 50.0, 50.0, 0xFF0000FF));
        reset_save_layer_count();
        let _ = paint_to_surface(&plain, &Modifiers::new(), &test_viewport());
        assert_eq!(save_layer_count(), 0, "plain scene pushes no layers");
    }

    #[test]
    fn world_aabb_matches_skia_matrix_map_rect_parity() {
        // Structural parity: the pool's hand-rolled Affine chain
        // (`ShapesPool::world_aabb`, the tile-indexing side) must equal Skia's
        // `Matrix::map_rect` over the SAME local-matrix chain (the paint
        // side) — same-code-output parity instead of hand-pinned numbers.
        // Both sides run f32 in the same order, so drift is identical and a
        // 1e-3 tolerance holds. Combos: rot 0/37/90 × flip on/off on the
        // parent, one nesting level, with the child itself also cycling
        // rot × flip.
        let rots = [0.0f32, 37.0, 90.0];
        let flips = [false, true];
        for &p_rot in &rots {
            for &p_flip in &flips {
                for &c_rot in &rots {
                    for &c_flip in &flips {
                        let mut parent = frame(1, 0, 12.5, 30.0, 200.0, 120.0, 0);
                        parent.rotation = p_rot;
                        parent.flip_horizontal = p_flip;
                        let mut child = rect(2, 1, 25.0, 10.0, 80.0, 40.0, 0);
                        child.rotation = c_rot;
                        child.flip_horizontal = c_flip;

                        // Skia side: parent_local · child_local, map the
                        // child's local rect.
                        let no_mods = Modifiers::new();
                        let skia_world = local_matrix(&parent, &no_mods.effective_local(&parent))
                            * local_matrix(&child, &no_mods.effective_local(&child));
                        let expected = skia_world.map_rect(Rect::from_wh(child.w, child.h)).0;

                        // Pool side: the same chain through the hand-rolled
                        // Affine composition.
                        let (cw, ch) = (child.w, child.h);
                        let mut pool = ShapesPool::new();
                        pool.upsert(parent);
                        pool.upsert(child);
                        let got = pool.world_aabb(2, &no_mods).unwrap();

                        let eps = 1e-3;
                        assert!(
                            (got.x - expected.left).abs() < eps
                                && (got.y - expected.top).abs() < eps
                                && (got.w - expected.width()).abs() < eps
                                && (got.h - expected.height()).abs() < eps,
                            "rot ({p_rot}, {c_rot}) flip ({p_flip}, {c_flip}) size ({cw}, {ch}): \
                             expected {expected:?}, got {got:?}"
                        );
                    }
                }
            }
        }

        // Box-override case: a rotated box + translation overlay on the child
        // must produce the SAME AABB on the indexing (Affine) side as on the
        // painting (Skia) side — the paint↔indexing twin for gesture overlays.
        let mut parent = frame(1, 0, 12.5, 30.0, 200.0, 120.0, 0);
        parent.rotation = 20.0;
        let mut child = rect(2, 1, 25.0, 10.0, 80.0, 40.0, 0);
        child.flip_horizontal = true;

        let mut mods = Modifiers::new();
        mods.set_box(2, 40.0, -5.0, 160.0, 90.0, 33.0);
        mods.set_modifier(2, 7.0, -3.0); // translation composes ON TOP of the box

        let eff_child = mods.effective_local(&child);
        let skia_world = local_matrix(&parent, &mods.effective_local(&parent))
            * local_matrix(&child, &eff_child);
        let expected = skia_world
            .map_rect(Rect::from_wh(eff_child.w, eff_child.h))
            .0;

        let mut pool = ShapesPool::new();
        pool.upsert(parent);
        pool.upsert(child);
        let got = pool.world_aabb(2, &mods).unwrap();

        let eps = 1e-3;
        assert!(
            (got.x - expected.left).abs() < eps
                && (got.y - expected.top).abs() < eps
                && (got.w - expected.width()).abs() < eps
                && (got.h - expected.height()).abs() < eps,
            "box-override parity: expected {expected:?}, got {got:?}"
        );
    }

    #[test]
    fn clipping_frame_outside_tile_skips_its_subtree() {
        // A clip_content frame fully outside tile (0,0) bounds everything it
        // contains — even a child whose raw geometry would land in the tile
        // (the clip trims it to nothing here, and the walk early-outs).
        let mut pool = ShapesPool::new();
        let mut f = frame(1, 0, 600.0, 600.0, 100.0, 100.0, 0xE8E8E8FF);
        f.clip_content = true;
        pool.upsert(f);
        // Child at LOCAL (-550,-550) → WORLD (50,50): inside tile (0,0) but
        // entirely clipped away by the parent frame.
        pool.upsert(rect(2, 1, -550.0, -550.0, 40.0, 40.0, 0xFF0000FF));

        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        assert_eq!(read_px(&mut surface, 60, 60), [0, 0, 0, 0]);
    }

    #[test]
    fn modifier_translation_shifts_painted_shape() {
        // Rect at (10,10) 50×50 with an active drag overlay of (+100, 0) must
        // paint at (110,10)-(160,60) — the presence drag is render-visible.
        let mut pool = ShapesPool::new();
        pool.upsert(rect(1, 0, 10.0, 10.0, 50.0, 50.0, 0xFF0000FF));
        let mut mods = Modifiers::new();
        mods.set_modifier(1, 100.0, 0.0);

        let mut surface = paint_to_surface(&pool, &mods, &test_viewport());
        assert_eq!(read_px(&mut surface, 120, 20), [255, 0, 0, 255]);
        // The committed (pre-drag) position must be empty during the gesture.
        assert_eq!(read_px(&mut surface, 20, 20), [0, 0, 0, 0]);
    }

    #[test]
    fn modifier_on_parent_carries_children() {
        // Dragging a frame visually carries its children: frame at (0,0) with a
        // (+200, 0) overlay, child rect LOCAL (10,10) 30×30 → painted at (210,10).
        let mut pool = ShapesPool::new();
        pool.upsert(frame(1, 0, 0.0, 0.0, 100.0, 100.0, 0));
        pool.upsert(rect(2, 1, 10.0, 10.0, 30.0, 30.0, 0x00FF00FF));
        let mut mods = Modifiers::new();
        mods.set_modifier(1, 200.0, 0.0);

        let mut surface = paint_to_surface(&pool, &mods, &test_viewport());
        assert_eq!(read_px(&mut surface, 225, 25), [0, 255, 0, 255]);
        assert_eq!(read_px(&mut surface, 25, 25), [0, 0, 0, 0]);
    }

    #[test]
    fn box_modifier_changes_painted_size() {
        // A 50×50 rect at (10,10) with a 100×100 box override at the same
        // origin must paint the FULL 100×100 — a live resize gesture is
        // render-visible. Pixel (95,95) is inside the override but outside
        // the committed box.
        let mut pool = ShapesPool::new();
        pool.upsert(rect(1, 0, 10.0, 10.0, 50.0, 50.0, 0xFF0000FF));
        let mut mods = Modifiers::new();
        mods.set_box(1, 10.0, 10.0, 100.0, 100.0, 0.0);

        let mut surface = paint_to_surface(&pool, &mods, &test_viewport());
        assert_eq!(read_px(&mut surface, 95, 95), [255, 0, 0, 255]);
        assert_eq!(read_px(&mut surface, 50, 50), [255, 0, 0, 255]);
        // Outside the override box → empty.
        assert_eq!(read_px(&mut surface, 120, 120), [0, 0, 0, 0]);
    }

    #[test]
    fn corner_modifier_paints_rounded_corners() {
        // A square rect with a live corner-radius override paints an rrect:
        // the corner pixel is cut away, the center stays painted.
        let mut pool = ShapesPool::new();
        pool.upsert(rect(1, 0, 100.0, 100.0, 80.0, 80.0, 0xFF0000FF));
        let mut mods = Modifiers::new();
        mods.set_corner(1, [40.0, 0.0, 0.0, 0.0]);

        let mut surface = paint_to_surface(&pool, &mods, &test_viewport());
        // Top-left corner pixel: local ≈ (2,2), distance from arc center
        // (40,40) ≈ 54 > 40 → cut away by the override.
        assert_eq!(read_px(&mut surface, 102, 102), [0, 0, 0, 0]);
        // Unrounded corner + center stay painted.
        assert_eq!(read_px(&mut surface, 178, 102), [255, 0, 0, 255]);
        assert_eq!(read_px(&mut surface, 140, 140), [255, 0, 0, 255]);
    }

    #[test]
    fn box_modifier_with_rotation_paints_rotated() {
        // Rotate/scale gesture (matrix §9a): a wide rect with a 90°-rotated
        // box override paints VERTICAL. Box (100,100) 100×20 rotated 90°
        // about its center (150,110): the painted body spans
        // x ∈ [140,160], y ∈ [60,160].
        let mut pool = ShapesPool::new();
        pool.upsert(rect(1, 0, 100.0, 100.0, 100.0, 20.0, 0xFF0000FF));
        let mut mods = Modifiers::new();
        mods.set_box(1, 100.0, 100.0, 100.0, 20.0, 90.0);

        let mut surface = paint_to_surface(&pool, &mods, &test_viewport());
        // Inside the rotated body, outside the unrotated one.
        assert_eq!(read_px(&mut surface, 150, 70), [255, 0, 0, 255]);
        assert_eq!(read_px(&mut surface, 150, 150), [255, 0, 0, 255]);
        // Inside the unrotated body, outside the rotated one → empty.
        assert_eq!(read_px(&mut surface, 110, 110), [0, 0, 0, 0]);
    }

    // ── B.3 multi-fill pass ──────────────────────────────────────────────

    #[test]
    fn two_fills_paint_bottom_to_top_solid_then_gradient() {
        // fill[0] solid opaque red; fill[1] linear blue gradient whose alpha
        // ramps 0 → 1 left-to-right (angle 0 → start (0, h/2), end (w, h/2)).
        // Painted bottom-to-top: out = blue·t + red·(1−t) at gradient t
        // (straight-sRGB SrcOver; both stops pure blue, only alpha ramps).
        let mut pool = ShapesPool::new();
        let mut r = rect(1, 0, 0.0, 0.0, 200.0, 100.0, 0);
        r.fills = vec![
            Fill {
                visible: true,
                blend_mode: BlendMode::Normal,
                opacity: 1.0,
                paint: PaintData::Solid { rgba: 0xFF0000FF },
            },
            Fill {
                visible: true,
                blend_mode: BlendMode::Normal,
                opacity: 1.0,
                paint: PaintData::Linear {
                    stops: vec![
                        GradientStop { position: 0.0, rgba: 0x0000FF00 },
                        GradientStop { position: 1.0, rgba: 0x0000FFFF },
                    ],
                    angle: 0.0,
                },
            },
        ];
        pool.upsert(r);
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

        // (2,50): pixel center 2.5 → t = 0.0125 → r ≈ 252, b ≈ 3 (red shows).
        assert_px_close(read_px(&mut surface, 2, 50), [252, 0, 3, 255], 3, "left: red below");
        // (100,50): t = 0.5025 → the halfway composite.
        assert_px_close(read_px(&mut surface, 100, 50), [127, 0, 128, 255], 3, "midpoint");
        // (197,50): t = 0.9875 → blue covers.
        assert_px_close(read_px(&mut surface, 197, 50), [3, 0, 252, 255], 3, "right: blue on top");
    }

    #[test]
    fn per_fill_blend_applies_in_array_order_not_pixi_grouping() {
        // Anti-regression against PixiJS's blend GROUPING (known gap, matrix
        // §2): fills must paint in ARRAY order. Background: opaque white rect.
        // Top shape: fill[0] = multiply red, fill[1] = normal blue @ a=0x80.
        //   ARRAY order: multiply(red, white) = red, then SrcOver blue@128
        //     → (255·0.498, 0, 255·0.502) ≈ (127, 0, 128).
        //   PIXI grouping (normal group first, multiply after): blue@128 over
        //     white = (128, 128, 255), then multiply by red → (128, 0, 0) —
        //     the blue channel (128 vs 0) is the discriminator.
        let mut pool = ShapesPool::new();
        pool.upsert(rect(1, 0, 0.0, 0.0, 200.0, 200.0, 0xFFFFFFFF));
        let mut top = rect(2, 0, 0.0, 0.0, 100.0, 100.0, 0);
        top.fills = vec![
            Fill {
                visible: true,
                blend_mode: BlendMode::Multiply,
                opacity: 1.0,
                paint: PaintData::Solid { rgba: 0xFF0000FF },
            },
            Fill {
                visible: true,
                blend_mode: BlendMode::Normal,
                opacity: 1.0,
                paint: PaintData::Solid { rgba: 0x0000FF80 },
            },
        ];
        pool.upsert(top);
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        assert_px_close(
            read_px(&mut surface, 50, 50),
            [127, 0, 128, 255],
            3,
            "array-order blend composite",
        );
        // Outside the top shape the white background is untouched.
        assert_px_close(read_px(&mut surface, 150, 150), [255, 255, 255, 255], 1, "bg");
    }

    #[test]
    fn opacity_chain_world_times_fill_times_color_alpha() {
        // Full chain pinned numerically: node opacity 0.5 × fill opacity 0.5
        // × packed color alpha 0x80 (128/255) → 0.5·0.5·0.50196 = 0.12549
        // → alpha byte ≈ 32.
        let mut pool = ShapesPool::new();
        let mut r = rect(1, 0, 0.0, 0.0, 100.0, 100.0, 0);
        r.opacity = 0.5;
        r.fills = vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 0.5,
            paint: PaintData::Solid { rgba: 0xFF000080 },
        }];
        pool.upsert(r);
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        assert_px_close(
            read_px(&mut surface, 50, 50),
            [255, 0, 0, 32],
            3,
            "world 0.5 × fill 0.5 × color 0x80",
        );
    }

    #[test]
    fn invisible_fill_is_skipped_in_the_stack() {
        // [visible red, INVISIBLE green]: the green never paints — center red.
        let mut pool = ShapesPool::new();
        let mut r = rect(1, 0, 0.0, 0.0, 100.0, 100.0, 0);
        r.fills = vec![
            Fill {
                visible: true,
                blend_mode: BlendMode::Normal,
                opacity: 1.0,
                paint: PaintData::Solid { rgba: 0xFF0000FF },
            },
            Fill {
                visible: false,
                blend_mode: BlendMode::Normal,
                opacity: 1.0,
                paint: PaintData::Solid { rgba: 0x00FF00FF },
            },
        ];
        pool.upsert(r);
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        assert_eq!(read_px(&mut surface, 50, 50), [255, 0, 0, 255]);
    }

    // ── B.3 LOD solid fills (matrix §14 — Rust computes from viewport.scale) ─

    /// One left→right red→blue linear-gradient fill on a 200×200 rect.
    fn gradient_scene() -> ShapesPool {
        let mut pool = ShapesPool::new();
        let mut r = rect(1, 0, 0.0, 0.0, 200.0, 200.0, 0);
        r.fills = vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: PaintData::Linear {
                stops: vec![
                    GradientStop { position: 0.0, rgba: 0xFF0000FF },
                    GradientStop { position: 1.0, rgba: 0x0000FFFF },
                ],
                angle: 0.0,
            },
        }];
        pool.upsert(r);
        pool
    }

    #[test]
    fn gradient_flattens_to_first_stop_below_lod_solid_fills() {
        // viewport.scale = 0.3 < LOD_SOLID_FILLS (0.35): the gradient must
        // paint as a SOLID of its first stop. Probe near the shape's RIGHT
        // edge — device (55,30), center (55.5,30.5) → world x ≈ 185 →
        // t = 0.925: a live gradient would be mostly blue here; the LOD
        // flatten paints first-stop red.
        let pool = gradient_scene();
        let vp = Viewport { scale: 0.3, ..test_viewport() };
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &vp);
        assert_eq!(read_px(&mut surface, 55, 30), [255, 0, 0, 255]);
    }

    #[test]
    fn gradient_stays_live_at_and_above_the_lod_threshold() {
        // The flag is STRICT `scale < LOD_SOLID_FILLS`: exactly at the 0.35
        // threshold the gradient still paints. Device (66,35), center
        // (66.5,35.5) → world x = 190 → t = 0.95 → r ≈ 13, b ≈ 242.
        let pool = gradient_scene();
        let vp = Viewport { scale: 0.35, ..test_viewport() };
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &vp);
        assert_px_close(read_px(&mut surface, 66, 35), [13, 0, 242, 255], 3, "live at threshold");
    }

    // ── B.4 stroke pass wiring ───────────────────────────────────────────

    #[test]
    fn strokes_paint_after_fills_in_the_tile_walk() {
        // TS parity (BaseShape.redraw): fills first, then strokes — the
        // stroke's inner half must paint OVER the fill. Green-filled rect at
        // (50,50) 100×100 with a red w=8 center stroke (band x ∈ [46, 54] on
        // the left edge).
        use crate::scene::paint_data::{Stroke, StrokePosition};
        let mut pool = ShapesPool::new();
        let mut r = rect(1, 0, 50.0, 50.0, 100.0, 100.0, 0x33CC66FF);
        r.strokes = vec![Stroke {
            visible: true,
            blend_mode: BlendMode::Normal,
            position: StrokePosition::Center,
            opacity: 1.0,
            width: 8.0,
            paint: PaintData::Solid { rgba: 0xFF0000FF },
        }];
        pool.upsert(r);
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        // Inside half of the band (52, 100): stroke covers the fill → red.
        assert_eq!(read_px(&mut surface, 52, 100), [255, 0, 0, 255], "stroke over fill");
        // Outside half (47, 100): stroke over the transparent tile → red.
        assert_eq!(read_px(&mut surface, 47, 100), [255, 0, 0, 255], "outer half");
        // Interior past the band stays the fill color.
        assert_eq!(read_px(&mut surface, 100, 100), [51, 204, 102, 255], "fill interior");
    }

    // ── B.5 per-kind painting: ellipse / section / line / arrow ──────────

    use crate::scene::paint_data::{ArrowheadKind, PointsData, Stroke, StrokePosition};

    fn solid_stroke(rgba: u32, width: f32, position: StrokePosition) -> Stroke {
        Stroke {
            visible: true,
            blend_mode: BlendMode::Normal,
            position,
            opacity: 1.0,
            width,
            paint: PaintData::Solid { rgba },
        }
    }

    /// Left→right red→blue linear gradient paint (angle 0 over the local box).
    fn red_blue_gradient() -> PaintData {
        PaintData::Linear {
            stops: vec![
                GradientStop { position: 0.0, rgba: 0xFF0000FF },
                GradientStop { position: 1.0, rgba: 0x0000FFFF },
            ],
            angle: 0.0,
        }
    }

    /// A line/arrow shape at world (x, y) with LOCAL polyline points and
    /// per-end arrowheads. w/h = the points' bounding box (engine model: the
    /// transform box of a line is its points' extent).
    #[allow(clippy::too_many_arguments)]
    fn polyline_shape(
        kind: Kind,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        points: Vec<(f32, f32)>,
        start: ArrowheadKind,
        end: ArrowheadKind,
    ) -> Shape {
        Shape {
            id: 1,
            kind,
            x,
            y,
            w,
            h,
            points: Some(PointsData {
                start_arrowhead: start,
                end_arrowhead: end,
                points,
            }),
            ..Shape::default()
        }
    }

    #[test]
    fn ellipse_paints_fill_and_inside_stroke() {
        // 100×100 ellipse (= circle) at (50,50): center world (100,100), r=50.
        // Green fill + red w=8 INSIDE stroke → ring band dist ∈ [42, 50]
        // (uniform inset — EllipseShape.ts insets both radii by the same
        // amount; on a circle that equals the clip-route band exactly).
        let mut s = rect(1, 0, 50.0, 50.0, 100.0, 100.0, 0x33CC66FF);
        s.kind = Kind::Ellipse;
        s.strokes = vec![solid_stroke(0xFF0000FF, 8.0, StrokePosition::Inside)];
        let mut pool = ShapesPool::new();
        pool.upsert(s);
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

        // (100,55): center (100.5,55.5) → dist ≈ 44.5 ∈ (42,50) → stroke
        // band covers the fill → red.
        assert_px_close(read_px(&mut surface, 100, 55), [255, 0, 0, 255], 3, "inside ring");
        // (100,70): dist ≈ 29.5 < 42 → interior past the band → green fill.
        assert_px_close(read_px(&mut surface, 100, 70), [51, 204, 102, 255], 3, "fill interior");
        // (100,46): dist ≈ 53.5 > 50 → outside the outline; an INSIDE stroke
        // never paints out here → exact empty.
        assert_eq!(read_px(&mut surface, 100, 46), [0, 0, 0, 0], "outside outline");
        // Box corner (55,55): dist ≈ 62.9 > 50 → empty — pins that the
        // ellipse paints an oval, not its bounding rect.
        assert_eq!(read_px(&mut surface, 55, 55), [0, 0, 0, 0], "box corner");
    }

    #[test]
    fn section_paints_fill_and_never_clips_children() {
        // Matrix §5: a section is a NON-clipping container — a child sticking
        // out past its bounds stays fully visible. The clip gate is keyed on
        // Kind::Frame, so even a (wire-contract-violating) clip_content flag
        // on a section must not clip (engine: sections always have
        // clipContent: false; SectionShape.ts draws a plain rect, no mask).
        let mut section = rect(1, 0, 50.0, 50.0, 100.0, 100.0, 0xE8E8E8FF);
        section.kind = Kind::Section;
        section.clip_content = true;
        let mut pool = ShapesPool::new();
        pool.upsert(section);
        // Child rect LOCAL (80,80) 60×40 → WORLD (130,130)-(190,170): sticks
        // out past the section's right/bottom edge (150).
        pool.upsert(rect(2, 1, 80.0, 80.0, 60.0, 40.0, 0x0000FFFF));
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

        // Section body paints its fill.
        assert_px_close(read_px(&mut surface, 100, 100), [232, 232, 232, 255], 1, "section fill");
        // Child portion INSIDE the section paints over the fill.
        assert_eq!(read_px(&mut surface, 140, 140), [0, 0, 255, 255], "child inside");
        // Child portion OUTSIDE the section bounds is fully visible — no clip.
        assert_eq!(read_px(&mut surface, 170, 150), [0, 0, 255, 255], "child sticks out");
    }

    #[test]
    fn line_and_arrow_suppress_fills_and_paint_gradient_strokes() {
        // Stroke-only kinds (B.5): a fill on a line/arrow must paint NOTHING —
        // Skia would otherwise implicitly close the open polyline and fill the
        // enclosed region, which PixiJS (LineShape/ArrowShape: strokes only)
        // never painted. The gradient stroke resolves against the local box
        // (eff.w/h) — the same box TS BaseShape gradient strokes use.
        for kind in [Kind::Line, Kind::Arrow] {
            // 3-point bent polyline at (50,50): local (0,0)→(50,50)→(100,0) —
            // world vertices (50,50), (100,100), (150,50).
            let mut s = polyline_shape(
                kind.clone(),
                50.0,
                50.0,
                100.0,
                50.0,
                vec![(0.0, 0.0), (50.0, 50.0), (100.0, 0.0)],
                ArrowheadKind::None,
                ArrowheadKind::None,
            );
            s.fills = solid_fills(0xFF0000FF); // must be suppressed
            s.strokes = vec![Stroke {
                visible: true,
                blend_mode: BlendMode::Normal,
                position: StrokePosition::Center,
                opacity: 1.0,
                width: 8.0,
                paint: red_blue_gradient(),
            }];
            let mut pool = ShapesPool::new();
            pool.upsert(s);
            let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

            // Interior of the would-be closed triangle, ≥13px from any stroke
            // band → the fill MUST NOT paint here → exact empty.
            assert_eq!(
                read_px(&mut surface, 100, 80),
                [0, 0, 0, 0],
                "{kind:?}: fill suppressed in the closed-contour interior"
            );
            // (52,52): on the first segment (y=x), local x = 2.5 → t = 0.025
            // → near the red end of the gradient stroke.
            assert_px_close(read_px(&mut surface, 52, 52), [249, 0, 6, 255], 3, "red end");
            // (148,52): on the last segment (y = 200 − x), local x = 98.5 →
            // t = 0.985 → near the blue end.
            assert_px_close(read_px(&mut surface, 148, 52), [4, 0, 251, 255], 3, "blue end");
        }
    }

    #[test]
    fn arrow_paints_arrow_head_at_the_end() {
        // Horizontal arrow at (50,50), local (0,0)→(100,0): shaft world
        // y=50, x ∈ [50,150], red center stroke w=4 → band y ∈ [48,52].
        // End head (ArrowShape.ts constants: length 10, angle π/6, head
        // stroke width 2): segment angle 0 → wings from tip (150,50) back to
        // (141.34, 45) and (141.34, 55).
        let mut s = polyline_shape(
            Kind::Arrow,
            50.0,
            50.0,
            100.0,
            0.0,
            vec![(0.0, 0.0), (100.0, 0.0)],
            ArrowheadKind::None,
            ArrowheadKind::Arrow,
        );
        s.strokes = vec![solid_stroke(0xFF0000FF, 4.0, StrokePosition::Center)];
        let mut pool = ShapesPool::new();
        pool.upsert(s);
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

        // Shaft mid-span.
        assert_px_close(read_px(&mut surface, 100, 50), [255, 0, 0, 255], 3, "shaft");
        // GOLDEN WING PIXEL (145,52): center (145.5,52.5) — perpendicular
        // distance to the lower wing line (tip (150,50) → (141.34,55)) is
        // ≈ 0.085 ≪ 1 (head halfwidth at w=2) → full coverage; y = 52.5 is
        // OUTSIDE the shaft band, so only the head can paint it.
        assert_px_close(read_px(&mut surface, 145, 52), [255, 0, 0, 255], 3, "wing pixel");
        // (145,55): perp ≈ 2.51 > 1 → off the wing, off the shaft → empty.
        assert_eq!(read_px(&mut surface, 145, 55), [0, 0, 0, 0], "off wing");
        // Beyond the tip (152,50): wings extend BACKWARD only; butt cap ends
        // the shaft at x=150 → empty.
        assert_eq!(read_px(&mut surface, 152, 50), [0, 0, 0, 0], "beyond tip");
        // start_arrowhead = None: the would-be start-wing pixel (54,53)
        // (perp ≈ 0.78 to the hypothetical wing) must stay empty.
        assert_eq!(read_px(&mut surface, 54, 53), [0, 0, 0, 0], "no start head");
    }

    #[test]
    fn arrow_start_head_points_outward_along_reversed_first_segment() {
        // ArrowShape.ts start head: drawArrowhead(first, second) → segment
        // angle atan2(first − second) = π for a +x shaft, so the wings run
        // FORWARD from the start tip (50,50) to (58.66, 45) and (58.66, 55)
        // — the head points outward (−x).
        let mut s = polyline_shape(
            Kind::Arrow,
            50.0,
            50.0,
            100.0,
            0.0,
            vec![(0.0, 0.0), (100.0, 0.0)],
            ArrowheadKind::Arrow,
            ArrowheadKind::None,
        );
        s.strokes = vec![solid_stroke(0xFF0000FF, 4.0, StrokePosition::Center)];
        let mut pool = ShapesPool::new();
        pool.upsert(s);
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

        // Lower wing (54,52): center (54.5,52.5), perp ≈ 0.085 to the wing
        // line tip (50,50) → (58.66,55); y outside the shaft band [48,52].
        assert_px_close(read_px(&mut surface, 54, 52), [255, 0, 0, 255], 3, "lower wing");
        // Upper wing mirror (54,47): center (54.5,47.5), y < 48 (off shaft).
        assert_px_close(read_px(&mut surface, 54, 47), [255, 0, 0, 255], 3, "upper wing");
        // end_arrowhead = None: the end-wing pixel from the test above stays
        // empty.
        assert_eq!(read_px(&mut surface, 145, 52), [0, 0, 0, 0], "no end head");
    }

    #[test]
    fn circle_arrowhead_paints_a_filled_dot() {
        // Re-baseline (matrix §11 known-gap): TS never painted the `circle`
        // arrowhead. v2 paints it as a FILLED circle of radius
        // ARROWHEAD_LENGTH / 2 = 5 centered on the endpoint — the Figma-like
        // reading ("round" arrowheads are filled dots).
        let mut s = polyline_shape(
            Kind::Arrow,
            50.0,
            50.0,
            100.0,
            0.0,
            vec![(0.0, 0.0), (100.0, 0.0)],
            ArrowheadKind::None,
            ArrowheadKind::Circle,
        );
        s.strokes = vec![solid_stroke(0xFF0000FF, 4.0, StrokePosition::Center)];
        let mut pool = ShapesPool::new();
        pool.upsert(s);
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

        // FILLED-vs-STROKED discriminator (150,53): center (150.5,53.5) →
        // dist ≈ 3.54 from the tip (150,50): inside the r=5 disc, but inside
        // the HOLE of a hypothetical w=2 stroked ring (band [4,6]); y = 53.5
        // is off the shaft band → only a filled dot paints here.
        assert_px_close(read_px(&mut surface, 150, 53), [255, 0, 0, 255], 3, "filled dot");
        // (157,50): dist ≈ 7.5 > 5 → beyond the dot → empty.
        assert_eq!(read_px(&mut surface, 157, 50), [0, 0, 0, 0], "beyond dot");
    }

    #[test]
    fn arrow_gradient_paint_covers_shaft_and_heads() {
        // Matrix §11 bonus: the TS solid-only arrow restriction is gone — an
        // arrow paints with ANY paint, and the heads use the SAME paint as
        // the stroke (the gradient resolves in the shape's local space, so a
        // wing pixel reads the gradient at ITS local x).
        let mut s = polyline_shape(
            Kind::Arrow,
            50.0,
            50.0,
            100.0,
            0.0,
            vec![(0.0, 0.0), (100.0, 0.0)],
            ArrowheadKind::None,
            ArrowheadKind::Arrow,
        );
        s.strokes = vec![Stroke {
            visible: true,
            blend_mode: BlendMode::Normal,
            position: StrokePosition::Center,
            opacity: 1.0,
            width: 4.0,
            paint: red_blue_gradient(),
        }];
        let mut pool = ShapesPool::new();
        pool.upsert(s);
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

        // Shaft near the start: local x = 2.5 → t = 0.025 → near-red.
        assert_px_close(read_px(&mut surface, 52, 50), [249, 0, 6, 255], 3, "shaft red end");
        // Wing pixel (145,52): local (95.5, 2.5) → t = 0.955 → near-blue —
        // the head reads the gradient, not a flattened solid.
        assert_px_close(read_px(&mut surface, 145, 52), [11, 0, 244, 255], 3, "gradient wing");
    }

    #[test]
    fn clipping_frames_own_stroke_survives_its_clip() {
        // B.4 ride-along pin, end-to-end through the tile walk: a
        // clip_content frame's OWN stroke draws BEFORE its clip is pushed
        // (PixiJS masks only the child container), so the stroke's outer half
        // survives — while children ARE clipped.
        let mut f = frame(1, 0, 50.0, 50.0, 100.0, 100.0, 0xE8E8E8FF);
        f.clip_content = true;
        f.strokes = vec![solid_stroke(0xFF0000FF, 8.0, StrokePosition::Center)];
        let mut pool = ShapesPool::new();
        pool.upsert(f);
        // Child rect LOCAL (80,20) 100×30 → WORLD (130,70)-(230,100): sticks
        // out past the frame's right edge (150).
        pool.upsert(rect(2, 1, 80.0, 20.0, 100.0, 30.0, 0x0000FFFF));
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

        // Stroke outer half (47,100): center 47.5 ∈ [46,50] OUTSIDE the
        // frame's outline — clipped away if the clip preceded the stroke.
        assert_px_close(read_px(&mut surface, 47, 100), [255, 0, 0, 255], 3, "outer stroke half");
        // Child inside the frame paints.
        assert_eq!(read_px(&mut surface, 140, 80), [0, 0, 255, 255], "child inside");
        // Child portion past the frame edge IS clipped (160 > 150 + stroke
        // band end 154) → empty… the frame fill also ends at 150 → nothing.
        assert_eq!(read_px(&mut surface, 160, 80), [0, 0, 0, 0], "child clipped");
    }

    // ── B.6 path painting end-to-end + slice marker ──────────────────────

    use crate::scene::paint_data::{FillRule, PathData, PathVertex, SubPath, VertexType};

    fn straight_vertex(x: f32, y: f32) -> PathVertex {
        PathVertex {
            x,
            y,
            handle_in: None,
            handle_out: None,
            vertex_type: VertexType::Straight,
        }
    }

    /// Ring geometry for the path goldens: an outer "square-ish bezier"
    /// sub-path — a 100×100 square whose TOP edge is a cubic bulging UP to
    /// local y = −15 at the midpoint (P1 = (30,−20), P2 = (70,−20):
    /// y(0.5) = (3·(−20) + 3·(−20))/8 = −15) — plus an inner straight square
    /// (25,25)–(75,75). Both sub-paths wind clockwise, so the fill rule is
    /// the only thing deciding whether the inner region is a hole.
    fn ring_path_data(rule: FillRule) -> PathData {
        PathData {
            fill_rule: rule,
            sub_paths: vec![
                SubPath {
                    closed: true,
                    vertices: vec![
                        PathVertex {
                            x: 0.0,
                            y: 0.0,
                            handle_in: None,
                            handle_out: Some((30.0, -20.0)),
                            vertex_type: VertexType::Asymmetric,
                        },
                        PathVertex {
                            x: 100.0,
                            y: 0.0,
                            handle_in: Some((-30.0, -20.0)),
                            handle_out: None,
                            vertex_type: VertexType::Asymmetric,
                        },
                        straight_vertex(100.0, 100.0),
                        straight_vertex(0.0, 100.0),
                    ],
                    effective_areas: Vec::new(),
                },
                SubPath {
                    closed: true,
                    vertices: vec![
                        straight_vertex(25.0, 25.0),
                        straight_vertex(75.0, 25.0),
                        straight_vertex(75.0, 75.0),
                        straight_vertex(25.0, 75.0),
                    ],
                    effective_areas: Vec::new(),
                },
            ],
        }
    }

    fn ring_path_shape(rule: FillRule) -> Shape {
        let mut s = rect(1, 0, 50.0, 50.0, 100.0, 100.0, 0xFF0000FF);
        s.kind = Kind::Path;
        s.path = Some(ring_path_data(rule));
        s
    }

    #[test]
    fn path_evenodd_hole_paints_ring_with_empty_center() {
        // End-to-end PATH golden through the FULL tile walk (geometry.rs has
        // unit tests for the path build; this pins the painted pixels).
        // RE-BASELINE (golden class 2): the even-odd HOLE replaces today's TS
        // polyclip fallback — the hole comes from Skia's fill rule, no boolean
        // op preprocessing.
        let mut pool = ShapesPool::new();
        pool.upsert(ring_path_shape(FillRule::EvenOdd));
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

        // Ring pixel (60,60): center (60.5,60.5) → local (10.5,10.5) — inside
        // the outer contour, outside the inner square → red.
        assert_eq!(read_px(&mut surface, 60, 60), [255, 0, 0, 255], "ring");
        // HOLE center (100,100): local (50.5,50.5) — inside BOTH sub-paths →
        // even-odd punches it EMPTY. Exactly [0,0,0,0].
        assert_eq!(read_px(&mut surface, 100, 100), [0, 0, 0, 0], "even-odd hole");
        // Outside the outer contour (45,60): local (−4.5,10.5) → empty.
        assert_eq!(read_px(&mut surface, 45, 60), [0, 0, 0, 0], "outside");
        // CUBIC pin (100,42): local (50.5,−7.5) — above the box top (y=0) but
        // below the bulge apex (−15) → inside the cubic bulge → red. A
        // straight-edged (handles-ignored) implementation leaves this empty.
        assert_eq!(read_px(&mut surface, 100, 42), [255, 0, 0, 255], "cubic bulge");
        // Above the apex (100,30): local (50.5,−20.5) > bulge reach → empty.
        assert_eq!(read_px(&mut surface, 100, 30), [0, 0, 0, 0], "above bulge");
    }

    #[test]
    fn path_nonzero_same_geometry_fills_the_center() {
        // Fill-rule contrast through the full walk: SAME two sub-paths, both
        // wound the same way, nonzero rule → the inner region stays FILLED.
        let mut pool = ShapesPool::new();
        pool.upsert(ring_path_shape(FillRule::NonZero));
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        assert_eq!(read_px(&mut surface, 100, 100), [255, 0, 0, 255], "nonzero center");
        assert_eq!(read_px(&mut surface, 60, 60), [255, 0, 0, 255], "ring still red");
    }

    // ── B.6 slice marker (SliceShape.ts parity — screen-stable dashes) ───

    /// #bbbbbb opaque, unpremul — SLICE_OUTLINE_COLOR from SliceShape.ts.
    const SLICE_GRAY: [u8; 4] = [0xBB, 0xBB, 0xBB, 0xFF];

    /// A slice at world (50.5, 50.5) 200×100 — half-integer placement aligns
    /// the 1-device-px outline band exactly onto pixel rows/columns. DEFENSE
    /// fixture: the wire sends no fills/strokes for slices, but a stray red
    /// fill + thick blue stroke must be IGNORED by the marker pass.
    fn slice_scene() -> ShapesPool {
        let mut s = rect(1, 0, 50.5, 50.5, 200.0, 100.0, 0xFF0000FF);
        s.kind = Kind::Slice;
        s.strokes = vec![Stroke {
            visible: true,
            blend_mode: BlendMode::Normal,
            position: StrokePosition::Center,
            opacity: 1.0,
            width: 8.0,
            paint: PaintData::Solid { rgba: 0x0000FFFF },
        }];
        let mut pool = ShapesPool::new();
        pool.upsert(s);
        pool
    }

    #[test]
    fn slice_paints_dashed_gray_outline_and_nothing_else() {
        // Hand-derived dash map at scale 1 (constants in DEVICE px = world
        // units here): r = 6 → the contour starts at the TL arc's end
        // (56.5, 50.5) — `add_rrect` start_index 0 — and runs CW along the
        // top edge. Pattern [10, 5], phase 0:
        //   ON  x ∈ [56.5, 66.5)   OFF x ∈ [66.5, 71.5)   ON x ∈ [71.5, 81.5)
        // Thickness 1 centered on the outline → top band y ∈ [50, 51].
        let mut surface = paint_to_surface(&slice_scene(), &Modifiers::new(), &test_viewport());

        // First dash: pixel (60,50) lies fully inside band × ON span.
        assert_px_close(read_px(&mut surface, 60, 50), SLICE_GRAY, 3, "first dash");
        // Gap: (68,50) center 68.5 ∈ [66.5, 71.5) → exactly empty. Also pins
        // the defended blue stroke (w=8 would cover this) never painted.
        assert_eq!(read_px(&mut surface, 68, 50), [0, 0, 0, 0], "gap");
        // Second dash pins the 15px period.
        assert_px_close(read_px(&mut surface, 73, 50), SLICE_GRAY, 3, "second dash");
        // Thickness = 1 device px: the rows above/below the band are empty.
        assert_eq!(read_px(&mut surface, 60, 49), [0, 0, 0, 0], "above band");
        assert_eq!(read_px(&mut surface, 60, 51), [0, 0, 0, 0], "below band");
        // Interior EMPTY — a slice has only the outline; the defended wire
        // fill must not paint (TS parity: SliceShape draws no fill).
        assert_eq!(read_px(&mut surface, 150, 100), [0, 0, 0, 0], "interior");

        // ROUNDED CORNER (r = 6 device px): pixel (51,50) sits entirely
        // outside the TL arc band (every point ≥ 7.1 from the arc center
        // (56.5,56.5) > outer band edge 6.5) → empty. A radius-less outline
        // with the same dash origin would paint its top band here.
        assert_eq!(read_px(&mut surface, 51, 50), [0, 0, 0, 0], "corner cut");
        // …and the arc itself paints somewhere in the corner quadrant, in
        // slice gray (phase-robust scan — the dash boundary lands mid-arc, so
        // a fixed arc pixel would pin conic arc-length measurement noise).
        let mut painted = 0;
        for y in 50..=57 {
            for x in 50..=55 {
                let px = read_px(&mut surface, x, y);
                if px[3] > 100 {
                    painted += 1;
                    for c in 0..3 {
                        let d = (px[c] as i16 - 0xBB_i16).abs();
                        assert!(d <= 3, "corner arc pixel ({x},{y}) wrong color: {px:?}");
                    }
                }
            }
        }
        assert!(painted > 0, "TL corner arc painted no pixels");
    }

    #[test]
    fn slice_dash_stays_screen_stable_at_zoom_2() {
        // SCREEN-STABILITY discriminator: at scale 2 (dpr 1 — screen px ==
        // device px here) the dash period must still be 15 screen px
        // (10 on / 5 off) — i.e. 7.5 world units. A world-unit-fixed
        // implementation would paint a 30-px period.
        // Slice at world (50.25, 50.25) → device top-left (100.5, 100.5);
        // r = 6 device px → contour start (106.5, 100.5), CW along the top:
        //   ON x ∈ [106.5, 116.5)  OFF x ∈ [116.5, 121.5)  ON x ∈ [121.5, 131.5)
        // Thickness 1 device px → top band y ∈ [100, 101].
        let mut s = rect(1, 0, 50.25, 50.25, 200.0, 100.0, 0);
        s.kind = Kind::Slice;
        let mut pool = ShapesPool::new();
        pool.upsert(s);
        let vp = Viewport { scale: 2.0, ..test_viewport() };
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &vp);

        assert_px_close(read_px(&mut surface, 110, 100), SLICE_GRAY, 3, "first dash @2x");
        // THE discriminator: device 118 is a GAP at device-stable dashing,
        // but inside the first ON span ([106.5, 126.5)) of a world-fixed one.
        assert_eq!(read_px(&mut surface, 118, 100), [0, 0, 0, 0], "gap @2x");
        assert_px_close(read_px(&mut surface, 124, 100), SLICE_GRAY, 3, "second dash @2x");
        // Thickness stays 1 DEVICE px: a world-fixed 1-world-unit stroke
        // would be 2 device px (band [99.5, 101.5]) and half-cover row 99.
        assert_eq!(read_px(&mut surface, 110, 99), [0, 0, 0, 0], "1 device px thick");
        // Interior stays empty at any zoom.
        assert_eq!(read_px(&mut surface, 300, 200), [0, 0, 0, 0], "interior @2x");
    }


    #[test]
    fn slice_constants_are_css_px_on_high_dpr() {
        // CSS-PX SEMANTICS discriminator (TS parity — SliceShape.ts divides by
        // `viewport.scale` ONLY; PixiJS resolution handles dpr): at scale 1,
        // dpr 2 the canvas factor is 2, but slice constants stay in CSS px —
        // dash 10 CSS px = 10 world units = 20 DEVICE px. Slice at world
        // (10.25, 10.25), r = 6 CSS px → contour start world (16.25, 10.25) →
        // device (32.5, 20.5), CW along the top. CSS pattern in device px:
        //   ON x ∈ [32.5, 52.5)   OFF x ∈ [52.5, 62.5)   ON x ∈ [62.5, 82.5)
        // A DEVICE-px reading (divide by scale×dpr) would halve EVERYTHING
        // incl. the radius (contour start device 26.5): ON [26.5,36.5)
        // OFF [36.5,41.5) ON [41.5,51.5) OFF [51.5,56.5) ON [56.5,66.5) —
        // device x = 56 becomes a half-lit AA boundary pixel, never exactly
        // empty, so the exact-[0,0,0,0] assert still discriminates.
        let mut s = rect(1, 0, 10.25, 10.25, 200.0, 100.0, 0);
        s.kind = Kind::Slice;
        let mut pool = ShapesPool::new();
        pool.upsert(s);
        let vp = Viewport { scale: 1.0, dpr: 2.0, ..test_viewport() };
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &vp);

        // Thickness 1 CSS px = 2 device px, band y ∈ [19.5, 21.5): row 20 is
        // fully covered under both readings — use it for the dash probes.
        assert_px_close(read_px(&mut surface, 36, 20), SLICE_GRAY, 3, "first dash @dpr2");
        // THE discriminator: device 56 (center 56.5) is a GAP under CSS-px
        // semantics but inside a lit dash under device-px semantics.
        assert_eq!(read_px(&mut surface, 56, 20), [0, 0, 0, 0], "gap @dpr2 pins CSS px");
        assert_px_close(read_px(&mut surface, 66, 20), SLICE_GRAY, 3, "second dash @dpr2");
        // Row 22 (center 22.5) is past the 2-device-px band → empty.
        assert_eq!(read_px(&mut surface, 36, 22), [0, 0, 0, 0], "below band @dpr2");
    }

    #[test]
    fn invisible_shape_paints_nothing() {
        let mut pool = ShapesPool::new();
        let mut r = rect(1, 0, 0.0, 0.0, 100.0, 100.0, 0xFF0000FF);
        r.visible = false;
        pool.upsert(r);

        // `paint_tile` clears the tile to TRANSPARENT, and the invisible shape
        // contributes nothing → the pixel stays transparent black.
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        assert_eq!(
            read_px(&mut surface, 50, 50),
            [0, 0, 0, 0],
            "invisible shape must not paint (tile stays transparent)"
        );
    }

    // ── C.3 rounded / squircle frame clipping (re-baseline, matrix §5) ──────
    // Fixes the TS sharp-rect clip bug (traits/ClipRegion.ts:25 — `rect(...)`,
    // no radii): a clipContent frame with cornerRadius/cornerSmoothing must
    // clip its children by the ROUNDED / SQUIRCLE silhouette, not a sharp box.

    #[test]
    fn rounded_frame_clips_child_by_the_arc() {
        // CONFIRMING golden (re-baseline): the rounded-corner clip is the case
        // today's TS sharp-rect mask gets WRONG (traits/ClipRegion.ts:25 masks
        // with `rect(...)`, ignoring radii). render-core must clip by the ARC.
        // Frame (40,40) 200×200, cornerRadius 24, clipContent. A child rect
        // covers the whole frame body, so the frame's TOP-LEFT corner region
        // is filled by the child only where the rounded clip admits it.
        //
        // Probe two pixels INSIDE the frame's top-left corner square (the
        // 24×24 box from the frame origin (40,40) to (64,64)):
        //   • OUTSIDE the r=24 arc — local (2,2) from the corner, distance
        //     from arc center (24,24) ≈ 31 > 24 → CLIPPED (empty). A sharp-rect
        //     clip (today's TS bug) would paint this pixel.
        //   • INSIDE the arc — near the corner-square's inner diagonal, e.g.
        //     local (30,30), distance ≈ 8.5 < 24 → child VISIBLE.
        let mut pool = ShapesPool::new();
        let mut f = frame(1, 0, 40.0, 40.0, 200.0, 200.0, 0);
        f.clip_content = true;
        f.corner_radius = [24.0; 4];
        pool.upsert(f);
        // Child fully covers the frame body (LOCAL (0,0) → WORLD (40,40)).
        pool.upsert(rect(2, 1, 0.0, 0.0, 200.0, 200.0, 0xFF0000FF));

        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        // World (42,42) = local-from-corner (2,2): outside the arc → clipped.
        assert_eq!(
            read_px(&mut surface, 42, 42),
            [0, 0, 0, 0],
            "outside-arc corner pixel must be clipped (sharp-rect bug fix)"
        );
        // World (70,70) = local-from-corner (30,30): inside the arc → visible.
        assert_eq!(
            read_px(&mut surface, 70, 70),
            [255, 0, 0, 255],
            "inside-arc pixel must show the child"
        );
    }

    #[test]
    fn squircle_frame_clips_child_by_the_squircle() {
        // The RED→GREEN test: today's clip (clip_rrect) IGNORES corner_smoothing
        // entirely, so a squircle frame clips with a plain circular-arc rrect.
        // After the cutover the clip routes through `silhouette`, which honors
        // cornerSmoothing — the child is clipped by the SQUIRCLE, whose
        // edge-approach onset cuts inward MORE than the rrect arc (geometry.rs:
        // `squircle_transition_cuts_inside_the_plain_rrect`).
        //
        // Frame (0,0) 200×200, r=60, cs=1.0 (max smoothing), clipContent; child
        // covers the whole body. World == local (frame at origin). Pixel
        // (48,198) on the bottom edge near the BL corner is one of exactly two
        // pixels that solidly distinguish the two clips: the rrect's bottom edge
        // there is still STRAIGHT (fully painted, α≈253), while the squircle's
        // onset has already pulled the contour inward (α=0). A circular-arc clip
        // (today's bug) paints it; the squircle clips it.
        let mut pool = ShapesPool::new();
        let mut f = frame(1, 0, 0.0, 0.0, 200.0, 200.0, 0);
        f.clip_content = true;
        f.corner_radius = [60.0; 4];
        f.corner_smoothing = 1.0;
        pool.upsert(f);
        pool.upsert(rect(2, 1, 0.0, 0.0, 200.0, 200.0, 0x33CC66FF));

        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        // Squircle cuts further inward than the rrect along the edge approach.
        assert_eq!(
            read_px(&mut surface, 48, 198),
            [0, 0, 0, 0],
            "squircle clip cuts where a circular-arc clip would still paint"
        );
        // Deep interior: visible under any reasonable corner shape.
        assert_eq!(
            read_px(&mut surface, 100, 100),
            [51, 204, 102, 255],
            "interior child pixel stays visible"
        );
    }

    #[test]
    fn rounded_clip_rotates_with_the_frame() {
        // A.4 confirmation: the clip is pushed inside the node matrix scope, so
        // a rotated clipping frame clips its child by the ROTATED rounded
        // boundary. Frame (60,60) 120×120, r=40, clipContent, rotation 45°
        // about its center (120,120); child covers the body.
        //
        // The frame's TOP-LEFT corner (local (0,0)) rotates to the LEFT vertex
        // of the diamond at world (120 − 60√2, 120) ≈ (35.1, 120). The rounded
        // clip cuts that vertex. Probe a pixel just inside that rotated vertex
        // tip — empty (rounded cut on the rotated boundary) — and the rotated
        // center — visible.
        let mut pool = ShapesPool::new();
        let mut f = frame(1, 0, 60.0, 60.0, 120.0, 120.0, 0);
        f.clip_content = true;
        f.corner_radius = [40.0; 4];
        f.rotation = 45.0;
        pool.upsert(f);
        pool.upsert(rect(2, 1, 0.0, 0.0, 120.0, 120.0, 0x0D99FFFF));

        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        // Left diamond vertex tip (world ≈ (37,120)): the r=40 rounded corner
        // cuts the tip on the rotated boundary → clipped. A sharp-rect clip
        // would still paint up to the very tip.
        assert_eq!(
            read_px(&mut surface, 37, 120),
            [0, 0, 0, 0],
            "rotated rounded clip cuts the diamond's corner tip"
        );
        // Rotated center stays inside the clip → child visible.
        assert_eq!(
            read_px(&mut surface, 120, 120),
            [13, 153, 255, 255],
            "rotated frame center shows the child"
        );
    }

    // ── C.8 tile-local paint walk (ids_in + ancestor prune) ──────────────

    /// Simulate the pruned DFS that `paint_tile` / `paint_subtree` run, counting
    /// how many nodes are VISITED (recursed into) for a given `relevant` set. The
    /// predicate is identical to production: recurse into a root/child C iff
    /// `relevant.contains(C)`. Pure over the pool — no Skia, no canvas.
    fn count_visited(pool: &ShapesPool, relevant: &HashSet<u32>) -> usize {
        fn walk(pool: &ShapesPool, id: u32, relevant: &HashSet<u32>, n: &mut usize) {
            *n += 1;
            for &child in pool.children_of(id) {
                if relevant.contains(&child) {
                    walk(pool, child, relevant, n);
                }
            }
        }
        let mut n = 0usize;
        for &root in pool.children_of(ROOT_PARENT) {
            if relevant.contains(&root) {
                walk(pool, root, relevant, &mut n);
            }
        }
        n
    }

    #[test]
    fn relevant_set_includes_candidate_ancestors() {
        // Chain root(1) → child(2) → grandchild(3). A tile holding ONLY the
        // grandchild's body lists candidate {3}; `relevant` must pull in 2 and 1
        // so the DFS can reach 3 through its parent chain (clip + matrix).
        let mut pool = ShapesPool::new();
        pool.upsert(frame(1, 0, 0.0, 0.0, 1000.0, 1000.0, 0));
        pool.upsert(frame(2, 1, 0.0, 0.0, 500.0, 500.0, 0));
        pool.upsert(rect(3, 2, 0.0, 0.0, 50.0, 50.0, 0xFF0000FF));

        let candidates: HashSet<u32> = [3].into_iter().collect();
        let relevant = relevant_ids_for_tile(&candidates, &pool);
        assert!(relevant.contains(&3), "candidate itself is relevant");
        assert!(relevant.contains(&2), "parent is relevant (clip/matrix chain)");
        assert!(relevant.contains(&1), "grandparent root is relevant");
        assert_eq!(relevant.len(), 3, "exactly the chain, no extra siblings");
    }

    #[test]
    fn relevant_set_excludes_unrelated_subtrees() {
        // Two sibling subtrees under root. A tile candidate in subtree A must NOT
        // pull subtree B into `relevant` — B's DFS is pruned entirely.
        let mut pool = ShapesPool::new();
        pool.upsert(frame(1, 0, 0.0, 0.0, 100.0, 100.0, 0)); // subtree A root
        pool.upsert(rect(2, 1, 0.0, 0.0, 50.0, 50.0, 0xFF0000FF)); // A child (candidate)
        pool.upsert(frame(3, 0, 5000.0, 5000.0, 100.0, 100.0, 0)); // subtree B root
        pool.upsert(rect(4, 3, 0.0, 0.0, 50.0, 50.0, 0x00FF00FF)); // B child

        let candidates: HashSet<u32> = [2].into_iter().collect();
        let relevant = relevant_ids_for_tile(&candidates, &pool);
        assert!(relevant.contains(&1) && relevant.contains(&2), "subtree A in");
        assert!(!relevant.contains(&3) && !relevant.contains(&4), "subtree B pruned");
        // The pruned DFS visits ONLY A's two nodes, never B's.
        assert_eq!(count_visited(&pool, &relevant), 2, "only subtree A walked");
    }

    #[test]
    fn one_tile_visit_count_is_sublinear_in_scene_size() {
        // The O(scene)-per-tile gap closer: 1024 rects, each in its OWN tile (a
        // 32×32 grid spaced > TILE_SIZE apart, all at root). Painting ONE tile
        // visits only the handful of candidates the indexer placed there — NOT
        // the whole 1024-node pool. We pin < 50 visits (one tile holds ~1 rect).
        let mut pool = ShapesPool::new();
        let mut id = 1u32;
        let spacing = TILE_SIZE + 100.0; // > one tile apart → distinct tiles
        for gx in 0..32 {
            for gy in 0..32 {
                let x = gx as f32 * spacing;
                let y = gy as f32 * spacing;
                pool.upsert(rect(id, 0, x, y, 40.0, 40.0, 0xFF0000FF));
                id += 1;
            }
        }
        assert_eq!(pool.len(), 1024, "1024 separated rects");

        // The rect at grid (3,4) lives at world (≈1836, ≈2448). Its tile bucket
        // (at scale 1, dpr 1) holds just that one id — simulate `grid.ids_in`.
        let target_x = 3.0 * spacing;
        let target_y = 4.0 * spacing;
        // Find the id whose origin is at the target cell (the only candidate).
        let candidate = pool
            .ids()
            .find(|&i| {
                let s = pool.get(i).unwrap();
                (s.x - target_x).abs() < 1.0 && (s.y - target_y).abs() < 1.0
            })
            .expect("target rect exists");
        let candidates: HashSet<u32> = [candidate].into_iter().collect();
        let relevant = relevant_ids_for_tile(&candidates, &pool);

        let visited = count_visited(&pool, &relevant);
        assert!(
            visited < 50,
            "one-tile paint visited {visited} nodes — must be sub-linear (< 50), not ~1024"
        );
        // For this flat scene it's exactly the lone candidate.
        assert_eq!(visited, 1, "a flat well-separated scene visits exactly its candidate");
    }

    #[test]
    fn pruned_walk_is_pixel_identical_to_full_walk_equivalence() {
        // EQUIVALENCE: painting `build_scene` with a correctly-derived `relevant`
        // set (every shape whose AABB touches tile (0,0), plus ancestors) must be
        // PIXEL-IDENTICAL to the unpruned (`None`) walk. This is the in-code proof
        // that the prune is a pure optimization — the committed golden uses the
        // `None` path, so a divergence here would mean the prune drops a node that
        // should paint (a correctness bug).
        let (pool, vp) = build_scene();

        // Full walk (None) — the golden's path.
        let mut full = paint_to_surface(&pool, &Modifiers::new(), &vp);

        // Pruned walk: derive candidates as every shape whose mapped AABB touches
        // tile (0,0) — exactly what the grid indexer would record — then add
        // ancestors. (build_scene's shapes all fall in tile (0,0).)
        let candidates: HashSet<u32> = pool.ids().collect();
        let relevant = relevant_ids_for_tile(&candidates, &pool);
        let mut pruned = surfaces::raster_n32_premul((512, 512)).expect("raster surface");
        paint_tile(
            pruned.canvas(),
            (0, 0),
            &pool,
            &Modifiers::new(),
            &vp,
            &crate::render::images::EmptyImageProvider,
            &crate::render::instances::EmptyInstanceProvider,
            &crate::text::fonts::FontStore::new(),
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::effect_cache::EmptyEffectSnapshotProvider,
            crate::render::lod::lod_flags_for(vp.scale),
            false, // fast_mode off — full fidelity
            Some(&relevant),
        );

        // Compare a spread of probe pixels (frame body, clipped child, rounded
        // child, free rect) — identical on both paths.
        for &(x, y) in &[(60, 60), (130, 110), (70, 70), (350, 350), (10, 10)] {
            assert_eq!(
                read_px(&mut full, x, y),
                read_px(&mut pruned, x, y),
                "pruned vs full walk differ at ({x},{y})"
            );
        }
    }

    #[test]
    fn cross_tile_clip_child_inherits_frame_clip_under_prune() {
        // CORRECTNESS the ancestor inclusion protects: a clipping frame whose
        // BODY is in another tile must still clip a child that lands in THIS tile.
        // Frame (1) clipContent at world (0,0) 600×600 — spans tiles (0,0) and
        // (1,1). Child (2) at LOCAL (520,520) → world (520,520), 200×200: its body
        // straddles tile (1,1) but the clip trims it to the frame's 600×600 box,
        // so world (560,560) is INSIDE the frame and painted, world (605,605) is
        // OUTSIDE the frame and clipped away. We paint tile (1,1) with a `relevant`
        // set derived from candidate {2} — which MUST pull in frame 1 so the clip
        // applies. Without ancestor inclusion the child would paint UNCLIPPED.
        let mut pool = ShapesPool::new();
        let mut f = frame(1, 0, 0.0, 0.0, 600.0, 600.0, 0);
        f.clip_content = true;
        pool.upsert(f);
        pool.upsert(rect(2, 1, 520.0, 520.0, 200.0, 200.0, 0xFF0000FF));

        let candidates: HashSet<u32> = [2].into_iter().collect();
        let relevant = relevant_ids_for_tile(&candidates, &pool);
        assert!(relevant.contains(&1), "clipping frame ancestor must be relevant");

        // Paint tile (1,1) (world [512,1024)) with the prune set.
        let mut surface = surfaces::raster_n32_premul((512, 512)).expect("raster surface");
        paint_tile(
            surface.canvas(),
            (1, 1),
            &pool,
            &Modifiers::new(),
            &test_viewport(),
            &crate::render::images::EmptyImageProvider,
            &crate::render::instances::EmptyInstanceProvider,
            &crate::text::fonts::FontStore::new(),
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::effect_cache::EmptyEffectSnapshotProvider,
            crate::render::lod::lod_flags_for(test_viewport().scale),
            false, // fast_mode off — full fidelity
            Some(&relevant),
        );
        // Tile (1,1) maps world (512,512) to local (0,0). World (560,560) → tile
        // px (48,48): inside the frame (≤600) → child red painted (clip kept it).
        assert_eq!(read_px(&mut surface, 48, 48), [255, 0, 0, 255], "inside frame clip → painted");
        // World (605,605) → tile px (93,93): OUTSIDE the frame (>600) → clipped.
        assert_eq!(read_px(&mut surface, 93, 93), [0, 0, 0, 0], "outside frame clip → trimmed");
    }

    // ── composite paint-order lock (every pass coexisting on one node) ────────

    /// Build the composite scene: ONE container (frame) carrying simultaneously
    /// every paint pass, over a transparent tile, plus an overflowing child.
    ///
    /// Frame (id 2) at WORLD (50,50) 200×200 — body box (50,50)-(250,250):
    ///   * own fill GREEN 0x00FF00FF;
    ///   * own center stroke RED w=8 (so the frame is NOT a single-drawable
    ///     container — `has_own_drawable` is true — and the D2 alpha layer is
    ///     forced even with one child);
    ///   * dropShadow BLACK offset (40,40), radius 0, spread 0 → a CRISP copy of
    ///     the frame silhouette translated to WORLD (90,90)-(290,290), painted
    ///     UNDER the body (and BEFORE the clip, so it is unclipped);
    ///   * innerShadow BLACK 0xCC offset (0,20), radius 8 → darkens the interior
    ///     near the TOP edge (the offset's source edge), painted OVER the fill
    ///     AND over the children;
    ///   * layer blur radius 2 → σ 1 (small: edges soften ≈1px, flat regions
    ///     ≥4px from any edge read the unblurred value) wrapping the WHOLE scope;
    ///   * opacity 0.5 (D2 flatten) AND blend MULTIPLY (D4) → ONE combined group
    ///     layer carrying both;
    ///   * clip_content true;
    ///   * child (id 3) at LOCAL (150,150) 200×200 → WORLD (200,200)-(400,400),
    ///     BLUE fill — overflows the frame's (50,50)-(250,250) clip on the
    ///     bottom-right.
    ///
    /// NO BACKDROP: the tile starts transparent. The MULTIPLY group layer
    /// composites against the transparent tile, where Porter-Duff multiply
    /// reduces to `src` (multiply(src, dst=0, dst_a=0) = src·(1−0) = src) — so
    /// the blend is PRESENT (counted in the save_layer tally) but acts as
    /// identity, keeping the pixel math computable: the flattened opaque subtree
    /// composites at α 0.5 → unpremul color unchanged, alpha = flat_alpha × 0.5.
    fn build_composite_scene() -> ShapesPool {
        use crate::scene::paint_data::{Effect, EffectKind, Stroke, StrokePosition};
        let mut pool = ShapesPool::new();

        let mut f = frame(2, 0, 50.0, 50.0, 200.0, 200.0, 0x00FF00FF);
        f.clip_content = true;
        f.opacity = 0.5;
        f.blend_mode = BlendMode::Multiply;
        f.strokes = vec![Stroke {
            visible: true,
            blend_mode: BlendMode::Normal,
            position: StrokePosition::Center,
            opacity: 1.0,
            width: 8.0,
            paint: PaintData::Solid { rgba: 0xFF0000FF },
        }];
        f.effects = vec![
            Effect {
                kind: EffectKind::DropShadow,
                visible: true,
                rgba: 0x000000FF,
                offset: (40.0, 40.0),
                radius: 0.0,
                spread: 0.0,
            },
            Effect {
                kind: EffectKind::InnerShadow,
                visible: true,
                rgba: 0x000000CC,
                offset: (0.0, 20.0),
                radius: 8.0,
                spread: 0.0,
            },
            Effect {
                kind: EffectKind::Blur,
                visible: true,
                rgba: 0,
                offset: (0.0, 0.0),
                radius: 2.0,
                spread: 0.0,
            },
        ];
        pool.upsert(f);

        // Overflowing child: world (200,200)-(400,400), clipped to the frame.
        pool.upsert(rect(3, 2, 150.0, 150.0, 200.0, 200.0, 0x0000FFFF));

        pool
    }

    #[test]
    fn composite_paint_order_holds_across_all_passes() {
        // ORDER-CONTRACT LOCK before phase-5 text lands on top: one node with
        // own fill + own stroke + dropShadow + innerShadow + layer blur +
        // opacity 0.5 + a real MULTIPLY blend + clip_content + an overflowing
        // child, rendered through the full `paint_tile` walk. Four pixels
        // discriminate the order; the save_layer count is the structural
        // backstop. Probe coordinates are device px (scale 1, dpr 1, tile (0,0),
        // so device == world); read_px returns UNPREMUL RGBA. Group opacity 0.5
        // halves every flattened-subtree alpha to 128.
        let pool = build_composite_scene();

        reset_save_layer_count();
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

        // (1) SHADOW IS UNDER THE FILL — a drop-shadow-band pixel OUTSIDE the
        // body shows shadow, not fill. World (270,270): inside the offset shadow
        // band (90,90)-(290,290) but OUTSIDE the body (x=270>250) and outside
        // the child's clipped region (the child is trimmed at the frame's 250
        // bound) → bare black shadow. Crisp (radius 0); the nearest band edge
        // (x=290, y=290) is ≈19px away, far from the σ=1 blur. Flattened black
        // opaque → group α 0.5 → unpremul [0,0,0,128].
        assert_px_close(
            read_px(&mut surface, 270, 270),
            [0, 0, 0, 128],
            4,
            "drop shadow band outside the body shows shadow (under the fill)",
        );

        // (2) BODY SHOWS FILL, NOT SHADOW (the shadow is UNDER) AND the group
        // opacity flattened (alpha reflects 0.5). World (150,150): deep interior
        // of the body — the shadow band ALSO covers it (band is (90,90)-(290,290)),
        // but the green fill paints OVER the shadow → green wins. 100px from the
        // top edge so the inner shadow (offset (0,20) r8) has fallen off; ≥4px
        // from every edge so the σ=1 blur and the center stroke (≤4px from the
        // outline) don't reach. Not covered by the child (child starts world 200).
        // Flattened opaque green → group α 0.5 → unpremul [0,255,0,128].
        // The alpha 128 = 0.5×255 IS the group-opacity-flatten discriminator.
        assert_px_close(
            read_px(&mut surface, 150, 150),
            [0, 255, 0, 128],
            4,
            "body interior shows fill over shadow; alpha 128 = group opacity 0.5",
        );

        // (3) INNER SHADOW IS OVER THE FILL — a pixel just inside the top edge is
        // DARKENED by the inner shadow vs the pure fill. World (150,56): 6px below
        // the top edge (50), inside the body. The innerShadow (offset (0,20)) is
        // STRONGEST at the top edge it offsets FROM (the SrcOut chain inverts the
        // shifted-down source alpha — see effects.rs), so the green fill here is
        // darkened toward black. The SrcOut/blur chain is hard to pin exactly
        // (the inner-shadow goldens use inequality asserts for the same reason),
        // so we assert the DIRECTION: the green channel is clearly below the pure
        // fill's 255 (probe 2), while still green-dominant (R,B ≈ 0). Above the
        // shadow band (y=56 < 90) and not under the child. Alpha stays 128 (the
        // inner shadow is OVER opaque green → still opaque pre-flatten).
        let top = read_px(&mut surface, 150, 56);
        assert!(
            top[1] < 200,
            "inner shadow over the fill darkens the green near the top edge: {top:?}"
        );
        assert!(
            top[0] < 40 && top[2] < 40,
            "darkened pixel stays green-dominant (inner shadow is black): {top:?}"
        );
        assert!(
            (top[3] as i16 - 128).abs() <= 6,
            "inner shadow over opaque fill keeps the group-flattened alpha: {top:?}"
        );

        // (4) THE CLIP BOUNDS THE CHILD — a child pixel OUTSIDE the clip
        // silhouette is empty. World (300,300): the child spans world
        // (200,200)-(400,400) but the frame clips to (50,50)-(250,250), so
        // x=300>250 AND y=300>250 are trimmed. The drop-shadow band also ends at
        // (290,290), so nothing paints here → fully transparent.
        assert_eq!(
            read_px(&mut surface, 300, 300),
            [0, 0, 0, 0],
            "child pixel outside the frame clip is empty",
        );

        // STRUCTURAL BACKSTOP: the combined D2-alpha+D4-blend group layer (1) +
        // the layer blur (1) = 2 save_layer calls. The frame is NOT a
        // single-drawable container (it has own fill+stroke), so the alpha layer
        // is forced; the multiply folds into the SAME layer (never two stacked).
        assert_eq!(
            save_layer_count(),
            2,
            "one combined group layer (alpha+blend) + one blur layer",
        );
    }

    /// Holistic golden for the composite scene — a backstop next to the
    /// order-discriminating pixel asserts above. Generate/refresh with
    /// UPDATE_GOLDEN=1; a missing committed golden FAILS (never silently passes).
    #[test]
    fn composite_paint_order_matches_golden() {
        let pool = build_composite_scene();
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        let image = surface.image_snapshot();
        let png = image
            .encode(None, EncodedImageFormat::PNG, None)
            .expect("png")
            .as_bytes()
            .to_vec();

        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("composite_order.png");
        if golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("composite_paint_order_matches_golden: wrote baseline to {}", path.display());
            return;
        }
        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        assert_image_close(&png, &expected, 2, 0.01);
    }

    // ── B1: the TILE BAKE keeps effects in fast-mode (no cache poisoning) ─────
    // A tile bake writes the CACHE; a cached tile must be FULL-FIDELITY. Dropping an
    // effect during a gesture would bake an effect-LESS tile that persists until the
    // settle re-bake — the "blur, no blur" FLICKER the user reported. (Penpot drops
    // effects only on a transient target it never caches; we have no transient path,
    // so the bake stays full-fidelity in BOTH modes.) These pin that a fast-mode bake
    // paints the same drop shadow / layer blur as a rest bake.

    /// A red rect with a black drop shadow that bleeds LEFT of the body. The shadow
    /// band must paint in BOTH rest and fast-mode bakes (cache stays full-fidelity).
    #[test]
    fn fast_mode_bake_keeps_drop_shadow() {
        let mut pool = ShapesPool::new();
        let mut r = rect(1, ROOT_PARENT, 100.0, 100.0, 100.0, 100.0, 0xFF0000FF);
        // Shadow offset (-20, 0), radius 0 (crisp): the shadow is a black band at
        // x ∈ [80, 100], outside the body's left edge (x = 100).
        r.effects = vec![Effect {
            kind: EffectKind::DropShadow,
            visible: true,
            rgba: 0x000000FF,
            offset: (-20.0, 0.0),
            radius: 0.0,
            spread: 0.0,
        }];
        pool.upsert(r);
        let vp = test_viewport();
        let modifiers = Modifiers::new();

        // The shadow band is opaque black at rest AND in fast-mode — the bake never
        // drops it, so a tile cached mid-gesture is not shadow-less (no flicker).
        for fast in [false, true] {
            let mut surf = paint_to_surface_fast(&pool, &modifiers, &vp, fast);
            let px = read_px(&mut surf, 90, 150);
            assert!(
                px[3] > 200,
                "the drop shadow must paint in the bake (fast={fast}, got {px:?})"
            );
        }
    }

    /// A red rect with a layer blur. The blur bleeds past the body edge in BOTH rest
    /// and fast-mode bakes — the cache is full-fidelity, so the soft edge never
    /// snaps to sharp mid-gesture (the flicker).
    #[test]
    fn fast_mode_bake_keeps_layer_blur() {
        let mut pool = ShapesPool::new();
        let mut r = rect(1, ROOT_PARENT, 100.0, 100.0, 100.0, 100.0, 0xFF0000FF);
        r.effects = vec![Effect {
            kind: EffectKind::Blur,
            visible: true,
            rgba: 0,
            offset: (0.0, 0.0),
            radius: 16.0, // σ = 8 — a wide, clearly-visible blur
            spread: 0.0,
        }];
        pool.upsert(r);
        let vp = test_viewport();
        let modifiers = Modifiers::new();

        // The σ=8 blur bleeds the body well past its edge (x=200) in BOTH modes — the
        // outside probe carries non-zero alpha whether or not a gesture is in flight.
        for fast in [false, true] {
            let mut surf = paint_to_surface_fast(&pool, &modifiers, &vp, fast);
            let outside = read_px(&mut surf, 215, 150);
            assert!(
                outside[3] > 0,
                "the layer blur must bleed past the edge in the bake (fast={fast}, got {outside:?})"
            );
        }
    }
}
