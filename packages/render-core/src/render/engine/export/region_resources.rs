use std::collections::HashSet;

use crate::render::paint::{EffectiveOccurrence, InstanceOverridePath, MAX_PAINT_DEPTH};
use crate::scene::shape::Kind;
use crate::scene::shapes_pool::{SceneWalkBudget, SceneWalkError, SceneWalkState, ShapeSource};

pub(in crate::render::engine) enum ExportResourceWalk {
    Node(SceneWalkState),
    DocumentRegion(DocumentRegionResourceWalk),
}

struct Frame {
    id: u32,
    path: InstanceOverridePath,
    entered: bool,
    next_child: usize,
    variant: Option<u32>,
    variant_scheduled: bool,
}

pub(in crate::render::engine) struct DocumentRegionResourceWalk {
    next_root: usize,
    stack: Vec<Frame>,
    active: HashSet<u32>,
    budget: SceneWalkBudget,
}

pub(super) struct DocumentRegionResourceNode<'a> {
    pub source_id: u32,
    pub occurrence: EffectiveOccurrence<'a>,
}

impl DocumentRegionResourceWalk {
    pub(super) fn new() -> Self {
        Self {
            next_root: 0,
            stack: Vec::new(),
            active: HashSet::new(),
            budget: SceneWalkBudget::production(),
        }
    }

    pub(super) fn next<'a>(
        &mut self,
        source: &'a dyn ShapeSource,
        roots: &[u32],
    ) -> Result<Option<DocumentRegionResourceNode<'a>>, SceneWalkError> {
        loop {
            if self.stack.is_empty() {
                let Some(&root) = roots.get(self.next_root) else {
                    return Ok(None);
                };
                self.next_root += 1;
                self.push(root, InstanceOverridePath::default())?;
            }

            let frame_index = self.stack.len() - 1;
            let id = self.stack[frame_index].id;
            if !self.stack[frame_index].entered {
                let Some(shape) = source.get(id) else {
                    self.stack.pop();
                    continue;
                };
                let occurrence = self.stack[frame_index].path.resolve(source, id, shape);
                if !occurrence.visible {
                    self.stack.pop();
                    continue;
                }
                let variant = occurrence
                    .variant
                    .filter(|variant_id| source.get(*variant_id).is_some());
                self.budget.enter(
                    source
                        .children_of(id)
                        .len()
                        .saturating_add(usize::from(variant.is_some())),
                )?;
                if !self.active.insert(id) {
                    return Err(SceneWalkError::Cycle);
                }
                self.stack[frame_index].entered = true;
                self.stack[frame_index].variant = variant;
                return Ok(Some(DocumentRegionResourceNode {
                    source_id: id,
                    occurrence,
                }));
            }

            let children = source.children_of(id);
            if self.stack[frame_index].next_child < children.len() {
                let child = children[self.stack[frame_index].next_child];
                self.stack[frame_index].next_child += 1;
                let path = self.stack[frame_index].path.clone();
                self.push(child, path)?;
                continue;
            }

            if !self.stack[frame_index].variant_scheduled {
                self.stack[frame_index].variant_scheduled = true;
                if matches!(
                    source.get(id).map(|shape| &shape.kind),
                    Some(Kind::Instance)
                ) {
                    if let Some(variant) = self.stack[frame_index].variant {
                        let path = self.stack[frame_index].path.nested(id, variant);
                        self.push(variant, path)?;
                        continue;
                    }
                }
            }

            self.stack.pop();
            self.active.remove(&id);
        }
    }

    fn push(&mut self, id: u32, path: InstanceOverridePath) -> Result<(), SceneWalkError> {
        if self.stack.len() >= MAX_PAINT_DEPTH || path.depth() > MAX_PAINT_DEPTH {
            return Err(SceneWalkError::DepthLimit);
        }
        self.stack.push(Frame {
            id,
            path,
            entered: false,
            next_child: 0,
            variant: None,
            variant_scheduled: false,
        });
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::delta::generated_layout_v2::INSTANCE_OVERRIDE_CORE_FLAG_VISIBLE;
    use crate::scene::shape::{InstanceNodeOverride, InstanceOverrides, PropValue, Shape};
    use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};

    fn shape(id: u32, parent: u32, kind: Kind) -> Shape {
        Shape {
            id,
            parent,
            kind,
            w: 20.0,
            h: 20.0,
            ..Shape::default()
        }
    }

    #[test]
    fn outer_scoped_visibility_prunes_a_nested_cycle_before_it_is_charged() {
        let mut pool = ShapesPool::new();
        pool.upsert(shape(10, ROOT_PARENT, Kind::Frame));
        let mut nested = shape(30, 10, Kind::Instance);
        nested.instance_variant = Some(40);
        pool.upsert(nested);
        pool.upsert(shape(40, ROOT_PARENT, Kind::Frame));
        let mut cycle = shape(41, 40, Kind::Instance);
        cycle.instance_variant = Some(40);
        pool.upsert(cycle);
        let mut outer = shape(20, ROOT_PARENT, Kind::Instance);
        outer.instance_variant = Some(10);
        outer.instance_overrides = Some(InstanceOverrides {
            hash: 1,
            records: vec![InstanceNodeOverride {
                source_id: 41,
                scope: vec![30],
                core_mask: INSTANCE_OVERRIDE_CORE_FLAG_VISIBLE,
                visible: false,
                ..InstanceNodeOverride::default()
            }],
        });
        pool.upsert(outer);

        let mut walk = DocumentRegionResourceWalk::new();
        let mut visited = Vec::new();
        while let Some(node) = walk.next(&pool, &[20]).expect("hidden cycle is pruned") {
            visited.push(node.source_id);
        }
        assert_eq!(visited, vec![20, 10, 30, 40]);
    }

    #[test]
    fn outer_instance_swap_follows_the_effective_variant_only() {
        const SWAP_DEF: u32 = 77;
        let mut pool = ShapesPool::new();
        pool.upsert(shape(10, ROOT_PARENT, Kind::Frame));
        let mut nested = shape(30, 10, Kind::Instance);
        nested.instance_variant = Some(40);
        nested.component_prop_refs = Some([None, None, Some(SWAP_DEF)]);
        pool.upsert(nested);
        pool.upsert(shape(40, ROOT_PARENT, Kind::Frame));
        pool.upsert(shape(50, ROOT_PARENT, Kind::Frame));
        pool.upsert(shape(51, 50, Kind::Image));
        let mut outer = shape(20, ROOT_PARENT, Kind::Instance);
        outer.instance_variant = Some(10);
        outer.component_props = Some(vec![(SWAP_DEF, PropValue::Ref(50))]);
        pool.upsert(outer);

        let mut walk = DocumentRegionResourceWalk::new();
        let mut visited = Vec::new();
        while let Some(node) = walk.next(&pool, &[20]).unwrap() {
            visited.push(node.source_id);
        }
        assert_eq!(visited, vec![20, 10, 30, 50, 51]);
    }
}
