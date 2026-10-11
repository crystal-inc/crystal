// Flat shape pool with a parent-link + `by_parent` index. Storage is a dense
// Vec + id→index map, the hierarchy is parent-link based, and the child lists
// are rebuilt from deltas
// (engine model: NO denormalized child list lives on the shape itself).

use std::collections::{HashMap, HashSet};

use super::modifiers::Modifiers;
use super::paint_data::Paint;
use super::shape::{Kind, Shape};
use super::versioned::{PinRegistry, ScenePin, VersionHistory};

mod affine;
mod deferred_unlinks;
mod indexes;
mod pinned;
mod reorder;
#[cfg(test)]
mod tests;
mod walk;

pub use affine::{local_affine, Aabb, Affine};
pub use pinned::PinnedShapes;
pub(crate) use deferred_unlinks::ParentLinkApplyWindow;
pub(crate) use walk::{
    SceneWalk, SceneWalkBudget, SceneWalkError, SceneWalkEvent, SceneWalkOptions,
    SCENE_WALK_VISIT_LIMIT,
};

/// Sentinel parent id meaning "root" (matches the TS interner, which reserves 0
/// for root/null parent).
pub const ROOT_PARENT: u32 = 0;

/// Narrow logical shape and hierarchy reads shared by live frames and retained exports.
pub trait ShapeSource {
    fn get(&self, id: u32) -> Option<&Shape>;
    fn children_of(&self, parent: u32) -> &[u32];
    /// Revision of layout-bearing inputs (content/style and override payloads),
    /// stamped from ONE monotonic clock shared by this source's nodes. A change
    /// must exceed every prior stamp, including removed identities. Immutable
    /// projections may return their fixed snapshot revision for every node.
    fn text_version(&self, id: u32) -> u64;
    fn scene_revision(&self) -> u64 {
        0
    }

    fn roots(&self) -> &[u32] {
        self.children_of(ROOT_PARENT)
    }

    fn parent_world_affine(&self, id: u32, modifiers: &Modifiers) -> Option<Affine> {
        let mut current = self.get(id)?;
        let mut acc = Affine::IDENTITY;
        let mut hops = 0usize;
        while current.parent != ROOT_PARENT && hops < 10_000 {
            let Some(parent) = self.get(current.parent) else {
                break;
            };
            let eff = modifiers.effective_local(parent);
            acc = local_affine(&eff).concat(&acc);
            current = parent;
            hops += 1;
        }
        Some(acc)
    }

    fn world_aabb(&self, id: u32, modifiers: &Modifiers) -> Option<Aabb> {
        let shape = self.get(id)?;
        let eff = modifiers.effective_local(shape);
        let world = self
            .parent_world_affine(id, modifiers)?
            .concat(&local_affine(&eff));
        Some(world.map_rect_aabb(eff.w, eff.h))
    }
}

pub struct ShapesPool {
    shapes: Vec<Shape>,
    id_to_idx: HashMap<u32, usize>,
    // Pool-owned equality witness aligned with dense shape storage. Full upsert
    // certifies unchanged payload once; position writes update only its x/y
    // contribution. Bounded to live shapes, swap-removed with them, released on
    // clear/drop. This also preserves complete-upsert semantics for NaN data.
    position_reflexive: Vec<bool>,
    // parent id (0 = root) → ordered child ids. A parent's entry can exist
    // before the parent shape itself is inserted (forward references).
    by_parent: HashMap<u32, Vec<u32>>,
    // Parent and increasing sibling order key, for sparse traversal. Keys may have gaps.
    child_orders: HashMap<u32, (u32, usize)>,
    // Revisions of authored text inputs (base style, property values and normalized
    // overrides), stamped on the shared monotonic scene clock. Placement and
    // compositing do not change them. Shared clock stamps let an occurrence take
    // the max of its dependencies without hashing payloads or conflating scenes.
    text_versions: HashMap<u32, u64>,
    // Writer-visible revision counts wire UPSERTs, independently of cache inputs.
    text_readback_revisions: HashMap<u32, u64>,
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
    image_fill_ids: HashSet<u32>,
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
    pin_registry: PinRegistry,
    shape_history: VersionHistory<u32, Option<Shape>>,
    children_history: VersionHistory<u32, Vec<u32>>,
}

/// Whether a shape carries at least one visible effect (the cheap predicate the
/// `effect_node_count` is keyed on — a superset of `should_cache_effect_leaf`'s
/// full eligibility, which the bake pre-pass still applies per node). Used only
/// for the O(1) short-circuit: if the scene has ZERO effect-bearing nodes, the
/// whole effect-leaf bake pre-pass is skipped.
fn has_visible_effect(shape: &Shape) -> bool {
    shape.effects.iter().any(|e| e.visible)
}

fn has_visible_image_fill(shape: &Shape) -> bool {
    shape
        .fills
        .iter()
        .any(|fill| fill.visible && matches!(fill.paint, Paint::Image { .. }))
}

impl ShapesPool {
    pub fn new() -> Self {
        Self::with_pin_registry(PinRegistry::new())
    }

    /// Build a pool on a shared scene revision clock.
    pub fn with_pin_registry(pin_registry: PinRegistry) -> Self {
        Self {
            shapes: Vec::new(),
            id_to_idx: HashMap::new(),
            position_reflexive: Vec::new(),
            by_parent: HashMap::new(),
            child_orders: HashMap::new(),
            text_versions: HashMap::new(),
            text_readback_revisions: HashMap::new(),
            text_count: 0,
            image_count: 0,
            instance_count: 0,
            effect_node_count: 0,
            text_ids: HashSet::new(),
            image_ids: HashSet::new(),
            image_fill_ids: HashSet::new(),
            instance_ids: HashSet::new(),
            effect_node_ids: HashSet::new(),
            instances_by_variant: HashMap::new(),
            pin_registry,
            shape_history: VersionHistory::new(),
            children_history: VersionHistory::new(),
        }
    }

    pub fn clear(&mut self) {
        let change_revision = self.begin_change();
        if let Some(revision) = change_revision {
            for shape in &self.shapes {
                self.shape_history
                    .record_lazy(&self.pin_registry, revision, shape.id, || {
                        Some(shape.clone())
                    });
            }
            for (&parent, ids) in &self.by_parent {
                self.children_history
                    .record_lazy(&self.pin_registry, revision, parent, || ids.clone());
            }
        }
        self.position_reflexive = Vec::new();
        self.shapes.clear();
        self.id_to_idx.clear();
        self.by_parent.clear();
        self.child_orders.clear();
        self.text_versions.clear();
        self.text_readback_revisions.clear();
        self.text_count = 0;
        self.image_count = 0;
        self.instance_count = 0;
        self.effect_node_count = 0;
        self.text_ids.clear();
        self.image_ids.clear();
        self.image_fill_ids.clear();
        self.instance_ids.clear();
        self.effect_node_ids.clear();
        self.instances_by_variant.clear();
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

    /// Last change to this node's text inputs. Zero when no inputs are known.
    /// Stamps never repeat across removal, reinsertion or a bulk scene replacement.
    pub fn version_of(&self, id: u32) -> u64 {
        self.text_versions.get(&id).copied().unwrap_or(0)
    }

    /// Acknowledge every validated wire UPSERT, including identical payloads.
    /// This is an external readback identity, never a paragraph cache key.
    pub(crate) fn acknowledge_text_upsert(&mut self, id: u32, is_text: bool) {
        if is_text {
            *self.text_readback_revisions.entry(id).or_insert(0) += 1;
        } else {
            self.text_readback_revisions.remove(&id);
        }
    }

    pub(crate) fn text_readback_revision(&self, id: u32) -> u64 {
        self.text_readback_revisions.get(&id).copied().unwrap_or(0)
    }

    /// Ordered child ids of `parent` (0 = root). Empty slice if none.
    pub fn children_of(&self, parent: u32) -> &[u32] {
        self.by_parent
            .get(&parent)
            .map(|v| v.as_slice())
            .unwrap_or(&[])
    }

    /// Current parent and sibling order key for a live node.
    pub(crate) fn child_order(&self, id: u32) -> Option<(u32, usize)> {
        self.child_orders.get(&id).copied()
    }

    fn append_child(&mut self, parent: u32, id: u32) {
        let children = self.by_parent.entry(parent).or_default();
        // These keys encode relative paint order, not dense positions. Leaving
        // gaps on unlink avoids rewriting every remaining sibling for each move.
        // Derive the next key from the live tail, so no historical parent counter
        // survives an empty list. Rebase once if the finite key space is exhausted.
        let order = match children.last() {
            None => 0,
            Some(last) => match self
                .child_orders
                .get(last)
                .and_then(|(_, key)| key.checked_add(1))
            {
                Some(next) => next,
                None => {
                    for (position, &child) in children.iter().enumerate() {
                        self.child_orders.insert(child, (parent, position));
                    }
                    children.len()
                }
            },
        };
        self.child_orders.insert(id, (parent, order));
        children.push(id);
    }

    /// Convenience accessor for the top-level child ids.
    pub fn roots(&self) -> &[u32] {
        self.children_of(ROOT_PARENT)
    }

    /// Retain the current logical shapes and hierarchy revision.
    pub fn pin(&self) -> ScenePin {
        self.pin_registry.pin()
    }

    /// Clone the shared handle so other logical scene stores can use the same pins.
    pub fn pin_registry(&self) -> PinRegistry {
        self.pin_registry.clone()
    }

    /// Resolve the narrow shapes/hierarchy read surface at `pin`'s revision.
    pub fn pinned<'a>(&'a self, pin: &ScenePin) -> PinnedShapes<'a> {
        PinnedShapes::new(self, pin)
    }

    /// The shape's WORLD-space axis-aligned bounds under the D10 hierarchical
    /// transform model (parity matrix §1 / D10): the gesture-effective local
    /// rect `(0, 0, eff.w, eff.h)` mapped through the composed ancestor-chain
    /// matrix (each node's center-pivot local matrix — `local_affine` below,
    /// factorisation written out once in `render/transform.rs`'s module header —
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
            .concat(&local_affine(&eff));
        Some(world.map_rect_aabb(eff.w, eff.h))
    }

    /// The composed WORLD matrix of `id`'s PARENT chain — every ancestor's
    /// local matrix multiplied root-down, EXCLUDING `id`'s own local matrix
    /// (concat `local_affine(…)` onto the result to get the node's full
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
            acc = local_affine(&eff).concat(&acc);
            current = parent;
            hops += 1;
        }
        Some(acc)
    }

    /// Change only canonical placement, retaining payload storage and unchanged
    /// feature/hierarchy indexes. The revision and pinned pre-mutation value
    /// still go through the same owners as a complete upsert.
    /// Returns `None` for a missing identity, otherwise whether state changed.
    pub(crate) fn update_position(&mut self, id: u32, x: f32, y: f32) -> Option<bool> {
        let idx = *self.id_to_idx.get(&id)?;
        let old = &self.shapes[idx];
        // Non-reflexive data (for example a NaN in text style) participates in
        // complete-upsert equality and text-input stamps. Preserve that behavior
        // through the original owner instead of declaring its payload unchanged.
        if !self.position_reflexive[idx] {
            let mut shape = old.clone();
            shape.x = x;
            shape.y = y;
            if old == &shape {
                return Some(false);
            }
            self.upsert(shape);
        } else {
            // Match complete-upsert equality, including +0 versus -0.
            if old.x == x && old.y == y {
                return Some(false);
            }
            let revision = self.begin_change();
            self.capture_shape_before(revision, id);
            self.position_reflexive[idx] = !x.is_nan() && !y.is_nan();
            self.shapes[idx].x = x;
            self.shapes[idx].y = y;
        }
        Some(true)
    }

    /// Insert or update a shape. If the id already exists and its parent
    /// changed, the `by_parent` index is repaired (unlink from old parent,
    /// append under the new one). A not-yet-present parent is fine — its child
    /// list is created eagerly, so a child can arrive before its parent.
    pub fn upsert(&mut self, shape: Shape) {
        self.upsert_with_parent_unlinks(shape, None);
    }

    // Direct upserts and the delta window share every mutation; only unlink differs.
    fn upsert_with_parent_unlinks(
        &mut self,
        shape: Shape,
        mut deferred: Option<&mut deferred_unlinks::DeferredParentUnlinks>,
    ) {
        let id = shape.id;
        let new_parent = shape.parent;
        // This pool is exclusively borrowed; lookup has no callback or mutation.
        let old_parent = self.get(id).map(|old| old.parent);
        if old_parent != Some(new_parent) {
            if let Some(pending) = deferred.as_deref_mut() {
                pending.prepare_upsert(self, id, new_parent);
            }
        }
        let position_reflexive = shape.eq(&shape);
        let change_revision = self.begin_change();
        self.capture_shape_before(change_revision, id);

        match old_parent {
            Some(parent) if parent != new_parent => {
                self.capture_children_before_pending(change_revision, parent, deferred.as_deref());
                self.capture_children_before_pending(
                    change_revision,
                    new_parent,
                    deferred.as_deref(),
                );
            }
            None => self.capture_children_before_pending(
                change_revision,
                new_parent,
                deferred.as_deref(),
            ),
            _ => {}
        }

        let carries_text_inputs = matches!(shape.kind, Kind::Text)
            || shape.text.is_some()
            || shape.component_props.is_some()
            || shape.instance_overrides.is_some()
            || self.text_versions.contains_key(&id);
        let text_inputs_changed = carries_text_inputs
            && self.get(id).is_none_or(|old| {
                old.kind != shape.kind
                    || old.text != shape.text
                    || old.strokes != shape.strokes
                    || old.component_prop_refs != shape.component_prop_refs
                    || old.component_props != shape.component_props
                    || old.instance_overrides != shape.instance_overrides
            });
        if text_inputs_changed {
            self.text_versions.insert(id, self.pin_registry.revision());
        }

        if let Some(&idx) = self.id_to_idx.get(&id) {
            self.position_reflexive[idx] = position_reflexive;
            if let Some(old_parent) = old_parent.filter(|parent| *parent != new_parent) {
                if let Some(pending) = deferred.as_deref_mut() {
                    pending.defer(old_parent, id);
                } else {
                    self.unlink_from_parent(old_parent, id);
                }
                self.append_child(new_parent, id);
            }
            // In-place update: drop the OLD shape's count contribution before the
            // overwrite, then add the NEW one's — so a kind / effect change is
            // reflected exactly (the kind/effects may differ between versions).
            let new_kind = shape.kind.clone();
            let new_has_effect = has_visible_effect(&shape);
            let new_variant = shape.instance_variant;
            let new_has_image_fill = has_visible_image_fill(&shape);
            let old = std::mem::replace(&mut self.shapes[idx], shape);
            let old_kind = old.kind.clone();
            let old_has_effect = has_visible_effect(&old);
            let old_has_image_fill = has_visible_image_fill(&old);
            self.adjust_counts(&old_kind, old_has_effect, -1);
            self.adjust_counts(&new_kind, new_has_effect, 1);
            self.adjust_buckets(id, &old_kind, old_has_effect, -1);
            self.adjust_buckets(id, &new_kind, new_has_effect, 1);
            self.adjust_image_fill_bucket(id, old_has_image_fill, -1);
            self.adjust_image_fill_bucket(id, new_has_image_fill, 1);
            self.adjust_variant_index(id, old.instance_variant, -1);
            self.adjust_variant_index(id, new_variant, 1);
        } else {
            let ins_kind = shape.kind.clone();
            let ins_has_effect = has_visible_effect(&shape);
            let ins_variant = shape.instance_variant;
            let ins_has_image_fill = has_visible_image_fill(&shape);
            self.adjust_counts(&ins_kind, ins_has_effect, 1);
            self.adjust_buckets(id, &ins_kind, ins_has_effect, 1);
            self.adjust_image_fill_bucket(id, ins_has_image_fill, 1);
            self.adjust_variant_index(id, ins_variant, 1);
            let idx = self.shapes.len();
            self.position_reflexive.push(position_reflexive);
            self.shapes.push(shape);
            self.id_to_idx.insert(id, idx);
            self.append_child(new_parent, id);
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

        let root_parent = self
            .get(id)
            .map(|shape| shape.parent)
            .unwrap_or(ROOT_PARENT);
        let change_revision = self.begin_change();
        self.capture_children_before(change_revision, root_parent);
        for &victim in &to_remove {
            self.capture_shape_before(change_revision, victim);
            self.capture_children_before(change_revision, victim);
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

    /// Remove a single id from the dense Vec, keeping `id_to_idx` consistent via
    /// swap-remove (the moved tail element gets its index rewritten).
    fn remove_one_from_storage(&mut self, id: u32) {
        // The next insertion receives a new clock stamp, never this old identity.
        self.text_versions.remove(&id);
        self.text_readback_revisions.remove(&id);
        self.child_orders.remove(&id);
        let Some(idx) = self.id_to_idx.remove(&id) else {
            return;
        };
        // Drop this shape's contribution to the per-kind / per-feature counts +
        // buckets (both in lockstep — the bucket must never retain a removed id).
        let victim = &self.shapes[idx];
        let (vkind, vhas_effect, vhas_image_fill, vvariant) = (
            victim.kind.clone(),
            has_visible_effect(victim),
            has_visible_image_fill(victim),
            victim.instance_variant,
        );
        self.adjust_counts(&vkind, vhas_effect, -1);
        self.adjust_buckets(id, &vkind, vhas_effect, -1);
        self.adjust_image_fill_bucket(id, vhas_image_fill, -1);
        self.adjust_variant_index(id, vvariant, -1);
        let last = self.shapes.len() - 1;
        self.position_reflexive.swap_remove(idx);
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

    fn begin_change(&mut self) -> Option<u64> {
        self.shape_history.collect(&self.pin_registry);
        self.children_history.collect(&self.pin_registry);
        let revision = self.pin_registry.advance();
        self.pin_registry
            .oldest_revision()
            .filter(|oldest| *oldest < revision)
            .map(|_| revision)
    }

    fn capture_shape_before(&mut self, change_revision: Option<u64>, id: u32) {
        let Some(revision) = change_revision else {
            return;
        };
        let old_shape = self.id_to_idx.get(&id).map(|&idx| &self.shapes[idx]);
        self.shape_history
            .record_lazy(&self.pin_registry, revision, id, || old_shape.cloned());
    }

    fn capture_children_before(&mut self, change_revision: Option<u64>, parent: u32) {
        self.capture_children_before_pending(change_revision, parent, None);
    }

    fn capture_children_before_pending(
        &mut self,
        change_revision: Option<u64>,
        parent: u32,
        pending: Option<&deferred_unlinks::DeferredParentUnlinks>,
    ) {
        let Some(revision) = change_revision else {
            return;
        };
        let old_children = self.by_parent.get(&parent);
        self.children_history
            .record_lazy(&self.pin_registry, revision, parent, || {
                // A pin may be registered through a cloned registry between records.
                // Capture the logical prefix, before this record enqueues its unlink.
                match (
                    old_children,
                    pending.and_then(|pending| pending.ids_of(parent)),
                ) {
                    (Some(children), Some(removed)) => children
                        .iter()
                        .filter(|id| !removed.contains(*id))
                        .copied()
                        .collect(),
                    (Some(children), None) => children.clone(),
                    (None, _) => Vec::new(),
                }
            });
    }

    pub(crate) fn collect_version_history(&mut self) {
        self.shape_history.collect(&self.pin_registry);
        self.children_history.collect(&self.pin_registry);
    }

    #[cfg(test)]
    fn history_entry_count_for_test(&mut self) -> usize {
        self.shape_history.collect(&self.pin_registry);
        self.children_history.collect(&self.pin_registry);
        self.shape_history.len() + self.children_history.len()
    }

    #[cfg(test)]
    pub(crate) fn retained_version_count_for_test(&self) -> usize {
        self.shape_history.len() + self.children_history.len()
    }
}

impl Default for ShapesPool {
    fn default() -> Self {
        Self::new()
    }
}

impl ShapeSource for ShapesPool {
    fn get(&self, id: u32) -> Option<&Shape> {
        ShapesPool::get(self, id)
    }

    fn children_of(&self, parent: u32) -> &[u32] {
        ShapesPool::children_of(self, parent)
    }

    fn text_version(&self, id: u32) -> u64 {
        self.version_of(id)
    }

    fn scene_revision(&self) -> u64 {
        self.pin_registry.revision()
    }
}
