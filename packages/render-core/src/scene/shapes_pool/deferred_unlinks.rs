use super::{Shape, ShapesPool};
use std::collections::{HashMap, HashSet};

#[derive(Default)]
pub(super) struct DeferredParentUnlinks {
    by_parent: HashMap<u32, HashSet<u32>>,
    old_parent_by_id: HashMap<u32, u32>,
}

impl DeferredParentUnlinks {
    pub(super) fn ids_of(&self, parent: u32) -> Option<&HashSet<u32>> {
        self.by_parent.get(&parent)
    }

    pub(super) fn prepare_upsert(&mut self, pool: &mut ShapesPool, id: u32, destination: u32) {
        if self.by_parent.is_empty() {
            return;
        }
        self.flush_repeated(pool, id);
        // An outgoing tail has already acquired its destination order key.
        // Append must derive its next key from the actual live destination tail.
        self.flush_parent(pool, destination);
    }

    fn flush_repeated(&mut self, pool: &mut ShapesPool, id: u32) {
        if let Some(parent) = self.old_parent_by_id.get(&id).copied() {
            self.flush_parent(pool, parent);
        }
    }

    pub(super) fn defer(&mut self, parent: u32, id: u32) {
        self.by_parent.entry(parent).or_default().insert(id);
        self.old_parent_by_id.insert(id, parent);
    }

    fn flush_parent(&mut self, pool: &mut ShapesPool, parent: u32) {
        let Some(removed) = self.by_parent.remove(&parent) else {
            return;
        };
        if let Some(children) = pool.by_parent.get_mut(&parent) {
            children.retain(|id| !removed.contains(id));
        }
        for id in removed {
            self.old_parent_by_id.remove(&id);
        }
    }

    fn flush(&mut self, pool: &mut ShapesPool) {
        // Flushing membership has no scene revision: records already own it.
        let pending = std::mem::take(&mut self.by_parent);
        for (parent, removed) in pending {
            if let Some(children) = pool.by_parent.get_mut(&parent) {
                children.retain(|id| !removed.contains(id));
            }
        }
        self.old_parent_by_id.clear();
    }
}

/// Owns deferred physical unlinks for one delta; shape parents stay current.
/// Boundaries flush before reading or appending affected child lists, and Drop
/// settles every accepted record on success, decoder error, or unwinding.
pub(crate) struct ParentLinkApplyWindow<'a> {
    pool: &'a mut ShapesPool,
    pending: DeferredParentUnlinks,
}

impl<'a> ParentLinkApplyWindow<'a> {
    pub(crate) fn new(pool: &'a mut ShapesPool) -> Self {
        Self {
            pool,
            pending: DeferredParentUnlinks::default(),
        }
    }
    pub(crate) fn get(&self, id: u32) -> Option<&Shape> {
        self.pool.get(id)
    }
    pub(crate) fn is_variant_key(&self, id: u32) -> bool {
        self.pool.is_variant_key(id)
    }
    pub(crate) fn owning_variants_of(&self, id: u32) -> Vec<u32> {
        self.pool.owning_variants_of(id)
    }
    pub(crate) fn would_create_parent_cycle(&self, id: u32, parent: u32) -> bool {
        self.pool.would_create_parent_cycle(id, parent)
    }
    pub(crate) fn acknowledge_text_upsert(&mut self, id: u32, is_text: bool) {
        self.pool.acknowledge_text_upsert(id, is_text);
    }
    pub(crate) fn upsert(&mut self, shape: Shape) {
        self.pool
            .upsert_with_parent_unlinks(shape, Some(&mut self.pending));
    }
    pub(crate) fn update_position(&mut self, id: u32, x: f32, y: f32) -> Option<bool> {
        // Both the precise path and the non-reflexive eager fallback retain parent.
        self.pool.update_position(id, x, y)
    }
    pub(crate) fn remove(&mut self, id: u32) -> Vec<u32> {
        self.pending.flush(self.pool);
        self.pool.remove(id)
    }
    pub(crate) fn reorder_children(&mut self, parent: u32, ids: &[u32]) -> Option<Vec<u32>> {
        self.pending.flush(self.pool);
        self.pool.reorder_children(parent, ids)
    }
}

impl Drop for ParentLinkApplyWindow<'_> {
    fn drop(&mut self) {
        self.pending.flush(self.pool);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::shapes_pool::ROOT_PARENT;
    fn shape(id: u32, parent: u32) -> Shape {
        Shape {
            id,
            parent,
            ..Shape::default()
        }
    }
    fn fixture() -> ShapesPool {
        let mut pool = ShapesPool::new();
        for (id, parent) in [(1, 0), (2, 0), (3, 1), (4, 1), (5, 1)] {
            pool.upsert(shape(id, parent));
        }
        pool
    }
    #[test]
    fn a_mid_window_pin_reads_its_exact_prefix_children_and_shapes() {
        let mut pool = fixture();
        let registry = pool.pin_registry();
        let initial = registry.pin();
        let revision = registry.revision();
        let middle;
        {
            let mut window = ParentLinkApplyWindow::new(&mut pool);
            window.upsert(shape(3, 2));
            middle = registry.pin();
            window.upsert(shape(4, 2));
        }
        assert_eq!(registry.revision(), revision + 2);
        assert_eq!(pool.children_of(1), &[5]);
        assert_eq!(pool.children_of(2), &[3, 4]);
        let before = pool.pinned(&initial);
        assert_eq!(before.children_of(1), &[3, 4, 5]);
        assert!(before.children_of(2).is_empty());
        let prefix = pool.pinned(&middle);
        assert_eq!(prefix.children_of(1), &[4, 5]);
        assert_eq!(prefix.children_of(2), &[3]);
        assert_eq!(prefix.get(3).unwrap().parent, 2);
        assert_eq!(prefix.get(4).unwrap().parent, 1);
        assert_eq!(before.get(3).unwrap().parent, 1);
    }
    #[test]
    fn destination_flush_keeps_sparse_tail_keys_and_order() {
        let mut pool = fixture();
        {
            let mut window = ParentLinkApplyWindow::new(&mut pool);
            window.upsert(shape(5, 2));
            window.upsert(shape(6, 1));
        }
        assert_eq!(pool.children_of(1), &[3, 4, 6]);
        assert_eq!(pool.child_order(4), Some((1, 1)));
        assert_eq!(pool.child_order(6), Some((1, 2)));
        assert_eq!(pool.children_of(2), &[5]);
    }
    #[test]
    fn repeated_id_returns_at_the_end_without_duplicate_membership() {
        let mut pool = fixture();
        {
            let mut window = ParentLinkApplyWindow::new(&mut pool);
            window.upsert(shape(3, 2));
            window.upsert(shape(3, 1));
        }
        assert_eq!(pool.children_of(1), &[4, 5, 3]);
        assert!(pool.children_of(2).is_empty());
        assert_eq!(pool.roots(), &[1, 2]);
        assert_eq!(pool.get(1).unwrap().parent, ROOT_PARENT);
    }

    #[test]
    fn mid_window_pins_keep_exact_prefixes_across_nonstructural_updates_and_return() {
        let mut pool = fixture();
        let registry = pool.pin_registry();
        let before = registry.pin();
        let after_reparent;
        let after_same_parent;
        {
            let mut window = ParentLinkApplyWindow::new(&mut pool);
            window.upsert(shape(3, 2));
            after_reparent = registry.pin();
            let mut changed = shape(3, 2);
            changed.x = 10.0;
            window.upsert(changed);
            window.upsert(shape(4, 2));
            after_same_parent = registry.pin();
            assert_eq!(window.update_position(3, 20.0, 30.0), Some(true));
            window.upsert(shape(5, 2));
            window.upsert(shape(3, 1));
        }
        let original = pool.pinned(&before);
        assert_eq!(original.children_of(1), &[3, 4, 5]);
        assert!(original.children_of(2).is_empty());
        assert_eq!(original.get(3).unwrap().parent, 1);
        let first = pool.pinned(&after_reparent);
        assert_eq!(first.children_of(1), &[4, 5]);
        assert_eq!(first.children_of(2), &[3]);
        assert_eq!(first.get(3).unwrap().x, 0.0);
        assert_eq!(first.get(3).unwrap().parent, 2);
        let second = pool.pinned(&after_same_parent);
        assert_eq!(second.children_of(1), &[5]);
        assert_eq!(second.children_of(2), &[3, 4]);
        assert_eq!(second.get(3).unwrap().x, 10.0);
        assert_eq!(second.get(3).unwrap().parent, 2);
        assert_eq!(pool.children_of(1), &[3]);
        assert_eq!(pool.children_of(2), &[4, 5]);
        assert_eq!(pool.get(3).unwrap().parent, 1);
    }

    #[test]
    fn non_reflexive_position_fallback_keeps_mid_window_pin_and_pending_hierarchy() {
        use crate::scene::{apply_delta_v2, Kind};
        use std::{fs, path::Path};
        let bytes =
            fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/v2-text.bin"))
                .unwrap();
        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &bytes).unwrap();
        let id = pool.text_ids().next().unwrap();
        let (from, to, sibling) = (990001, 990002, 990003);
        for parent in [from, to] {
            pool.upsert(Shape {
                id: parent,
                kind: Kind::Frame,
                ..Shape::default()
            });
        }
        let mut text = pool.get(id).unwrap().clone();
        text.parent = from;
        text.text.as_mut().unwrap().paragraphs[0].spans[0].font_size = f32::from_bits(0x7fc01234);
        let original_x = text.x;
        pool.upsert(text.clone());
        pool.upsert(shape(sibling, from));
        let registry = pool.pin_registry();
        let middle;
        {
            let mut window = ParentLinkApplyWindow::new(&mut pool);
            text.parent = to;
            window.upsert(text);
            middle = registry.pin();
            assert_eq!(window.update_position(id, 20.0, 30.0), Some(true));
            window.upsert(shape(sibling, to));
        }
        let prefix = pool.pinned(&middle);
        assert_eq!(prefix.children_of(from), &[sibling]);
        assert_eq!(prefix.children_of(to), &[id]);
        assert_eq!(prefix.get(id).unwrap().parent, to);
        assert_eq!(prefix.get(id).unwrap().x, original_x);
        assert_eq!(
            prefix.get(id).unwrap().text.as_ref().unwrap().paragraphs[0].spans[0]
                .font_size
                .to_bits(),
            0x7fc01234
        );
        assert!(pool.children_of(from).is_empty());
        assert_eq!(pool.children_of(to), &[id, sibling]);
        assert_eq!(pool.get(id).unwrap().x, 20.0);
        assert_eq!(pool.get(id).unwrap().y, 30.0);
        assert_eq!(
            pool.get(id).unwrap().text.as_ref().unwrap().paragraphs[0].spans[0]
                .font_size
                .to_bits(),
            0x7fc01234
        );
    }
}
