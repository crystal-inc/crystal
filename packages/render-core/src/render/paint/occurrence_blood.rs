//! Scalar occurrence continuations and resource-locator merges. Typed scene
//! payloads and allocation admission remain borrowed from the Rust mirror.

use super::*;
use crate::scene::shape::{InstanceNodeOverride, PropValue};

#[repr(C)]
pub(super) struct Progress {
    binding: u64,
    value: u64,
    text_index: u64,
    payload_layer: u64,
    swap: u32,
    phase: u8,
    stage: u8,
    property_visible: u8,
    source_payload_started: bool,
}

impl Progress {
    pub(super) fn new() -> Self {
        Self {
            binding: 0,
            value: 0,
            text_index: u64::MAX,
            payload_layer: 0,
            swap: 0,
            phase: 0,
            stage: 0,
            property_visible: 0,
            source_payload_started: false,
        }
    }

    pub(super) fn selected_text(&self) -> Option<usize> {
        (self.text_index != u64::MAX).then_some(self.text_index as usize)
    }

    pub(super) fn selected_swap(&self) -> Option<u32> {
        (self.swap != 0).then_some(self.swap)
    }
}

#[repr(C)]
struct Definition {
    id: u32,
    present: bool,
}

impl From<Option<u32>> for Definition {
    fn from(value: Option<u32>) -> Self {
        Self {
            id: value.unwrap_or_default(),
            present: value.is_some(),
        }
    }
}

#[repr(C)]
#[derive(Default)]
struct Property {
    definition: u32,
    target: u32,
    kind: u8,
    boolean: bool,
    present: bool,
}

impl From<&(u32, PropValue)> for Property {
    fn from((definition, value): &(u32, PropValue)) -> Self {
        let mut property = Self {
            definition: *definition,
            present: true,
            ..Self::default()
        };
        match value {
            PropValue::Bool(value) => {
                property.kind = 1;
                property.boolean = *value;
            }
            PropValue::Ref(target) => {
                property.kind = 2;
                property.target = *target;
            }
            PropValue::Text(_) => property.kind = 3,
        }
        property
    }
}

unsafe extern "C" {
    fn crystal_paint_occurrence_core_step(
        cursor: *mut Progress,
        scope_depth: u32,
        binding_depth: u32,
        has_binding: bool,
        appearance: bool,
    ) -> u8;
    fn crystal_paint_occurrence_reference_step(
        cursor: *mut Progress,
        property: *const Property,
        visibility: *const Definition,
        text: *const Definition,
        swap: *const Definition,
        normalized_text: bool,
        core_visible: bool,
    ) -> u8;
    fn crystal_paint_occurrence_payload_step(cursor: *mut Progress, layer_count: u64) -> u8;
    fn crystal_paint_occurrence_apply(fields: *mut Fields, patch: *const Patch) -> u8;
}

pub(super) fn advance_scoped<'a>(
    resolver: &mut OccurrenceResolver,
    pool: &'a dyn ShapeSource,
    cursor: &mut OccurrenceResolveCursor,
    source: &'a Shape,
    scope: &OccurrenceScope,
) -> Result<OccurrenceResolveStep<'a>, SceneWalkError> {
    match cursor.progress.stage {
        0 => collect_core(resolver, pool, cursor, scope),
        1 => reference_step(resolver, pool, cursor, source, scope),
        2 => payload_step(resolver, pool, cursor, source, scope),
        _ => unreachable!("occurrence stage"),
    }
}

fn collect_core<'a>(
    resolver: &mut OccurrenceResolver,
    pool: &'a dyn ShapeSource,
    cursor: &mut OccurrenceResolveCursor,
    scope: &OccurrenceScope,
) -> Result<OccurrenceResolveStep<'a>, SceneWalkError> {
    let key = match cursor.progress.phase {
        0 | 3 => Some((scope.scope, cursor.id)),
        1 => scope
            .inherited_body
            .and_then(|(parent, owner, root)| (cursor.id == root).then_some((parent, owner))),
        _ => None,
    };
    let binding = key
        .and_then(|key| resolver.records.get(&key))
        .and_then(|records| records.get(cursor.progress.binding as usize))
        .cloned();
    let appearance = scope.appearance.filter(|(root, _, _)| cursor.id == *root);
    // SAFETY: cursor is exclusively borrowed and all other arguments are scalars.
    let action = crate::blood::checked(|| unsafe {
        crystal_paint_occurrence_core_step(
            &mut cursor.progress,
            scope.depth,
            binding.as_ref().map_or(0, |row| row.depth),
            binding.is_some(),
            appearance.is_some(),
        )
    });
    if action == 0 {
        return Ok(OccurrenceResolveStep::Inspected);
    }
    resolver.spend(1)?;
    let layer = match action {
        1 => None,
        2 => Some(AdmittedOverrideLayer::Normalized(
            binding.expect("normalized binding"),
        )),
        3 => Some(AdmittedOverrideLayer::Body(binding.expect("body binding"))),
        4 => {
            let (_, mask, owner) = appearance.expect("appearance binding");
            Some(AdmittedOverrideLayer::Appearance { owner, mask })
        }
        _ => unreachable!("occurrence binding action"),
    };
    if let Some(layer) = layer {
        apply_resource_layer(pool, cursor, &layer)?;
        resolver.retain_admitted_layer(cursor, layer)?;
    }
    Ok(OccurrenceResolveStep::Inspected)
}

fn reference_step<'a>(
    resolver: &mut OccurrenceResolver,
    pool: &'a dyn ShapeSource,
    cursor: &mut OccurrenceResolveCursor,
    source: &'a Shape,
    scope: &OccurrenceScope,
) -> Result<OccurrenceResolveStep<'a>, SceneWalkError> {
    let values = cursor.values.unwrap_or(scope.values);
    let property = indexed_values(pool, values)
        .get(cursor.progress.value as usize)
        .map_or_else(Property::default, Property::from);
    let visible = Definition::from(cursor.component_prop_refs.and_then(|refs| refs[0]));
    let text = Definition::from(cursor.component_prop_refs.and_then(|refs| refs[1]));
    let swap = Definition::from(source.component_prop_refs.and_then(|refs| refs[2]));
    // SAFETY: all inputs are initialized and disjoint from the exclusive cursor.
    let action = crate::blood::checked(|| unsafe {
        crystal_paint_occurrence_reference_step(
            &mut cursor.progress,
            &property,
            &visible,
            &text,
            &swap,
            cursor.normalized_text_source.is_some(),
            cursor.core_visible,
        )
    });
    resolver.spend(1)?;
    if action == 1 {
        complete_occurrence(pool, cursor, source, values, false)
    } else {
        debug_assert!(matches!(action, 0 | 2));
        Ok(OccurrenceResolveStep::Inspected)
    }
}

fn payload_step<'a>(
    resolver: &mut OccurrenceResolver,
    pool: &'a dyn ShapeSource,
    cursor: &mut OccurrenceResolveCursor,
    source: &'a Shape,
    scope: &OccurrenceScope,
) -> Result<OccurrenceResolveStep<'a>, SceneWalkError> {
    if cursor.pending_payload.is_none() {
        let index = cursor.progress.payload_layer as usize;
        // SAFETY: cursor is exclusively borrowed and the layer count is a scalar.
        let action = crate::blood::checked(|| unsafe {
            crystal_paint_occurrence_payload_step(&mut cursor.progress, cursor.layers.len() as u64)
        });
        cursor.pending_payload = Some(match action {
            0 => {
                let values = cursor.values.unwrap_or(scope.values);
                return complete_occurrence(pool, cursor, source, values, true);
            }
            1 => match &cursor.layers[index] {
                AdmittedOverrideLayer::Normalized(binding)
                | AdmittedOverrideLayer::Body(binding) => {
                    PendingPayload::record(binding.owner, binding.index)
                }
                AdmittedOverrideLayer::Appearance { owner, .. } => PendingPayload::shape(*owner),
            },
            2 => PendingPayload::shape(cursor.id),
            _ => unreachable!("occurrence payload action"),
        });
    }
    resolver.spend(1)?;
    if let PayloadMeasureStep::Complete(bytes) = cursor
        .pending_payload
        .as_mut()
        .and_then(|payload| payload.advance(pool))
        .ok_or(SceneWalkError::Limit)?
    {
        cursor.pending_payload = None;
        resolver.reserve_metadata(bytes)?;
    }
    Ok(OccurrenceResolveStep::Inspected)
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Locator {
    owner: u32,
    index: u64,
    record: bool,
}

impl From<ResourceFieldLocator> for Locator {
    fn from(source: ResourceFieldLocator) -> Self {
        match source {
            ResourceFieldLocator::Shape(owner) => Self {
                owner,
                index: 0,
                record: false,
            },
            ResourceFieldLocator::Record { owner, index } => Self {
                owner,
                index: index as u64,
                record: true,
            },
        }
    }
}

impl From<Locator> for ResourceFieldLocator {
    fn from(source: Locator) -> Self {
        if source.record {
            Self::Record {
                owner: source.owner,
                index: source.index as usize,
            }
        } else {
            Self::Shape(source.owner)
        }
    }
}

#[repr(C)]
struct Fields {
    image: Locator,
    fills: Locator,
    strokes: Locator,
    effects: Locator,
    points: Locator,
    path: Locator,
    text: Locator,
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    variant: u32,
    has_variant: bool,
    visible: bool,
    clips: bool,
}

#[repr(C)]
#[derive(Default)]
struct Patch {
    source: Locator,
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    variant: u32,
    layer: u8,
    has_variant: bool,
    visible: bool,
    clips: bool,
    set_x: bool,
    set_y: bool,
    set_width: bool,
    set_height: bool,
    set_variant: bool,
    set_visible: bool,
    set_clip: bool,
    set_image: bool,
    set_fills: bool,
    set_strokes: bool,
    set_effects: bool,
    set_points: bool,
    set_path: bool,
    set_text: bool,
    normalized_text: bool,
    set_values: bool,
}

impl Patch {
    fn record(binding: &IndexedRecord, record: &InstanceNodeOverride, layer: u8) -> Self {
        let core = record.core_mask;
        let sections = record.section_mask;
        Self {
            source: Locator {
                owner: binding.owner,
                index: binding.index as u64,
                record: true,
            },
            layer,
            x: record.x,
            y: record.y,
            width: record.width,
            height: record.height,
            variant: record.instance_variant.unwrap_or_default(),
            has_variant: record.instance_variant.is_some(),
            visible: record.visible,
            clips: record.clip_content,
            set_x: core & INSTANCE_OVERRIDE_CORE_FLAG_X != 0,
            set_y: core & INSTANCE_OVERRIDE_CORE_FLAG_Y != 0,
            set_width: core & INSTANCE_OVERRIDE_CORE_FLAG_WIDTH != 0,
            set_height: core & INSTANCE_OVERRIDE_CORE_FLAG_HEIGHT != 0,
            set_variant: core & INSTANCE_OVERRIDE_CORE_FLAG_INSTANCE_VARIANT != 0,
            set_visible: core & INSTANCE_OVERRIDE_CORE_FLAG_VISIBLE != 0,
            set_clip: core & INSTANCE_OVERRIDE_CORE_FLAG_CLIP_CONTENT != 0,
            set_image: sections & SECTION_BIT_IMAGE != 0,
            set_fills: sections & SECTION_BIT_FILLS != 0,
            set_strokes: sections & SECTION_BIT_STROKES != 0,
            set_effects: sections & SECTION_BIT_EFFECTS != 0,
            set_points: sections & SECTION_BIT_POINTS != 0,
            set_path: sections & SECTION_BIT_PATH != 0,
            set_text: sections & SECTION_BIT_TEXT != 0,
            normalized_text: record.text.is_some(),
            set_values: sections & SECTION_BIT_COMPONENT_PROPS != 0,
        }
    }
}

fn apply_resource_layer(
    pool: &dyn ShapeSource,
    cursor: &mut OccurrenceResolveCursor,
    layer: &AdmittedOverrideLayer,
) -> Result<(), SceneWalkError> {
    let resources = cursor.resources.as_mut().ok_or(SceneWalkError::Limit)?;
    let (patch, props) = match layer {
        AdmittedOverrideLayer::Normalized(binding) => {
            let record = indexed_record(pool, binding)?;
            (
                Patch::record(binding, record, 0),
                record.component_prop_refs,
            )
        }
        AdmittedOverrideLayer::Body(binding) => {
            let record = indexed_record(pool, binding)?;
            (Patch::record(binding, record, 1), None)
        }
        AdmittedOverrideLayer::Appearance { owner, mask } => {
            pool.get(*owner).ok_or(SceneWalkError::Limit)?;
            (
                Patch {
                    source: ResourceFieldLocator::Shape(*owner).into(),
                    layer: 2,
                    set_fills: mask & SECTION_BIT_FILLS != 0,
                    set_strokes: mask & SECTION_BIT_STROKES != 0,
                    set_effects: mask & SECTION_BIT_EFFECTS != 0,
                    ..Patch::default()
                },
                None,
            )
        }
    };
    let mut fields = Fields {
        image: resources.image.into(),
        fills: resources.fills.into(),
        strokes: resources.strokes.into(),
        effects: resources.effects.into(),
        points: resources.points.into(),
        path: resources.path.into(),
        text: resources.text.into(),
        x: resources.local.x,
        y: resources.local.y,
        width: resources.local.w,
        height: resources.local.h,
        variant: cursor.core_variant.unwrap_or_default(),
        has_variant: cursor.core_variant.is_some(),
        visible: cursor.core_visible,
        clips: resources.clips,
    };
    // SAFETY: the initialized ABI records are live and disjoint.
    let bindings =
        crate::blood::checked(|| unsafe { crystal_paint_occurrence_apply(&mut fields, &patch) });
    resources.image = fields.image.into();
    resources.fills = fields.fills.into();
    resources.strokes = fields.strokes.into();
    resources.effects = fields.effects.into();
    resources.points = fields.points.into();
    resources.path = fields.path.into();
    resources.text = fields.text.into();
    resources.local.x = fields.x;
    resources.local.y = fields.y;
    resources.local.w = fields.width;
    resources.local.h = fields.height;
    resources.clips = fields.clips;
    cursor.core_visible = fields.visible;
    cursor.core_variant = fields.has_variant.then_some(fields.variant);
    if bindings & 1 != 0 {
        cursor.normalized_text_source =
            Some(crate::render::text::OccurrenceTextSource::Normalized {
                owner: patch.source.owner,
                record: u32::try_from(patch.source.index).unwrap_or(u32::MAX),
            });
    }
    if bindings & 2 != 0 {
        cursor.component_prop_refs = props;
        cursor.values = Some(ComponentValuesSource::Record {
            owner: patch.source.owner,
            index: patch.source.index as usize,
        });
    }
    Ok(())
}
