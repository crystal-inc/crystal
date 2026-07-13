// Flat shape pool with a parent-link + `by_parent` index. Storage is a dense
// Vec + id→index map, the hierarchy is parent-link based, and the child lists
// are rebuilt from deltas
// (engine model: NO denormalized child list lives on the shape itself).

use std::collections::{HashMap, HashSet};

use super::modifiers::{EffectiveLocal, Modifiers};
use super::shape::{Kind, Shape};

/// Sentinel parent id meaning "root" (matches the TS interner, which reserves 0
/// for root/null parent).
pub const ROOT_PARENT: u32 = 0;

/// Axis-aligned world bounds of a transformed shape (`world_aabb`). Plain
/// floats — `scene/` stays Skia-free (the tiles layer converts to its own
/// `Bounds` at the call site).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Aabb {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl Aabb {
    /// Inflate uniformly on every side by `d` (the painted-reach inflation —
    /// `render/effects.rs::painted_outset` — applied by the tile indexer in
    /// `wasm_api::update_subtree_tiles`; the paint cull applies the same
    /// outset via Skia's `Rect::with_outset`).
    pub fn outset(self, d: f32) -> Aabb {
        Aabb {
            x: self.x - d,
            y: self.y - d,
            w: self.w + 2.0 * d,
            h: self.h + 2.0 * d,
        }
    }
}

/// Hand-rolled 2D affine matrix — DELIBERATELY not skia_safe's `Matrix` so the
/// scene mirror stays free of rendering deps (D10 choice, documented in the
/// phase-4 plan). Layout matches the Canvas2D `setTransform(a, b, c, d, tx, ty)`
/// convention:
///   x' = a·x + c·y + tx
///   y' = b·x + d·y + ty
/// `concat(m, n)` is the matrix product m×n — `n` applies FIRST (same order as
/// Skia's `Matrix::concat`), so `paint.rs`'s Skia composition and this one
/// produce the SAME world matrices (pinned by tests below + the paint pixel
/// tests).
///
/// f32 throughout: deep ancestor chains accumulate f32 rounding drift, but the
/// Skia paint path composes the SAME f32 local matrices in the same order, so
/// both sides drift identically — parity holds without reaching for f64.
#[derive(Clone, Copy, Debug)]
pub struct Affine {
    a: f32,
    b: f32,
    c: f32,
    d: f32,
    tx: f32,
    ty: f32,
}

impl Affine {
    pub const IDENTITY: Affine = Affine {
        a: 1.0,
        b: 0.0,
        c: 0.0,
        d: 1.0,
        tx: 0.0,
        ty: 0.0,
    };

    fn translate(tx: f32, ty: f32) -> Affine {
        Affine {
            tx,
            ty,
            ..Affine::IDENTITY
        }
    }

    fn rotate_deg(deg: f32) -> Affine {
        let (sin, cos) = deg.to_radians().sin_cos();
        // y-down screen space: positive degrees rotate clockwise visually,
        // matching Skia's `Matrix::rotate_deg`.
        Affine {
            a: cos,
            b: sin,
            c: -sin,
            d: cos,
            tx: 0.0,
            ty: 0.0,
        }
    }

    fn scale(sx: f32, sy: f32) -> Affine {
        Affine {
            a: sx,
            d: sy,
            ..Affine::IDENTITY
        }
    }

    /// `self × rhs` — `rhs` applies FIRST (Skia concat order).
    pub fn concat(&self, rhs: &Affine) -> Affine {
        Affine {
            a: self.a * rhs.a + self.c * rhs.b,
            b: self.b * rhs.a + self.d * rhs.b,
            c: self.a * rhs.c + self.c * rhs.d,
            d: self.b * rhs.c + self.d * rhs.d,
            tx: self.a * rhs.tx + self.c * rhs.ty + self.tx,
            ty: self.b * rhs.tx + self.d * rhs.ty + self.ty,
        }
    }

    fn map_point(&self, x: f32, y: f32) -> (f32, f32) {
        (
            self.a * x + self.c * y + self.tx,
            self.b * x + self.d * y + self.ty,
        )
    }

    /// AABB of the local rect `(0, 0, w, h)`'s 4 mapped corners.
    pub fn map_rect_aabb(&self, w: f32, h: f32) -> Aabb {
        self.map_rect_aabb_ltrb(0.0, 0.0, w, h)
    }

    /// AABB of an arbitrary LOCAL rect `(x0, y0)..(x1, y1)` mapped through this
    /// affine — the per-side-reach twin of [`Self::map_rect_aabb`] (P3): a drop
    /// shadow's offset is LOCAL (it rotates with the node), so the tile indexer
    /// inflates the LOCAL rect per side and maps the inflated corners, instead
    /// of outsetting the already-mapped AABB (wrong under rotation).
    pub fn map_rect_aabb_ltrb(&self, x0: f32, y0: f32, x1: f32, y1: f32) -> Aabb {
        let corners = [
            self.map_point(x0, y0),
            self.map_point(x1, y0),
            self.map_point(x0, y1),
            self.map_point(x1, y1),
        ];
        let (mut min_x, mut min_y) = corners[0];
        let (mut max_x, mut max_y) = corners[0];
        for &(x, y) in &corners[1..] {
            min_x = min_x.min(x);
            min_y = min_y.min(y);
            max_x = max_x.max(x);
            max_y = max_y.max(y);
        }
        Aabb {
            x: min_x,
            y: min_y,
            w: max_x - min_x,
            h: max_y - min_y,
        }
    }
}

/// The node-local transform per D10 (parity matrix §1) — the SAME formula as
/// `render/transform.rs::local_matrix` (the painting twin; the two MUST stay in
/// lockstep or the dirty-tile footprint desyncs from the pixels):
/// `T(x + w/2, y + h/2) · R(rotation°) · F(flipH) · T(-w/2, -h/2)`
/// over the gesture-effective values (`Modifiers::effective_local` — box
/// override replaces x/y/w/h/rotation, drag translation already folded into
/// `eff.x`/`eff.y`, composing BEFORE the local matrix so descendants ride
/// along). Flip stays the shape's own. Public so a subtree walker (the tile
/// re-indexer in `wasm_api`) can compose ONE local matrix per visited node
/// onto a precomposed parent `Affine` instead of re-walking the ancestor
/// chain per descendant.
pub fn local_affine(s: &Shape, eff: &EffectiveLocal) -> Affine {
    let flip_x = if s.flip_horizontal { -1.0 } else { 1.0 };
    Affine::translate(eff.x + eff.w * 0.5, eff.y + eff.h * 0.5)
        .concat(&Affine::rotate_deg(eff.rotation))
        .concat(&Affine::scale(flip_x, 1.0))
        .concat(&Affine::translate(-eff.w * 0.5, -eff.h * 0.5))
}

pub struct ShapesPool {
    shapes: Vec<Shape>,
    id_to_idx: HashMap<u32, usize>,
    // parent id (0 = root) → ordered child ids. A parent's entry can exist
    // before the parent shape itself is inserted (forward references).
    by_parent: HashMap<u32, Vec<u32>>,
    // Per-node TEXT content version (phase 5, B.1). Bumped on EVERY upsert of a
    // `Kind::Text` node, so the render-side text-layout cache can detect "this
    // node's text changed → re-lay-out, only this node" with a cheap u64 compare
    // (`version_of`). Non-text nodes never get an entry. `clear()` (a BULK reset)
    // drops the map — the new scene's text nodes start fresh from version 1.
    text_versions: HashMap<u32, u64>,
    // PER-KIND/PER-FEATURE LIVE COUNTS (8 perf: O(changed) idle frame). Maintained
    // incrementally on `upsert` / `remove` / `clear` so a per-frame render pre-pass
    // for a node category the scene LACKS short-circuits in O(1) instead of scanning
    // the whole pool. Each counts the number of LIVE shapes contributing to that
    // category — `text_count > 0` gates `layout_text_nodes`, `image_count` gates
    // `decode_referenced_assets`, `instance_count` gates `snapshot_referenced_
    // variants`, `effect_node_count` (shapes with ≥1 visible effect) gates
    // `bake_effect_leaves`. An in-place upsert that changes a node's kind / effect
    // presence decrements the OLD contribution before adding the new (see
    // `kind_count_of` / `has_visible_effect`).
    text_count: usize,
    image_count: usize,
    instance_count: usize,
    effect_node_count: usize,
    // PER-KIND/PER-FEATURE ID BUCKETS (8 round-1 perf: O(nodes-per-kind), not O(scene) idle pre-pass).
    // The counts above answer "does the scene have ANY node of this category?" in O(1)
    // — but when the answer is yes, the pre-pass still needed `pool.ids()` (whole-pool
    // scan) to FIND the (usually small) working set every frame. These buckets hold the
    // exact LIVE id set per category so a pre-pass iterates ONLY its kind's nodes:
    // `text_ids` drives `layout_text_nodes`, `image_ids` drives `decode_referenced_
    // assets`, `instance_ids` drives `referenced_variant_ids`/`snapshot_referenced_
    // variants`, `effect_node_ids` (shapes with ≥1 visible effect) drives
    // `bake_effect_leaves`. Maintained at the SAME sites as the counts (`adjust_buckets`
    // mirrors `adjust_counts` 1:1), so an in-place kind flip MOVES the id between
    // buckets and a recursive remove drops it from its bucket — the bucket must stay
    // EXACT (a missed text id = unlaid-out text = visual bug). A `HashSet<u32>` so the
    // pre-passes get O(bucket) iteration and the maintenance is O(1) per id.
    text_ids: HashSet<u32>,
    image_ids: HashSet<u32>,
    instance_ids: HashSet<u32>,
    effect_node_ids: HashSet<u32>,
    // REVERSE VARIANT→INSTANCES INDEX (#2/#3: editing a variant must repaint its
    // instances). `instance_ids` above answers "which nodes are instances"; this
    // answers the inverse "which instances reference variant root V", so a change
    // inside a variant subtree can find the on-screen instances that blit its shared
    // snapshot and re-rasterize their (elsewhere-on-canvas) tiles. Keyed on each
    // instance's `instance_variant` LINK — maintained at the SAME sites as
    // `adjust_buckets` via `adjust_variant_index`, but on the link, not the kind.
    // Empty key sets are pruned so `is_variant_key` never reports a phantom variant.
    instances_by_variant: HashMap<u32, HashSet<u32>>,
}

/// Whether a shape carries at least one visible effect (the cheap predicate the
/// `effect_node_count` is keyed on — a superset of `should_cache_effect_leaf`'s
/// full eligibility, which the bake pre-pass still applies per node). Used only
/// for the O(1) short-circuit: if the scene has ZERO effect-bearing nodes, the
/// whole effect-leaf bake pre-pass is skipped.
fn has_visible_effect(shape: &Shape) -> bool {
    shape.effects.iter().any(|e| e.visible)
}

impl ShapesPool {
    pub fn new() -> Self {
        Self {
            shapes: Vec::new(),
            id_to_idx: HashMap::new(),
            by_parent: HashMap::new(),
            text_versions: HashMap::new(),
            text_count: 0,
            image_count: 0,
            instance_count: 0,
            effect_node_count: 0,
            text_ids: HashSet::new(),
            image_ids: HashSet::new(),
            instance_ids: HashSet::new(),
            effect_node_ids: HashSet::new(),
            instances_by_variant: HashMap::new(),
        }
    }

    /// Live count of `Kind::Text` shapes — gates `layout_text_nodes` (O(1)
    /// short-circuit when the scene has no text).
    pub fn text_count(&self) -> usize {
        self.text_count
    }

    /// Live count of `Kind::Image` shapes — gates `decode_referenced_assets`.
    pub fn image_count(&self) -> usize {
        self.image_count
    }

    /// Live count of `Kind::Instance` shapes — gates `snapshot_referenced_variants`.
    pub fn instance_count(&self) -> usize {
        self.instance_count
    }

    /// Live count of shapes carrying ≥1 visible effect — gates `bake_effect_leaves`.
    pub fn effect_node_count(&self) -> usize {
        self.effect_node_count
    }

    /// Live `Kind::Text` ids — the working set `layout_text_nodes` iterates
    /// (O(nodes-per-kind), not O(scene): only the text nodes, never the whole pool).
    pub fn text_ids(&self) -> impl Iterator<Item = u32> + '_ {
        self.text_ids.iter().copied()
    }

    /// Live `Kind::Image` ids — the working set `decode_referenced_assets` iterates.
    pub fn image_ids(&self) -> impl Iterator<Item = u32> + '_ {
        self.image_ids.iter().copied()
    }

    /// Live `Kind::Instance` ids — the working set `referenced_variant_ids` /
    /// `snapshot_referenced_variants` iterate.
    pub fn instance_ids(&self) -> impl Iterator<Item = u32> + '_ {
        self.instance_ids.iter().copied()
    }

    /// Live ids carrying ≥1 visible effect — the working set `bake_effect_leaves`
    /// iterates (a superset of the full `should_cache_effect_leaf` eligibility,
    /// which the bake pre-pass still applies per node).
    pub fn effect_node_ids(&self) -> impl Iterator<Item = u32> + '_ {
        self.effect_node_ids.iter().copied()
    }

    /// Whether `id` is the root of a variant subtree at least one live instance
    /// references (a key in the reverse index). The test the snapshot-invalidation
    /// path uses to decide if a dirtied ancestor is a variant whose shared snapshot
    /// (and on-screen instances) must repaint.
    pub fn is_variant_key(&self, id: u32) -> bool {
        self.instances_by_variant.contains_key(&id)
    }

    /// The live instance ids that reference variant root `v` (owned — empty if
    /// none). Returned by value so the `&self` borrow is released before the caller
    /// re-dirties each instance's tiles via `&mut self` (collect-then-mutate).
    pub fn instances_of(&self, v: u32) -> Vec<u32> {
        self.instances_by_variant
            .get(&v)
            .map(|s| s.iter().copied().collect())
            .unwrap_or_default()
    }

    /// Walk `id` and its ancestor chain (self → root), collecting every ancestor
    /// that is a variant root some instance references (`is_variant_key`). The
    /// owning variant root(s) whose shared snapshot an edit/delete UNDER them makes
    /// stale — usually one; a nested variant could yield more. MUST be called while
    /// the chain is still intact: for a REMOVE the caller invokes this BEFORE
    /// `remove(id)` (a removed subtree's parent links are gone, so a post-removal
    /// walk can't reach the variant). A hop cap guards malformed parent cycles.
    pub fn owning_variants_of(&self, id: u32) -> Vec<u32> {
        let mut out = Vec::new();
        let mut current = id;
        let mut hops = 0usize;
        loop {
            if self.is_variant_key(current) {
                out.push(current);
            }
            let Some(shape) = self.get(current) else { break };
            if shape.parent == ROOT_PARENT || hops >= 10_000 {
                break;
            }
            current = shape.parent;
            hops += 1;
        }
        out
    }

    /// Would linking `child_id`'s parent to `new_parent_id` close a parent-link
    /// cycle? The wire-boundary guard `apply_delta_v2` calls on every UPSERT
    /// (P0 #13, primary defense) — checked against the pool's CURRENT state, so
    /// it catches both a same-buffer cycle (an UPSERT whose parent chain already
    /// loops back to itself) and a cycle assembled across two buffers (a later
    /// UPSERT whose new parent's EXISTING chain already reaches `child_id`,
    /// planted by an earlier buffer). Self-parent (`new_parent_id == child_id`)
    /// is the trivial one-hop case. An unknown ancestor (forward reference) is
    /// treated as root — same convention as `parent_world_affine` — so the
    /// documented forward-parent-reference contract (a child upserted before its
    /// parent) is unaffected. The hop cap mirrors `parent_world_affine`'s: it
    /// can only be reached by an ALREADY-cyclic pool (impossible once this guard
    /// is the sole write path — see `ShapesPool::remove`'s doc comment for the
    /// defense-in-depth backstops downstream).
    pub fn would_create_parent_cycle(&self, child_id: u32, new_parent_id: u32) -> bool {
        if new_parent_id == child_id {
            return true;
        }
        let mut current = new_parent_id;
        let mut hops = 0usize;
        while current != ROOT_PARENT {
            if current == child_id {
                return true;
            }
            let Some(shape) = self.get(current) else { return false };
            if hops >= 10_000 {
                return false;
            }
            current = shape.parent;
            hops += 1;
        }
        false
    }

    /// Add (`+1`) or remove (`-1`) one shape's contribution to the per-kind /
    /// per-feature live counts. Called with the OLD shape (delta `-1`) before an
    /// in-place upsert overwrites it, and with the NEW shape (delta `+1`) after —
    /// so a kind / effect change is reflected exactly. `delta` is `+1` on insert /
    /// new-state, `-1` on remove / old-state. Takes only the count-relevant fields
    /// (kind + effect presence) so the caller need not hand over a whole `&Shape`
    /// reference that would clash with a concurrent `&mut self.shapes[idx]` borrow.
    fn adjust_counts(&mut self, kind: &Kind, has_effect: bool, delta: isize) {
        let apply = |c: &mut usize| {
            if delta > 0 {
                *c += 1;
            } else {
                *c = c.saturating_sub(1);
            }
        };
        match kind {
            Kind::Text => apply(&mut self.text_count),
            Kind::Image => apply(&mut self.image_count),
            Kind::Instance => apply(&mut self.instance_count),
            _ => {}
        }
        if has_effect {
            apply(&mut self.effect_node_count);
        }
    }

    /// Insert (`delta > 0`) or remove (`delta < 0`) `id` from the per-kind /
    /// per-feature id BUCKETS — the EXACT twin of `adjust_counts`, called at the
    /// same sites with the same `(kind, has_effect, delta)` so the buckets stay in
    /// lockstep with the counts. A kind flip removes `id` from the OLD bucket
    /// (old-state `-1`) before adding it to the NEW one (new-state `+1`); a remove
    /// drops it. The effect bucket is keyed on `has_effect`, not kind, so a node can
    /// be in BOTH a kind bucket and the effect bucket simultaneously.
    fn adjust_buckets(&mut self, id: u32, kind: &Kind, has_effect: bool, delta: isize) {
        let bucket = match kind {
            Kind::Text => Some(&mut self.text_ids),
            Kind::Image => Some(&mut self.image_ids),
            Kind::Instance => Some(&mut self.instance_ids),
            _ => None,
        };
        if let Some(set) = bucket {
            if delta > 0 {
                set.insert(id);
            } else {
                set.remove(&id);
            }
        }
        if has_effect {
            if delta > 0 {
                self.effect_node_ids.insert(id);
            } else {
                self.effect_node_ids.remove(&id);
            }
        }
    }

    /// Maintain the reverse `variant root → instances` index for one instance.
    /// Called at the SAME maintenance sites as `adjust_buckets`, but keyed on the
    /// instance's `instance_variant` LINK (not its kind) — so a non-instance, or an
    /// instance with no resolved variant (`None`), contributes nothing. `delta > 0`
    /// links `instance_id` under `variant`; `delta < 0` unlinks it, pruning the key
    /// when its last instance leaves (so `is_variant_key` never reports a phantom).
    /// An in-place upsert whose `instance_variant` changed unlinks the OLD link
    /// (old-state `-1`) before linking the NEW one (`+1`), exactly like a kind flip.
    fn adjust_variant_index(&mut self, instance_id: u32, variant: Option<u32>, delta: isize) {
        let Some(v) = variant else { return };
        if delta > 0 {
            self.instances_by_variant
                .entry(v)
                .or_default()
                .insert(instance_id);
        } else if let Some(set) = self.instances_by_variant.get_mut(&v) {
            set.remove(&instance_id);
            if set.is_empty() {
                self.instances_by_variant.remove(&v);
            }
        }
    }

    pub fn len(&self) -> usize {
        self.shapes.len()
    }

    pub fn is_empty(&self) -> bool {
        self.shapes.is_empty()
    }

    pub fn get(&self, id: u32) -> Option<&Shape> {
        self.id_to_idx.get(&id).map(|&idx| &self.shapes[idx])
    }

    /// Iterator over every live shape id in the pool (unordered — callers that
    /// need determinism sort the result, e.g. the canonical `dump_json_v2`).
    pub fn ids(&self) -> impl Iterator<Item = u32> + '_ {
        self.id_to_idx.keys().copied()
    }

    /// The per-node TEXT content version (B.1). Bumped on each upsert of a
    /// `Kind::Text` node; 0 for a node that has never been upserted as text.
    /// The render-side text-layout cache compares this against the version it
    /// last laid out at, re-laying-out only when they diverge.
    pub fn version_of(&self, id: u32) -> u64 {
        self.text_versions.get(&id).copied().unwrap_or(0)
    }

    /// Ordered child ids of `parent` (0 = root). Empty slice if none.
    pub fn children_of(&self, parent: u32) -> &[u32] {
        self.by_parent
            .get(&parent)
            .map(|v| v.as_slice())
            .unwrap_or(&[])
    }

    /// Convenience accessor for the top-level child ids.
    pub fn roots(&self) -> &[u32] {
        self.children_of(ROOT_PARENT)
    }

    /// The shape's WORLD-space axis-aligned bounds under the D10 hierarchical
    /// transform model (parity matrix §1 / D10): the gesture-effective local
    /// rect `(0, 0, eff.w, eff.h)` mapped through the composed ancestor-chain
    /// matrix (each node's center-pivot `T·R·F·T` local matrix,
    /// parent_world · local). `modifiers` supplies the per-id gesture overlays
    /// (translation / box / corner; pass `&Modifiers::new()` when no gesture is
    /// active — `ShapesPool` taking `&Modifiers` directly is the deliberate
    /// minimal seam, both types live in `scene/`); an ancestor's overlay
    /// composes BEFORE its local matrix, so descendants inherit it. This is
    /// the INDEXING-side twin of the paint walk's Skia matrix — both must
    /// produce the same numbers (pinned by tests). An unknown ancestor
    /// (forward reference) is treated as root; the hop cap guards malformed
    /// parent cycles. `None` when `id` itself isn't in the pool.
    pub fn world_aabb(&self, id: u32, modifiers: &Modifiers) -> Option<Aabb> {
        let shape = self.get(id)?;
        let eff = modifiers.effective_local(shape);
        let world = self
            .parent_world_affine(id, modifiers)?
            .concat(&local_affine(shape, &eff));
        Some(world.map_rect_aabb(eff.w, eff.h))
    }

    /// The composed WORLD matrix of `id`'s PARENT chain — every ancestor's
    /// local matrix multiplied root-down, EXCLUDING `id`'s own local matrix
    /// (concat `local_affine(shape, …)` onto the result to get the node's full
    /// world matrix, as `world_aabb` does). Walks node→root accumulating the
    /// product via left-multiplication (`acc = local(parent) · acc`) — no
    /// per-node allocation. `modifiers` supplies each ancestor's gesture
    /// overlay (folded in via `effective_local`).
    /// Public so the tile re-indexer can seed a subtree DFS with the subtree
    /// root's parent matrix and compose ONE local matrix per descendant.
    /// An unknown ancestor (forward reference) is treated as root; the hop cap
    /// guards malformed parent cycles (only constructible from a corrupt
    /// delta) from wedging the render thread. `None` when `id` itself isn't in
    /// the pool.
    pub fn parent_world_affine(&self, id: u32, modifiers: &Modifiers) -> Option<Affine> {
        let mut current = self.get(id)?;
        let mut acc = Affine::IDENTITY;
        let mut hops = 0usize;
        while current.parent != ROOT_PARENT && hops < 10_000 {
            let Some(parent) = self.get(current.parent) else {
                break;
            };
            let eff = modifiers.effective_local(parent);
            // Left-multiply: the nearer ancestor was applied LAST, so each
            // farther ancestor wraps the accumulated product from the left —
            // yielding local(root) · … · local(nearest parent).
            acc = local_affine(parent, &eff).concat(&acc);
            current = parent;
            hops += 1;
        }
        Some(acc)
    }

    /// Insert or update a shape. If the id already exists and its parent
    /// changed, the `by_parent` index is repaired (unlink from old parent,
    /// append under the new one). A not-yet-present parent is fine — its child
    /// list is created eagerly, so a child can arrive before its parent.
    pub fn upsert(&mut self, shape: Shape) {
        let id = shape.id;
        let new_parent = shape.parent;

        // TEXT version bump (B.1): every upsert of a text node advances its
        // content version, so the render-side layout cache re-lays-out exactly
        // this node (and no other) on the next pre-pass. Done before the storage
        // write so it covers both the insert and the in-place update branch.
        if matches!(shape.kind, Kind::Text) {
            *self.text_versions.entry(id).or_insert(0) += 1;
        }

        if let Some(&idx) = self.id_to_idx.get(&id) {
            let old_parent = self.shapes[idx].parent;
            if old_parent != new_parent {
                self.unlink_from_parent(old_parent, id);
                self.by_parent.entry(new_parent).or_default().push(id);
            }
            // In-place update: drop the OLD shape's count contribution before the
            // overwrite, then add the NEW one's — so a kind / effect change is
            // reflected exactly (the kind/effects may differ between versions).
            let new_kind = shape.kind.clone();
            let new_has_effect = has_visible_effect(&shape);
            let new_variant = shape.instance_variant;
            let old = std::mem::replace(&mut self.shapes[idx], shape);
            let old_kind = old.kind.clone();
            let old_has_effect = has_visible_effect(&old);
            self.adjust_counts(&old_kind, old_has_effect, -1);
            self.adjust_counts(&new_kind, new_has_effect, 1);
            self.adjust_buckets(id, &old_kind, old_has_effect, -1);
            self.adjust_buckets(id, &new_kind, new_has_effect, 1);
            self.adjust_variant_index(id, old.instance_variant, -1);
            self.adjust_variant_index(id, new_variant, 1);
        } else {
            let ins_kind = shape.kind.clone();
            let ins_has_effect = has_visible_effect(&shape);
            let ins_variant = shape.instance_variant;
            self.adjust_counts(&ins_kind, ins_has_effect, 1);
            self.adjust_buckets(id, &ins_kind, ins_has_effect, 1);
            self.adjust_variant_index(id, ins_variant, 1);
            let idx = self.shapes.len();
            self.shapes.push(shape);
            self.id_to_idx.insert(id, idx);
            self.by_parent.entry(new_parent).or_default().push(id);
        }
    }

    /// Recursively remove a shape and all its descendants (matches the engine's
    /// recursive `removeNode`). Returns every removed id — the subtree root AND
    /// the cascaded descendants — so callers (the tile grid re-sync) can drop
    /// exactly those entries without diffing the pool. Empty if the id is
    /// unknown.
    ///
    /// DEFENSE-IN-DEPTH (P0 #13): `apply_delta_v2`'s `would_create_parent_cycle`
    /// guard is the PRIMARY defense — a delta can no longer construct a
    /// parent-link cycle (self-parent, or A→B→A) in the first place. The
    /// `visited` set below is a backstop in case a cycle ever reaches this
    /// method some other way (a future direct `upsert` caller, a test, a bug in
    /// the guard): without it, a self-parent or 2-cycle's `by_parent` children
    /// list re-discovers the same id forever, growing `to_remove` unbounded and
    /// hanging the render thread (confirmed: 4+ s / ~17 MB/s before this fix).
    /// A legitimate subtree never revisits an id, so the set costs one hash
    /// lookup per node on the happy path.
    pub fn remove(&mut self, id: u32) -> Vec<u32> {
        if !self.id_to_idx.contains_key(&id) {
            return Vec::new();
        }

        // Collect the full subtree (the node + every descendant) first, so we
        // can drop them in one pass without invalidating indices mid-walk.
        let mut to_remove: Vec<u32> = Vec::new();
        let mut visited: HashSet<u32> = HashSet::new();
        let mut stack = vec![id];
        while let Some(current) = stack.pop() {
            if !visited.insert(current) {
                continue; // already processed — a malformed cycle, not a real subtree
            }
            to_remove.push(current);
            if let Some(children) = self.by_parent.get(&current) {
                stack.extend(children.iter().copied());
            }
        }

        // Unlink the subtree root from its parent's child list.
        if let Some(&idx) = self.id_to_idx.get(&id) {
            let parent = self.shapes[idx].parent;
            self.unlink_from_parent(parent, id);
        }

        // Drop each subtree node from storage + its own child-list bucket.
        for &victim in &to_remove {
            self.by_parent.remove(&victim);
            self.remove_one_from_storage(victim);
        }
        to_remove
    }

    /// Replace `parent`'s ordered child list with `ids` after validating the id
    /// SETS are equal (same members, no duplicates, nothing added or missing —
    /// a REORDER never changes membership, only order). Returns `None` without
    /// mutating on a mismatched set so the caller can fail fast (BadReorder).
    ///
    /// On success returns `Some(moved)` — the MINIMAL set of ids that actually
    /// changed relative order. A REORDER is paint-order only: a node's world
    /// position/tile membership is untouched, but its z-order among overlapping
    /// siblings shifts, so only the moved ids' subtrees need to re-rasterize.
    ///
    /// The moved set is the COMPLEMENT of the longest sub-sequence of ids that
    /// kept their relative order (the LIS over old indices, the classic
    /// "minimum moves to reorder"). This matters: a full-list REORDER that bumps
    /// the LAST root to the FRONT shifts EVERY other id's absolute index by one —
    /// a naive index-equality diff would flag all ~2000 of them — but their
    /// relative order is unchanged, so only the ONE bumped node actually crossed
    /// anything. The bumped node is the only id outside the LIS, so `moved` is a
    /// single id and the caller re-tiles O(1), not O(roots) (the 9b.2 fix for the
    /// 67 ms full-root-reorder blocker).
    pub fn reorder_children(&mut self, parent: u32, ids: &[u32]) -> Option<Vec<u32>> {
        let current = self.children_of(parent);
        if current.len() != ids.len() {
            return None;
        }
        // Map each id to its OLD index; a missing id (or a duplicate, which would
        // make two `ids` entries claim one old slot) means the sets aren't equal —
        // fail fast without mutating, matching BadReorder.
        let old_index: HashMap<u32, usize> =
            current.iter().enumerate().map(|(i, id)| (*id, i)).collect();
        let mut seq = Vec::with_capacity(ids.len());
        let mut seen: HashSet<u32> = HashSet::with_capacity(ids.len());
        for id in ids {
            let Some(&oi) = old_index.get(id) else {
                return None; // foreign id
            };
            if !seen.insert(*id) {
                return None; // duplicate
            }
            seq.push(oi);
        }
        // `seq` is now a permutation of 0..len. Ids whose old index lies on a
        // longest INCREASING subsequence kept their relative order; everything
        // else moved. Re-tile only the movers.
        let kept = longest_increasing_subsequence_positions(&seq);
        let moved: Vec<u32> = ids
            .iter()
            .enumerate()
            .filter(|(i, _)| !kept.contains(i))
            .map(|(_, id)| *id)
            .collect();
        if !ids.is_empty() {
            self.by_parent.insert(parent, ids.to_vec());
        }
        Some(moved)
    }

    pub fn clear(&mut self) {
        self.shapes.clear();
        self.id_to_idx.clear();
        self.by_parent.clear();
        self.text_versions.clear();
        self.text_count = 0;
        self.image_count = 0;
        self.instance_count = 0;
        self.effect_node_count = 0;
        self.text_ids.clear();
        self.image_ids.clear();
        self.instance_ids.clear();
        self.effect_node_ids.clear();
        self.instances_by_variant.clear();
    }

    /// Remove a single id from the dense Vec, keeping `id_to_idx` consistent via
    /// swap-remove (the moved tail element gets its index rewritten).
    fn remove_one_from_storage(&mut self, id: u32) {
        // Drop any text version so a recycled id starts fresh (it will be
        // re-bumped to 1 on the next text upsert). Non-text ids have no entry.
        self.text_versions.remove(&id);
        let Some(idx) = self.id_to_idx.remove(&id) else {
            return;
        };
        // Drop this shape's contribution to the per-kind / per-feature counts +
        // buckets (both in lockstep — the bucket must never retain a removed id).
        let victim = &self.shapes[idx];
        let (vkind, vhas_effect, vvariant) = (
            victim.kind.clone(),
            has_visible_effect(victim),
            victim.instance_variant,
        );
        self.adjust_counts(&vkind, vhas_effect, -1);
        self.adjust_buckets(id, &vkind, vhas_effect, -1);
        self.adjust_variant_index(id, vvariant, -1);
        let last = self.shapes.len() - 1;
        self.shapes.swap_remove(idx);
        if idx != last {
            // The element that was at `last` now lives at `idx`.
            let moved_id = self.shapes[idx].id;
            self.id_to_idx.insert(moved_id, idx);
        }
    }

    /// Remove `id` from `parent`'s ordered child list, preserving order.
    fn unlink_from_parent(&mut self, parent: u32, id: u32) {
        if let Some(children) = self.by_parent.get_mut(&parent) {
            if let Some(pos) = children.iter().position(|&c| c == id) {
                children.remove(pos);
            }
        }
    }
}

impl Default for ShapesPool {
    fn default() -> Self {
        Self::new()
    }
}

/// Positions (indices into `seq`) of one longest STRICTLY-INCREASING subsequence.
/// `seq` is a permutation of `0..seq.len()` (the new order's elements keyed by
/// their old index), so a longest increasing run is the largest set of ids that
/// kept their relative order — its COMPLEMENT is the minimal "moved" set a REORDER
/// must re-tile. O(n log n) patience sorting with predecessor links.
fn longest_increasing_subsequence_positions(seq: &[usize]) -> HashSet<usize> {
    let n = seq.len();
    let mut result = HashSet::new();
    if n == 0 {
        return result;
    }
    // `tails[k]` = index (into `seq`) of the smallest tail of an increasing
    // subsequence of length k+1. `prev[i]` links each element to the predecessor
    // that extended its subsequence, for reconstruction.
    let mut tails: Vec<usize> = Vec::with_capacity(n);
    let mut prev: Vec<Option<usize>> = vec![None; n];
    for i in 0..n {
        // Binary-search the first tail whose value is >= seq[i] (strict LIS).
        let mut lo = 0usize;
        let mut hi = tails.len();
        while lo < hi {
            let mid = (lo + hi) / 2;
            if seq[tails[mid]] < seq[i] {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        prev[i] = if lo > 0 { Some(tails[lo - 1]) } else { None };
        if lo == tails.len() {
            tails.push(i);
        } else {
            tails[lo] = i;
        }
    }
    // Walk the predecessor chain from the longest subsequence's tail.
    let mut cur = tails.last().copied();
    while let Some(i) = cur {
        result.insert(i);
        cur = prev[i];
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shape(id: u32, parent: u32) -> Shape {
        Shape {
            id,
            parent,
            ..Shape::default()
        }
    }

    fn pool_with_children() -> ShapesPool {
        let mut pool = ShapesPool::new();
        pool.upsert(shape(1, ROOT_PARENT));
        pool.upsert(shape(2, 1));
        pool.upsert(shape(3, 1));
        pool.upsert(shape(4, 1));
        pool
    }

    fn kind_shape(id: u32, parent: u32, kind: Kind) -> Shape {
        Shape {
            id,
            parent,
            kind,
            ..Shape::default()
        }
    }

    fn effect_shape(id: u32, parent: u32, visible: bool) -> Shape {
        use crate::scene::paint_data::{BlendMode, Effect, EffectKind};
        Shape {
            id,
            parent,
            effects: vec![Effect {
                kind: EffectKind::DropShadow,
                blend_mode: BlendMode::Normal,
                visible,
                rgba: 0,
                offset: (0.0, 0.0),
                radius: 4.0,
                spread: 0.0,
            }],
            ..Shape::default()
        }
    }

    #[test]
    fn per_kind_counts_track_insert_and_remove() {
        let mut pool = ShapesPool::new();
        assert_eq!(pool.text_count(), 0);
        assert_eq!(pool.image_count(), 0);
        assert_eq!(pool.instance_count(), 0);
        assert_eq!(pool.effect_node_count(), 0);

        pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Text));
        pool.upsert(kind_shape(2, ROOT_PARENT, Kind::Image));
        pool.upsert(kind_shape(3, ROOT_PARENT, Kind::Instance));
        pool.upsert(kind_shape(4, ROOT_PARENT, Kind::Rect)); // a kind we don't count
        assert_eq!(pool.text_count(), 1);
        assert_eq!(pool.image_count(), 1);
        assert_eq!(pool.instance_count(), 1);

        pool.remove(2); // drop the image
        assert_eq!(pool.image_count(), 0);
        assert_eq!(pool.text_count(), 1);
        assert_eq!(pool.instance_count(), 1);

        pool.remove(1);
        pool.remove(3);
        assert_eq!(pool.text_count(), 0);
        assert_eq!(pool.instance_count(), 0);
    }

    #[test]
    fn in_place_kind_flip_adjusts_counts() {
        let mut pool = ShapesPool::new();
        pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Text));
        assert_eq!(pool.text_count(), 1);
        assert_eq!(pool.image_count(), 0);
        // Re-upsert the SAME id as an image — the old text contribution must be
        // dropped and the new image contribution added (no double-count, no leak).
        pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Image));
        assert_eq!(pool.text_count(), 0);
        assert_eq!(pool.image_count(), 1);
    }

    #[test]
    fn effect_node_count_tracks_visible_effects() {
        let mut pool = ShapesPool::new();
        pool.upsert(effect_shape(1, ROOT_PARENT, true));
        pool.upsert(effect_shape(2, ROOT_PARENT, false)); // invisible effect — not counted
        assert_eq!(pool.effect_node_count(), 1);

        // Flip node 1's effect to invisible in place → count drops.
        pool.upsert(effect_shape(1, ROOT_PARENT, false));
        assert_eq!(pool.effect_node_count(), 0);

        // Flip node 2's effect to visible in place → count rises.
        pool.upsert(effect_shape(2, ROOT_PARENT, true));
        assert_eq!(pool.effect_node_count(), 1);

        pool.remove(2);
        assert_eq!(pool.effect_node_count(), 0);
    }

    #[test]
    fn clear_resets_all_counts() {
        let mut pool = ShapesPool::new();
        pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Text));
        pool.upsert(kind_shape(2, ROOT_PARENT, Kind::Image));
        pool.upsert(effect_shape(3, ROOT_PARENT, true));
        pool.clear();
        assert_eq!(pool.text_count(), 0);
        assert_eq!(pool.image_count(), 0);
        assert_eq!(pool.instance_count(), 0);
        assert_eq!(pool.effect_node_count(), 0);
    }

    /// Collect a bucket into a sorted Vec so tests can assert exact membership.
    fn sorted(ids: impl Iterator<Item = u32>) -> Vec<u32> {
        let mut v: Vec<u32> = ids.collect();
        v.sort_unstable();
        v
    }

    #[test]
    fn per_kind_buckets_track_insert_and_remove() {
        let mut pool = ShapesPool::new();
        assert_eq!(sorted(pool.text_ids()), Vec::<u32>::new());

        pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Text));
        pool.upsert(kind_shape(2, ROOT_PARENT, Kind::Image));
        pool.upsert(kind_shape(3, ROOT_PARENT, Kind::Instance));
        pool.upsert(kind_shape(4, ROOT_PARENT, Kind::Rect)); // not bucketed
        assert_eq!(sorted(pool.text_ids()), vec![1]);
        assert_eq!(sorted(pool.image_ids()), vec![2]);
        assert_eq!(sorted(pool.instance_ids()), vec![3]);

        pool.remove(2);
        assert_eq!(sorted(pool.image_ids()), Vec::<u32>::new());
        assert_eq!(sorted(pool.text_ids()), vec![1]);
        assert_eq!(sorted(pool.instance_ids()), vec![3]);
    }

    #[test]
    fn in_place_kind_flip_moves_id_between_buckets() {
        let mut pool = ShapesPool::new();
        pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Text));
        assert_eq!(sorted(pool.text_ids()), vec![1]);
        assert_eq!(sorted(pool.image_ids()), Vec::<u32>::new());
        // Flip the SAME id from text → image: it must LEAVE text and ENTER image,
        // never appear in both (the bucket-exactness invariant).
        pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Image));
        assert_eq!(sorted(pool.text_ids()), Vec::<u32>::new());
        assert_eq!(sorted(pool.image_ids()), vec![1]);
    }

    #[test]
    fn effect_node_bucket_tracks_visible_effects() {
        let mut pool = ShapesPool::new();
        pool.upsert(effect_shape(1, ROOT_PARENT, true));
        pool.upsert(effect_shape(2, ROOT_PARENT, false)); // invisible — not bucketed
        assert_eq!(sorted(pool.effect_node_ids()), vec![1]);

        // Flip node 1's effect to invisible in place → leaves the bucket.
        pool.upsert(effect_shape(1, ROOT_PARENT, false));
        assert_eq!(sorted(pool.effect_node_ids()), Vec::<u32>::new());

        // Flip node 2's effect to visible in place → enters the bucket.
        pool.upsert(effect_shape(2, ROOT_PARENT, true));
        assert_eq!(sorted(pool.effect_node_ids()), vec![2]);

        pool.remove(2);
        assert_eq!(sorted(pool.effect_node_ids()), Vec::<u32>::new());
    }

    #[test]
    fn buckets_clear_resets_membership() {
        let mut pool = ShapesPool::new();
        pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Text));
        pool.upsert(kind_shape(2, ROOT_PARENT, Kind::Image));
        pool.upsert(effect_shape(3, ROOT_PARENT, true));
        pool.clear();
        assert_eq!(sorted(pool.text_ids()), Vec::<u32>::new());
        assert_eq!(sorted(pool.image_ids()), Vec::<u32>::new());
        assert_eq!(sorted(pool.instance_ids()), Vec::<u32>::new());
        assert_eq!(sorted(pool.effect_node_ids()), Vec::<u32>::new());
    }

    #[test]
    fn recursive_remove_drops_descendants_from_buckets() {
        let mut pool = ShapesPool::new();
        pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Frame));
        pool.upsert(kind_shape(2, 1, Kind::Text));
        pool.upsert(kind_shape(3, 2, Kind::Image));
        assert_eq!(sorted(pool.text_ids()), vec![2]);
        assert_eq!(sorted(pool.image_ids()), vec![3]);
        // Removing the frame cascades — descendants must leave their buckets too.
        pool.remove(1);
        assert_eq!(sorted(pool.text_ids()), Vec::<u32>::new());
        assert_eq!(sorted(pool.image_ids()), Vec::<u32>::new());
    }

    #[test]
    fn bucket_count_parity_holds_across_mixed_mutations() {
        // The buckets must stay an EXACT cardinality match for the counts at all
        // times — the count is the O(1) gate, the bucket is its working set.
        let mut pool = ShapesPool::new();
        pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Text));
        pool.upsert(kind_shape(2, ROOT_PARENT, Kind::Text));
        pool.upsert(kind_shape(3, ROOT_PARENT, Kind::Image));
        pool.upsert(effect_shape(4, ROOT_PARENT, true));
        // A node that is BOTH an image kind AND carries a visible effect lands in
        // two buckets — count parity must still hold for each independently.
        let mut img_fx = kind_shape(5, ROOT_PARENT, Kind::Image);
        img_fx.effects = effect_shape(0, 0, true).effects;
        pool.upsert(img_fx);

        let check = |p: &ShapesPool| {
            assert_eq!(p.text_ids().count(), p.text_count());
            assert_eq!(p.image_ids().count(), p.image_count());
            assert_eq!(p.instance_ids().count(), p.instance_count());
            assert_eq!(p.effect_node_ids().count(), p.effect_node_count());
        };
        check(&pool);

        pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Instance)); // flip text → instance
        check(&pool);
        pool.remove(3);
        check(&pool);
        pool.upsert(effect_shape(4, ROOT_PARENT, false)); // effect off
        check(&pool);
    }

    #[test]
    fn recursive_remove_decrements_descendant_counts() {
        let mut pool = ShapesPool::new();
        pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Frame));
        pool.upsert(kind_shape(2, 1, Kind::Text));
        pool.upsert(kind_shape(3, 2, Kind::Image));
        assert_eq!(pool.text_count(), 1);
        assert_eq!(pool.image_count(), 1);
        // Removing the frame cascades to its text + image descendants.
        pool.remove(1);
        assert_eq!(pool.text_count(), 0);
        assert_eq!(pool.image_count(), 0);
    }

    #[test]
    fn reorder_children_replaces_order_and_reports_minimal_moved_set() {
        let mut pool = pool_with_children();
        assert_eq!(pool.children_of(1), &[2, 3, 4]);
        // [2,3,4] → [4,2,3] bumps the LAST child to the FRONT. Only id 4 actually
        // crossed anything — 2 and 3 kept their relative order — so the MINIMAL
        // moved set is {4}, not all three (the LIS-complement, not index-equality).
        assert_eq!(pool.reorder_children(1, &[4, 2, 3]), Some(vec![4]));
        assert_eq!(pool.children_of(1), &[4, 2, 3]);
    }

    #[test]
    fn reorder_children_reports_only_the_moved_ids() {
        let mut pool = pool_with_children();
        // Identity: nothing moved.
        assert_eq!(pool.reorder_children(1, &[2, 3, 4]), Some(vec![]));
        // [2,3,4] → [2,4,3] swaps the tail two: 2 keeps its slot, and one of {3,4}
        // is on the kept subsequence while the other is the single mover.
        assert_eq!(pool.reorder_children(1, &[2, 4, 3]), Some(vec![4]));
    }

    #[test]
    fn reorder_children_front_insert_moves_only_one_not_the_whole_shifted_band() {
        // The 67ms-blocker shape: a long child list with the LAST element bumped to
        // the FRONT. Every other id's ABSOLUTE index shifts by one, but their
        // RELATIVE order is unchanged, so the minimal moved set is exactly {the
        // bumped id} — NOT the whole list. This is the bound that makes the root
        // reorder O(1) instead of O(roots).
        let mut pool = ShapesPool::new();
        pool.upsert(shape(1, ROOT_PARENT));
        let n = 50u32;
        for id in 10..(10 + n) {
            pool.upsert(shape(id, 1));
        }
        let old: Vec<u32> = (10..(10 + n)).collect();
        assert_eq!(pool.children_of(1), old.as_slice());
        // Move the last (id 10+n-1) to the front.
        let mut new = vec![10 + n - 1];
        new.extend(10..(10 + n - 1));
        assert_eq!(pool.reorder_children(1, &new), Some(vec![10 + n - 1]));
    }

    #[test]
    fn reorder_children_rejects_mismatched_sets_without_mutating() {
        let mut pool = pool_with_children();
        // Missing member.
        assert_eq!(pool.reorder_children(1, &[2, 3]), None);
        // Foreign member.
        assert_eq!(pool.reorder_children(1, &[2, 3, 99]), None);
        // Duplicate (same length, but not the same set).
        assert_eq!(pool.reorder_children(1, &[2, 3, 3]), None);
        assert_eq!(pool.children_of(1), &[2, 3, 4]);
    }

    #[test]
    fn reorder_children_accepts_empty_for_childless_parent() {
        let mut pool = pool_with_children();
        assert_eq!(pool.reorder_children(2, &[]), Some(vec![]));
        // Root works too.
        assert_eq!(pool.reorder_children(ROOT_PARENT, &[1]), Some(vec![]));
    }

    // ── P0 #13: would_create_parent_cycle (the wire-boundary cycle guard) ────
    // First principles: linking `child`'s parent to `new_parent` closes a cycle
    // iff `new_parent == child` (self-parent) OR walking up `new_parent`'s
    // EXISTING chain reaches `child`. An unknown ancestor (forward reference) is
    // treated as root → NOT a cycle. These pin the primary defense that makes an
    // adversarial buffer unable to construct a cycle in the first place.

    #[test]
    fn cycle_guard_flags_self_parent() {
        // Self-parent is the trivial one-hop cycle — flagged even when the id
        // isn't in the pool yet (the check is on the requested link, not state).
        let pool = ShapesPool::new();
        assert!(pool.would_create_parent_cycle(5, 5));
    }

    #[test]
    fn cycle_guard_flags_a_direct_two_cycle_against_current_state() {
        // Pool: 2 is a child of 1 (1 at root). Requesting 1's parent = 2 would
        // close 1→2→1. Walk up from new_parent 2: 2's parent is 1 == child → cycle.
        let mut pool = ShapesPool::new();
        pool.upsert(shape(1, ROOT_PARENT));
        pool.upsert(shape(2, 1));
        assert!(pool.would_create_parent_cycle(1, 2));
    }

    #[test]
    fn cycle_guard_flags_a_multi_hop_loop() {
        // Chain 1 ← 2 ← 3 (3 under 2 under 1). Requesting 1's parent = 3 closes
        // 1→3→2→1. Walk up from 3 reaches 1 after two hops → cycle.
        let mut pool = ShapesPool::new();
        pool.upsert(shape(1, ROOT_PARENT));
        pool.upsert(shape(2, 1));
        pool.upsert(shape(3, 2));
        assert!(pool.would_create_parent_cycle(1, 3));
    }

    #[test]
    fn cycle_guard_allows_non_cyclic_and_forward_references() {
        let mut pool = ShapesPool::new();
        pool.upsert(shape(1, ROOT_PARENT));
        pool.upsert(shape(2, ROOT_PARENT));
        // Sibling reparent (1 under 2): walking up from 2 reaches root, not 1.
        assert!(!pool.would_create_parent_cycle(1, 2));
        // Root parent is never a cycle.
        assert!(!pool.would_create_parent_cycle(1, ROOT_PARENT));
        // Forward parent reference (99 not yet in the pool) → treated as root,
        // NOT a cycle — the documented forward-reference contract is unaffected.
        assert!(!pool.would_create_parent_cycle(5, 99));
    }

    fn geo_shape(id: u32, parent: u32, x: f32, y: f32, w: f32, h: f32) -> Shape {
        Shape {
            id,
            parent,
            x,
            y,
            w,
            h,
            ..Shape::default()
        }
    }

    fn no_drag() -> Modifiers {
        Modifiers::new()
    }

    /// f32 trig leaves tiny residue at exact right angles — compare with eps.
    fn assert_aabb_close(aabb: Aabb, x: f32, y: f32, w: f32, h: f32) {
        let eps = 1e-3;
        assert!(
            (aabb.x - x).abs() < eps
                && (aabb.y - y).abs() < eps
                && (aabb.w - w).abs() < eps
                && (aabb.h - h).abs() < eps,
            "expected ({x}, {y}, {w}, {h}), got {aabb:?}"
        );
    }

    fn text_shape(id: u32, parent: u32) -> Shape {
        Shape {
            id,
            parent,
            kind: Kind::Text,
            ..Shape::default()
        }
    }

    #[test]
    fn text_version_bumps_per_upsert_and_resets_on_remove() {
        let mut pool = ShapesPool::new();
        // A never-seen id is version 0.
        assert_eq!(pool.version_of(1), 0);

        // First text upsert → 1, each subsequent → +1.
        pool.upsert(text_shape(1, ROOT_PARENT));
        assert_eq!(pool.version_of(1), 1);
        pool.upsert(text_shape(1, ROOT_PARENT));
        assert_eq!(pool.version_of(1), 2);

        // A non-text node never gets a version.
        pool.upsert(shape(2, ROOT_PARENT));
        assert_eq!(pool.version_of(2), 0);

        // Removal drops the version; a recycled id starts fresh at 1.
        pool.remove(1);
        assert_eq!(pool.version_of(1), 0);
        pool.upsert(text_shape(1, ROOT_PARENT));
        assert_eq!(pool.version_of(1), 1);

        // BULK clear wipes versions.
        pool.clear();
        assert_eq!(pool.version_of(1), 0);
    }

    #[test]
    fn world_aabb_unrotated_equals_world_rect() {
        let mut pool = ShapesPool::new();
        pool.upsert(geo_shape(1, ROOT_PARENT, 10.0, 20.0, 100.0, 50.0));
        assert_aabb_close(pool.world_aabb(1, &no_drag()).unwrap(), 10.0, 20.0, 100.0, 50.0);
        assert!(pool.world_aabb(99, &no_drag()).is_none());
    }

    #[test]
    fn world_aabb_rotated_matches_hand_computed_corners() {
        // 100×50 at (10,20) rotated 90° about its center (60,45): the AABB
        // swaps width/height around the (unmoved) center →
        // x ∈ [60−25, 60+25] = [35, 85], y ∈ [45−50, 45+50] = [−5, 95].
        let mut pool = ShapesPool::new();
        let mut s = geo_shape(1, ROOT_PARENT, 10.0, 20.0, 100.0, 50.0);
        s.rotation = 90.0;
        pool.upsert(s);
        assert_aabb_close(pool.world_aabb(1, &no_drag()).unwrap(), 35.0, -5.0, 50.0, 100.0);
    }

    #[test]
    fn world_aabb_child_under_rotated_parent_matches_paint_model_d10() {
        // The EXACT scene of paint.rs's D10 pixel test: parent frame (0,0)
        // 100×100 rotated 90°, child (150,0) 80×20. Paint puts the child's
        // world center at (90,190) rotated 90° → AABB x ∈ [80,100],
        // y ∈ [150,230]. This pins the hand-rolled affine to the Skia matrix
        // path — the two must produce the same numbers.
        let mut pool = ShapesPool::new();
        let mut parent = geo_shape(1, ROOT_PARENT, 0.0, 0.0, 100.0, 100.0);
        parent.rotation = 90.0;
        pool.upsert(parent);
        pool.upsert(geo_shape(2, 1, 150.0, 0.0, 80.0, 20.0));
        assert_aabb_close(pool.world_aabb(2, &no_drag()).unwrap(), 80.0, 150.0, 20.0, 80.0);
    }

    #[test]
    fn world_aabb_inherits_ancestor_drag_translation() {
        // Drag overlay on the parent shifts the child's world AABB too — the
        // translation composes BEFORE the parent's local matrix (D10 mirror of
        // the paint walk's modifier handling).
        let mut pool = ShapesPool::new();
        pool.upsert(geo_shape(1, ROOT_PARENT, 0.0, 0.0, 100.0, 100.0));
        pool.upsert(geo_shape(2, 1, 10.0, 10.0, 30.0, 30.0));
        let mut drag = Modifiers::new();
        drag.set_modifier(1, 200.0, 0.0);
        assert_aabb_close(pool.world_aabb(2, &drag).unwrap(), 210.0, 10.0, 30.0, 30.0);
        assert_aabb_close(pool.world_aabb(1, &drag).unwrap(), 200.0, 0.0, 100.0, 100.0);
    }

    #[test]
    fn world_aabb_flip_horizontal_keeps_rect_bounds() {
        // A center-pivot horizontal flip mirrors geometry in place — the AABB
        // of the plain rect is unchanged.
        let mut pool = ShapesPool::new();
        let mut s = geo_shape(1, ROOT_PARENT, 10.0, 20.0, 100.0, 50.0);
        s.flip_horizontal = true;
        pool.upsert(s);
        assert_aabb_close(pool.world_aabb(1, &no_drag()).unwrap(), 10.0, 20.0, 100.0, 50.0);
    }

    // ── reverse variant→instances index (#2/#3) ────────────────────────────────

    fn instance_shape(id: u32, parent: u32, variant: Option<u32>) -> Shape {
        Shape {
            id,
            parent,
            kind: Kind::Instance,
            instance_variant: variant,
            ..Shape::default()
        }
    }

    #[test]
    fn variant_index_links_instances_to_their_variant_root() {
        // Two instances of variant 10, one of variant 20. The reverse index resolves
        // each variant to exactly its instances (the #2/#3 repaint fan-out).
        let mut pool = ShapesPool::new();
        pool.upsert(shape(10, ROOT_PARENT)); // variant root
        pool.upsert(shape(20, ROOT_PARENT)); // another variant root
        pool.upsert(instance_shape(100, ROOT_PARENT, Some(10)));
        pool.upsert(instance_shape(101, ROOT_PARENT, Some(10)));
        pool.upsert(instance_shape(102, ROOT_PARENT, Some(20)));

        assert!(pool.is_variant_key(10));
        assert!(pool.is_variant_key(20));
        assert!(!pool.is_variant_key(999));
        let mut of_10 = pool.instances_of(10);
        of_10.sort_unstable();
        assert_eq!(of_10, vec![100, 101]);
        assert_eq!(pool.instances_of(20), vec![102]);
    }

    #[test]
    fn owning_variants_of_walks_up_to_the_variant_root() {
        // Variant 10 → child 11 → grandchild 12, with one instance of 10. Editing the
        // GRANDCHILD resolves up to variant 10 (the whole subtree is snapshotted); an
        // UNRELATED root resolves to nothing. (Re-homed from the deleted
        // `invalidated_variant_ids` tests — the ancestor walk lives on the pool now.)
        let mut pool = ShapesPool::new();
        pool.upsert(shape(10, ROOT_PARENT));
        pool.upsert(shape(11, 10));
        pool.upsert(shape(12, 11));
        pool.upsert(shape(30, ROOT_PARENT)); // unrelated
        pool.upsert(instance_shape(100, ROOT_PARENT, Some(10)));

        assert_eq!(pool.owning_variants_of(12), vec![10]);
        assert_eq!(pool.owning_variants_of(11), vec![10]);
        assert_eq!(pool.owning_variants_of(10), vec![10]); // a variant root edited directly
        assert!(pool.owning_variants_of(30).is_empty());
    }

    #[test]
    fn variant_index_prunes_when_the_last_instance_leaves() {
        // Removing the only instance drops the variant key entirely — no phantom that
        // would make `is_variant_key` lie after the instance is gone.
        let mut pool = ShapesPool::new();
        pool.upsert(shape(10, ROOT_PARENT));
        pool.upsert(instance_shape(100, ROOT_PARENT, Some(10)));
        assert!(pool.is_variant_key(10));
        pool.remove(100);
        assert!(!pool.is_variant_key(10));
        assert!(pool.instances_of(10).is_empty());
    }

    #[test]
    fn variant_index_follows_an_in_place_relink() {
        // An in-place upsert that re-points an instance from variant 10 to 20 moves it
        // between buckets (old link removed, new added) — no stale entry under 10.
        let mut pool = ShapesPool::new();
        pool.upsert(shape(10, ROOT_PARENT));
        pool.upsert(shape(20, ROOT_PARENT));
        pool.upsert(instance_shape(100, ROOT_PARENT, Some(10)));
        assert_eq!(pool.instances_of(10), vec![100]);
        pool.upsert(instance_shape(100, ROOT_PARENT, Some(20)));
        assert!(pool.instances_of(10).is_empty());
        assert!(!pool.is_variant_key(10));
        assert_eq!(pool.instances_of(20), vec![100]);
    }
}
