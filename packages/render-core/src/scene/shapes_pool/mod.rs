// Flat shape pool with a parent-link + `by_parent` index. Storage is a dense
// Vec + id→index map, the hierarchy is parent-link based, and the child lists
// are rebuilt from deltas
// (engine model: NO denormalized child list lives on the shape itself).

use std::collections::{HashMap, HashSet};

use super::modifiers::Modifiers;
use super::paint_data::{BlendMode, Paint};
use super::shape::{Kind, NodeChange, Shape};
use super::versioned::{PinRegistry, ScenePin, VersionHistory};

mod affine;
#[cfg(feature = "blood")]
mod blood_index;
mod indexes;
mod pinned;
mod reorder;
#[cfg(test)]
mod tests;
mod walk;

pub(crate) use affine::instance_source_pose_base;
pub use affine::{local_affine, Aabb, Affine};
#[cfg(feature = "blood")]
pub(crate) use blood_index::BulkTopologyLinks;
pub(crate) use indexes::dependent_variant_roots;
pub use pinned::PinnedShapes;
#[cfg(desktop_zoom_preview)]
pub(crate) use walk::SceneWalkState;
pub(crate) use walk::{
    SceneWalk, SceneWalkBudget, SceneWalkError, SceneWalkEvent, SceneWalkOptions,
    SCENE_WALK_VISIT_LIMIT,
};

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_scene_position_change(
        reflexive_payload: bool,
        old_x: f32,
        old_y: f32,
        next_x: f32,
        next_y: f32,
    ) -> u8;
}

#[derive(Clone, Copy)]
enum PositionUpdate {
    Unchanged,
    Reclassify,
    Direct { reflexive: bool },
}

#[cfg(feature = "blood")]
fn position_update(reflexive: bool, old: &Shape, x: f32, y: f32) -> PositionUpdate {
    // SAFETY: all arguments are primitive values.
    match crate::blood::checked(|| unsafe {
        crystal_scene_position_change(reflexive, old.x, old.y, x, y)
    }) {
        0 => PositionUpdate::Unchanged,
        1 => PositionUpdate::Reclassify,
        2 => PositionUpdate::Direct { reflexive: true },
        3 => PositionUpdate::Direct { reflexive: false },
        status => unreachable!("unknown Blood position update status {status}"),
    }
}

#[cfg(not(feature = "blood"))]
fn position_update(reflexive: bool, old: &Shape, x: f32, y: f32) -> PositionUpdate {
    if !reflexive {
        PositionUpdate::Reclassify
    } else if old.x == x && old.y == y {
        // Match complete-upsert equality, including +0 versus -0.
        PositionUpdate::Unchanged
    } else {
        PositionUpdate::Direct {
            reflexive: !x.is_nan() && !y.is_nan(),
        }
    }
}

/// Sentinel parent id meaning "root" (matches the TS interner, which reserves 0
/// for root/null parent).
pub const ROOT_PARENT: u32 = 0;

/// Physical parents are a singly linked list. Brent's cycle detector checks
/// that list alongside its reader in constant space, with one lookup per step.
pub(crate) struct ParentChain<'a, S: ShapeSource + ?Sized> {
    source: &'a S,
    next_id: u32,
    checkpoint: u32,
    window: usize,
    distance: usize,
    pub(crate) cyclic: bool,
}

pub(crate) fn parent_chain<S: ShapeSource + ?Sized>(source: &S, start: u32) -> ParentChain<'_, S> {
    ParentChain {
        source,
        next_id: start,
        checkpoint: ROOT_PARENT,
        window: 1,
        distance: 0,
        cyclic: false,
    }
}

impl<'a, S: ShapeSource + ?Sized> Iterator for ParentChain<'a, S> {
    type Item = &'a Shape;

    fn next(&mut self) -> Option<Self::Item> {
        let id = self.next_id;
        if id == ROOT_PARENT {
            return None;
        }
        if id == self.checkpoint {
            self.cyclic = true;
            self.next_id = ROOT_PARENT;
            return None;
        }
        if self.distance == 0 {
            self.checkpoint = id;
        }
        let shape = self.source.get(id)?;
        self.next_id = shape.parent;
        self.distance += 1;
        if self.distance == self.window {
            self.window = self.window.saturating_mul(2);
            self.distance = 0;
        }
        Some(shape)
    }
}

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
    /// Revision of the inputs of this node's own recorded body, on the scene
    /// clock. A source without per-node stamps answers its scene revision.
    fn paint_stamp(&self, _id: u32) -> u64 {
        self.scene_revision()
    }

    fn roots(&self) -> &[u32] {
        self.children_of(ROOT_PARENT)
    }

    fn parent_world_affine(&self, id: u32, modifiers: &Modifiers) -> Option<Affine> {
        let mut chain = parent_chain(self, self.get(id)?.parent);
        let mut acc = Affine::IDENTITY;
        for parent in chain.by_ref() {
            acc = local_affine(&modifiers.effective_local(parent)).concat(&acc);
        }
        (!chain.cyclic).then_some(acc)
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
    #[cfg(feature = "blood")]
    topology: blood_index::Topology,
    // parent id (0 = root) → ordered child ids. A parent's entry can exist
    // before the parent shape itself is inserted (forward references).
    #[cfg(not(feature = "blood"))]
    by_parent: HashMap<u32, Vec<u32>>,
    #[cfg(not(feature = "blood"))]
    child_membership_revision: u64,
    // Parent and position in the authoritative sibling list, for sparse traversal.
    #[cfg(not(feature = "blood"))]
    child_orders: HashMap<u32, (u32, usize)>,
    // Revisions of authored text inputs (base style, property values and normalized
    // overrides), stamped on the shared monotonic scene clock. Placement and
    // compositing do not change them. Shared clock stamps let an occurrence take
    // the max of its dependencies without hashing payloads or conflating scenes.
    text_versions: HashMap<u32, u64>,
    // Writer-visible revision counts wire UPSERTs, independently of cache inputs.
    text_readback_revisions: HashMap<u32, u64>,
    // Scene-clock stamp of each node's last body-input change (`NodeChange::BODY`
    // or insertion), aligned with dense shape storage like `position_reflexive`.
    paint_stamps: Vec<u64>,
    // PER-KIND/PER-FEATURE LIVE COUNTS (8 perf: O(changed) idle frame). Maintained
    // incrementally on `upsert` / `remove` / `clear` so a per-frame render pre-pass
    // for a node category the scene LACKS short-circuits in O(1) instead of scanning
    // the whole pool. Each counts the number of LIVE shapes contributing to that
    // category: `text_count > 0` gates `layout_text_nodes`, `image_count` gates
    // `decode_referenced_assets`, `instance_count` gates `snapshot_referenced_
    // variants`, `effect_node_count` (shapes with ≥1 visible effect) gates
    // `bake_effect_leaves`. An in-place upsert that changes a node's kind / effect
    // presence decrements the OLD contribution before adding the new (see
    // `kind_count_of` / `has_visible_effect`).
    text_count: usize,
    image_count: usize,
    instance_count: usize,
    slice_count: usize,
    effect_node_count: usize,
    backdrop_or_spatial_filter_count: usize,
    // PER-KIND/PER-FEATURE ID BUCKETS (8 round-1 perf: O(nodes-per-kind), not O(scene) idle pre-pass).
    // The counts above answer "does the scene have ANY node of this category?" in O(1),
    // but when the answer is yes, the pre-pass still needed `pool.ids()` (whole-pool
    // scan) to FIND the (usually small) working set every frame. These buckets hold the
    // exact LIVE id set per category so a pre-pass iterates ONLY its kind's nodes:
    // `text_ids` drives `layout_text_nodes`, `image_ids` drives `decode_referenced_
    // assets`, `instance_ids` drives `referenced_variant_ids`/`snapshot_referenced_
    // variants`, `effect_node_ids` (shapes with ≥1 visible effect) drives
    // `bake_effect_leaves`. Maintained at the SAME sites as the counts (`adjust_buckets`
    // mirrors `adjust_counts` 1:1), so an in-place kind flip MOVES the id between
    // buckets and a recursive remove drops it from its bucket: the bucket must stay
    // EXACT (a missed text id = unlaid-out text = visual bug). A `HashSet<u32>` so the
    // pre-passes get O(bucket) iteration and the maintenance is O(1) per id.
    text_ids: HashSet<u32>,
    image_ids: HashSet<u32>,
    image_fill_ids: HashSet<u32>,
    authored_image_users: HashMap<u32, HashSet<u32>>,
    instance_ids: HashSet<u32>,
    effect_node_ids: HashSet<u32>,
    // REVERSE VARIANT→INSTANCES INDEX (#2/#3: editing a variant must repaint its
    // instances). `instance_ids` above answers "which nodes are instances"; this
    // answers the inverse "which instances reference variant root V", so a change
    // inside a variant subtree can find the on-screen instances that blit its shared
    // snapshot and re-rasterize their (elsewhere-on-canvas) tiles. Keyed on each
    // variant an instance may DRAW (`Shape::drawn_variants`: its `instance_variant`
    // plus swap / override-record targets): maintained at the SAME sites as
    // `adjust_buckets` via `adjust_variant_index`, but on the links, not the kind.
    // Empty key sets are pruned so `is_variant_key` never reports a phantom variant.
    instances_by_variant: HashMap<u32, HashSet<u32>>,
    pin_registry: PinRegistry,
    shape_history: VersionHistory<u32, Option<Shape>>,
    children_history: VersionHistory<u32, Vec<u32>>,
}

/// Whether a shape carries at least one visible effect (the cheap predicate the
/// `effect_node_count` is keyed on: a superset of `should_cache_effect_leaf`'s
/// full eligibility, which the bake pre-pass still applies per node). Used only
/// for the O(1) short-circuit: if the scene has ZERO effect-bearing nodes, the
/// whole effect-leaf bake pre-pass is skipped.
fn has_visible_effect(shape: &Shape) -> bool {
    shape.effects.iter().any(|e| e.visible)
}

fn has_backdrop_or_spatial_filter(shape: &Shape) -> bool {
    use super::paint_data::{Effect, Fill, Stroke};
    use crate::text::doc::TextData;

    fn reads_backdrop(mode: BlendMode) -> bool {
        !matches!(mode, BlendMode::Normal | BlendMode::PassThrough)
    }
    fn needs_context(
        blend: BlendMode,
        fills: &[Fill],
        strokes: &[Stroke],
        effects: &[Effect],
        text: Option<&TextData>,
    ) -> bool {
        let spans = text
            .into_iter()
            .flat_map(|text| &text.paragraphs)
            .flat_map(|paragraph| &paragraph.spans)
            .flat_map(|span| &span.fills);
        reads_backdrop(blend)
            || fills
                .iter()
                .chain(spans)
                .any(|fill| fill.visible && reads_backdrop(fill.blend_mode))
            || strokes
                .iter()
                .any(|stroke| stroke.visible && reads_backdrop(stroke.blend_mode))
            || effects.iter().any(|effect| {
                effect.visible
                    && (reads_backdrop(effect.blend_mode)
                        || crate::render::effects::claims_bleed_margin(effect)
                        || crate::render::effects::reads_node_image(effect))
            })
    }
    needs_context(
        shape.blend_mode,
        &shape.fills,
        &shape.strokes,
        &shape.effects,
        shape.text.as_ref(),
    ) || shape
        .instance_overrides
        .iter()
        .flat_map(|overrides| &overrides.records)
        .any(|record| {
            needs_context(
                record.blend_mode,
                &record.fills,
                &record.strokes,
                &record.effects,
                record.text.as_ref(),
            )
        })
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
            #[cfg(feature = "blood")]
            topology: blood_index::Topology::new(),
            #[cfg(not(feature = "blood"))]
            by_parent: HashMap::new(),
            #[cfg(not(feature = "blood"))]
            child_membership_revision: 0,
            #[cfg(not(feature = "blood"))]
            child_orders: HashMap::new(),
            text_versions: HashMap::new(),
            text_readback_revisions: HashMap::new(),
            paint_stamps: Vec::new(),
            text_count: 0,
            image_count: 0,
            instance_count: 0,
            slice_count: 0,
            effect_node_count: 0,
            backdrop_or_spatial_filter_count: 0,
            text_ids: HashSet::new(),
            image_ids: HashSet::new(),
            image_fill_ids: HashSet::new(),
            authored_image_users: HashMap::new(),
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
        #[cfg(not(feature = "blood"))]
        {
            self.child_membership_revision = self.child_membership_revision.wrapping_add(1);
        }
        if let Some(revision) = change_revision {
            let shapes: Vec<(u32, Shape)> = self
                .shapes
                .iter()
                .map(|shape| (shape.id, shape.clone()))
                .collect();
            #[cfg(feature = "blood")]
            let children: Vec<(u32, Vec<u32>)> = self
                .topology
                .child_lists()
                .map(|(parent, ids)| (parent, ids.to_vec()))
                .collect();
            #[cfg(not(feature = "blood"))]
            let children: Vec<(u32, Vec<u32>)> = self
                .by_parent
                .iter()
                .map(|(parent, ids)| (*parent, ids.clone()))
                .collect();
            for (id, shape) in shapes {
                self.shape_history
                    .record(&self.pin_registry, revision, id, Some(shape));
            }
            for (parent, ids) in children {
                self.children_history
                    .record(&self.pin_registry, revision, parent, ids);
            }
        }
        self.position_reflexive = Vec::new();
        self.shapes.clear();
        self.id_to_idx.clear();
        #[cfg(feature = "blood")]
        self.topology.clear();
        #[cfg(not(feature = "blood"))]
        {
            self.by_parent.clear();
            self.child_orders.clear();
        }
        self.text_versions.clear();
        self.text_readback_revisions.clear();
        self.paint_stamps = Vec::new();
        self.text_count = 0;
        self.image_count = 0;
        self.instance_count = 0;
        self.slice_count = 0;
        self.effect_node_count = 0;
        self.backdrop_or_spatial_filter_count = 0;
        self.text_ids.clear();
        self.image_ids.clear();
        self.image_fill_ids.clear();
        self.authored_image_users.clear();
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

    /// Dense storage position, valid until the next mutation of the pool.
    pub(crate) fn slot_of(&self, id: u32) -> Option<usize> {
        self.id_to_idx.get(&id).copied()
    }

    pub fn get(&self, id: u32) -> Option<&Shape> {
        self.slot_of(id).map(|idx| &self.shapes[idx])
    }

    /// Iterator over every live shape id in the pool (unordered: callers that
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

    /// See `ShapeSource::paint_stamp`. Zero for an unknown id.
    pub(crate) fn paint_stamp(&self, id: u32) -> u64 {
        self.slot_of(id).map_or(0, |slot| self.paint_stamps[slot])
    }

    pub(crate) fn text_readback_revision(&self, id: u32) -> u64 {
        self.text_readback_revisions.get(&id).copied().unwrap_or(0)
    }

    /// Ordered child ids of `parent` (0 = root). Empty slice if none.
    #[cfg(feature = "blood")]
    pub fn children_of(&self, parent: u32) -> &[u32] {
        self.topology.children_of(parent)
    }

    #[cfg(not(feature = "blood"))]
    pub fn children_of(&self, parent: u32) -> &[u32] {
        self.by_parent
            .get(&parent)
            .map(|v| v.as_slice())
            .unwrap_or(&[])
    }

    /// Current parent and sibling order key for a live node.
    #[cfg(feature = "blood")]
    pub(crate) fn child_order(&self, id: u32) -> Option<(u32, usize)> {
        self.topology.child_order(id)
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn child_order(&self, id: u32) -> Option<(u32, usize)> {
        self.child_orders.get(&id).copied()
    }

    /// The last insertion, removal, reparent or clear. Sibling order is immaterial to membership.
    #[cfg(feature = "blood")]
    pub(crate) fn child_membership_revision(&self) -> u64 {
        self.topology.membership_revision()
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn child_membership_revision(&self) -> u64 {
        self.child_membership_revision
    }

    #[cfg(not(feature = "blood"))]
    fn append_child(&mut self, parent: u32, id: u32) {
        self.child_membership_revision = self.child_membership_revision.wrapping_add(1);
        let children = self.by_parent.entry(parent).or_default();
        self.child_orders.insert(id, (parent, children.len()));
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
    /// matrix (each node's center-pivot local matrix (`local_affine` below,
    /// factorisation written out once in `render/transform.rs`'s module header)
    /// parent_world · local). `modifiers` supplies the per-id gesture overlays
    /// (translation / box / corner; pass `&Modifiers::new()` when no gesture is
    /// active: `ShapesPool` taking `&Modifiers` directly is the deliberate
    /// minimal seam, both types live in `scene/`); an ancestor's overlay
    /// composes BEFORE its local matrix, so descendants inherit it. This is
    /// the INDEXING-side twin of the paint walk's Skia matrix: both must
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

    /// The composed WORLD matrix of `id`'s PARENT chain: every ancestor's
    /// local matrix multiplied root-down, EXCLUDING `id`'s own local matrix
    /// (concat `local_affine(…)` onto the result to get the node's full
    /// world matrix, as `world_aabb` does). Walks node→root accumulating the
    /// product via left-multiplication (`acc = local(parent) · acc`): no
    /// per-node allocation. `modifiers` supplies each ancestor's gesture
    /// overlay (folded in via `effective_local`).
    /// Public so the tile re-indexer can seed a subtree DFS with the subtree
    /// root's parent matrix and compose ONE local matrix per descendant.
    /// An unknown ancestor is treated as a root. Cycles have no world transform.
    pub fn parent_world_affine(&self, id: u32, modifiers: &Modifiers) -> Option<Affine> {
        ShapeSource::parent_world_affine(self, id, modifiers)
    }

    /// Change only canonical placement, retaining payload storage and unchanged
    /// feature/hierarchy indexes. The revision and pinned pre-mutation value
    /// still go through the same owners as a complete upsert.
    /// Returns `None` for a missing identity, otherwise whether state changed.
    pub(crate) fn update_position(&mut self, id: u32, x: f32, y: f32) -> Option<bool> {
        let idx = *self.id_to_idx.get(&id)?;
        let old = &self.shapes[idx];
        match position_update(self.position_reflexive[idx], old, x, y) {
            PositionUpdate::Unchanged => return Some(false),
            PositionUpdate::Reclassify => {
                // Non-reflexive payloads participate in complete-upsert equality
                // and text-input stamps, so the complete mutation path owns them.
                let mut shape = old.clone();
                shape.x = x;
                shape.y = y;
                if old == &shape {
                    return Some(false);
                }
                self.upsert(shape);
            }
            PositionUpdate::Direct { reflexive } => {
                let revision = self.begin_change();
                self.capture_shape_before(revision, id);
                self.position_reflexive[idx] = reflexive;
                self.shapes[idx].x = x;
                self.shapes[idx].y = y;
            }
        }
        Some(true)
    }

    /// Insert or update a shape. If the id already exists and its parent
    /// changed, the `by_parent` index is repaired (unlink from old parent,
    /// append under the new one). A not-yet-present parent is fine: its child
    /// list is created eagerly, so a child can arrive before its parent.
    pub fn upsert(&mut self, shape: Shape) {
        self.replace_shape(shape);
    }

    /// `upsert`, answering what the replacement changed (an insertion is
    /// `HIERARCHY`). The classification is the shape's own; the pool stamps it.
    pub(crate) fn replace_shape(&mut self, shape: Shape) -> NodeChange {
        self.replace_shape_inner(
            shape,
            #[cfg(feature = "blood")]
            None,
        )
    }

    #[cfg(feature = "blood")]
    pub(crate) fn can_append_bulk_shape(&self, shape: &Shape, links: &BulkTopologyLinks) -> bool {
        let id = shape.id;
        // An identity with no physical children cannot yet occur in a parent
        // chain. Deferred forward references are included in this proof.
        id != ROOT_PARENT
            && shape.parent != id
            && self.slot_of(id).is_none()
            && !links.contains_parent(id)
            && self.children_of(id).is_empty()
    }

    #[cfg(feature = "blood")]
    pub(crate) fn append_bulk_shape(&mut self, shape: Shape, links: &mut BulkTopologyLinks) {
        self.acknowledge_text_upsert(shape.id, matches!(shape.kind, Kind::Text));
        self.replace_shape_inner(shape, Some(links));
        if links.full() {
            self.flush_bulk_topology(links);
        }
    }

    #[cfg(feature = "blood")]
    pub(crate) fn keep_shown(&self, changed: &mut Vec<u32>) {
        self.topology.keep_shown(changed, self.len());
    }

    #[cfg(feature = "blood")]
    pub(crate) fn flush_bulk_topology(&mut self, links: &mut BulkTopologyLinks) {
        self.topology.append_batch(links);
    }

    fn replace_shape_inner(
        &mut self,
        shape: Shape,
        #[cfg(feature = "blood")] mut bulk: Option<&mut BulkTopologyLinks>,
    ) -> NodeChange {
        let id = shape.id;
        let new_parent = shape.parent;
        #[cfg(feature = "blood")]
        let visible = shape.visible;
        let position_reflexive = shape.eq(&shape);
        let change_revision = self.begin_change();
        #[cfg(feature = "blood")]
        if change_revision.is_some() {
            if let Some(links) = bulk.as_deref_mut() {
                // A pin may arrive while decoding. Publish earlier children
                // before capturing the lists at this mutation's old revision.
                self.flush_bulk_topology(links);
            }
        }
        self.capture_shape_before(change_revision, id);

        let old_parent = self.get(id).map(|old| old.parent);
        match old_parent {
            Some(parent) if parent != new_parent => {
                self.capture_children_before(change_revision, parent);
                self.capture_children_before(change_revision, new_parent);
            }
            None => self.capture_children_before(change_revision, new_parent),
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

        let change = self
            .get(id)
            .map_or(NodeChange::HIERARCHY | NodeChange::BODY, |old| {
                shape.change_from(old)
            });
        let stamp = self.pin_registry.revision();

        if let Some(&idx) = self.id_to_idx.get(&id) {
            self.position_reflexive[idx] = position_reflexive;
            if change.contains(NodeChange::BODY) {
                self.paint_stamps[idx] = stamp;
            }
            let old_parent = self.shapes[idx].parent;
            #[cfg(feature = "blood")]
            if old_parent != new_parent || self.shapes[idx].visible != visible {
                self.topology.upsert(id, new_parent, visible);
            }
            #[cfg(not(feature = "blood"))]
            if old_parent != new_parent {
                self.unlink_from_parent(old_parent, id);
                self.append_child(new_parent, id);
            }
            let old = std::mem::take(&mut self.shapes[idx]);
            self.index_shape(&old, -1);
            self.index_shape(&shape, 1);
            self.shapes[idx] = shape;
        } else {
            self.index_shape(&shape, 1);
            let idx = self.shapes.len();
            self.position_reflexive.push(position_reflexive);
            self.paint_stamps.push(stamp);
            self.shapes.push(shape);
            self.id_to_idx.insert(id, idx);
            #[cfg(feature = "blood")]
            if let Some(links) = bulk {
                links.push(id, new_parent, visible);
            } else {
                self.topology.upsert(id, new_parent, visible);
            }
            #[cfg(not(feature = "blood"))]
            self.append_child(new_parent, id);
        }
        change
    }

    /// Recursively remove a shape and all its descendants (matches the engine's
    /// recursive `removeNode`). Returns every removed id, the subtree root AND
    /// the cascaded descendants, so callers (the tile grid re-sync) can drop
    /// exactly those entries without diffing the pool. Empty if the id is
    /// unknown.
    ///
    /// DEFENSE-IN-DEPTH (P0 #13): `apply_delta_v2`'s `would_create_parent_cycle`
    /// guard is the PRIMARY defense; a delta can no longer construct a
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
        #[cfg(feature = "blood")]
        let to_remove = self.topology.plan_remove(id);
        #[cfg(not(feature = "blood"))]
        let to_remove = {
            let mut to_remove: Vec<u32> = Vec::new();
            let mut visited: HashSet<u32> = HashSet::new();
            let mut stack = vec![id];
            while let Some(current) = stack.pop() {
                if !visited.insert(current) {
                    continue; // already processed: a malformed cycle, not a real subtree
                }
                to_remove.push(current);
                if let Some(children) = self.by_parent.get(&current) {
                    stack.extend(children.iter().copied());
                }
            }
            to_remove
        };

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

        // Unlink the root and drop the hierarchy buckets before destroying the
        // Rust shape payloads. Pinned readers already retained their old lists.
        #[cfg(feature = "blood")]
        self.topology.commit_remove();
        #[cfg(not(feature = "blood"))]
        if let Some(&idx) = self.id_to_idx.get(&id) {
            let parent = self.shapes[idx].parent;
            self.unlink_from_parent(parent, id);
        }

        // Drop each subtree node from storage + its own child-list bucket.
        for &victim in &to_remove {
            #[cfg(not(feature = "blood"))]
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
        #[cfg(not(feature = "blood"))]
        self.child_orders.remove(&id);
        let Some(idx) = self.id_to_idx.remove(&id) else {
            return;
        };
        // Drop this shape's contribution to the per-kind / per-feature counts +
        // buckets (both in lockstep: the bucket must never retain a removed id).
        let last = self.shapes.len() - 1;
        self.position_reflexive.swap_remove(idx);
        self.paint_stamps.swap_remove(idx);
        let victim = self.shapes.swap_remove(idx);
        self.index_shape(&victim, -1);
        if idx != last {
            // The element that was at `last` now lives at `idx`.
            let moved_id = self.shapes[idx].id;
            self.id_to_idx.insert(moved_id, idx);
        }
    }

    /// Remove `id` from `parent`'s ordered child list, preserving order.
    #[cfg(not(feature = "blood"))]
    fn unlink_from_parent(&mut self, parent: u32, id: u32) {
        self.child_membership_revision = self.child_membership_revision.wrapping_add(1);
        if let Some(children) = self.by_parent.get_mut(&parent) {
            if let Some(pos) = children.iter().position(|&c| c == id) {
                children.remove(pos);
                for (offset, &child) in children[pos..].iter().enumerate() {
                    self.child_orders.insert(child, (parent, pos + offset));
                }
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
        let old_shape = self.get(id).cloned();
        self.shape_history
            .record(&self.pin_registry, revision, id, old_shape);
    }

    fn capture_children_before(&mut self, change_revision: Option<u64>, parent: u32) {
        let Some(revision) = change_revision else {
            return;
        };
        let old_children = self.children_of(parent).to_vec();
        self.children_history
            .record(&self.pin_registry, revision, parent, old_children);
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

    fn paint_stamp(&self, id: u32) -> u64 {
        ShapesPool::paint_stamp(self, id)
    }

    fn scene_revision(&self) -> u64 {
        self.pin_registry.revision()
    }
}
