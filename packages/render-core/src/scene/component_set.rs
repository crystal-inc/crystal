use std::collections::BTreeMap;

use super::shape::Shape;
use super::shapes_pool::{ShapeSource, ShapesPool};

/// A set exposes its wrapper as soon as it has two direct variants.
pub(crate) fn has_wrapper(pool: &dyn ShapeSource, shape: &Shape) -> bool {
    shape.component_set
        && pool
            .children_of(shape.id)
            .iter()
            .filter(|&&id| pool.get(id).is_some_and(|child| child.component_variant))
            .nth(1)
            .is_some()
}

/// The wrapper state before the first membership edit to each affected set.
#[derive(Default)]
pub(crate) struct VariantMembershipChanges(BTreeMap<u32, bool>);

impl VariantMembershipChanges {
    pub(crate) fn record(&mut self, pool: &ShapesPool, old: Option<&Shape>, new: Option<&Shape>) {
        fn variant_parent(shape: Option<&Shape>) -> Option<u32> {
            shape
                .filter(|shape| shape.component_variant)
                .map(|shape| shape.parent)
        }

        let old_parent = variant_parent(old);
        let new_parent = variant_parent(new);
        if old_parent == new_parent {
            return;
        }
        for id in old_parent.into_iter().chain(new_parent) {
            if let Some(set) = pool.get(id).filter(|shape| shape.component_set) {
                self.0.entry(id).or_insert_with(|| has_wrapper(pool, set));
            }
        }
    }

    pub(crate) fn changed_wrappers(self, pool: &ShapesPool) -> Vec<u32> {
        self.0
            .into_iter()
            .filter_map(|(id, before)| {
                let set = pool.get(id)?;
                (set.component_set && before != has_wrapper(pool, set)).then_some(id)
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::delta::generated_layout_v2::{
        CORE_FLAG_COMPONENT_SET, CORE_FLAG_COMPONENT_VARIANT, KIND_FRAME,
    };
    use crate::scene::apply_delta_v2::apply_delta_v2;
    use crate::testing::delta::{bulk_header, header, write_remove, write_upsert, CoreSpec};

    fn upsert(buf: &mut Vec<u8>, id: u32, parent: u32, role: u8) {
        let mut shape = CoreSpec::new(id, parent, KIND_FRAME);
        shape.flags |= role;
        write_upsert(buf, &shape, &[]);
    }

    #[test]
    fn delta_reports_only_net_changes_at_the_direct_variant_threshold() {
        let mut pool = ShapesPool::new();
        let mut bulk = bulk_header(5);
        upsert(&mut bulk, 1, 0, CORE_FLAG_COMPONENT_SET);
        upsert(&mut bulk, 2, 0, CORE_FLAG_COMPONENT_SET);
        upsert(&mut bulk, 3, 1, CORE_FLAG_COMPONENT_VARIANT);
        upsert(&mut bulk, 4, 1, CORE_FLAG_COMPONENT_VARIANT);
        upsert(&mut bulk, 5, 2, CORE_FLAG_COMPONENT_VARIANT);
        assert!(apply_delta_v2(&mut pool, &bulk)
            .unwrap()
            .rewrapped_component_sets
            .is_empty());

        let mut replace = header(2, 0);
        write_remove(&mut replace, 3);
        upsert(&mut replace, 6, 1, CORE_FLAG_COMPONENT_VARIANT);
        assert!(apply_delta_v2(&mut pool, &replace)
            .unwrap()
            .rewrapped_component_sets
            .is_empty());

        let mut reparent = header(1, 0);
        upsert(&mut reparent, 6, 2, CORE_FLAG_COMPONENT_VARIANT);
        assert_eq!(
            apply_delta_v2(&mut pool, &reparent)
                .unwrap()
                .rewrapped_component_sets,
            vec![1, 2],
        );

        let mut role_change = header(1, 0);
        upsert(&mut role_change, 5, 2, 0);
        assert_eq!(
            apply_delta_v2(&mut pool, &role_change)
                .unwrap()
                .rewrapped_component_sets,
            vec![2],
        );
    }
}
