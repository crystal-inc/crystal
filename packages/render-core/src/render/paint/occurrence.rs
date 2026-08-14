use std::borrow::Cow;
use std::collections::HashMap;

use crate::scene::shape::{scoped_instance_override_hash, Kind, Shape};
use crate::scene::shapes_pool::{SceneWalkError, ShapeSource, SCENE_WALK_VISIT_LIMIT};

use super::{
    apply_appearance_sections, apply_instance_body_record,
    apply_normalized_record_without_component_values, OverridePolicyView,
};

type ScopeId = u32;
const ROOT_SCOPE: ScopeId = 0;
const OCCURRENCE_METADATA_BYTES: usize = 32 * 1024 * 1024;

#[derive(Clone)]
struct IndexedRecord {
    owner: u32,
    index: usize,
    depth: u32,
    text_hash: u64,
}

#[derive(Clone, Copy)]
pub(crate) enum ComponentValuesSource {
    Shape(u32),
    Record { owner: u32, index: usize },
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
    pub normalized_text_hash: Option<u64>,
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
        normalized_hash: u64,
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
            entry
                .try_reserve(1)
                .map_err(|_| SceneWalkError::Limit)?;
            entry.push(IndexedRecord {
                owner,
                index,
                depth,
                text_hash: scoped_instance_override_hash(normalized_hash, &record.scope),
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
        let normalized_hash = request
            .instance
            .instance_overrides
            .as_ref()
            .map(|overrides| overrides.hash)
            .unwrap_or(0);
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
        self.register_records(
            request.source_id,
            scope,
            depth,
            normalized_hash,
            normalized,
        )?;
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
                normalized_text_hash: None,
                component_text: None,
                values: ComponentValuesSource::Shape(id),
            });
        };

        let mut effective: Option<Shape> = None;
        let mut values = scope.values;
        {
            let records = self.record_slice(scope.scope, id)?;
            for binding in records.iter().filter(|binding| binding.depth < scope.depth) {
                let record = pool
                    .get(binding.owner)
                    .and_then(|owner| owner.instance_overrides.as_ref())
                    .and_then(|overrides| overrides.records.get(binding.index))
                    .ok_or(SceneWalkError::Limit)?;
                apply_normalized_record_without_component_values(
                    effective.get_or_insert_with(|| source.clone()),
                    record,
                );
                if record.section_mask
                    & crate::delta::generated_layout_v2::SECTION_BIT_COMPONENT_PROPS
                    != 0
                {
                    values = ComponentValuesSource::Record {
                        owner: binding.owner,
                        index: binding.index,
                    };
                }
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
                    apply_instance_body_record(effective.get_or_insert_with(|| source.clone()), record);
                }
            }
        }
        if let Some((root_id, mask, appearance_source)) = scope.appearance {
            if id == root_id {
                let appearance = pool.get(appearance_source).ok_or(SceneWalkError::Limit)?;
                let target = effective.get_or_insert_with(|| source.clone());
                apply_appearance_sections(
                    target,
                    mask,
                    &appearance.fills,
                    &appearance.strokes,
                    &appearance.effects,
                );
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
                apply_normalized_record_without_component_values(
                    effective.get_or_insert_with(|| source.clone()),
                    record,
                );
                if record.section_mask
                    & crate::delta::generated_layout_v2::SECTION_BIT_COMPONENT_PROPS
                    != 0
                {
                    values = ComponentValuesSource::Record {
                        owner: binding.owner,
                        index: binding.index,
                    };
                }
            }
        }

        let shape = effective.map(Cow::Owned).unwrap_or(Cow::Borrowed(source));
        let value_slice = match values {
            ComponentValuesSource::Shape(owner) => pool
                .get(owner)
                .and_then(|shape| shape.component_props.as_deref())
                .unwrap_or(&[]),
            ComponentValuesSource::Record { owner, index } => pool
                .get(owner)
                .and_then(|shape| shape.instance_overrides.as_ref())
                .and_then(|overrides| overrides.records.get(index))
                .and_then(|record| record.component_props.as_deref())
                .unwrap_or(&[]),
        };
        let policy = OverridePolicyView::new(value_slice, &[], 0, 0);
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
        let records = self.record_slice(scope.scope, id)?;
        let normalized_text_hash = records.iter().rev().find_map(|binding| {
            let record = pool
                .get(binding.owner)
                .and_then(|owner| owner.instance_overrides.as_ref())
                .and_then(|overrides| overrides.records.get(binding.index))?;
            (record.section_mask & crate::delta::generated_layout_v2::SECTION_BIT_TEXT != 0
                && record.text.is_some())
            .then_some(binding.text_hash)
        });
        let component_text = normalized_text_hash
            .is_none()
            .then(|| {
                shape
                    .component_prop_refs
                    .and_then(|refs| refs[1])
                    .and_then(|definition| policy.resolve_text(definition))
            })
            .flatten();
        Ok(EffectiveOccurrence {
            shape,
            visible,
            variant,
            normalized_text_hash,
            component_text,
            values,
        })
    }
}
