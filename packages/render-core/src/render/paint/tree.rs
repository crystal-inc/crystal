//! Ordered induced hierarchy of the nodes a tile needs. Ancestors retain their
//! normal transform/clip/layer scopes; unrelated siblings are never scanned.
use crate::scene::shapes_pool::ShapesPool;
use crate::scratch::{scratch_pool, Recycled, Reusable};
use std::collections::{HashMap, HashSet};

scratch_pool!(VIEWPORT_TREES: PaintTree);
#[cfg(not(feature = "blood"))]
scratch_pool!(CHILD_ORDER: Vec<(u32, usize, u32)>);
#[cfg(feature = "blood")]
scratch_pool!(CHILD_ORDER: Vec<BloodTreeEntry>);
#[cfg(feature = "blood")]
scratch_pool!(CHILD_RANGES: Vec<BloodTreeRange>);

/// Built once per painted tile; its buffers are recycled (`crate::scratch`).
#[derive(Default)]
pub(crate) struct PaintTree {
    children: HashMap<u32, std::ops::Range<usize>>,
    ids: Vec<u32>,
}

impl Reusable for PaintTree {
    fn reset(&mut self) {
        self.children.clear();
        self.ids.clear();
    }
    fn retained(&self) -> usize {
        self.children.capacity().max(self.ids.capacity())
    }
}

impl PaintTree {
    pub(crate) fn for_viewport(relevant: &HashSet<u32>, pool: &ShapesPool) -> Recycled<Self> {
        let mut tree = VIEWPORT_TREES.acquire();
        tree.rebuild(relevant, pool);
        tree
    }

    #[cfg(test)]
    pub(crate) fn new(relevant: &HashSet<u32>, pool: &ShapesPool) -> Self {
        let mut tree = Self::default();
        tree.rebuild(relevant, pool);
        tree
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn rebuild(&mut self, relevant: &HashSet<u32>, pool: &ShapesPool) {
        self.reset();
        let mut ordered = CHILD_ORDER.acquire();
        ordered.extend(relevant.iter().filter_map(|&id| {
            let (parent, position) = pool.child_order(id)?;
            Some((parent, position, id))
        }));
        // Match the pool's authored sibling order, never hash/ID iteration order.
        ordered.sort_unstable();
        self.ids.reserve(ordered.len());
        for siblings in ordered.chunk_by(|a, b| a.0 == b.0) {
            let start = self.ids.len();
            self.ids.extend(siblings.iter().map(|entry| entry.2));
            self.children.insert(siblings[0].0, start..self.ids.len());
        }
    }

    #[cfg(feature = "blood")]
    pub(crate) fn rebuild(&mut self, relevant: &HashSet<u32>, pool: &ShapesPool) {
        self.reset();
        let mut ordered = CHILD_ORDER.acquire();
        ordered.extend(relevant.iter().filter_map(|&id| {
            let (parent, position) = pool.child_order(id)?;
            Some(BloodTreeEntry {
                parent,
                position: position as u64,
                id,
            })
        }));
        self.ids.resize(ordered.len(), 0);
        let mut ranges = CHILD_RANGES.acquire();
        ranges.resize(ordered.len(), BloodTreeRange::default());
        // SAFETY: all three buffers are initialized, disjoint and span their stated lengths.
        let count = crate::blood::checked(|| unsafe {
            crystal_paint_tree_order(
                ordered.as_mut_ptr(),
                ordered.len(),
                self.ids.as_mut_ptr(),
                self.ids.len(),
                ranges.as_mut_ptr(),
                ranges.len(),
            )
        });
        for range in &ranges[..count as usize] {
            self.children
                .insert(range.parent, range.start as usize..range.end as usize);
        }
    }

    pub(crate) fn children_of(&self, parent: u32) -> &[u32] {
        self.children
            .get(&parent)
            .map(|range| &self.ids[range.clone()])
            .unwrap_or(&[])
    }

    pub(super) fn ids(&self) -> impl Iterator<Item = u32> + '_ {
        self.ids.iter().copied()
    }

    #[cfg(feature = "blood")]
    pub(super) fn child_slots(&self, parent: u32) -> std::ops::Range<usize> {
        self.children.get(&parent).cloned().unwrap_or_default()
    }
}

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodTreeEntry {
    parent: u32,
    position: u64,
    id: u32,
}

#[cfg(feature = "blood")]
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct BloodTreeRange {
    parent: u32,
    start: u64,
    end: u64,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_tree_order(
        entries: *mut BloodTreeEntry,
        entries_len: usize,
        ids: *mut u32,
        ids_len: usize,
        ranges: *mut BloodTreeRange,
        ranges_len: usize,
    ) -> u64;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::shape::Shape;

    fn shape(id: u32, parent: u32) -> Shape {
        Shape {
            id,
            parent,
            ..Shape::default()
        }
    }

    #[test]
    fn sparse_tree_tracks_authored_order_across_hierarchy_edits() {
        let mut pool = ShapesPool::new();
        for (id, parent) in [(9, 0), (2, 9), (8, 9), (1, 0), (7, 9)] {
            pool.upsert(shape(id, parent));
        }
        let relevant = [9, 8, 7, 1].into_iter().collect();
        let check = |pool: &ShapesPool| {
            let tree = PaintTree::new(&relevant, pool);
            for parent in [0, 9, 1] {
                let expected: Vec<_> = pool
                    .children_of(parent)
                    .iter()
                    .copied()
                    .filter(|id| relevant.contains(id))
                    .collect();
                assert_eq!(tree.children_of(parent), expected);
            }
        };
        check(&pool);
        pool.reorder_children(0, &[1, 9]).unwrap();
        pool.reorder_children(9, &[7, 2, 8]).unwrap();
        check(&pool);
        pool.upsert(shape(8, 1));
        check(&pool);
        pool.remove(2);
        pool.upsert(shape(2, 9));
        check(&pool);
        pool.remove(9);
        check(&pool);
        pool.clear();
        pool.upsert(shape(7, 9)); // forward reference
        pool.upsert(shape(9, 0));
        check(&pool);
    }

    #[test]
    fn full_width_parent_ids_keep_their_sibling_order() {
        let mut pool = ShapesPool::new();
        pool.upsert(shape(u32::MAX, 0));
        pool.upsert(shape(9, u32::MAX));
        pool.upsert(shape(1, u32::MAX));
        let tree = PaintTree::new(&[u32::MAX, 9, 1].into_iter().collect(), &pool);
        assert_eq!(tree.children_of(0), &[u32::MAX]);
        assert_eq!(tree.children_of(u32::MAX), &[9, 1]);
    }

    #[test]
    fn unrelated_roots_and_siblings_are_absent_from_traversal() {
        let mut pool = ShapesPool::new();
        for id in 1..10_001 {
            pool.upsert(shape(id, 0));
        }
        for id in 10_001..20_001 {
            pool.upsert(shape(id, 1));
        }
        let tree = PaintTree::new(&[1, 17_777].into_iter().collect(), &pool);
        assert_eq!(tree.children_of(0), &[1]);
        assert_eq!(tree.children_of(1), &[17_777]);
        assert!(tree.children_of(17_777).is_empty());
        assert!(PaintTree::new(&HashSet::new(), &pool)
            .children_of(0)
            .is_empty());
    }
}
