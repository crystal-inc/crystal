use std::borrow::Cow;
use std::collections::HashMap;

use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::{SceneWalkError, ShapeSource, SCENE_WALK_VISIT_LIMIT};

use super::{
    occurrence_text_source, ComponentValueBinding, ComponentValuesSource, OrderedOverridePhase,
    OverrideRecordLayer, OverrideReduction,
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

pub(crate) enum NestedScopeStep {
    Inspected,
    Complete(Option<OccurrenceScope>),
}

pub(crate) struct NestedScopeCursor {
    owner: u32,
    values: ComponentValuesSource,
    appearance: Option<(u32, u16, u32)>,
    inherited_body: Option<(ScopeId, u32, u32)>,
    parent_scope: ScopeId,
    scope: Option<ScopeId>,
    depth: u32,
    record_index: usize,
    path_index: usize,
    record_scope: ScopeId,
}

#[derive(Clone, Copy)]
enum PayloadLocator {
    Shape(u32),
    Record { owner: u32, index: usize },
}

enum PayloadFieldsStep {
    Inspected(usize),
    Complete,
}

struct PayloadFieldsCursor {
    locator: PayloadLocator,
    initialized: bool,
    fill: usize,
    stroke: usize,
    stroke_path: Option<usize>,
    path: usize,
    paragraph: usize,
    span: usize,
    paragraph_initialized: bool,
    value: usize,
}

struct PayloadMeasureCursor {
    root_shape: Option<u32>,
    next_record: usize,
    fields: PayloadFieldsCursor,
    bytes: usize,
}

enum PayloadMeasureStep {
    Inspected,
    Complete(usize),
}

enum PayloadFieldsRef<'a> {
    Shape(&'a Shape),
    Record(&'a crate::scene::shape::InstanceNodeOverride),
}

impl PayloadFieldsCursor {
    fn new(locator: PayloadLocator) -> Self {
        Self {
            locator,
            initialized: false,
            fill: 0,
            stroke: 0,
            stroke_path: None,
            path: 0,
            paragraph: 0,
            span: 0,
            paragraph_initialized: false,
            value: 0,
        }
    }

    fn fields<'a>(&self, pool: &'a dyn ShapeSource) -> Option<PayloadFieldsRef<'a>> {
        match self.locator {
            PayloadLocator::Shape(id) => pool.get(id).map(PayloadFieldsRef::Shape),
            PayloadLocator::Record { owner, index } => pool
                .get(owner)?
                .instance_overrides
                .as_ref()?
                .records
                .get(index)
                .map(PayloadFieldsRef::Record),
        }
    }

    fn advance(&mut self, pool: &dyn ShapeSource) -> Option<PayloadFieldsStep> {
        use crate::export::pdf::{
            paint_payload_bytes, path_payload_header_bytes, prop_value_payload_bytes,
            sub_path_payload_bytes, text_paragraph_payload_header_bytes,
            text_payload_header_bytes, text_span_payload_bytes, vec_storage,
        };
        let fields = self.fields(pool)?;
        let (fills, strokes, effects_len, points_len, path, text, values, initial_extra) =
            match fields {
                PayloadFieldsRef::Shape(shape) => (
                    shape.fills.as_slice(),
                    shape.strokes.as_slice(),
                    shape.effects.len(),
                    shape.points.as_ref().map(|points| points.points.len()),
                    shape.path.as_ref(),
                    shape.text.as_ref(),
                    shape.component_props.as_deref(),
                    std::mem::size_of::<Shape>().checked_add(vec_storage::<
                        crate::scene::shape::InstanceNodeOverride,
                    >(
                        shape
                            .instance_overrides
                            .as_ref()
                            .map(|overrides| overrides.records.len())
                            .unwrap_or(0),
                    )?)?,
                ),
                PayloadFieldsRef::Record(record) => (
                    record.fills.as_slice(),
                    record.strokes.as_slice(),
                    record.effects.len(),
                    record.points.as_ref().map(|points| points.points.len()),
                    record.path.as_ref(),
                    record.text.as_ref(),
                    record.component_props.as_deref(),
                    vec_storage::<u32>(record.scope.len())?,
                ),
            };
        if !self.initialized {
            self.initialized = true;
            let mut bytes = initial_extra
                .checked_add(vec_storage::<crate::scene::paint_data::Fill>(fills.len())?)?
                .checked_add(vec_storage::<crate::scene::paint_data::Stroke>(strokes.len())?)?
                .checked_add(vec_storage::<crate::scene::paint_data::Effect>(effects_len)?)?;
            if let Some(points_len) = points_len {
                bytes = bytes.checked_add(vec_storage::<(f32, f32)>(points_len)?)?;
            }
            if let Some(path) = path {
                bytes = bytes.checked_add(path_payload_header_bytes(path)?)?;
            }
            if let Some(text) = text {
                bytes = bytes.checked_add(text_payload_header_bytes(text)?)?;
            }
            if let Some(values) = values {
                bytes = bytes.checked_add(vec_storage::<(u32, crate::scene::shape::PropValue)>(
                    values.len(),
                )?)?;
            }
            return Some(PayloadFieldsStep::Inspected(bytes));
        }
        if let Some(fill) = fills.get(self.fill) {
            self.fill += 1;
            return Some(PayloadFieldsStep::Inspected(paint_payload_bytes(
                &fill.paint,
            )?));
        }
        if let Some(stroke) = strokes.get(self.stroke) {
            if let Some(sub_path_index) = self.stroke_path {
                let path = stroke.border_contour.as_ref()?;
                if let Some(sub_path) = path.sub_paths.get(sub_path_index) {
                    self.stroke_path = Some(sub_path_index + 1);
                    return Some(PayloadFieldsStep::Inspected(sub_path_payload_bytes(
                        sub_path,
                    )?));
                }
                self.stroke_path = None;
                self.stroke += 1;
                return Some(PayloadFieldsStep::Inspected(0));
            }
            let mut bytes = vec_storage::<f32>(stroke.dash.len())?
                .checked_add(paint_payload_bytes(&stroke.paint)?)?;
            if let Some(path) = stroke.border_contour.as_ref() {
                bytes = bytes.checked_add(path_payload_header_bytes(path)?)?;
                self.stroke_path = Some(0);
            } else {
                self.stroke += 1;
            }
            return Some(PayloadFieldsStep::Inspected(bytes));
        }
        if let Some(path) = path {
            if let Some(sub_path) = path.sub_paths.get(self.path) {
                self.path += 1;
                return Some(PayloadFieldsStep::Inspected(sub_path_payload_bytes(
                    sub_path,
                )?));
            }
        }
        if let Some(text) = text {
            if let Some(paragraph) = text.paragraphs.get(self.paragraph) {
                if !self.paragraph_initialized {
                    self.paragraph_initialized = true;
                    return Some(PayloadFieldsStep::Inspected(
                        text_paragraph_payload_header_bytes(paragraph)?,
                    ));
                }
                if let Some(span) = paragraph.spans.get(self.span) {
                    self.span += 1;
                    return Some(PayloadFieldsStep::Inspected(text_span_payload_bytes(span)?));
                }
                self.paragraph += 1;
                self.span = 0;
                self.paragraph_initialized = false;
                return Some(PayloadFieldsStep::Inspected(0));
            }
        }
        if let Some(values) = values {
            if let Some((_, value)) = values.get(self.value) {
                self.value += 1;
                return Some(PayloadFieldsStep::Inspected(prop_value_payload_bytes(value)));
            }
        }
        Some(PayloadFieldsStep::Complete)
    }
}

impl PayloadMeasureCursor {
    fn shape(id: u32) -> Self {
        Self {
            root_shape: Some(id),
            next_record: 0,
            fields: PayloadFieldsCursor::new(PayloadLocator::Shape(id)),
            bytes: 0,
        }
    }

    fn record(owner: u32, index: usize) -> Self {
        Self {
            root_shape: None,
            next_record: 0,
            fields: PayloadFieldsCursor::new(PayloadLocator::Record { owner, index }),
            bytes: 0,
        }
    }

    fn advance(&mut self, pool: &dyn ShapeSource) -> Option<PayloadMeasureStep> {
        match self.fields.advance(pool)? {
            PayloadFieldsStep::Inspected(bytes) => {
                self.bytes = self.bytes.checked_add(bytes)?;
                Some(PayloadMeasureStep::Inspected)
            }
            PayloadFieldsStep::Complete => {
                let Some(root) = self.root_shape else {
                    return Some(PayloadMeasureStep::Complete(self.bytes));
                };
                let records = pool
                    .get(root)?
                    .instance_overrides
                    .as_ref()
                    .map(|overrides| overrides.records.len())
                    .unwrap_or(0);
                if self.next_record < records {
                    self.fields = PayloadFieldsCursor::new(PayloadLocator::Record {
                        owner: root,
                        index: self.next_record,
                    });
                    self.next_record += 1;
                    Some(PayloadMeasureStep::Inspected)
                } else {
                    Some(PayloadMeasureStep::Complete(self.bytes))
                }
            }
        }
    }
}

#[derive(Clone)]
enum AdmittedOverrideLayer {
    Normalized(IndexedRecord),
    Body(IndexedRecord),
    Appearance { owner: u32, mask: u16 },
}

enum OccurrenceResolveStage {
    Collect,
    SourcePayload,
    Apply,
    Finish,
}

pub(crate) enum OccurrenceResolveStep<'a> {
    Inspected,
    Complete(Box<EffectiveOccurrence<'a>>),
}

pub(crate) struct OccurrenceResolveCursor {
    id: u32,
    scope: Option<OccurrenceScope>,
    stage: OccurrenceResolveStage,
    phase: usize,
    binding: usize,
    pending_layer: Option<AdmittedOverrideLayer>,
    pending_payload: Option<PayloadMeasureCursor>,
    layers: Vec<AdmittedOverrideLayer>,
    apply: usize,
    shape: Option<Shape>,
    values: Option<ComponentValuesSource>,
    normalized_text_source: Option<crate::render::text::OccurrenceTextSource>,
    value: usize,
    visible: Option<bool>,
    swap: Option<u32>,
    component_text: Option<usize>,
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

    #[cfg(test)]
    pub fn nested_scope(
        &mut self,
        pool: &dyn ShapeSource,
        request: NestedOccurrenceScope<'_>,
    ) -> Result<Option<OccurrenceScope>, SceneWalkError> {
        let Some(mut cursor) = self.begin_nested_scope(pool, request)? else {
            return Ok(None);
        };
        loop {
            match self.advance_nested_scope(pool, &mut cursor)? {
                NestedScopeStep::Inspected => {}
                NestedScopeStep::Complete(scope) => return Ok(scope),
            }
        }
    }

    pub(crate) fn begin_nested_scope(
        &mut self,
        pool: &dyn ShapeSource,
        request: NestedOccurrenceScope<'_>,
    ) -> Result<Option<NestedScopeCursor>, SceneWalkError> {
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
        let depth = request
            .parent
            .map(|context| context.depth.saturating_add(1))
            .unwrap_or(1);
        Ok(Some(NestedScopeCursor {
            owner: request.source_id,
            values: request.values,
            appearance: (mask != 0).then_some((request.root_id, mask, request.source_id)),
            inherited_body: request
                .parent
                .map(|_| (parent_scope, request.source_id, request.root_id)),
            parent_scope,
            scope: None,
            depth,
            record_index: 0,
            path_index: 0,
            record_scope: parent_scope,
        }))
    }

    pub(crate) fn advance_nested_scope(
        &mut self,
        pool: &dyn ShapeSource,
        cursor: &mut NestedScopeCursor,
    ) -> Result<NestedScopeStep, SceneWalkError> {
        let scope = match cursor.scope {
            Some(scope) => scope,
            None => {
                let scope = self.child_scope(cursor.parent_scope, cursor.owner)?;
                cursor.scope = Some(scope);
                cursor.record_scope = scope;
                return Ok(NestedScopeStep::Inspected);
            }
        };
        let records = pool
            .get(cursor.owner)
            .and_then(|shape| shape.instance_overrides.as_ref())
            .map(|overrides| overrides.records.as_slice())
            .unwrap_or(&[]);
        let Some(record) = records.get(cursor.record_index) else {
            return Ok(NestedScopeStep::Complete(Some(OccurrenceScope {
                values: cursor.values,
                appearance: cursor.appearance,
                inherited_body: cursor.inherited_body,
                scope,
                depth: cursor.depth,
            })));
        };
        if let Some(&source_id) = record.scope.get(cursor.path_index) {
            cursor.record_scope = self.child_scope(cursor.record_scope, source_id)?;
            cursor.path_index += 1;
            return Ok(NestedScopeStep::Inspected);
        }
        self.spend(1)?;
        self.reserve_metadata(
            std::mem::size_of::<IndexedRecord>() + 3 * std::mem::size_of::<usize>(),
        )?;
        self.records
            .try_reserve(1)
            .map_err(|_| SceneWalkError::Limit)?;
        let entry = self
            .records
            .entry((cursor.record_scope, record.source_id))
            .or_default();
        if entry
            .last()
            .is_none_or(|binding| binding.depth != cursor.depth)
        {
            entry.try_reserve(1).map_err(|_| SceneWalkError::Limit)?;
            entry.push(IndexedRecord {
                owner: cursor.owner,
                index: cursor.record_index,
                depth: cursor.depth,
            });
        }
        cursor.record_index += 1;
        cursor.path_index = 0;
        cursor.record_scope = scope;
        Ok(NestedScopeStep::Inspected)
    }

    #[cfg(test)]
    pub fn resolve<'a>(
        &mut self,
        pool: &'a dyn ShapeSource,
        id: u32,
        _source: &'a Shape,
        scope: Option<&OccurrenceScope>,
    ) -> Result<EffectiveOccurrence<'a>, SceneWalkError> {
        let mut cursor = self.begin_resolve(id, scope.cloned());
        loop {
            match self.advance_resolve(pool, &mut cursor)? {
                OccurrenceResolveStep::Inspected => {}
                OccurrenceResolveStep::Complete(occurrence) => return Ok(*occurrence),
            }
        }
    }

    pub(crate) fn begin_resolve(
        &self,
        id: u32,
        scope: Option<OccurrenceScope>,
    ) -> OccurrenceResolveCursor {
        OccurrenceResolveCursor {
            id,
            values: scope.as_ref().map(|scope| scope.values),
            scope,
            stage: OccurrenceResolveStage::Collect,
            phase: 0,
            binding: 0,
            pending_layer: None,
            pending_payload: None,
            layers: Vec::new(),
            apply: 0,
            shape: None,
            normalized_text_source: None,
            value: 0,
            visible: None,
            swap: None,
            component_text: None,
        }
    }

    fn retain_admitted_layer(
        &mut self,
        cursor: &mut OccurrenceResolveCursor,
        bytes: usize,
    ) -> Result<(), SceneWalkError> {
        let layer = cursor.pending_layer.take().ok_or(SceneWalkError::Limit)?;
        self.reserve_metadata(bytes)?;
        self.reserve_metadata(
            std::mem::size_of::<AdmittedOverrideLayer>() + 3 * std::mem::size_of::<usize>(),
        )?;
        cursor
            .layers
            .try_reserve(1)
            .map_err(|_| SceneWalkError::Limit)?;
        cursor.layers.push(layer);
        Ok(())
    }

    pub(crate) fn advance_resolve<'a>(
        &mut self,
        pool: &'a dyn ShapeSource,
        cursor: &mut OccurrenceResolveCursor,
    ) -> Result<OccurrenceResolveStep<'a>, SceneWalkError> {
        let source = pool.get(cursor.id).ok_or(SceneWalkError::Limit)?;
        let Some(scope) = cursor.scope.as_ref() else {
            self.spend(1)?;
            return Ok(OccurrenceResolveStep::Complete(Box::new(EffectiveOccurrence {
                shape: Cow::Borrowed(source),
                visible: source.visible,
                variant: matches!(source.kind, Kind::Instance)
                    .then_some(source.instance_variant)
                    .flatten(),
                text_source: crate::render::text::OccurrenceTextSource::Base { node: cursor.id },
                component_text: None,
                values: ComponentValuesSource::Shape(cursor.id),
            })));
        };

        if matches!(cursor.stage, OccurrenceResolveStage::Collect) {
            if let Some(payload) = cursor.pending_payload.as_mut() {
                self.spend(1)?;
                match payload.advance(pool).ok_or(SceneWalkError::Limit)? {
                    PayloadMeasureStep::Inspected => {
                        return Ok(OccurrenceResolveStep::Inspected);
                    }
                    PayloadMeasureStep::Complete(bytes) => {
                        cursor.pending_payload = None;
                        self.retain_admitted_layer(cursor, bytes)?;
                        return Ok(OccurrenceResolveStep::Inspected);
                    }
                }
            }

            let Some(&phase) = OrderedOverridePhase::ALL.get(cursor.phase) else {
                cursor.stage = OccurrenceResolveStage::SourcePayload;
                return Ok(OccurrenceResolveStep::Inspected);
            };
            if phase == OrderedOverridePhase::Appearance {
                cursor.phase += 1;
                self.spend(1)?;
                if let Some((root_id, mask, owner)) = scope.appearance {
                    if cursor.id == root_id {
                        cursor.pending_layer =
                            Some(AdmittedOverrideLayer::Appearance { owner, mask });
                        cursor.pending_payload = Some(PayloadMeasureCursor::shape(owner));
                    }
                }
                return Ok(OccurrenceResolveStep::Inspected);
            }

            let key = match phase {
                OrderedOverridePhase::Inherited | OrderedOverridePhase::Current => {
                    Some((scope.scope, cursor.id))
                }
                OrderedOverridePhase::Body => scope.inherited_body.and_then(
                    |(parent_scope, source_id, root_id)| {
                        (cursor.id == root_id).then_some((parent_scope, source_id))
                    },
                ),
                OrderedOverridePhase::Appearance => unreachable!(),
            };
            let binding = key
                .and_then(|key| self.records.get(&key))
                .and_then(|records| records.get(cursor.binding))
                .cloned();
            if let Some(binding) = binding {
                cursor.binding += 1;
                self.spend(1)?;
                let included = match phase {
                    OrderedOverridePhase::Inherited | OrderedOverridePhase::Body => {
                        binding.depth < scope.depth
                    }
                    OrderedOverridePhase::Current => binding.depth == scope.depth,
                    OrderedOverridePhase::Appearance => false,
                };
                if included {
                    cursor.pending_payload = Some(PayloadMeasureCursor::record(
                        binding.owner,
                        binding.index,
                    ));
                    cursor.pending_layer = Some(match phase {
                        OrderedOverridePhase::Body => AdmittedOverrideLayer::Body(binding),
                        OrderedOverridePhase::Inherited | OrderedOverridePhase::Current => {
                            AdmittedOverrideLayer::Normalized(binding)
                        }
                        OrderedOverridePhase::Appearance => unreachable!(),
                    });
                }
                return Ok(OccurrenceResolveStep::Inspected);
            }
            cursor.phase += 1;
            cursor.binding = 0;
            self.spend(1)?;
            return Ok(OccurrenceResolveStep::Inspected);
        }

        if matches!(cursor.stage, OccurrenceResolveStage::SourcePayload) {
            if cursor.layers.is_empty() {
                cursor.stage = OccurrenceResolveStage::Apply;
                return Ok(OccurrenceResolveStep::Inspected);
            }
            if cursor.pending_payload.is_none() {
                cursor.pending_payload = Some(PayloadMeasureCursor::shape(cursor.id));
            }
            self.spend(1)?;
            match cursor
                .pending_payload
                .as_mut()
                .and_then(|payload| payload.advance(pool))
                .ok_or(SceneWalkError::Limit)?
            {
                PayloadMeasureStep::Inspected => return Ok(OccurrenceResolveStep::Inspected),
                PayloadMeasureStep::Complete(bytes) => {
                    cursor.pending_payload = None;
                    self.reserve_metadata(bytes)?;
                    cursor.stage = OccurrenceResolveStage::Apply;
                    return Ok(OccurrenceResolveStep::Inspected);
                }
            }
        }

        if matches!(cursor.stage, OccurrenceResolveStage::Apply) {
            if let Some(layer) = cursor.layers.get(cursor.apply).cloned() {
                let values_source = cursor.values.unwrap_or(scope.values);
                let values = indexed_values(pool, values_source);
                let mut reduction = OverrideReduction {
                    shape: cursor.shape.take(),
                    values: ComponentValueBinding {
                        source: values_source,
                        values,
                    },
                    normalized_text_source: cursor.normalized_text_source,
                };
                match layer {
                    AdmittedOverrideLayer::Normalized(binding) => reduction.apply_normalized(
                        Some(source),
                        OverrideRecordLayer {
                            owner: binding.owner,
                            index: binding.index,
                            record: indexed_record(pool, &binding)?,
                        },
                        false,
                    ),
                    AdmittedOverrideLayer::Body(binding) => reduction.apply_body(
                        Some(source),
                        indexed_record(pool, &binding)?,
                    ),
                    AdmittedOverrideLayer::Appearance { owner, mask } => {
                        let appearance = pool.get(owner).ok_or(SceneWalkError::Limit)?;
                        reduction.apply_appearance(
                            Some(source),
                            mask,
                            &appearance.fills,
                            &appearance.strokes,
                            &appearance.effects,
                        );
                    }
                }
                cursor.shape = reduction.shape;
                cursor.values = Some(reduction.values.source);
                cursor.normalized_text_source = reduction.normalized_text_source;
                cursor.apply += 1;
                self.spend(1)?;
                return Ok(OccurrenceResolveStep::Inspected);
            }
            cursor.stage = OccurrenceResolveStage::Finish;
            return Ok(OccurrenceResolveStep::Inspected);
        }

        let values = cursor.values.unwrap_or(scope.values);
        let value_slice = indexed_values(pool, values);
        let effective = cursor.shape.as_ref().unwrap_or(source);
        let visible_definition = effective.component_prop_refs.and_then(|refs| refs[0]);
        let text_definition = effective.component_prop_refs.and_then(|refs| refs[1]);
        let swap_definition = source.component_prop_refs.and_then(|refs| refs[2]);
        if let Some((candidate, value)) = value_slice.get(cursor.value) {
            use crate::scene::shape::PropValue;
            if cursor.visible.is_none() && Some(*candidate) == visible_definition {
                if let PropValue::Bool(value) = value {
                    cursor.visible = Some(*value);
                }
            }
            if cursor.swap.is_none() && Some(*candidate) == swap_definition {
                if let PropValue::Ref(target) = value {
                    if *target != 0 {
                        cursor.swap = Some(*target);
                    }
                }
            }
            if cursor.normalized_text_source.is_none()
                && cursor.component_text.is_none()
                && Some(*candidate) == text_definition
                && matches!(value, PropValue::Text(_))
            {
                cursor.component_text = Some(cursor.value);
            }
            cursor.value += 1;
            self.spend(1)?;
            return Ok(OccurrenceResolveStep::Inspected);
        }
        self.spend(1)?;
        let shape = cursor
            .shape
            .take()
            .map(Cow::Owned)
            .unwrap_or(Cow::Borrowed(source));
        let visible = cursor.visible.unwrap_or(shape.visible);
        let variant = matches!(shape.kind, Kind::Instance)
            .then(|| cursor.swap.or(shape.instance_variant))
            .flatten();
        let component_text = cursor.component_text.and_then(|index| {
            match &value_slice.get(index)?.1 {
                crate::scene::shape::PropValue::Text(value) => Some(value.as_str()),
                _ => None,
            }
        });
        let text_source = occurrence_text_source(
            cursor.id,
            text_definition,
            cursor.normalized_text_source,
            values,
            component_text.is_some(),
        );
        Ok(OccurrenceResolveStep::Complete(Box::new(EffectiveOccurrence {
            shape,
            visible,
            variant,
            text_source,
            component_text,
            values,
        })))
    }
}

fn indexed_values(
    pool: &dyn ShapeSource,
    source: ComponentValuesSource,
) -> &[(u32, crate::scene::shape::PropValue)] {
    match source {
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
    }
}

fn indexed_record<'a>(
    pool: &'a dyn ShapeSource,
    binding: &IndexedRecord,
) -> Result<&'a crate::scene::shape::InstanceNodeOverride, SceneWalkError> {
    pool.get(binding.owner)
        .and_then(|owner| owner.instance_overrides.as_ref())
        .and_then(|overrides| overrides.records.get(binding.index))
        .ok_or(SceneWalkError::Limit)
}
