// Flat shape pool with a parent-link + `by_parent` index. Mirrors Penpot's
// `shapes_pool.rs` storage strategy (dense Vec + id→index map), but the
// hierarchy is parent-link based and the child lists are rebuilt from deltas
// (engine model: NO denormalized child list lives on the shape itself).

use std::collections::{HashMap, HashSet};

use super::shape::Shape;

/// Sentinel parent id meaning "root" (matches the TS interner, which reserves 0
/// for root/null parent).
pub const ROOT_PARENT: u32 = 0;

pub struct ShapesPool {
    shapes: Vec<Shape>,
    id_to_idx: HashMap<u32, usize>,
    // parent id (0 = root) → ordered child ids. A parent's entry can exist
    // before the parent shape itself is inserted (forward references).
    by_parent: HashMap<u32, Vec<u32>>,
}

impl ShapesPool {
    pub fn new() -> Self {
        Self {
            shapes: Vec::new(),
            id_to_idx: HashMap::new(),
            by_parent: HashMap::new(),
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
    /// need determinism sort the result, e.g. the canonical `dump_json`).
    pub fn ids(&self) -> impl Iterator<Item = u32> + '_ {
        self.id_to_idx.keys().copied()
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

    /// The shape's WORLD-space top-left: its local `(x, y)` plus every
    /// ancestor's `(x, y)` (engine model — translation accumulates through the
    /// hierarchy; ancestor ROTATION does NOT rotate child offsets and scale is
    /// fixed at 1, see the parity matrix §1). An unknown ancestor (a forward
    /// reference whose parent record hasn't arrived) is treated as root. `None`
    /// when `id` itself isn't in the pool.
    pub fn world_xy(&self, id: u32) -> Option<(f32, f32)> {
        let mut shape = self.get(id)?;
        let (mut x, mut y) = (shape.x, shape.y);
        // Hop cap guards a malformed parent CYCLE (only constructible from a
        // corrupt delta) from wedging the render thread.
        let mut hops = 0usize;
        while shape.parent != ROOT_PARENT && hops < 10_000 {
            let Some(parent) = self.get(shape.parent) else {
                break;
            };
            x += parent.x;
            y += parent.y;
            shape = parent;
            hops += 1;
        }
        Some((x, y))
    }

    /// Insert or update a shape. If the id already exists and its parent
    /// changed, the `by_parent` index is repaired (unlink from old parent,
    /// append under the new one). A not-yet-present parent is fine — its child
    /// list is created eagerly, so a child can arrive before its parent.
    pub fn upsert(&mut self, shape: Shape) {
        let id = shape.id;
        let new_parent = shape.parent;

        if let Some(&idx) = self.id_to_idx.get(&id) {
            let old_parent = self.shapes[idx].parent;
            if old_parent != new_parent {
                self.unlink_from_parent(old_parent, id);
                self.by_parent.entry(new_parent).or_default().push(id);
            }
            self.shapes[idx] = shape;
        } else {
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
    pub fn remove(&mut self, id: u32) -> Vec<u32> {
        if !self.id_to_idx.contains_key(&id) {
            return Vec::new();
        }

        // Collect the full subtree (the node + every descendant) first, so we
        // can drop them in one pass without invalidating indices mid-walk.
        let mut to_remove: Vec<u32> = Vec::new();
        let mut stack = vec![id];
        while let Some(current) = stack.pop() {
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
    /// a REORDER never changes membership, only order). Returns `false` without
    /// mutating on a mismatched set so the caller can fail fast (BadReorder).
    pub fn reorder_children(&mut self, parent: u32, ids: &[u32]) -> bool {
        let current = self.children_of(parent);
        if current.len() != ids.len() {
            return false;
        }
        let mut remaining: HashSet<u32> = current.iter().copied().collect();
        // A duplicate in `ids` fails the second `remove`, so set equality here
        // also guarantees `ids` is duplicate-free (lengths match).
        if !ids.iter().all(|id| remaining.remove(id)) {
            return false;
        }
        if !ids.is_empty() {
            self.by_parent.insert(parent, ids.to_vec());
        }
        true
    }

    pub fn clear(&mut self) {
        self.shapes.clear();
        self.id_to_idx.clear();
        self.by_parent.clear();
    }

    /// Remove a single id from the dense Vec, keeping `id_to_idx` consistent via
    /// swap-remove (the moved tail element gets its index rewritten).
    fn remove_one_from_storage(&mut self, id: u32) {
        let Some(idx) = self.id_to_idx.remove(&id) else {
            return;
        };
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

    #[test]
    fn reorder_children_replaces_order_for_equal_sets() {
        let mut pool = pool_with_children();
        assert_eq!(pool.children_of(1), &[2, 3, 4]);
        assert!(pool.reorder_children(1, &[4, 2, 3]));
        assert_eq!(pool.children_of(1), &[4, 2, 3]);
    }

    #[test]
    fn reorder_children_rejects_mismatched_sets_without_mutating() {
        let mut pool = pool_with_children();
        // Missing member.
        assert!(!pool.reorder_children(1, &[2, 3]));
        // Foreign member.
        assert!(!pool.reorder_children(1, &[2, 3, 99]));
        // Duplicate (same length, but not the same set).
        assert!(!pool.reorder_children(1, &[2, 3, 3]));
        assert_eq!(pool.children_of(1), &[2, 3, 4]);
    }

    #[test]
    fn reorder_children_accepts_empty_for_childless_parent() {
        let mut pool = pool_with_children();
        assert!(pool.reorder_children(2, &[]));
        // Root works too.
        assert!(pool.reorder_children(ROOT_PARENT, &[1]));
    }
}
