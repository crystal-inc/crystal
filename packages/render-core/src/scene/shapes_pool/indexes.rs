// Live-kind and resource-use indexes share the shape insertion, replacement,
// and removal boundary. A position-only patch changes none of these entries.

use super::{has_visible_effect, has_visible_image_fill, Kind, Shape, ShapesPool, ROOT_PARENT};
use std::collections::{HashMap, HashSet};

#[cfg(feature = "blood")]
#[path = "blood_topology.rs"]
mod blood_topology;
#[cfg(feature = "blood")]
pub(crate) use blood_topology::dependent_variant_roots;

#[cfg(test)]
thread_local! {
    /// Ancestor hops taken by `would_create_parent_cycle` on this thread.
    pub(crate) static CYCLE_WALK_HOPS: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_scene_parent_cycle(
        context: u64,
        child: u32,
        parent: u32,
        root: u32,
        size: u64,
        has_children: bool,
        old_link: u64,
        steps: *mut u64,
    ) -> bool;
}

#[cfg(feature = "blood")]
fn encode_parent(pool: &ShapesPool, id: u32) -> u64 {
    // The presence bit distinguishes a live node whose parent is the
    // root sentinel from an unresolved forward parent reference.
    pool.get(id)
        .map_or(0, |shape| (1 << 32) | u64::from(shape.parent))
}

#[cfg(feature = "blood")]
#[no_mangle]
unsafe extern "C" fn crystal_scene_read_parent(context: u64, id: u32) -> u64 {
    // SAFETY: the synchronous Blood topology call keeps the pool immutably
    // borrowed until it returns, and never stores the opaque address.
    let pool = unsafe { &*(context as *const ShapesPool) };
    encode_parent(pool, id)
}

/// Close changed subtrees over reverse instance uses. A retained fact root is
/// still a dependency even after its last external instance has been detached.
/// Scene edits, resource invalidation and screen-only reveals use the same closure.
#[cfg(not(feature = "blood"))]
pub(crate) fn dependent_variant_roots(
    pool: &ShapesPool,
    changed: impl IntoIterator<Item = u32>,
    known_roots: impl IntoIterator<Item = u32>,
    retained_root: impl Fn(u32) -> bool,
) -> HashSet<u32> {
    let mut stale: HashSet<u32> = known_roots.into_iter().collect();
    let mut pending: Vec<u32> = changed.into_iter().collect();
    for &root in &stale {
        pending.extend(pool.instances_of(root));
    }
    // Call-local witnesses cover only ancestors whose entire bounded walk
    // finished. Retained roots and reverse uses are immutable during this call.
    let mut completed = HashSet::new();
    let mut path = Vec::new();
    while let Some(id) = pending.pop() {
        path.clear();
        let mut current = id;
        let mut complete = false;
        for _ in 0..=pool.len() {
            if (pool.is_variant_key(current) || retained_root(current)) && stale.insert(current) {
                pending.extend(pool.instances_of(current));
            }
            let Some(shape) = pool.get(current) else {
                complete = true;
                break;
            };
            if shape.parent == ROOT_PARENT || completed.contains(&shape.parent) {
                complete = true;
                break;
            }
            // Only shared ancestors need a completion witness; a flat scene
            // neither allocates path entries nor hashes every independent leaf.
            current = shape.parent;
            path.push(current);
        }
        // A depth-guard cutoff is incomplete: later seeds must still explore it
        // with their own original budget. No witness escapes this call.
        if complete {
            completed.extend(path.drain(..));
        }
    }
    stale
}

impl ShapesPool {
    /// A presentation of these sources can appear through nested instances and swaps.
    pub(crate) fn revealed_variants(&self, sources: impl Iterator<Item = u32>) -> HashSet<u32> {
        if self.instances_by_variant.is_empty() {
            return HashSet::new();
        }
        dependent_variant_roots(self, sources, [], |_| false)
    }

    /// Live count of `Kind::Text` shapes: gates `layout_text_nodes` (O(1)
    /// short-circuit when the scene has no text).
    pub fn text_count(&self) -> usize {
        self.text_count
    }

    /// Live count of `Kind::Image` shapes: gates `decode_referenced_assets`.
    pub fn image_count(&self) -> usize {
        self.image_count
    }

    /// Live count of `Kind::Instance` shapes: gates `snapshot_referenced_variants`.
    pub fn instance_count(&self) -> usize {
        self.instance_count
    }

    /// Live slice markers have a screen-sized stroke outside their indexed box.
    pub(crate) fn has_slice_guides(&self) -> bool {
        self.slice_count > 0
    }

    /// Live count of shapes carrying ≥1 visible effect: gates `bake_effect_leaves`.
    pub fn effect_node_count(&self) -> usize {
        self.effect_node_count
    }

    /// True when independent raster regions could change a paint’s inputs.
    pub(crate) fn has_backdrop_or_spatial_filter(&self) -> bool {
        self.backdrop_or_spatial_filter_count > 0
    }

    /// Live `Kind::Text` ids: the working set `layout_text_nodes` iterates
    /// (O(nodes-per-kind), not O(scene): only the text nodes, never the whole pool).
    pub fn text_ids(&self) -> impl Iterator<Item = u32> + '_ {
        self.text_ids.iter().copied()
    }

    /// Live `Kind::Image` ids: the working set `decode_referenced_assets` iterates.
    pub fn image_ids(&self) -> impl Iterator<Item = u32> + '_ {
        self.image_ids.iter().copied()
    }

    /// Live shape ids carrying at least one visible image fill.
    pub fn image_fill_ids(&self) -> impl Iterator<Item = u32> + '_ {
        self.image_fill_ids.iter().copied()
    }

    /// Live `Kind::Instance` ids: the working set `referenced_variant_ids` /
    /// `snapshot_referenced_variants` iterate.
    pub fn instance_ids(&self) -> impl Iterator<Item = u32> + '_ {
        self.instance_ids.iter().copied()
    }

    /// Live ids carrying ≥1 visible effect: the working set `bake_effect_leaves`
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

    /// The live instance ids that may draw variant root `v`: through their
    /// `instance_variant` or a swap / override-record target (owned: empty if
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
    /// stale: usually one; a nested variant could yield more. MUST be called while
    /// the chain is still intact: for a REMOVE the caller invokes this BEFORE
    /// `remove(id)` (a removed subtree's parent links are gone, so a post-removal
    /// walk can't reach the variant). A hop cap guards malformed parent cycles.
    #[cfg(not(feature = "blood"))]
    pub fn owning_variants_of(&self, id: u32) -> Vec<u32> {
        let mut out = Vec::new();
        let mut current = id;
        let mut hops = 0usize;
        loop {
            if self.is_variant_key(current) {
                out.push(current);
            }
            let Some(shape) = self.get(current) else {
                break;
            };
            if shape.parent == ROOT_PARENT || hops >= self.len() {
                break;
            }
            current = shape.parent;
            hops += 1;
        }
        out
    }

    /// Would linking `child_id`'s parent to `new_parent_id` close a parent-link
    /// cycle? The wire-boundary guard `apply_delta_v2` calls on every UPSERT
    /// (P0 #13, primary defense): checked against the pool's CURRENT state, so
    /// it catches both a same-buffer cycle (an UPSERT whose parent chain already
    /// loops back to itself) and a cycle assembled across two buffers (a later
    /// UPSERT whose new parent's EXISTING chain already reaches `child_id`,
    /// planted by an earlier buffer). Self-parent (`new_parent_id == child_id`)
    /// is the trivial one-hop case. An unknown ancestor (forward reference) is
    /// treated as a root. A valid parent chain cannot contain more shapes than the pool.
    #[cfg(feature = "blood")]
    pub fn would_create_parent_cycle(&self, child_id: u32, new_parent_id: u32) -> bool {
        let mut steps = 0;
        // SAFETY: the pool stays immutably borrowed throughout the call and
        // steps is an initialized, separate output.
        let cycle = crate::blood::checked(|| unsafe {
            crystal_scene_parent_cycle(
                self as *const Self as u64,
                child_id,
                new_parent_id,
                ROOT_PARENT,
                self.len() as u64,
                !self.children_of(child_id).is_empty(),
                encode_parent(self, child_id),
                &mut steps,
            )
        });
        #[cfg(test)]
        CYCLE_WALK_HOPS.with(|count| count.set(count.get() + steps));
        cycle
    }

    #[cfg(not(feature = "blood"))]
    pub fn would_create_parent_cycle(&self, child_id: u32, new_parent_id: u32) -> bool {
        if new_parent_id == child_id {
            return true;
        }
        // A chain reaches `child_id` only through a node parented to it, and the
        // guard keeps every existing link acyclic: a childless node or an
        // unchanged link answers without the O(depth) walk (bulk loads stay linear).
        if self.children_of(child_id).is_empty()
            || self
                .get(child_id)
                .is_some_and(|shape| shape.parent == new_parent_id)
        {
            return false;
        }
        let mut current = new_parent_id;
        let mut hops = 0usize;
        while current != ROOT_PARENT {
            if current == child_id {
                return true;
            }
            let Some(shape) = self.get(current) else {
                return false;
            };
            if hops >= self.len() {
                return true;
            }
            current = shape.parent;
            hops += 1;
            #[cfg(test)]
            CYCLE_WALK_HOPS.with(|count| count.set(count.get() + 1));
        }
        false
    }

    /// Add (`+1`) or remove (`-1`) one shape's contribution to the per-kind /
    /// per-feature live counts. Called with the OLD shape (delta `-1`) before an
    /// in-place upsert overwrites it, and with the NEW shape (delta `+1`) after,
    /// so a kind / effect change is reflected exactly. `delta` is `+1` on insert /
    /// new-state, `-1` on remove / old-state. Takes only the count-relevant fields
    /// (kind and paint requirements) so the caller need not hand over a whole `&Shape`
    /// reference that would clash with a concurrent `&mut self.shapes[idx]` borrow.
    pub(super) fn adjust_counts(
        &mut self,
        kind: &Kind,
        has_effect: bool,
        has_filter: bool,
        delta: isize,
    ) {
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
            Kind::Slice => apply(&mut self.slice_count),
            _ => {}
        }
        if has_effect {
            apply(&mut self.effect_node_count);
        }
        if has_filter {
            apply(&mut self.backdrop_or_spatial_filter_count);
        }
    }

    /// Insert (`delta > 0`) or remove (`delta < 0`) `id` from the per-kind /
    /// per-feature id BUCKETS: the EXACT twin of `adjust_counts`, called at the
    /// same sites with the same `(kind, has_effect, delta)` so the buckets stay in
    /// lockstep with the counts. A kind flip removes `id` from the OLD bucket
    /// (old-state `-1`) before adding it to the NEW one (new-state `+1`); a remove
    /// drops it. The effect bucket is keyed on `has_effect`, not kind, so a node can
    /// be in BOTH a kind bucket and the effect bucket simultaneously.
    pub(super) fn adjust_buckets(&mut self, id: u32, kind: &Kind, has_effect: bool, delta: isize) {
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

    pub(super) fn adjust_image_fill_bucket(&mut self, id: u32, has_image_fill: bool, delta: isize) {
        if !has_image_fill {
            return;
        }
        if delta > 0 {
            self.image_fill_ids.insert(id);
        } else {
            self.image_fill_ids.remove(&id);
        }
    }

    /// Whether any node references an image directly (`authored_image_users`).
    pub(crate) fn has_authored_image_users(&self) -> bool {
        !self.authored_image_users.is_empty()
    }

    /// Direct references, including image fills on text spans. Instance overrides
    /// have an occurrence-specific owner in the resource walk.
    pub(crate) fn authored_image_users(&self, asset: u32) -> impl Iterator<Item = u32> + '_ {
        self.authored_image_users
            .get(&asset)
            .into_iter()
            .flatten()
            .copied()
    }

    pub(super) fn index_shape(&mut self, shape: &Shape, delta: isize) {
        let effect = has_visible_effect(shape);
        self.adjust_counts(
            &shape.kind,
            effect,
            super::has_backdrop_or_spatial_filter(shape),
            delta,
        );
        self.adjust_buckets(shape.id, &shape.kind, effect, delta);
        self.adjust_image_fill_bucket(shape.id, has_visible_image_fill(shape), delta);
        for variant in shape.drawn_variants() {
            adjust_user(&mut self.instances_by_variant, variant, shape.id, delta);
        }
        for image in shape.visible_image_refs() {
            adjust_user(
                &mut self.authored_image_users,
                image.asset_id,
                shape.id,
                delta,
            );
        }
    }
}

fn adjust_user(users: &mut HashMap<u32, HashSet<u32>>, resource: u32, id: u32, delta: isize) {
    if delta > 0 {
        users.entry(resource).or_default().insert(id);
    } else if let Some(ids) = users.get_mut(&resource) {
        ids.remove(&id);
        if ids.is_empty() {
            users.remove(&resource);
        }
    }
}
