use crate::scene::modifiers::{EffectiveLocal, Modifiers};
use crate::scene::shapes_pool::{instance_source_pose_base, Affine, local_affine};
use std::collections::HashSet;

use crate::render::paint::{
    ComponentValuesSource, EffectiveOccurrence, MAX_PAINT_DEPTH, NestedOccurrenceScope,
    NestedScopeCursor, NestedScopeStep, OccurrenceResolveCursor, OccurrenceResolveStep,
    OccurrenceResolver, OccurrenceScope,
};
use crate::scene::shape::Kind;
use crate::scene::shapes_pool::{SceneWalkBudget, SceneWalkError, ShapeSource};

struct Frame {
    id: u32,
    parent_world: Affine,
    world: Affine,
    scope: Option<OccurrenceScope>,
    resolve: Option<OccurrenceResolveCursor>,
    entered: bool,
    next_child: usize,
    variant: Option<u32>,
    variant_values: Option<ComponentValuesSource>,
    variant_scope: Option<OccurrenceScope>,
    nested_scope: Option<NestedScopeCursor>,
    variant_scope_ready: bool,
    variant_scheduled: bool,
}

pub(in crate::render) struct EffectiveOccurrenceResourceWalk {
    indexed_roots: bool,
    next_root: usize,
    stack: Vec<Frame>,
    active: HashSet<u32>,
    budget: SceneWalkBudget,
    resolver: OccurrenceResolver,
}

pub(in crate::render) struct EffectiveOccurrenceResourceNode<'a> {
    pub depth: usize,
    pub variant_root: bool,
    pub source_id: u32,
    pub root_id: u32,
    pub world: Affine,
    pub local: EffectiveLocal,
    pub occurrence: EffectiveOccurrence<'a>,
}

pub(in crate::render) enum EffectiveOccurrenceResourceStep<'a> {
    Inspected,
    Node(Box<EffectiveOccurrenceResourceNode<'a>>),
    Complete,
}

impl EffectiveOccurrenceResourceWalk {
    pub(in crate::render) fn new() -> Self {
        Self {
            indexed_roots: false,
            next_root: 0,
            stack: Vec::new(),
            active: HashSet::new(),
            budget: SceneWalkBudget::production(),
            resolver: OccurrenceResolver::new(),
        }
    }

    /// Begin at an instance's virtual source root. Its exterior visibility and
    /// position belong to the caller. Even a hidden representative can supply the
    /// override values for a texture shared with visible instances.
    pub(in crate::render) fn for_instance_variant(owner: u32, variant: u32) -> Result<Self, SceneWalkError> {
        let mut walk = Self::new();
        walk.push(owner, None, Affine::IDENTITY)?;
        walk.active.insert(owner);
        walk.next_root = 1;
        let root = walk.stack.last_mut().ok_or(SceneWalkError::Limit)?;
        root.entered = true;
        root.next_child = usize::MAX;
        root.variant = Some(variant);
        root.variant_values = Some(ComponentValuesSource::Shape(owner));
        Ok(walk)
    }

    /// Index candidates already include ordinary descendants. Only instance
    /// expansion traverses a subtree in this mode.
    pub(super) fn for_indexed_roots() -> Self {
        Self {
            indexed_roots: true,
            ..Self::new()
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
    pub(in crate::render) fn resolution_work_units(&self) -> usize {
        self.resolver.work_units()
    }

    #[cfg(test)]
    #[allow(dead_code)]
    pub(in crate::render) fn visits(&self) -> usize {
        self.budget.visits()
    }

    #[cfg(test)]
    pub(in crate::render) fn next<'a>(
        &mut self,
        source: &'a dyn ShapeSource,
        roots: &[u32],
    ) -> Result<Option<EffectiveOccurrenceResourceNode<'a>>, SceneWalkError> {
        loop {
            match self.advance(source, roots)? {
                EffectiveOccurrenceResourceStep::Inspected => {}
                EffectiveOccurrenceResourceStep::Node(node) => return Ok(Some(*node)),
                EffectiveOccurrenceResourceStep::Complete => return Ok(None),
            }
        }
    }

    pub(in crate::render) fn advance<'a>(
        &mut self,
        source: &'a dyn ShapeSource,
        roots: &[u32],
    ) -> Result<EffectiveOccurrenceResourceStep<'a>, SceneWalkError> {
        self.advance_with_modifiers(source, roots, None)
    }

    pub(in crate::render) fn advance_with_modifiers<'a>(
        &mut self,
        source: &'a dyn ShapeSource,
        roots: &[u32],
        modifiers: Option<&Modifiers>,
    ) -> Result<EffectiveOccurrenceResourceStep<'a>, SceneWalkError> {
        loop {
            if self.stack.is_empty() {
                let Some(&root) = roots.get(self.next_root) else {
                    return Ok(EffectiveOccurrenceResourceStep::Complete);
                };
                if self.indexed_roots && self.next_root > 0 {
                    // Independent index roots do not share occurrence scopes.
                    // Release the completed root's metadata and give the next
                    // root its own limits; export walks retain global quotas.
                    self.budget = SceneWalkBudget::production();
                    self.resolver = OccurrenceResolver::new();
                }
                self.next_root += 1;
                let parent = modifiers
                    .and_then(|m| source.parent_world_affine(root, m))
                    .unwrap_or(Affine::IDENTITY);
                self.push(root, None, parent)?;
            }

            let frame_index = self.stack.len() - 1;
            let id = self.stack[frame_index].id;
            if !self.stack[frame_index].entered {
                if source.get(id).is_none() {
                    self.stack.pop();
                    return Ok(EffectiveOccurrenceResourceStep::Inspected);
                }
                if self.stack[frame_index].resolve.is_none() {
                    self.stack[frame_index].resolve = Some(
                        self.resolver
                            .begin_resolve(id, self.stack[frame_index].scope.clone()),
                    );
                }
                let occurrence = match self.resolver.advance_resolve(
                    source,
                    self.stack[frame_index]
                        .resolve
                        .as_mut()
                        .ok_or(SceneWalkError::Limit)?,
                )? {
                    OccurrenceResolveStep::Inspected => {
                        return Ok(EffectiveOccurrenceResourceStep::Inspected);
                    }
                    OccurrenceResolveStep::Complete(occurrence) => *occurrence,
                };
                self.stack[frame_index].resolve = None;
                let local = occurrence
                    .resources
                    .local(id, modifiers.unwrap_or(&Modifiers::new()));
                let world = self.stack[frame_index]
                    .parent_world
                    .concat(&local_affine(&local));
                self.stack[frame_index].world = world;
                if !occurrence.visible {
                    self.stack.pop();
                    return Ok(EffectiveOccurrenceResourceStep::Inspected);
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
                self.stack[frame_index].variant_values = Some(occurrence.values);
                return Ok(EffectiveOccurrenceResourceStep::Node(Box::new(
                    EffectiveOccurrenceResourceNode {
                        depth: frame_index,
                        variant_root: frame_index > 0 && self.stack[frame_index - 1].variant_scheduled,
                        source_id: id,
                        root_id: roots[self.next_root - 1],
                        world,
                        local,
                        occurrence,
                    },
                )));
            }

            let children = source.children_of(id);
            if (!self.indexed_roots
                || frame_index > 0
                || matches!(source.get(id).map(|s| &s.kind), Some(Kind::Instance)))
                && self.stack[frame_index].next_child < children.len()
            {
                let child = children[self.stack[frame_index].next_child];
                self.stack[frame_index].next_child += 1;
                let scope = self.stack[frame_index].scope.clone();
                self.push(child, scope, self.stack[frame_index].world)?;
                continue;
            }

            if !self.stack[frame_index].variant_scheduled {
                if matches!(
                    source.get(id).map(|shape| &shape.kind),
                    Some(Kind::Instance)
                ) {
                    if let Some(variant) = self.stack[frame_index].variant {
                        if !self.stack[frame_index].variant_scope_ready {
                            if self.stack[frame_index].nested_scope.is_none() {
                                let shape = source.get(id).ok_or(SceneWalkError::Limit)?;
                                let values = self.stack[frame_index]
                                    .variant_values
                                    .ok_or(SceneWalkError::Limit)?;
                                self.stack[frame_index].nested_scope =
                                    self.resolver.begin_nested_scope(
                                        source,
                                        NestedOccurrenceScope {
                                            instance: shape,
                                            appearance_source: shape,
                                            source_id: id,
                                            root_id: variant,
                                            parent: self.stack[frame_index].scope.as_ref(),
                                            values,
                                        },
                                    )?;
                                if self.stack[frame_index].nested_scope.is_none() {
                                    self.stack[frame_index].variant_scope_ready = true;
                                }
                            }
                            if let Some(cursor) = self.stack[frame_index].nested_scope.as_mut() {
                                match self.resolver.advance_nested_scope(source, cursor)? {
                                    NestedScopeStep::Inspected => {
                                        return Ok(EffectiveOccurrenceResourceStep::Inspected);
                                    }
                                    NestedScopeStep::Complete(scope) => {
                                        self.stack[frame_index].variant_scope = scope;
                                        self.stack[frame_index].nested_scope = None;
                                        self.stack[frame_index].variant_scope_ready = true;
                                    }
                                }
                            }
                        }
                        self.stack[frame_index].variant_scheduled = true;
                        let scope = self.stack[frame_index].variant_scope.clone();
                        let variant_shape = source.get(variant).ok_or(SceneWalkError::Limit)?;
                        // Share the paint path's source-root pose cancellation:
                        // source canvas X/Y/rotation do not place instance content.
                        let local = modifiers.map_or_else(
                            || crate::scene::modifiers::EffectiveLocal::from_shape(variant_shape),
                            |modifiers| modifiers.effective_local(variant_shape),
                        );
                        let parent = self.stack[frame_index]
                            .world
                            .concat(&instance_source_pose_base(&local));
                        self.push(variant, scope, parent)?;
                        continue;
                    }
                }
                self.stack[frame_index].variant_scheduled = true;
            }

            self.stack.pop();
            self.active.remove(&id);
        }
    }

    fn push(
        &mut self,
        id: u32,
        scope: Option<OccurrenceScope>,
        parent_world: Affine,
    ) -> Result<(), SceneWalkError> {
        if self.stack.len() >= MAX_PAINT_DEPTH {
            return Err(SceneWalkError::DepthLimit);
        }
        self.stack.push(Frame {
            id,
            parent_world,
            world: Affine::IDENTITY,
            scope,
            resolve: None,
            entered: false,
            next_child: 0,
            variant: None,
            variant_values: None,
            variant_scope: None,
            nested_scope: None,
            variant_scope_ready: false,
            variant_scheduled: false,
        });
        Ok(())
    }
}

#[cfg(test)]
#[path = "resource_walk_tests.rs"]
mod indexed_lifetime_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::delta::generated_layout_v2::INSTANCE_OVERRIDE_CORE_FLAG_VISIBLE;
    use crate::scene::shape::{InstanceNodeOverride, InstanceOverrides, PropValue, Shape};
    use crate::scene::shapes_pool::{ROOT_PARENT, ShapesPool};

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

        let mut walk = EffectiveOccurrenceResourceWalk::new();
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

        let mut walk = EffectiveOccurrenceResourceWalk::new();
        let mut visited = Vec::new();
        while let Some(node) = walk.next(&pool, &[20]).unwrap() {
            visited.push(node.source_id);
        }
        assert_eq!(visited, vec![20, 10, 30, 50, 51]);
    }

    #[test]
    fn override_indexing_advance_charges_one_record_or_scope_entry() {
        const RECORDS: usize = 1_024;
        let mut pool = ShapesPool::new();
        pool.upsert(shape(10, ROOT_PARENT, Kind::Frame));
        let mut instance = shape(20, ROOT_PARENT, Kind::Instance);
        instance.instance_variant = Some(10);
        instance.instance_overrides = Some(InstanceOverrides {
            hash: 1,
            records: (0..RECORDS)
                .map(|index| InstanceNodeOverride {
                    source_id: 10_000 + u32::try_from(index).expect("test id"),
                    scope: vec![u32::try_from(index).expect("test scope")],
                    ..InstanceNodeOverride::default()
                })
                .collect(),
        });
        pool.upsert(instance);

        let mut walk = EffectiveOccurrenceResourceWalk::new();
        let mut previous = 0usize;
        let mut inspected = 0usize;
        loop {
            match walk.advance(&pool, &[20]).expect("bounded override walk") {
                EffectiveOccurrenceResourceStep::Inspected => inspected += 1,
                EffectiveOccurrenceResourceStep::Node(_) => {}
                EffectiveOccurrenceResourceStep::Complete => break,
            }
            let work = walk.resolution_work_units();
            assert!(
                work - previous <= 12,
                "advance performed {} override units",
                work - previous
            );
            previous = work;
        }
        assert!(
            inspected >= RECORDS * 2,
            "records and paths must both resume"
        );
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

        let mut walk = EffectiveOccurrenceResourceWalk::new();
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
    fn inherited_override_reduction_advances_one_admitted_layer_at_a_time() {
        use crate::delta::generated_layout_v2::INSTANCE_OVERRIDE_CORE_FLAG_OPACITY;

        const DEPTH: u32 = 256;
        const FIRST_VARIANT: u32 = 10_000;
        const FIRST_INSTANCE: u32 = 20_000;
        const LEAF: u32 = 30_000;
        let mut pool = ShapesPool::new();
        for level in 0..DEPTH {
            let variant = FIRST_VARIANT + level;
            pool.upsert(shape(variant, ROOT_PARENT, Kind::Frame));
            if level + 1 == DEPTH {
                pool.upsert(shape(LEAF, variant, Kind::Frame));
            }
        }
        for level in 0..DEPTH {
            let id = if level == 0 {
                1
            } else {
                FIRST_INSTANCE + level - 1
            };
            let parent = if level == 0 {
                ROOT_PARENT
            } else {
                FIRST_VARIANT + level - 1
            };
            let mut instance = shape(id, parent, Kind::Instance);
            instance.instance_variant = Some(FIRST_VARIANT + level);
            instance.instance_overrides = Some(InstanceOverrides {
                hash: u64::from(level + 1),
                records: vec![InstanceNodeOverride {
                    source_id: LEAF,
                    scope: (level..DEPTH - 1)
                        .map(|nested| FIRST_INSTANCE + nested)
                        .collect(),
                    core_mask: INSTANCE_OVERRIDE_CORE_FLAG_OPACITY,
                    opacity: 0.5,
                    ..InstanceNodeOverride::default()
                }],
            });
            pool.upsert(instance);
        }

        let mut walk = EffectiveOccurrenceResourceWalk::new();
        let mut previous = 0usize;
        let mut leaf_seen = false;
        loop {
            match walk
                .advance(&pool, &[1])
                .expect("bounded inherited reduction")
            {
                EffectiveOccurrenceResourceStep::Inspected => {}
                EffectiveOccurrenceResourceStep::Node(node) => leaf_seen |= node.source_id == LEAF,
                EffectiveOccurrenceResourceStep::Complete => break,
            }
            let work = walk.resolution_work_units();
            assert!(
                work - previous <= 12,
                "one advance reduced {} inherited override units",
                work - previous
            );
            previous = work;
        }
        assert!(
            leaf_seen,
            "the deeply overridden leaf must remain exportable"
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

        let mut walk = EffectiveOccurrenceResourceWalk::new();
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

        let mut walk = EffectiveOccurrenceResourceWalk::with_occurrence_memory_limit(2_048);
        let error = loop {
            match walk.next(&pool, &roots) {
                Ok(Some(node)) => {
                    if node.source_id == 11 {
                        assert!(
                            node.occurrence.component_text.is_some(),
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
                    sub_paths: (0..2_000)
                        .map(|index| {
                            SubPath::new(
                                true,
                                vec![PathVertex {
                                    x: index as f32,
                                    y: 0.0,
                                    handle_in: None,
                                    handle_out: None,
                                    vertex_type: VertexType::Straight,
                                }],
                            )
                        })
                        .collect(),
                }),
                ..InstanceNodeOverride::default()
            }],
        });
        pool.upsert(instance);

        let mut walk = EffectiveOccurrenceResourceWalk::with_occurrence_memory_limit(8 * 1024);
        let mut previous = 0usize;
        let mut inspected = 0usize;
        let error = loop {
            match walk.advance(&pool, &[20]) {
                Ok(EffectiveOccurrenceResourceStep::Inspected) => inspected += 1,
                Ok(EffectiveOccurrenceResourceStep::Node(node)) => assert_ne!(
                    node.source_id, 11,
                    "large effective payload materialized before admission"
                ),
                Ok(EffectiveOccurrenceResourceStep::Complete) => {
                    panic!("large effective payload unexpectedly materialized")
                }
                Err(error) => break error,
            }
            let work = walk.resolution_work_units();
            assert!(
                work - previous <= 12,
                "one advance measured too much payload"
            );
            previous = work;
        };
        assert_eq!(error, SceneWalkError::Limit);
        assert!(inspected >= 2_000, "subpath payload admission must resume");
    }

    #[test]
    fn each_hidden_occurrence_returns_control_to_the_export_continuation() {
        const HIDDEN: u32 = 64;
        let mut pool = ShapesPool::new();
        pool.upsert(shape(10, ROOT_PARENT, Kind::Frame));
        let mut records = Vec::new();
        for offset in 0..HIDDEN {
            let id = 100 + offset;
            pool.upsert(shape(id, 10, Kind::Frame));
            records.push(InstanceNodeOverride {
                source_id: id,
                core_mask: INSTANCE_OVERRIDE_CORE_FLAG_VISIBLE,
                visible: false,
                ..InstanceNodeOverride::default()
            });
        }
        let mut instance = shape(20, ROOT_PARENT, Kind::Instance);
        instance.instance_variant = Some(10);
        instance.instance_overrides = Some(InstanceOverrides { hash: 1, records });
        pool.upsert(instance);

        let mut walk = EffectiveOccurrenceResourceWalk::new();
        let mut previous_work = 0;
        let mut visible = Vec::new();
        loop {
            match walk.advance(&pool, &[20]).expect("bounded hidden walk") {
                EffectiveOccurrenceResourceStep::Inspected => {}
                EffectiveOccurrenceResourceStep::Node(node) => visible.push(node.source_id),
                EffectiveOccurrenceResourceStep::Complete => break,
            }
            let work = walk.resolution_work_units();
            let delta = work - previous_work;
            assert!(
                delta <= 1,
                "one continuation step resolved {delta} hidden-occurrence work units"
            );
            previous_work = work;
        }

        assert_eq!(visible, vec![20, 10]);
    }

    #[test]
    fn normalized_hidden_occurrence_is_pruned_before_source_payload_admission() {
        use crate::scene::paint_data::{PathData, PathVertex, SubPath, VertexType};

        let mut pool = ShapesPool::new();
        pool.upsert(shape(10, ROOT_PARENT, Kind::Frame));
        let mut large_source = shape(11, 10, Kind::Path);
        large_source.path = Some(PathData {
            fill_rule: crate::scene::paint_data::FillRule::NonZero,
            sub_paths: (0..2_000)
                .map(|index| {
                    SubPath::new(
                        true,
                        vec![PathVertex {
                            x: index as f32,
                            y: 0.0,
                            handle_in: None,
                            handle_out: None,
                            vertex_type: VertexType::Straight,
                        }],
                    )
                })
                .collect(),
        });
        pool.upsert(large_source);
        let mut instance = shape(20, ROOT_PARENT, Kind::Instance);
        instance.instance_variant = Some(10);
        instance.instance_overrides = Some(InstanceOverrides {
            hash: 1,
            records: vec![InstanceNodeOverride {
                source_id: 11,
                core_mask: INSTANCE_OVERRIDE_CORE_FLAG_VISIBLE,
                visible: false,
                ..InstanceNodeOverride::default()
            }],
        });
        pool.upsert(instance);

        let mut walk = EffectiveOccurrenceResourceWalk::with_occurrence_memory_limit(8 * 1024);
        let mut visited = Vec::new();
        while let Some(node) = walk
            .next(&pool, &[20])
            .expect("hidden occurrence must not admit its source payload")
        {
            visited.push(node.source_id);
        }

        assert_eq!(visited, vec![20, 10]);
    }
}
