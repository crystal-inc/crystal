//! Every node a gesture translation moves: its roots and their subtrees.
//!
//! Membership in a spatial query only proves that one shape was indexed;
//! descendants can overflow a selected container and enter the view
//! independently, so painting and resource preparation include the whole set.
//! The closure depends only on WHICH roots are translated and on the hierarchy,
//! never on the translation values, so one walk serves every frame, tile and
//! bleed pass until either changes.

use std::collections::HashSet;
use std::sync::Arc;

use crate::scene::modifiers::Modifiers;
use crate::scene::shapes_pool::ShapesPool;

/// Owner: `RenderState`. Valid while the pool's child membership and the
/// modifiers' membership revision hold (both monotonic on the live state).
/// Capacity: one set, replaced on change.
#[derive(Default)]
pub(super) struct TranslatedSubtrees {
    key: Option<(u64, u64)>,
    ids: Arc<HashSet<u32>>,
    #[cfg(test)]
    walks: u64,
}

impl TranslatedSubtrees {
    /// The moved ids for the live `pool` and `modifiers`. Callers must pass
    /// the render state's own pool and modifiers: the key is their revisions.
    pub(super) fn get(&mut self, pool: &ShapesPool, modifiers: &Modifiers) -> Arc<HashSet<u32>> {
        let key = (
            pool.child_membership_revision(),
            modifiers.membership_revision(),
        );
        if self.key != Some(key) {
            self.ids = Arc::new(walk(pool, modifiers));
            self.key = Some(key);
            #[cfg(test)]
            {
                self.walks += 1;
            }
        }
        Arc::clone(&self.ids)
    }

    #[cfg(test)]
    pub(super) fn walks(&self) -> u64 {
        self.walks
    }
}

fn walk(pool: &ShapesPool, modifiers: &Modifiers) -> HashSet<u32> {
    let mut visited = HashSet::new();
    let mut stack: Vec<_> = modifiers.active_translation_roots().collect();
    while let Some(id) = stack.pop() {
        if visited.insert(id) {
            stack.extend_from_slice(pool.children_of(id));
        }
    }
    visited
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::shape::Shape;
    use crate::scene::shapes_pool::ROOT_PARENT;

    fn shape(id: u32, parent: u32) -> Shape {
        Shape {
            id,
            parent,
            ..Default::default()
        }
    }

    #[test]
    fn walks_once_per_membership_and_hierarchy_revision() {
        let mut pool = ShapesPool::new();
        pool.upsert(shape(1, ROOT_PARENT));
        pool.upsert(shape(2, 1));
        pool.upsert(shape(3, ROOT_PARENT));
        let mut modifiers = Modifiers::new();
        modifiers.set_translation_group(&[1], 0.0, 0.0);
        let mut cache = TranslatedSubtrees::default();

        assert_eq!(*cache.get(&pool, &modifiers), HashSet::from([1, 2]));
        // Pointer frames move the group without changing who is in it.
        for step in 1..=20 {
            modifiers.update_translation_group(step as f32, 0.0);
            cache.get(&pool, &modifiers);
        }
        assert_eq!(cache.walks(), 1);

        pool.upsert(shape(4, 2));
        assert_eq!(*cache.get(&pool, &modifiers), HashSet::from([1, 2, 4]));
        modifiers.set_translation_group(&[3], 5.0, 0.0);
        assert_eq!(*cache.get(&pool, &modifiers), HashSet::from([3]));
        modifiers.clean();
        assert!(cache.get(&pool, &modifiers).is_empty());
        assert_eq!(cache.walks(), 4);
    }

    #[test]
    fn agent_edits_reuse_the_dragged_subtree_until_its_members_change() {
        let mut pool = ShapesPool::new();
        pool.upsert(shape(1, ROOT_PARENT));
        pool.upsert(shape(2, ROOT_PARENT));
        for id in 3..=10_002 {
            pool.upsert(shape(id, 1));
        }
        let mut modifiers = Modifiers::new();
        modifiers.set_translation_group(&[1], 0., 0.);
        let mut cache = TranslatedSubtrees::default();
        assert_eq!(cache.get(&pool, &modifiers).len(), 10_001);
        for i in 0..20 {
            let mut edit = shape(3 + i, 1);
            edit.opacity = 0.5;
            pool.upsert(edit);
            modifiers.update_translation_group(i as f32, 0.);
            assert_eq!(cache.get(&pool, &modifiers).len(), 10_001);
        }
        assert!(pool.reorder_children(ROOT_PARENT, &[2, 1]).is_some());
        assert_eq!(cache.get(&pool, &modifiers).len(), 10_001);
        assert_eq!(cache.walks(), 1);
        pool.upsert(shape(3, 2));
        assert!(!cache.get(&pool, &modifiers).contains(&3));
        pool.remove(4);
        assert!(!cache.get(&pool, &modifiers).contains(&4));
        pool.clear();
        pool.upsert(shape(1, ROOT_PARENT));
        assert_eq!(*cache.get(&pool, &modifiers), HashSet::from([1]));
    }
}
