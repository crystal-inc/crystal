use std::collections::HashMap;

use crate::delta::generated_layout_v2::{
    INSTANCE_OVERRIDE_CORE_FLAG_CLIP_CONTENT, INSTANCE_OVERRIDE_CORE_FLAG_HEIGHT,
    INSTANCE_OVERRIDE_CORE_FLAG_INSTANCE_VARIANT, INSTANCE_OVERRIDE_CORE_FLAG_VISIBLE,
    INSTANCE_OVERRIDE_CORE_FLAG_WIDTH, INSTANCE_OVERRIDE_CORE_FLAG_X,
    INSTANCE_OVERRIDE_CORE_FLAG_Y, SECTION_BIT_COMPONENT_PROPS, SECTION_BIT_EFFECTS,
    SECTION_BIT_FILLS, SECTION_BIT_IMAGE, SECTION_BIT_PATH, SECTION_BIT_POINTS,
    SECTION_BIT_STROKES, SECTION_BIT_TEXT,
};
use crate::scene::resource_accounting::{PayloadMeasureCursor, PayloadMeasureStep};
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::{SceneWalkError, ShapeSource, SCENE_WALK_VISIT_LIMIT};

#[cfg(not(feature = "blood"))]
use super::OrderedOverridePhase;
use super::{occurrence_text_source, ComponentValuesSource};

#[cfg(feature = "blood")]
#[path = "occurrence_blood.rs"]
mod blood;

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

#[derive(Clone, Copy)]
enum ResourceFieldLocator {
    Shape(u32),
    Record { owner: u32, index: usize },
}

#[derive(Clone)]
pub(crate) struct EffectiveOccurrenceResources {
    image: ResourceFieldLocator,
    fills: ResourceFieldLocator,
    strokes: ResourceFieldLocator,
    effects: ResourceFieldLocator,
    points: ResourceFieldLocator,
    path: ResourceFieldLocator,
    pub(crate) clips: bool,
    text: ResourceFieldLocator,
    local: crate::scene::modifiers::EffectiveLocal,
}

impl EffectiveOccurrenceResources {
    fn source(id: u32, shape: &Shape) -> Self {
        let source = ResourceFieldLocator::Shape(id);
        Self {
            image: source,
            fills: source,
            strokes: source,
            effects: source,
            points: source,
            path: source,
            clips: shape.clip_content,
            text: source,
            local: crate::scene::modifiers::EffectiveLocal::from_shape(shape),
        }
    }

    fn record(
        pool: &dyn ShapeSource,
        locator: ResourceFieldLocator,
    ) -> Option<&crate::scene::shape::InstanceNodeOverride> {
        let ResourceFieldLocator::Record { owner, index } = locator else {
            return None;
        };
        pool.get(owner)?
            .instance_overrides
            .as_ref()?
            .records
            .get(index)
    }

    /// One bounded image/fill inspection, shared by live and export preparation.
    /// Outer None means the slots are exhausted; inner None is a non-image slot.
    pub(crate) fn image_slot<'a>(
        &self,
        pool: &'a dyn ShapeSource,
        slot: usize,
    ) -> Option<Option<&'a crate::scene::paint_data::ImageRef>> {
        if slot == 0 {
            return Some(self.image(pool));
        }
        self.fills(pool)?
            .get(slot - 1)
            .map(|fill| match &fill.paint {
                crate::scene::paint_data::Paint::Image { image } if fill.visible => Some(image),
                _ => None,
            })
    }

    pub(crate) fn image<'a>(
        &self,
        pool: &'a dyn ShapeSource,
    ) -> Option<&'a crate::scene::paint_data::ImageRef> {
        match self.image {
            ResourceFieldLocator::Shape(id) => pool.get(id)?.image.as_ref(),
            locator => Self::record(pool, locator)?.image.as_ref(),
        }
    }

    pub(crate) fn fills<'a>(
        &self,
        pool: &'a dyn ShapeSource,
    ) -> Option<&'a [crate::scene::paint_data::Fill]> {
        match self.fills {
            ResourceFieldLocator::Shape(id) => Some(pool.get(id)?.fills.as_slice()),
            locator => Some(Self::record(pool, locator)?.fills.as_slice()),
        }
    }

    pub(crate) fn strokes<'a>(
        &self,
        pool: &'a dyn ShapeSource,
    ) -> Option<&'a [crate::scene::paint_data::Stroke]> {
        match self.strokes {
            ResourceFieldLocator::Shape(id) => Some(pool.get(id)?.strokes.as_slice()),
            locator => Some(Self::record(pool, locator)?.strokes.as_slice()),
        }
    }

    pub(crate) fn paint_reach<'a>(
        &self,
        pool: &'a dyn ShapeSource,
        shape: &'a Shape,
    ) -> Option<crate::render::effects::PaintReach<'a>> {
        let effects = match self.effects {
            ResourceFieldLocator::Shape(id) => &pool.get(id)?.effects,
            locator => &Self::record(pool, locator)?.effects,
        };
        let points = match self.points {
            ResourceFieldLocator::Shape(id) => pool.get(id)?.points.as_ref(),
            locator => Self::record(pool, locator)?.points.as_ref(),
        };
        Some(crate::render::effects::PaintReach {
            kind: &shape.kind,
            strokes: self.strokes(pool)?,
            effects,
            points,
        })
    }

    /// The occurrence's authored contour: its override's path, else the source's.
    pub(crate) fn path<'a>(
        &self,
        pool: &'a dyn ShapeSource,
    ) -> Option<&'a crate::scene::paint_data::PathData> {
        match self.path {
            ResourceFieldLocator::Shape(id) => pool.get(id)?.path.as_ref(),
            locator => Self::record(pool, locator)?.path.as_ref(),
        }
    }

    pub(crate) fn text<'a>(
        &self,
        pool: &'a dyn ShapeSource,
    ) -> Option<&'a crate::text::doc::TextData> {
        match self.text {
            ResourceFieldLocator::Shape(id) => pool.get(id)?.text.as_ref(),
            locator => Self::record(pool, locator)?.text.as_ref(),
        }
    }

    pub(crate) fn local(
        &self,
        id: u32,
        modifiers: &crate::scene::modifiers::Modifiers,
    ) -> crate::scene::modifiers::EffectiveLocal {
        modifiers.apply_local(id, self.local)
    }

    pub(crate) fn text_box(
        &self,
        id: u32,
        modifiers: &crate::scene::modifiers::Modifiers,
    ) -> (f32, f32) {
        let local = self.local(id, modifiers);
        (local.w, local.h)
    }
    /// Prove equivalence to this source's base paragraph without inspecting any
    /// stroke or text payload. A different locator is conservatively distinct.
    /// This only selects the paragraph owner; base readiness/font validation
    /// remains with the existing base layout batch.
    pub(crate) fn uses_base_text_layout(
        &self,
        pool: &dyn ShapeSource,
        modifiers: &crate::scene::modifiers::Modifiers,
        node: u32,
        source: crate::render::text::OccurrenceTextSource,
    ) -> bool {
        if !matches!(source, crate::render::text::OccurrenceTextSource::Base { node: id } if id == node)
            || !matches!(self.text, ResourceFieldLocator::Shape(id) if id == node)
            || !matches!(self.strokes, ResourceFieldLocator::Shape(id) if id == node)
        {
            return false;
        }
        let Some(base) = pool.get(node) else {
            return false;
        };
        let Some(text) = base.text.as_ref() else {
            return false;
        };
        let effective = self.local(node, modifiers);
        let effective_box = crate::render::text::effective_layout_box(
            text.auto_resize,
            (effective.w, effective.h),
            None,
        );
        let base_box = crate::render::text::effective_layout_box(
            text.auto_resize,
            (base.w, base.h),
            modifiers.box_dims(node),
        );
        // Identical text/stroke locators prove the already-selected effective
        // stroke and base stroke are identical, including first-non-solid rules.
        effective_box.0.to_bits() == base_box.0.to_bits()
            && effective_box.1.to_bits() == base_box.1.to_bits()
    }
}

pub(crate) struct EffectiveOccurrence<'a> {
    pub resources: EffectiveOccurrenceResources,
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

struct PendingPayload {
    locator: PayloadLocator,
    cursor: PayloadMeasureCursor,
}

impl PendingPayload {
    fn shape(id: u32) -> Self {
        Self {
            locator: PayloadLocator::Shape(id),
            cursor: PayloadMeasureCursor::shape(),
        }
    }

    fn record(owner: u32, index: usize) -> Self {
        Self {
            locator: PayloadLocator::Record { owner, index },
            cursor: PayloadMeasureCursor::record(),
        }
    }

    fn advance(&mut self, pool: &dyn ShapeSource) -> Option<PayloadMeasureStep> {
        match self.locator {
            PayloadLocator::Shape(id) => self.cursor.advance_shape(pool.get(id)?),
            PayloadLocator::Record { owner, index } => self.cursor.advance_record(
                pool.get(owner)?
                    .instance_overrides
                    .as_ref()?
                    .records
                    .get(index)?,
            ),
        }
    }
}

#[derive(Clone)]
enum AdmittedOverrideLayer {
    Normalized(IndexedRecord),
    Body(IndexedRecord),
    Appearance { owner: u32, mask: u16 },
}

#[cfg(not(feature = "blood"))]
enum OccurrenceResolveStage {
    CollectCore,
    ResolveReferences,
    Payload,
}

pub(crate) enum OccurrenceResolveStep<'a> {
    Inspected,
    Complete(Box<EffectiveOccurrence<'a>>),
}

pub(crate) struct OccurrenceResolveCursor {
    id: u32,
    scope: Option<OccurrenceScope>,
    #[cfg(feature = "blood")]
    progress: blood::Progress,
    #[cfg(not(feature = "blood"))]
    stage: OccurrenceResolveStage,
    #[cfg(not(feature = "blood"))]
    phase: usize,
    #[cfg(not(feature = "blood"))]
    binding: usize,
    pending_payload: Option<PendingPayload>,
    layers: Vec<AdmittedOverrideLayer>,
    #[cfg(not(feature = "blood"))]
    payload_layer: usize,
    #[cfg(not(feature = "blood"))]
    source_payload_started: bool,
    resources: Option<EffectiveOccurrenceResources>,
    values: Option<ComponentValuesSource>,
    normalized_text_source: Option<crate::render::text::OccurrenceTextSource>,
    component_prop_refs: Option<[Option<u32>; 3]>,
    core_visible: bool,
    core_variant: Option<u32>,
    #[cfg(not(feature = "blood"))]
    value: usize,
    #[cfg(not(feature = "blood"))]
    property_visible: Option<bool>,
    #[cfg(not(feature = "blood"))]
    swap: Option<u32>,
    #[cfg(not(feature = "blood"))]
    component_text: Option<usize>,
}

impl OccurrenceResolveCursor {
    fn selected_component_text(&self) -> Option<usize> {
        #[cfg(not(feature = "blood"))]
        {
            self.component_text
        }
        #[cfg(feature = "blood")]
        {
            self.progress.selected_text()
        }
    }

    fn selected_swap(&self) -> Option<u32> {
        #[cfg(not(feature = "blood"))]
        {
            self.swap
        }
        #[cfg(feature = "blood")]
        {
            self.progress.selected_swap()
        }
    }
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
            #[cfg(feature = "blood")]
            progress: blood::Progress::new(),
            #[cfg(not(feature = "blood"))]
            stage: OccurrenceResolveStage::CollectCore,
            #[cfg(not(feature = "blood"))]
            phase: 0,
            #[cfg(not(feature = "blood"))]
            binding: 0,
            pending_payload: None,
            layers: Vec::new(),
            #[cfg(not(feature = "blood"))]
            payload_layer: 0,
            #[cfg(not(feature = "blood"))]
            source_payload_started: false,
            resources: None,
            normalized_text_source: None,
            component_prop_refs: None,
            core_visible: true,
            core_variant: None,
            #[cfg(not(feature = "blood"))]
            value: 0,
            #[cfg(not(feature = "blood"))]
            property_visible: None,
            #[cfg(not(feature = "blood"))]
            swap: None,
            #[cfg(not(feature = "blood"))]
            component_text: None,
        }
    }

    fn retain_admitted_layer(
        &mut self,
        cursor: &mut OccurrenceResolveCursor,
        layer: AdmittedOverrideLayer,
    ) -> Result<(), SceneWalkError> {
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
        if cursor.resources.is_none() {
            cursor.resources = Some(EffectiveOccurrenceResources::source(cursor.id, source));
            cursor.component_prop_refs = source.component_prop_refs;
            cursor.core_visible = source.visible;
            cursor.core_variant = source.instance_variant;
            if let Some(scope) = cursor.scope.as_ref() {
                // A lens can be inherited through thousands of unmodified
                // descendants. Skip the phase machine when none of its inputs
                // can change this occurrence. The scene visit is still charged.
                let body = scope.inherited_body.is_some_and(|(parent, owner, root)| {
                    cursor.id == root && self.records.contains_key(&(parent, owner))
                });
                let appearance = scope
                    .appearance
                    .is_some_and(|(root, _, _)| cursor.id == root);
                let references = source
                    .component_prop_refs
                    .is_some_and(|refs| refs.iter().any(Option::is_some))
                    && !indexed_values(pool, scope.values).is_empty();
                if !body
                    && !appearance
                    && !references
                    && !self.records.contains_key(&(scope.scope, cursor.id))
                {
                    self.spend(1)?;
                    let values = scope.values;
                    return complete_occurrence(pool, cursor, source, values, source.visible);
                }
            }
        }
        let Some(scope) = cursor.scope.as_ref() else {
            self.spend(1)?;
            return Ok(OccurrenceResolveStep::Complete(Box::new(
                EffectiveOccurrence {
                    resources: cursor.resources.take().ok_or(SceneWalkError::Limit)?,
                    visible: source.visible,
                    variant: matches!(source.kind, Kind::Instance)
                        .then_some(source.instance_variant)
                        .flatten(),
                    text_source: crate::render::text::OccurrenceTextSource::Base {
                        node: cursor.id,
                    },
                    component_text: None,
                    values: ComponentValuesSource::Shape(cursor.id),
                },
            )));
        };

        #[cfg(feature = "blood")]
        {
            let scope = scope.clone();
            blood::advance_scoped(self, pool, cursor, source, &scope)
        }
        #[cfg(not(feature = "blood"))]
        {
            if matches!(cursor.stage, OccurrenceResolveStage::CollectCore) {
                let Some(&phase) = OrderedOverridePhase::ALL.get(cursor.phase) else {
                    cursor.stage = OccurrenceResolveStage::ResolveReferences;
                    return Ok(OccurrenceResolveStep::Inspected);
                };
                if phase == OrderedOverridePhase::Appearance {
                    cursor.phase += 1;
                    self.spend(1)?;
                    if let Some((root_id, mask, owner)) = scope.appearance {
                        if cursor.id == root_id {
                            let layer = AdmittedOverrideLayer::Appearance { owner, mask };
                            apply_resource_layer(pool, cursor, &layer)?;
                            self.retain_admitted_layer(cursor, layer)?;
                        }
                    }
                    return Ok(OccurrenceResolveStep::Inspected);
                }

                let key = match phase {
                    OrderedOverridePhase::Inherited | OrderedOverridePhase::Current => {
                        Some((scope.scope, cursor.id))
                    }
                    OrderedOverridePhase::Body => {
                        scope
                            .inherited_body
                            .and_then(|(parent_scope, source_id, root_id)| {
                                (cursor.id == root_id).then_some((parent_scope, source_id))
                            })
                    }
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
                        let layer = match phase {
                            OrderedOverridePhase::Body => AdmittedOverrideLayer::Body(binding),
                            OrderedOverridePhase::Inherited | OrderedOverridePhase::Current => {
                                AdmittedOverrideLayer::Normalized(binding)
                            }
                            OrderedOverridePhase::Appearance => unreachable!(),
                        };
                        apply_resource_layer(pool, cursor, &layer)?;
                        self.retain_admitted_layer(cursor, layer)?;
                    }
                    return Ok(OccurrenceResolveStep::Inspected);
                }
                cursor.phase += 1;
                cursor.binding = 0;
                self.spend(1)?;
                return Ok(OccurrenceResolveStep::Inspected);
            }

            if matches!(cursor.stage, OccurrenceResolveStage::ResolveReferences) {
                let values = cursor.values.unwrap_or(scope.values);
                let value_slice = indexed_values(pool, values);
                let visible_definition = cursor.component_prop_refs.and_then(|refs| refs[0]);
                let text_definition = cursor.component_prop_refs.and_then(|refs| refs[1]);
                let swap_definition = source.component_prop_refs.and_then(|refs| refs[2]);
                if let Some((candidate, value)) = value_slice.get(cursor.value) {
                    use crate::scene::shape::PropValue;
                    if cursor.property_visible.is_none() && Some(*candidate) == visible_definition {
                        if let PropValue::Bool(value) = value {
                            cursor.property_visible = Some(*value);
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
                let visible = cursor.property_visible.unwrap_or(cursor.core_visible);
                if !visible {
                    return complete_occurrence(pool, cursor, source, values, false);
                }
                cursor.stage = OccurrenceResolveStage::Payload;
                return Ok(OccurrenceResolveStep::Inspected);
            }

            if cursor.pending_payload.is_none() {
                if let Some(layer) = cursor.layers.get(cursor.payload_layer) {
                    cursor.pending_payload = Some(match layer {
                        AdmittedOverrideLayer::Normalized(binding)
                        | AdmittedOverrideLayer::Body(binding) => {
                            PendingPayload::record(binding.owner, binding.index)
                        }
                        AdmittedOverrideLayer::Appearance { owner, .. } => {
                            PendingPayload::shape(*owner)
                        }
                    });
                    cursor.payload_layer += 1;
                } else if !cursor.source_payload_started && !cursor.layers.is_empty() {
                    cursor.pending_payload = Some(PendingPayload::shape(cursor.id));
                    cursor.source_payload_started = true;
                } else {
                    let values = cursor.values.unwrap_or(scope.values);
                    return complete_occurrence(pool, cursor, source, values, true);
                }
            }
            self.spend(1)?;
            match cursor
                .pending_payload
                .as_mut()
                .and_then(|payload| payload.advance(pool))
                .ok_or(SceneWalkError::Limit)?
            {
                PayloadMeasureStep::Inspected => Ok(OccurrenceResolveStep::Inspected),
                PayloadMeasureStep::Complete(bytes) => {
                    cursor.pending_payload = None;
                    self.reserve_metadata(bytes)?;
                    Ok(OccurrenceResolveStep::Inspected)
                }
            }
        }
    }
}

#[cfg(not(feature = "blood"))]
fn apply_resource_layer(
    pool: &dyn ShapeSource,
    cursor: &mut OccurrenceResolveCursor,
    layer: &AdmittedOverrideLayer,
) -> Result<(), SceneWalkError> {
    let resources = cursor.resources.as_mut().ok_or(SceneWalkError::Limit)?;
    match layer {
        AdmittedOverrideLayer::Normalized(binding) => {
            let record = indexed_record(pool, binding)?;
            let locator = ResourceFieldLocator::Record {
                owner: binding.owner,
                index: binding.index,
            };
            if record.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_VISIBLE != 0 {
                cursor.core_visible = record.visible;
            }
            if record.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_INSTANCE_VARIANT != 0 {
                cursor.core_variant = record.instance_variant;
            }
            if record.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_X != 0 {
                resources.local.x = record.x;
            }
            if record.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_Y != 0 {
                resources.local.y = record.y;
            }
            if record.section_mask & SECTION_BIT_POINTS != 0 {
                resources.points = locator;
            }
            if record.section_mask & SECTION_BIT_PATH != 0 {
                resources.path = locator;
            }
            if record.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_WIDTH != 0 {
                resources.local.w = record.width;
            }
            if record.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_HEIGHT != 0 {
                resources.local.h = record.height;
            }
            if record.section_mask & SECTION_BIT_IMAGE != 0 {
                resources.image = locator;
            }
            if record.section_mask & SECTION_BIT_EFFECTS != 0 {
                resources.effects = locator;
            }
            if record.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_CLIP_CONTENT != 0 {
                resources.clips = record.clip_content;
            }
            if record.section_mask & SECTION_BIT_FILLS != 0 {
                resources.fills = locator;
            }
            if record.section_mask & SECTION_BIT_STROKES != 0 {
                resources.strokes = locator;
            }
            if record.section_mask & SECTION_BIT_TEXT != 0 {
                resources.text = locator;
                if record.text.is_some() {
                    cursor.normalized_text_source =
                        Some(crate::render::text::OccurrenceTextSource::Normalized {
                            owner: binding.owner,
                            record: u32::try_from(binding.index).unwrap_or(u32::MAX),
                        });
                }
            }
            if record.section_mask & SECTION_BIT_COMPONENT_PROPS != 0 {
                cursor.component_prop_refs = record.component_prop_refs;
                cursor.values = Some(ComponentValuesSource::Record {
                    owner: binding.owner,
                    index: binding.index,
                });
            }
        }
        AdmittedOverrideLayer::Body(binding) => {
            let record = indexed_record(pool, binding)?;
            let locator = ResourceFieldLocator::Record {
                owner: binding.owner,
                index: binding.index,
            };
            if record.section_mask & SECTION_BIT_EFFECTS != 0 {
                resources.effects = locator;
            }
            if record.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_CLIP_CONTENT != 0 {
                resources.clips = record.clip_content;
            }
            if record.section_mask & SECTION_BIT_FILLS != 0 {
                resources.fills = locator;
            }
            if record.section_mask & SECTION_BIT_STROKES != 0 {
                resources.strokes = locator;
            }
        }
        AdmittedOverrideLayer::Appearance { owner, mask } => {
            pool.get(*owner).ok_or(SceneWalkError::Limit)?;
            let locator = ResourceFieldLocator::Shape(*owner);
            if mask & SECTION_BIT_EFFECTS != 0 {
                resources.effects = locator;
            }
            if mask & SECTION_BIT_FILLS != 0 {
                resources.fills = locator;
            }
            if mask & SECTION_BIT_STROKES != 0 {
                resources.strokes = locator;
            }
        }
    }
    Ok(())
}

fn complete_occurrence<'a>(
    pool: &'a dyn ShapeSource,
    cursor: &mut OccurrenceResolveCursor,
    source: &'a Shape,
    values: ComponentValuesSource,
    visible: bool,
) -> Result<OccurrenceResolveStep<'a>, SceneWalkError> {
    let value_slice = indexed_values(pool, values);
    let text_definition = cursor.component_prop_refs.and_then(|refs| refs[1]);
    let component_text =
        cursor
            .selected_component_text()
            .and_then(|index| match &value_slice.get(index)?.1 {
                crate::scene::shape::PropValue::Text(value) => Some(value.as_str()),
                _ => None,
            });
    let text_source = occurrence_text_source(
        cursor.id,
        text_definition,
        cursor.normalized_text_source,
        values,
        component_text.is_some(),
    );
    let variant = matches!(source.kind, Kind::Instance)
        .then(|| cursor.selected_swap().or(cursor.core_variant))
        .flatten();
    Ok(OccurrenceResolveStep::Complete(Box::new(
        EffectiveOccurrence {
            resources: cursor.resources.take().ok_or(SceneWalkError::Limit)?,
            visible,
            variant,
            text_source,
            component_text,
            values,
        },
    )))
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

#[cfg(test)]
mod bounded_base_equivalence_tests {
    use super::*;
    use crate::render::text::{OccurrenceComponentValuesSource, OccurrenceTextSource};
    use crate::scene::modifiers::Modifiers;
    use crate::scene::paint_data::AutoResize;
    use crate::scene::shapes_pool::ShapesPool;
    fn fixture(mode: AutoResize) -> (ShapesPool, EffectiveOccurrenceResources) {
        let shape = Shape {
            id: 1,
            kind: Kind::Text,
            w: 120.,
            h: 30.,
            text: Some(crate::text::doc::TextData {
                auto_resize: mode,
                ..Default::default()
            }),
            ..Shape::default()
        };
        let resources = EffectiveOccurrenceResources::source(1, &shape);
        let mut pool = ShapesPool::new();
        pool.upsert(shape);
        (pool, resources)
    }
    fn base() -> OccurrenceTextSource {
        OccurrenceTextSource::Base { node: 1 }
    }
    #[test]
    fn same_source_reuses_base_but_distinct_geometry_does_not() {
        let (pool, mut resources) = fixture(AutoResize::Fixed);
        let modifiers = Modifiers::new();
        assert!(resources.uses_base_text_layout(&pool, &modifiers, 1, base()));
        resources.local.w = 40.;
        assert!(!resources.uses_base_text_layout(&pool, &modifiers, 1, base()));
        resources.local.w = 120.;
        resources.local.h = 40.;
        assert!(!resources.uses_base_text_layout(&pool, &modifiers, 1, base()));
    }
    #[test]
    fn modifier_and_auto_width_normalize_through_shared_layout_box() {
        let (pool, mut resources) = fixture(AutoResize::Fixed);
        resources.local.w = 40.;
        let mut modifiers = Modifiers::new();
        modifiers.set_box(1, 0., 0., 80., 50., 0., 0., false);
        assert!(
            resources.uses_base_text_layout(&pool, &modifiers, 1, base()),
            "modifier wins both boxes"
        );
        let (pool, mut resources) = fixture(AutoResize::AutoWidth);
        resources.local.w = 40.;
        assert!(resources.uses_base_text_layout(&pool, &Modifiers::new(), 1, base()));
        resources.local.h = 50.;
        assert!(!resources.uses_base_text_layout(&pool, &Modifiers::new(), 1, base()));
    }
    #[test]
    fn different_stroke_or_text_locator_is_conservatively_distinct() {
        let (pool, mut resources) = fixture(AutoResize::Fixed);
        let modifiers = Modifiers::new();
        resources.strokes = ResourceFieldLocator::Record { owner: 2, index: 0 };
        assert!(!resources.uses_base_text_layout(&pool, &modifiers, 1, base()));
        resources.strokes = ResourceFieldLocator::Shape(2);
        assert!(!resources.uses_base_text_layout(&pool, &modifiers, 1, base()));
        resources.strokes = ResourceFieldLocator::Shape(1);
        resources.text = ResourceFieldLocator::Record { owner: 2, index: 0 };
        assert!(!resources.uses_base_text_layout(&pool, &modifiers, 1, base()));
    }
    #[test]
    fn normalized_component_and_mismatched_base_identity_remain_distinct() {
        let (pool, resources) = fixture(AutoResize::Fixed);
        let modifiers = Modifiers::new();
        for source in [
            OccurrenceTextSource::Normalized {
                owner: 2,
                record: 0,
            },
            OccurrenceTextSource::Component {
                values: OccurrenceComponentValuesSource::Shape { owner: 2 },
                definition: 7,
            },
            OccurrenceTextSource::Base { node: 2 },
        ] {
            assert!(!resources.uses_base_text_layout(&pool, &modifiers, 1, source));
        }
    }
    #[test]
    fn missing_base_input_never_counts_as_reuse() {
        let (mut pool, resources) = fixture(AutoResize::Fixed);
        let modifiers = Modifiers::new();
        let mut shape = pool.get(1).unwrap().clone();
        shape.text = None;
        pool.upsert(shape);
        assert!(!resources.uses_base_text_layout(&pool, &modifiers, 1, base()));
        pool.remove(1);
        assert!(!resources.uses_base_text_layout(&pool, &modifiers, 1, base()));
    }
    #[test]
    fn proof_uses_one_shape_lookup_no_hierarchy_or_version_scan() {
        struct Source {
            shape: Shape,
            gets: std::cell::Cell<usize>,
        }
        impl ShapeSource for Source {
            fn get(&self, id: u32) -> Option<&Shape> {
                self.gets.set(self.gets.get() + 1);
                (id == 1).then_some(&self.shape)
            }
            fn children_of(&self, _: u32) -> &[u32] {
                panic!("no traversal")
            }
            fn text_version(&self, _: u32) -> u64 {
                panic!("base validity stays with base batch")
            }
        }
        let (pool, _) = fixture(AutoResize::Fixed);
        let source = Source {
            shape: pool.get(1).unwrap().clone(),
            gets: std::cell::Cell::new(0),
        };
        let resources = EffectiveOccurrenceResources::source(1, &source.shape);
        assert!(resources.uses_base_text_layout(&source, &Modifiers::new(), 1, base()));
        assert_eq!(source.gets.get(), 1);
    }
    #[test]
    fn signed_zero_boxes_remain_distinct_like_layout_keys() {
        let (mut pool, mut resources) = fixture(AutoResize::Fixed);
        let mut shape = pool.get(1).unwrap().clone();
        shape.w = 0.0;
        pool.upsert(shape);
        resources.local.w = -0.0;
        assert!(!resources.uses_base_text_layout(&pool, &Modifiers::new(), 1, base()));
        resources.local.w = 0.0;
        assert!(resources.uses_base_text_layout(&pool, &Modifiers::new(), 1, base()));
    }

    #[test]
    fn same_source_preserves_first_eligible_non_solid_stroke_selection() {
        use crate::render::text::{
            text_stroke, TextStrokeSelectionCursor, TextStrokeSelectionStep,
        };
        use crate::scene::paint_data::{BlendMode, Paint, Stroke, StrokeCap, StrokePosition};

        let (mut pool, _) = fixture(AutoResize::Fixed);
        let mut shape = pool.get(1).unwrap().clone();
        let first = Stroke {
            visible: true,
            blend_mode: BlendMode::Normal,
            position: StrokePosition::Center,
            cap: StrokeCap::Butt,
            opacity: 1.0,
            width: 2.0,
            dash: Vec::new(),
            dash_phase: 0.0,
            paint: Paint::Linear {
                stops: Vec::new(),
                angle: 0.0,
                transform: None,
            },
            border_contour: None,
        };
        let mut second = first.clone();
        second.paint = Paint::Solid { rgba: 0xff00ffff };
        shape.strokes = vec![first, second];
        let resources = EffectiveOccurrenceResources::source(1, &shape);
        pool.upsert(shape);

        // The resource cursor and base layout share this existing selector.
        // An eligible non-solid stroke terminates selection before the solid.
        let effective_strokes = resources.strokes(&pool).unwrap();
        let base_strokes = &pool.get(1).unwrap().strokes;
        assert!(std::ptr::eq(effective_strokes, base_strokes.as_slice()));
        let mut selection = TextStrokeSelectionCursor::new();
        assert!(matches!(
            selection.advance(effective_strokes),
            TextStrokeSelectionStep::Inspected
        ));
        assert!(matches!(
            selection.advance(effective_strokes),
            TextStrokeSelectionStep::Complete(None)
        ));
        assert!(text_stroke(base_strokes).is_none());
        assert!(resources.uses_base_text_layout(&pool, &Modifiers::new(), 1, base()));
    }
}
