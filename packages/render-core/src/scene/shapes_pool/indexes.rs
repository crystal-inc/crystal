// Per-kind / per-feature live counts, id buckets, and the reverse
// variant→instances index — the O(changed) idle-frame accounting. The three
// maintainers (`adjust_counts` / `adjust_buckets` / `adjust_variant_index`) run
// in lockstep at every mutation site (`upsert` / `remove_one_from_storage` in
// the pool core), so their `bucket.count() == count` invariant can't drift.
// A sibling `impl ShapesPool` block — same type, split by concern.

use super::{Kind, ShapesPool, ROOT_PARENT};

impl ShapesPool {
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

    /// Live slice markers have a screen-sized stroke outside their indexed box.
    pub(crate) fn has_slice_guides(&self) -> bool {
        self.slice_count > 0
    }

    /// Live count of shapes carrying ≥1 visible effect — gates `bake_effect_leaves`.
    pub fn effect_node_count(&self) -> usize {
        self.effect_node_count
    }

    /// True when independent raster regions could change a paint’s inputs.
    pub(crate) fn has_backdrop_or_spatial_filter(&self) -> bool {
        self.backdrop_or_spatial_filter_count > 0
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

    /// Live shape ids carrying at least one visible image fill.
    pub fn image_fill_ids(&self) -> impl Iterator<Item = u32> + '_ {
        self.image_fill_ids.iter().copied()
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

    /// The live instance ids that may draw variant root `v` — through their
    /// `instance_variant` or a swap / override-record target (owned — empty if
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
            let Some(shape) = self.get(current) else {
                break;
            };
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
            let Some(shape) = self.get(current) else {
                return false;
            };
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
    /// (kind and paint requirements) so the caller need not hand over a whole `&Shape`
    /// reference that would clash with a concurrent `&mut self.shapes[idx]` borrow.
    pub(super) fn adjust_counts(&mut self, kind: &Kind, has_effect: bool, has_filter: bool, delta: isize) {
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
    /// per-feature id BUCKETS — the EXACT twin of `adjust_counts`, called at the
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

    /// Maintain the reverse `variant root → instances` index for one instance.
    /// Called at the SAME maintenance sites as `adjust_buckets`, but keyed on the
    /// variants the node may DRAW (`Shape::drawn_variants`: its `instance_variant`
    /// link plus every swap / override-record target), not its kind — so a
    /// node naming no variant contributes nothing. A swap target is drawn by
    /// whoever selects it, so an edit inside it must reach them exactly as an
    /// edit inside an `instance_variant` does. `delta > 0`
    /// links `instance_id` under `variant`; `delta < 0` unlinks it, pruning the key
    /// when its last instance leaves (so `is_variant_key` never reports a phantom).
    /// An in-place upsert whose `instance_variant` changed unlinks the OLD link
    /// (old-state `-1`) before linking the NEW one (`+1`), exactly like a kind flip.
    pub(super) fn adjust_variant_index(
        &mut self,
        instance_id: u32,
        variants: &[u32],
        delta: isize,
    ) {
        for &v in variants {
            self.adjust_variant_link(instance_id, v, delta);
        }
    }

    fn adjust_variant_link(&mut self, instance_id: u32, v: u32, delta: isize) {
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
}
