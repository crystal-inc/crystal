use std::borrow::Cow;
use std::collections::HashMap;

use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::{SceneWalkError, ShapeSource, SCENE_WALK_VISIT_LIMIT};

use super::{
    reduce_ordered_override_layers, select_occurrence_text_source, ComponentValueBinding,
    ComponentValuesSource, OrderedOverrideLayerAdapter, OverridePolicyView, OverrideRecordLayer,
    OverrideReduction,
};

type ScopeId = u32;
const ROOT_SCOPE: ScopeId = 0;
const OCCURRENCE_METADATA_BYTES: usize = 32 * 1024 * 1024;

#[derive(Clone)]
struct IndexedRecord {
    owner: u32,
    index: usize,
    depth: u32,
}

/// Persistent export-resource scope. Frames clone only scalar source/index
/// handles; authored component values, records, and appearance stay in the pin.
#[derive(Clone)]
pub(crate) struct OccurrenceScope {
    pub(crate) values: ComponentValuesSource,
    appearance: Option<(u32, u16, u32)>,
    inherited_body: Option<(ScopeId, u32, u32)>,
    scope: ScopeId,
    depth: u32,
}

pub(crate) struct EffectiveOccurrence<'a> {
    pub shape: Cow<'a, Shape>,
    pub visible: bool,
    pub variant: Option<u32>,
    pub text_source: crate::render::text::OccurrenceTextSource,
    pub component_text: Option<&'a str>,
    pub(crate) values: ComponentValuesSource,
}

pub(crate) struct NestedOccurrenceScope<'a> {
    pub instance: &'a Shape,
    pub appearance_source: &'a Shape,
    pub source_id: u32,
    pub root_id: u32,
    pub parent: Option<&'a OccurrenceScope>,
    pub values: ComponentValuesSource,
}

/// Iterative, indexed override resolution for resumable resource walks. Relative
/// normalized-record scopes are interned once; a visited occurrence resolves by
/// `(scope, source)` instead of rebuilding its complete ancestry recursively.
pub(crate) struct OccurrenceResolver {
    scope_edges: HashMap<(ScopeId, u32), ScopeId>,
    records: HashMap<(ScopeId, u32), Vec<IndexedRecord>>,
    next_scope: ScopeId,
    work_units: usize,
    remaining_bytes: usize,
}

struct IndexedOverrideLayers<'resolver, 'pool> {
    resolver: &'resolver mut OccurrenceResolver,
    pool: &'pool dyn ShapeSource,
    id: u32,
    scope: &'resolver OccurrenceScope,
}

impl OccurrenceResolver {
    pub fn new() -> Self {
        Self {
            scope_edges: HashMap::new(),
            records: HashMap::new(),
            next_scope: 1,
            work_units: 0,
            remaining_bytes: OCCURRENCE_METADATA_BYTES,
        }
    }

    #[cfg(test)]
    pub fn with_memory_limit(bytes: usize) -> Self {
        Self {
            remaining_bytes: bytes,
            ..Self::new()
        }
    }

    #[cfg(test)]
    pub fn work_units(&self) -> usize {
        self.work_units
    }

    fn spend(&mut self, units: usize) -> Result<(), SceneWalkError> {
        self.work_units = self
            .work_units
            .checked_add(units)
            .ok_or(SceneWalkError::Limit)?;
        if self.work_units > SCENE_WALK_VISIT_LIMIT {
            return Err(SceneWalkError::Limit);
        }
        Ok(())
    }

    fn reserve_metadata(&mut self, bytes: usize) -> Result<(), SceneWalkError> {
        self.remaining_bytes = self
            .remaining_bytes
            .checked_sub(bytes)
            .ok_or(SceneWalkError::Limit)?;
        Ok(())
    }

    fn child_scope(&mut self, parent: ScopeId, source_id: u32) -> Result<ScopeId, SceneWalkError> {
        self.spend(1)?;
        if let Some(scope) = self.scope_edges.get(&(parent, source_id)) {
            return Ok(*scope);
        }
        let scope = self.next_scope;
        self.next_scope = self
            .next_scope
            .checked_add(1)
            .ok_or(SceneWalkError::Limit)?;
        self.reserve_metadata(
            std::mem::size_of::<((ScopeId, u32), ScopeId)>() + 3 * std::mem::size_of::<usize>(),
        )?;
        self.scope_edges
            .try_reserve(1)
            .map_err(|_| SceneWalkError::Limit)?;
        self.scope_edges.insert((parent, source_id), scope);
        Ok(scope)
    }

    fn extend_scope(
        &mut self,
        mut scope: ScopeId,
        path: &[u32],
    ) -> Result<ScopeId, SceneWalkError> {
        for &source_id in path {
            scope = self.child_scope(scope, source_id)?;
        }
        Ok(scope)
    }

    fn register_records(
        &mut self,
        owner: u32,
        base_scope: ScopeId,
        depth: u32,
        records: &[crate::scene::shape::InstanceNodeOverride],
    ) -> Result<(), SceneWalkError> {
        self.spend(records.len())?;
        if records.is_empty() {
            return Ok(());
        }
        for (index, record) in records.iter().enumerate() {
            let scope = self.extend_scope(base_scope, &record.scope)?;
            self.reserve_metadata(
                std::mem::size_of::<IndexedRecord>() + 3 * std::mem::size_of::<usize>(),
            )?;
            self.records
                .try_reserve(1)
                .map_err(|_| SceneWalkError::Limit)?;
            let entry = self.records.entry((scope, record.source_id)).or_default();
            if entry.last().is_some_and(|binding| binding.depth == depth) {
                continue;
            }
            entry.try_reserve(1).map_err(|_| SceneWalkError::Limit)?;
            entry.push(IndexedRecord {
                owner,
                index,
                depth,
            });
        }
        Ok(())
    }

    fn record_slice(
        &mut self,
        scope: ScopeId,
        source_id: u32,
    ) -> Result<&[IndexedRecord], SceneWalkError> {
        let count = self
            .records
            .get(&(scope, source_id))
            .map(Vec::len)
            .unwrap_or(0);
        self.spend(1usize.saturating_add(count))?;
        Ok(self
            .records
            .get(&(scope, source_id))
            .map(Vec::as_slice)
            .unwrap_or(&[]))
    }

    fn materialization_payload_bound(
        &mut self,
        pool: &dyn ShapeSource,
        id: u32,
        source: &Shape,
        scope: &OccurrenceScope,
    ) -> Result<usize, SceneWalkError> {
        let mut bytes = 0usize;
        let mut has_materialization = false;
        fn add(
            bytes: &mut usize,
            has_materialization: &mut bool,
            record: &crate::scene::shape::InstanceNodeOverride,
        ) -> Result<(), SceneWalkError> {
            *has_materialization = true;
            *bytes = bytes
                .checked_add(
                    crate::export::pdf::override_record_payload_bytes(record)
                        .ok_or(SceneWalkError::Limit)?,
                )
                .ok_or(SceneWalkError::Limit)?;
            Ok::<(), SceneWalkError>(())
        }
        {
            let records = self.record_slice(scope.scope, id)?;
            for binding in records.iter().filter(|binding| binding.depth < scope.depth) {
                let record = pool
                    .get(binding.owner)
                    .and_then(|owner| owner.instance_overrides.as_ref())
                    .and_then(|overrides| overrides.records.get(binding.index))
                    .ok_or(SceneWalkError::Limit)?;
                add(&mut bytes, &mut has_materialization, record)?;
            }
        }
        if let Some((parent_scope, source_id, root_id)) = scope.inherited_body {
            if id == root_id {
                let records = self.record_slice(parent_scope, source_id)?;
                for binding in records.iter().filter(|binding| binding.depth < scope.depth) {
                    let record = pool
                        .get(binding.owner)
                        .and_then(|owner| owner.instance_overrides.as_ref())
                        .and_then(|overrides| overrides.records.get(binding.index))
                        .ok_or(SceneWalkError::Limit)?;
                    add(&mut bytes, &mut has_materialization, record)?;
                }
            }
        }
        if let Some((root_id, _, appearance_source)) = scope.appearance {
            if id == root_id {
                has_materialization = true;
                let appearance = pool.get(appearance_source).ok_or(SceneWalkError::Limit)?;
                bytes = bytes
                    .checked_add(
                        crate::export::pdf::shape_payload_bytes(appearance)
                            .ok_or(SceneWalkError::Limit)?,
                    )
                    .ok_or(SceneWalkError::Limit)?;
            }
        }
        {
            let records = self.record_slice(scope.scope, id)?;
            for binding in records
                .iter()
                .filter(|binding| binding.depth == scope.depth)
            {
                let record = pool
                    .get(binding.owner)
                    .and_then(|owner| owner.instance_overrides.as_ref())
                    .and_then(|overrides| overrides.records.get(binding.index))
                    .ok_or(SceneWalkError::Limit)?;
                add(&mut bytes, &mut has_materialization, record)?;
            }
        }
        if has_materialization {
            bytes = bytes
                .checked_add(
                    crate::export::pdf::shape_payload_bytes(source).ok_or(SceneWalkError::Limit)?,
                )
                .ok_or(SceneWalkError::Limit)?;
        }
        Ok(bytes)
    }

    pub fn nested_scope(
        &mut self,
        pool: &dyn ShapeSource,
        request: NestedOccurrenceScope<'_>,
    ) -> Result<Option<OccurrenceScope>, SceneWalkError> {
        let values_empty = match request.values {
            ComponentValuesSource::Shape(owner) => pool
                .get(owner)
                .and_then(|shape| shape.component_props.as_deref())
                .is_none_or(|values| values.is_empty()),
            ComponentValuesSource::Record { owner, index } => pool
                .get(owner)
                .and_then(|shape| shape.instance_overrides.as_ref())
                .and_then(|overrides| overrides.records.get(index))
                .and_then(|record| record.component_props.as_deref())
                .is_none_or(|values| values.is_empty()),
        };
        let normalized = request
            .instance
            .instance_overrides
            .as_ref()
            .map(|overrides| overrides.records.as_slice())
            .unwrap_or(&[]);
        let mask = request.appearance_source.instance_appearance_overrides;
        if values_empty && normalized.is_empty() && mask == 0 && request.parent.is_none() {
            return Ok(None);
        }
        let parent_scope = request
            .parent
            .map(|context| context.scope)
            .unwrap_or(ROOT_SCOPE);
        let scope = self.child_scope(parent_scope, request.source_id)?;
        let depth = request
            .parent
            .map(|context| context.depth.saturating_add(1))
            .unwrap_or(1);
        self.register_records(request.source_id, scope, depth, normalized)?;
        Ok(Some(OccurrenceScope {
            values: request.values,
            appearance: (mask != 0).then_some((request.root_id, mask, request.source_id)),
            inherited_body: request
                .parent
                .map(|_| (parent_scope, request.source_id, request.root_id)),
            scope,
            depth,
        }))
    }

    pub fn resolve<'a>(
        &mut self,
        pool: &'a dyn ShapeSource,
        id: u32,
        source: &'a Shape,
        scope: Option<&OccurrenceScope>,
    ) -> Result<EffectiveOccurrence<'a>, SceneWalkError> {
        self.spend(1)?;
        let Some(scope) = scope else {
            return Ok(EffectiveOccurrence {
                shape: Cow::Borrowed(source),
                visible: source.visible,
                variant: matches!(source.kind, Kind::Instance)
                    .then_some(source.instance_variant)
                    .flatten(),
                text_source: crate::render::text::OccurrenceTextSource::Base { node: id },
                component_text: None,
                values: ComponentValuesSource::Shape(id),
            });
        };

        let materialization_bytes = self.materialization_payload_bound(pool, id, source, scope)?;
        self.reserve_metadata(materialization_bytes)?;
        let reduction = {
            let mut adapter = IndexedOverrideLayers {
                resolver: self,
                pool,
                id,
                scope,
            };
            reduce_ordered_override_layers(Some(source), &mut adapter)?
        };
        let shape = reduction
            .shape
            .map(Cow::Owned)
            .unwrap_or(Cow::Borrowed(source));
        let values = reduction.values.source;
        let value_slice = reduction.values.values;
        let policy = OverridePolicyView::new(value_slice, &[], 0);
        let visible = shape
            .component_prop_refs
            .and_then(|refs| refs[0])
            .and_then(|definition| policy.resolve_visible(definition))
            .unwrap_or(shape.visible);
        let variant = matches!(shape.kind, Kind::Instance)
            .then(|| {
                let swapped = source
                    .component_prop_refs
                    .and_then(|refs| refs[2])
                    .and_then(|definition| policy.resolve_swap(definition));
                swapped.or(shape.instance_variant)
            })
            .flatten();
        let text = select_occurrence_text_source(
            id,
            shape.component_prop_refs.and_then(|refs| refs[1]),
            reduction.normalized_text_source,
            reduction.values,
        );
        Ok(EffectiveOccurrence {
            shape,
            visible,
            variant,
            text_source: text.source,
            component_text: text.component_text,
            values,
        })
    }
}

impl<'resolver, 'pool> IndexedOverrideLayers<'resolver, 'pool> {
    fn values(
        &self,
        source: ComponentValuesSource,
    ) -> &'pool [(u32, crate::scene::shape::PropValue)] {
        match source {
            ComponentValuesSource::Shape(owner) => self
                .pool
                .get(owner)
                .and_then(|shape| shape.component_props.as_deref())
                .unwrap_or(&[]),
            ComponentValuesSource::Record { owner, index } => self
                .pool
                .get(owner)
                .and_then(|shape| shape.instance_overrides.as_ref())
                .and_then(|overrides| overrides.records.get(index))
                .and_then(|record| record.component_props.as_deref())
                .unwrap_or(&[]),
        }
    }

    fn record(
        pool: &'pool dyn ShapeSource,
        binding: &IndexedRecord,
    ) -> Result<&'pool crate::scene::shape::InstanceNodeOverride, SceneWalkError> {
        pool.get(binding.owner)
            .and_then(|owner| owner.instance_overrides.as_ref())
            .and_then(|overrides| overrides.records.get(binding.index))
            .ok_or(SceneWalkError::Limit)
    }
}

impl<'resolver, 'pool> OrderedOverrideLayerAdapter<'pool>
    for IndexedOverrideLayers<'resolver, 'pool>
{
    type Error = SceneWalkError;

    fn initial_values(&self) -> ComponentValueBinding<'pool> {
        ComponentValueBinding {
            source: self.scope.values,
            values: self.values(self.scope.values),
        }
    }

    fn apply_inherited(
        &mut self,
        base: Option<&Shape>,
        reduction: &mut OverrideReduction<'pool>,
    ) -> Result<(), Self::Error> {
        let pool = self.pool;
        let records = self.resolver.record_slice(self.scope.scope, self.id)?;
        for binding in records
            .iter()
            .filter(|binding| binding.depth < self.scope.depth)
        {
            let record = Self::record(pool, binding)?;
            reduction.apply_normalized(
                base,
                OverrideRecordLayer {
                    owner: binding.owner,
                    index: binding.index,
                    record,
                },
                false,
            );
        }
        Ok(())
    }

    fn apply_body(
        &mut self,
        base: Option<&Shape>,
        reduction: &mut OverrideReduction<'pool>,
    ) -> Result<(), Self::Error> {
        let Some((parent_scope, source_id, root_id)) = self.scope.inherited_body else {
            return Ok(());
        };
        if self.id != root_id {
            return Ok(());
        }
        let pool = self.pool;
        let records = self.resolver.record_slice(parent_scope, source_id)?;
        for binding in records
            .iter()
            .filter(|binding| binding.depth < self.scope.depth)
        {
            reduction.apply_body(base, Self::record(pool, binding)?);
        }
        Ok(())
    }

    fn apply_appearance(
        &mut self,
        base: Option<&Shape>,
        reduction: &mut OverrideReduction<'pool>,
    ) -> Result<(), Self::Error> {
        let Some((root_id, mask, appearance_source)) = self.scope.appearance else {
            return Ok(());
        };
        if self.id != root_id {
            return Ok(());
        }
        let appearance = self
            .pool
            .get(appearance_source)
            .ok_or(SceneWalkError::Limit)?;
        reduction.apply_appearance(
            base,
            mask,
            &appearance.fills,
            &appearance.strokes,
            &appearance.effects,
        );
        Ok(())
    }

    fn apply_current(
        &mut self,
        base: Option<&Shape>,
        reduction: &mut OverrideReduction<'pool>,
    ) -> Result<(), Self::Error> {
        let pool = self.pool;
        let records = self.resolver.record_slice(self.scope.scope, self.id)?;
        for binding in records
            .iter()
            .filter(|binding| binding.depth == self.scope.depth)
        {
            let record = Self::record(pool, binding)?;
            reduction.apply_normalized(
                base,
                OverrideRecordLayer {
                    owner: binding.owner,
                    index: binding.index,
                    record,
                },
                false,
            );
        }
        Ok(())
    }
}
