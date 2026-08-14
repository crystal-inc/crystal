use std::borrow::Cow;
use std::collections::HashMap;
use std::sync::Arc;

use crate::scene::shape::{
    scoped_instance_override_hash, InstanceNodeOverride, Kind, PropValue, Shape,
};
use crate::scene::shapes_pool::{SceneWalkError, SCENE_WALK_VISIT_LIMIT};

use super::{
    apply_appearance_sections, apply_instance_body_record, apply_normalized_record,
    OverridePolicyView,
};

type ScopeId = u32;
const ROOT_SCOPE: ScopeId = 0;

#[derive(Clone)]
struct IndexedRecord {
    records: Arc<[InstanceNodeOverride]>,
    index: usize,
    depth: u32,
    text_hash: u64,
}

/// Persistent export-resource scope. Iterator frames clone only these Arcs and
/// scalar ids; authored values/appearance are owned once per nested occurrence.
#[derive(Clone)]
pub(crate) struct OccurrenceScope {
    values: Arc<[(u32, PropValue)]>,
    appearance: Option<(u32, u16, Arc<Shape>)>,
    inherited_body: Option<(ScopeId, u32, u32)>,
    scope: ScopeId,
    depth: u32,
}

pub(crate) struct EffectiveOccurrence<'a> {
    pub shape: Cow<'a, Shape>,
    pub visible: bool,
    pub variant: Option<u32>,
    pub normalized_text_hash: Option<u64>,
    pub component_text: Option<String>,
}

/// Iterative, indexed override resolution for resumable resource walks. Relative
/// normalized-record scopes are interned once; a visited occurrence resolves by
/// `(scope, source)` instead of rebuilding its complete ancestry recursively.
pub(crate) struct OccurrenceResolver {
    scope_edges: HashMap<(ScopeId, u32), ScopeId>,
    records: HashMap<(ScopeId, u32), Vec<IndexedRecord>>,
    next_scope: ScopeId,
    work_units: usize,
}

impl OccurrenceResolver {
    pub fn new() -> Self {
        Self {
            scope_edges: HashMap::new(),
            records: HashMap::new(),
            next_scope: 1,
            work_units: 0,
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
        base_scope: ScopeId,
        depth: u32,
        normalized_hash: u64,
        records: &[InstanceNodeOverride],
    ) -> Result<(), SceneWalkError> {
        self.spend(records.len())?;
        if records.is_empty() {
            return Ok(());
        }
        let records: Arc<[InstanceNodeOverride]> = records.into();
        for (index, record) in records.iter().enumerate() {
            let scope = self.extend_scope(base_scope, &record.scope)?;
            let entry = self.records.entry((scope, record.source_id)).or_default();
            if entry.last().is_some_and(|binding| binding.depth == depth) {
                continue;
            }
            entry.push(IndexedRecord {
                records: Arc::clone(&records),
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
        instance: &Shape,
        appearance_source: &Shape,
        source_id: u32,
        root_id: u32,
        parent: Option<&OccurrenceScope>,
    ) -> Result<Option<OccurrenceScope>, SceneWalkError> {
        let values = instance.component_props.as_deref().unwrap_or(&[]);
        let normalized = instance
            .instance_overrides
            .as_ref()
            .map(|overrides| overrides.records.as_slice())
            .unwrap_or(&[]);
        let normalized_hash = instance
            .instance_overrides
            .as_ref()
            .map(|overrides| overrides.hash)
            .unwrap_or(0);
        let mask = appearance_source.instance_appearance_overrides;
        if values.is_empty() && normalized.is_empty() && mask == 0 && parent.is_none() {
            return Ok(None);
        }
        let parent_scope = parent.map(|context| context.scope).unwrap_or(ROOT_SCOPE);
        let scope = self.child_scope(parent_scope, source_id)?;
        let depth = parent
            .map(|context| context.depth.saturating_add(1))
            .unwrap_or(1);
        self.register_records(scope, depth, normalized_hash, normalized)?;
        Ok(Some(OccurrenceScope {
            values: values.into(),
            appearance: (mask != 0).then(|| (root_id, mask, Arc::new(appearance_source.clone()))),
            inherited_body: parent.map(|_| (parent_scope, source_id, root_id)),
            scope,
            depth,
        }))
    }

    pub fn resolve<'a>(
        &mut self,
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
            });
        };

        let mut effective: Option<Shape> = None;
        {
            let records = self.record_slice(scope.scope, id)?;
            for binding in records.iter().filter(|binding| binding.depth < scope.depth) {
                apply_normalized_record(
                    effective.get_or_insert_with(|| source.clone()),
                    &binding.records[binding.index],
                );
            }
        }
        if let Some((parent_scope, source_id, root_id)) = scope.inherited_body {
            if id == root_id {
                let records = self.record_slice(parent_scope, source_id)?;
                for binding in records.iter().filter(|binding| binding.depth < scope.depth) {
                    apply_instance_body_record(
                        effective.get_or_insert_with(|| source.clone()),
                        &binding.records[binding.index],
                    );
                }
            }
        }
        if let Some((root_id, mask, appearance)) = scope.appearance.as_ref() {
            if id == *root_id {
                let target = effective.get_or_insert_with(|| source.clone());
                apply_appearance_sections(
                    target,
                    *mask,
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
                apply_normalized_record(
                    effective.get_or_insert_with(|| source.clone()),
                    &binding.records[binding.index],
                );
            }
        }

        let shape = effective.map(Cow::Owned).unwrap_or(Cow::Borrowed(source));
        let policy = OverridePolicyView::new(&scope.values, &[], 0, 0);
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
            let record = &binding.records[binding.index];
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
                    .map(str::to_owned)
            })
            .flatten();
        Ok(EffectiveOccurrence {
            shape,
            visible,
            variant,
            normalized_text_hash,
            component_text,
        })
    }
}
