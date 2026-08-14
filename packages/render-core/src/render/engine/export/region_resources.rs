use std::collections::HashSet;

use crate::render::paint::{
    EffectiveOccurrence, NestedOccurrenceScope, OccurrenceResolver, OccurrenceScope,
    MAX_PAINT_DEPTH,
};
use crate::scene::shape::Kind;
use crate::scene::shapes_pool::{SceneWalkBudget, SceneWalkError, SceneWalkState, ShapeSource};

pub(in crate::render::engine) enum ExportResourceWalk {
    Node(SceneWalkState),
    DocumentRegion(DocumentRegionResourceWalk),
}

#[cfg(test)]
impl ExportResourceWalk {
    #[allow(dead_code)]
    pub(super) fn visits(&self) -> usize {
        match self {
            Self::Node(walk) => walk.visits(),
            Self::DocumentRegion(walk) => walk.budget.visits(),
        }
    }
}

struct Frame {
    id: u32,
    scope: Option<OccurrenceScope>,
    entered: bool,
    next_child: usize,
    variant: Option<u32>,
    variant_scope: Option<OccurrenceScope>,
    variant_scheduled: bool,
}

pub(in crate::render::engine) struct DocumentRegionResourceWalk {
    next_root: usize,
    stack: Vec<Frame>,
    active: HashSet<u32>,
    budget: SceneWalkBudget,
    resolver: OccurrenceResolver,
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
            resolver: OccurrenceResolver::new(),
        }
    }

    #[cfg(test)]
    fn with_occurrence_memory_limit(bytes: usize) -> Self {
        Self {
            resolver: OccurrenceResolver::with_memory_limit(bytes),
            ..Self::new()
        }
    }

    #[cfg(test)]
    pub(super) fn resolution_work_units(&self) -> usize {
        self.resolver.work_units()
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
                self.push(root, None)?;
            }

            let frame_index = self.stack.len() - 1;
            let id = self.stack[frame_index].id;
            if !self.stack[frame_index].entered {
                let Some(shape) = source.get(id) else {
                    self.stack.pop();
                    continue;
                };
                let occurrence = self.resolver.resolve(
                    source,
                    id,
                    shape,
                    self.stack[frame_index].scope.as_ref(),
                )?;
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
                self.stack[frame_index].variant_scope = if matches!(shape.kind, Kind::Instance) {
                    match variant {
                        Some(variant) => self.resolver.nested_scope(
                            source,
                            NestedOccurrenceScope {
                                instance: occurrence.shape.as_ref(),
                                appearance_source: shape,
                                source_id: id,
                                root_id: variant,
                                parent: self.stack[frame_index].scope.as_ref(),
                                values: occurrence.values,
                            },
                        )?,
                        None => None,
                    }
                } else {
                    None
                };
                return Ok(Some(DocumentRegionResourceNode {
                    source_id: id,
                    occurrence,
                }));
            }

            let children = source.children_of(id);
            if self.stack[frame_index].next_child < children.len() {
                let child = children[self.stack[frame_index].next_child];
                self.stack[frame_index].next_child += 1;
                let scope = self.stack[frame_index].scope.clone();
                self.push(child, scope)?;
                continue;
            }

            if !self.stack[frame_index].variant_scheduled {
                self.stack[frame_index].variant_scheduled = true;
                if matches!(
                    source.get(id).map(|shape| &shape.kind),
                    Some(Kind::Instance)
                ) {
                    if let Some(variant) = self.stack[frame_index].variant {
                        let scope = self.stack[frame_index].variant_scope.clone();
                        self.push(variant, scope)?;
                        continue;
                    }
                }
            }

            self.stack.pop();
            self.active.remove(&id);
        }
    }

    fn push(&mut self, id: u32, scope: Option<OccurrenceScope>) -> Result<(), SceneWalkError> {
        if self.stack.len() >= MAX_PAINT_DEPTH {
            return Err(SceneWalkError::DepthLimit);
        }
        self.stack.push(Frame {
            id,
            scope,
            entered: false,
            next_child: 0,
            variant: None,
            variant_scope: None,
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

    #[test]
    fn deep_instance_resolution_is_iterative_and_charged_linearly() {
        const DEPTH: u32 = 500;
        const FIRST_VARIANT: u32 = 10_000;
        const FIRST_INSTANCE: u32 = 20_000;
        let mut pool = ShapesPool::new();
        let mut root = shape(1, ROOT_PARENT, Kind::Instance);
        root.instance_variant = Some(FIRST_VARIANT);
        pool.upsert(root);
        for level in 0..DEPTH {
            let variant = FIRST_VARIANT + level;
            pool.upsert(shape(variant, ROOT_PARENT, Kind::Frame));
            if level + 1 < DEPTH {
                let mut nested = shape(FIRST_INSTANCE + level, variant, Kind::Instance);
                nested.instance_variant = Some(variant + 1);
                pool.upsert(nested);
            }
        }

        let mut walk = DocumentRegionResourceWalk::new();
        let mut visited = 0usize;
        while walk
            .next(&pool, &[1])
            .expect("bounded acyclic chain")
            .is_some()
        {
            visited += 1;
        }

        assert_eq!(visited, usize::try_from(DEPTH * 2).unwrap());
        assert!(
            walk.resolution_work_units() <= visited * 12,
            "override scope resolution must remain linear"
        );
    }

    #[test]
    fn overdeep_instance_resolution_returns_a_typed_limit() {
        const DEPTH: u32 = 5_100;
        const FIRST_VARIANT: u32 = 30_000;
        const FIRST_INSTANCE: u32 = 40_000;
        let mut pool = ShapesPool::new();
        let mut root = shape(1, ROOT_PARENT, Kind::Instance);
        root.instance_variant = Some(FIRST_VARIANT);
        pool.upsert(root);
        for level in 0..DEPTH {
            let variant = FIRST_VARIANT + level;
            pool.upsert(shape(variant, ROOT_PARENT, Kind::Frame));
            if level + 1 < DEPTH {
                let mut nested = shape(FIRST_INSTANCE + level, variant, Kind::Instance);
                nested.instance_variant = Some(variant + 1);
                pool.upsert(nested);
            }
        }

        let mut walk = DocumentRegionResourceWalk::new();
        loop {
            match walk.next(&pool, &[1]) {
                Ok(Some(_)) => {}
                Ok(None) => panic!("overdeep chain unexpectedly completed"),
                Err(error) => {
                    assert_eq!(error, SceneWalkError::DepthLimit);
                    break;
                }
            }
        }
    }

    #[test]
    fn repeated_large_override_payloads_stay_borrowed_until_metadata_limit() {
        const ROOTS: u32 = 64;
        let mut pool = ShapesPool::new();
        pool.upsert(shape(10, ROOT_PARENT, Kind::Frame));
        pool.upsert(shape(11, 10, Kind::Text));
        let large = "x".repeat(256 * 1024);
        let mut roots = Vec::new();
        for offset in 0..ROOTS {
            let id = 1_000 + offset;
            let mut instance = shape(id, ROOT_PARENT, Kind::Instance);
            instance.instance_variant = Some(10);
            instance.instance_overrides = Some(InstanceOverrides {
                hash: u64::from(id),
                records: vec![InstanceNodeOverride {
                    source_id: 11,
                    section_mask: crate::delta::generated_layout_v2::SECTION_BIT_COMPONENT_PROPS,
                    component_props: Some(vec![(7, PropValue::Text(large.clone()))]),
                    ..InstanceNodeOverride::default()
                }],
            });
            pool.upsert(instance);
            roots.push(id);
        }

        let mut walk = DocumentRegionResourceWalk::with_occurrence_memory_limit(2_048);
        let error = loop {
            match walk.next(&pool, &roots) {
                Ok(Some(node)) => {
                    if node.source_id == 11 {
                        assert!(
                            node.occurrence.shape.component_props.is_none(),
                            "effective values stay in the borrowed scope lens"
                        );
                    }
                }
                Ok(None) => panic!("tiny metadata budget unexpectedly admitted every scope"),
                Err(error) => break error,
            }
        };
        assert_eq!(error, SceneWalkError::Limit);
        assert!(walk.resolution_work_units() < 1_000);
    }

    #[test]
    fn normalized_shape_payload_is_rejected_before_effective_clone() {
        use crate::delta::generated_layout_v2::SECTION_BIT_PATH;
        use crate::scene::paint_data::{PathData, PathVertex, SubPath, VertexType};

        let mut pool = ShapesPool::new();
        pool.upsert(shape(10, ROOT_PARENT, Kind::Frame));
        pool.upsert(shape(11, 10, Kind::Path));
        let mut instance = shape(20, ROOT_PARENT, Kind::Instance);
        instance.instance_variant = Some(10);
        instance.instance_overrides = Some(InstanceOverrides {
            hash: 1,
            records: vec![InstanceNodeOverride {
                source_id: 11,
                section_mask: SECTION_BIT_PATH,
                path: Some(PathData {
                    fill_rule: crate::scene::paint_data::FillRule::NonZero,
                    sub_paths: vec![SubPath::new(
                        true,
                        (0..2_000)
                            .map(|index| PathVertex {
                                x: index as f32,
                                y: 0.0,
                                handle_in: None,
                                handle_out: None,
                                vertex_type: VertexType::Straight,
                            })
                            .collect(),
                    )],
                }),
                ..InstanceNodeOverride::default()
            }],
        });
        pool.upsert(instance);

        let mut walk = DocumentRegionResourceWalk::with_occurrence_memory_limit(8 * 1024);
        let error = loop {
            match walk.next(&pool, &[20]) {
                Ok(Some(_)) => {}
                Ok(None) => panic!("large effective payload unexpectedly materialized"),
                Err(error) => break error,
            }
        };
        assert_eq!(error, SceneWalkError::Limit);
    }
}
