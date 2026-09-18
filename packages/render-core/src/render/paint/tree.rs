//! Ordered induced hierarchy of the nodes a tile needs. Ancestors retain their
//! normal transform/clip/layer scopes; unrelated siblings are never scanned.
use crate::scene::shapes_pool::ShapesPool;
use std::collections::{HashMap, HashSet};

pub(super) struct PaintTree {
    children: HashMap<u32, std::ops::Range<usize>>,
    ids: Vec<u32>,
}

impl PaintTree {
    pub(super) fn new(relevant: &HashSet<u32>, pool: &ShapesPool) -> Self {
        let mut ordered: Vec<_> = relevant
            .iter()
            .filter_map(|&id| {
                let (parent, position) = pool.child_order(id)?;
                Some((parent, position, id))
            })
            .collect();
        // Match the pool's authored sibling order, never hash/ID iteration order.
        ordered.sort_unstable();
        let mut children = HashMap::new();
        let mut ids = Vec::with_capacity(ordered.len());
        for siblings in ordered.chunk_by(|a, b| a.0 == b.0) {
            let start = ids.len();
            ids.extend(siblings.iter().map(|entry| entry.2));
            children.insert(siblings[0].0, start..ids.len());
        }
        Self { children, ids }
    }

    pub(super) fn children_of(&self, parent: u32) -> &[u32] {
        self.children
            .get(&parent)
            .map(|range| &self.ids[range.clone()])
            .unwrap_or(&[])
    }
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
    #[test]
    #[ignore = "manual traversal-preparation cost characterization"]
    fn sparse_and_dense_tree_preparation_cost() {
        use std::{hint::black_box, time::Instant};
        let mut pool = ShapesPool::new();
        for id in 1..=10_000 {
            pool.upsert(shape(id, 0));
        }
        for count in [16, 5_000, 10_000] {
            let relevant: HashSet<u32> = (1..=count).collect();
            for prepared in [false, true] {
                let mut times = Vec::new();
                for _ in 0..21 {
                    let start = Instant::now();
                    if prepared {
                        let tree = PaintTree::new(black_box(&relevant), black_box(&pool));
                        assert_eq!(black_box(tree.children_of(0)).len(), count as usize);
                    } else {
                        let roots: Vec<_> = pool
                            .roots()
                            .iter()
                            .copied()
                            .filter(|id| black_box(&relevant).contains(id))
                            .collect();
                        assert_eq!(black_box(roots).len(), count as usize);
                    }
                    times.push(start.elapsed().as_secs_f64() * 1000.);
                }
                times.sort_by(f64::total_cmp);
                println!(
                    "candidates={count} prepared={prepared} median_ms={:.4}",
                    times[10]
                );
            }
        }
    }
}
