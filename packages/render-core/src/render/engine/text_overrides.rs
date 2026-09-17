#[cfg(test)]
use std::cell::Cell;
use std::collections::HashSet;

use crate::render::text::{
    effective_layout_box, layout_text, override_text_data, text_stroke, OccurrenceTextLayoutKey,
    OccurrenceTextSource, TextStroke,
};
use crate::render::OverrideContext;
use crate::scene::shape::{Kind, PropValue};
use crate::scene::shapes_pool::{
    SceneWalk, SceneWalkEvent, SceneWalkOptions, SceneWalkState, ShapeSource,
    SCENE_WALK_VISIT_LIMIT,
};
use crate::text::doc::TextData;
use crate::text::fonts::FontStore;

use super::{OverrideTextLayoutCache, RenderState};

#[cfg(test)]
thread_local! {
    static EXPORT_OVERRIDE_JOB_CLONES: Cell<usize> = const { Cell::new(0) };
    static EXPORT_OVERRIDE_JOB_LAYOUTS: Cell<usize> = const { Cell::new(0) };
}

#[cfg(test)]
#[allow(dead_code)]
pub(super) fn reset_export_override_job_touches_for_test() {
    EXPORT_OVERRIDE_JOB_CLONES.set(0);
    EXPORT_OVERRIDE_JOB_LAYOUTS.set(0);
}

#[cfg(test)]
#[allow(dead_code)]
pub(super) fn export_override_job_touches_for_test() -> (usize, usize) {
    (
        EXPORT_OVERRIDE_JOB_CLONES.get(),
        EXPORT_OVERRIDE_JOB_LAYOUTS.get(),
    )
}

pub(super) struct ExportOverrideTextJob {
    pub(super) node: u32,
    pub(super) key: OccurrenceTextLayoutKey,
    source: OccurrenceTextSource,
    box_w: f32,
    box_h: f32,
    version: u64,
    stroke: Option<TextStroke>,
    pub(super) working_bytes: usize,
}

/// ONE text occurrence to lay out: which node carries the text, the text
/// itself, the box it flows in, where its content comes from, and the stroke
/// that participates in its layout.
///
/// The layout key and the retained job are two answers about the SAME
/// occurrence, so they take the same description rather than restating its five
/// fields in two argument lists a caller could pass in two different orders.
pub(super) struct EffectiveOverrideTextOccurrence<'a> {
    pub(super) node: u32,
    pub(super) text: &'a TextData,
    pub(super) box_size: (f32, f32),
    pub(super) source: OccurrenceTextSource,
    pub(super) stroke: Option<TextStroke>,
}

/// The two halves of an occurrence's working-byte demand, kept separate because
/// they are admitted at different moments: `base` is the payload the caller has
/// ALREADY charged incrementally, while `component_text` is still borrowed from
/// the pinned scene and only its length participates before any clone.
pub(super) struct EffectiveOverrideTextWorkingBytes {
    pub(super) base: usize,
    pub(super) component_text: usize,
}

pub(super) fn effective_override_text_key(
    pool: &dyn ShapeSource,
    occurrence: &EffectiveOverrideTextOccurrence<'_>,
) -> Option<OccurrenceTextLayoutKey> {
    let (box_w, box_h) =
        effective_layout_box(occurrence.text.auto_resize, occurrence.box_size, None);
    Some(OccurrenceTextLayoutKey::new(
        pool.scene_revision(),
        occurrence.source,
        box_w,
        box_h,
        occurrence.stroke,
    ))
}

/// Build the retained locator after the caller has incrementally admitted the
/// base text payload. Component characters remain borrowed from the pinned
/// scene; only their byte length participates before any clone or layout.
#[allow(clippy::too_many_arguments)]
pub(super) fn effective_override_text_job_with_working_bytes(
    pool: &dyn ShapeSource,
    occurrence: &EffectiveOverrideTextOccurrence<'_>,
    working_bytes: EffectiveOverrideTextWorkingBytes,
) -> Option<ExportOverrideTextJob> {
    let (box_w, box_h) =
        effective_layout_box(occurrence.text.auto_resize, occurrence.box_size, None);
    let working_bytes = working_bytes
        .base
        .checked_add(working_bytes.component_text.checked_mul(768)?)?;
    Some(ExportOverrideTextJob {
        node: occurrence.node,
        key: effective_override_text_key(pool, occurrence)?,
        source: occurrence.source,
        box_w,
        box_h,
        version: pool.text_version(occurrence.node),
        stroke: occurrence.stroke,
        working_bytes,
    })
}

fn job_text_data(pool: &dyn ShapeSource, job: &ExportOverrideTextJob) -> Option<TextData> {
    let base = pool.get(job.node)?.text.as_ref()?;
    match job.source {
        OccurrenceTextSource::Base { .. } => Some(base.clone()),
        OccurrenceTextSource::Normalized { owner, record } => pool
            .get(owner)?
            .instance_overrides
            .as_ref()?
            .records
            .get(usize::try_from(record).ok()?)?
            .text
            .clone(),
        OccurrenceTextSource::Component { values, definition } => {
            let values = match values {
                crate::render::text::OccurrenceComponentValuesSource::Shape { owner } => {
                    pool.get(owner)?.component_props.as_deref()
                }
                crate::render::text::OccurrenceComponentValuesSource::Record { owner, record } => {
                    pool.get(owner)?
                        .instance_overrides
                        .as_ref()?
                        .records
                        .get(usize::try_from(record).ok()?)?
                        .component_props
                        .as_deref()
                }
            }?;
            let value = values.iter().find_map(|(candidate, value)| match value {
                PropValue::Text(value) if *candidate == definition => Some(value.as_str()),
                _ => None,
            })?;
            override_text_data(base, value)
        }
    }
}

pub(super) fn layout_effective_override_text_job(
    pool: &dyn ShapeSource,
    fonts: &FontStore,
    job: &ExportOverrideTextJob,
    destination: &mut OverrideTextLayoutCache,
) -> bool {
    let Some(data) = job_text_data(pool, job) else {
        return false;
    };
    #[cfg(test)]
    EXPORT_OVERRIDE_JOB_CLONES.set(EXPORT_OVERRIDE_JOB_CLONES.get() + 1);
    #[cfg(test)]
    EXPORT_OVERRIDE_JOB_LAYOUTS.set(EXPORT_OVERRIDE_JOB_LAYOUTS.get() + 1);
    destination.insert(
        (job.node, job.key),
        layout_text(fonts, &data, job.box_w, job.box_h, job.version, job.stroke),
    );
    true
}

/// Lay out character-property values for instances reachable from `roots`.
/// All logical reads go through the supplied source, so exports can use a pin.
pub(super) fn layout_override_text_for_source(
    pool: &dyn ShapeSource,
    fonts: &FontStore,
    roots: &[u32],
    destination: &mut OverrideTextLayoutCache,
) {
    let mut instances = Vec::new();
    let mut walk = SceneWalk::new(
        pool,
        roots,
        SceneWalkOptions {
            follow_instance_variants: true,
            visible_only: false,
        },
    );
    while let Ok(Some(event)) = walk.next_event() {
        let SceneWalkEvent::Enter(id) = event else {
            continue;
        };
        let Some(shape) = pool.get(id) else { continue };
        if shape.kind == Kind::Instance {
            instances.push(id);
        }
    }

    layout_override_text_for_instances(pool, fonts, &instances, destination);
}

/// Lay out character-property values for a caller-provided effective-visible
/// instance set. Raster export obtains this set from its bounded preparation
/// walk, avoiding a second traversal through branches that were already pruned.
pub(super) fn layout_override_text_for_instances(
    pool: &dyn ShapeSource,
    fonts: &FontStore,
    instances: &[u32],
    destination: &mut OverrideTextLayoutCache,
) {
    let mut jobs = Vec::new();
    let mut seen = HashSet::new();
    for &iid in instances {
        let Some(instance) = pool.get(iid) else {
            continue;
        };
        let Some(variant) = instance.instance_variant else {
            continue;
        };
        let Some(variant_source) = pool.get(variant) else {
            continue;
        };
        let overrides = OverrideContext::for_instance(instance, variant);
        let effective_variant = overrides
            .as_ref()
            .and_then(|context| context.apply_shape(variant, variant_source));
        let effective_variant = effective_variant.as_ref().unwrap_or(variant_source);
        if !overrides
            .as_ref()
            .map(|context| context.resolve_shape_visible(effective_variant))
            .unwrap_or(effective_variant.visible)
        {
            continue;
        }
        if let Some(normalized) = instance.instance_overrides.as_ref() {
            for (record_index, record) in normalized.records.iter().enumerate() {
                if record.text.is_none() {
                    continue;
                }
                let Some(source) = pool.get(record.source_id) else {
                    continue;
                };
                let effective = overrides
                    .as_ref()
                    .and_then(|context| context.apply_shape(record.source_id, source));
                let effective = effective.as_ref().unwrap_or(source);
                let Some(data) = effective.text.as_ref() else {
                    continue;
                };
                let (box_w, box_h) =
                    effective_layout_box(data.auto_resize, (effective.w, effective.h), None);
                let version = pool.text_version(record.source_id);
                let stroke = text_stroke(effective.strokes.as_slice());
                let occurrence_key = OccurrenceTextLayoutKey::new(
                    pool.scene_revision(),
                    OccurrenceTextSource::Normalized {
                        owner: iid,
                        record: u32::try_from(record_index).unwrap_or(u32::MAX),
                    },
                    box_w,
                    box_h,
                    stroke,
                );
                let key = (record.source_id, occurrence_key);
                seen.insert(key);
                if destination.get(&key).is_some_and(|cached| {
                    cached.version == version && cached.box_w == box_w && cached.box_h == box_h
                }) {
                    continue;
                }
                let source = OccurrenceTextSource::Normalized {
                    owner: iid,
                    record: u32::try_from(record_index).unwrap_or(u32::MAX),
                };
                jobs.push(ExportOverrideTextJob {
                    node: record.source_id,
                    key: occurrence_key,
                    source,
                    box_w,
                    box_h,
                    version,
                    stroke,
                    working_bytes: crate::render::text::text_layout_working_bytes(
                        data,
                        stroke.is_some(),
                    )
                    .unwrap_or(usize::MAX),
                });
            }
        }
        let Some(props) = instance.component_props.as_deref() else {
            continue;
        };
        if !props
            .iter()
            .any(|(_, value)| matches!(value, PropValue::Text(_)))
        {
            continue;
        }
        let variant_roots = [variant];
        let mut variant_walk = SceneWalkState::with_limits(
            SceneWalkOptions {
                follow_instance_variants: false,
                visible_only: true,
            },
            SCENE_WALK_VISIT_LIMIT,
            None,
        );
        while let Ok(Some(event)) =
            variant_walk.next_event_with_visibility(pool, &variant_roots, |id, node, _| {
                let overridden = overrides
                    .as_ref()
                    .and_then(|context| context.apply_shape(id, node));
                let effective = overridden.as_ref().unwrap_or(node);
                overrides
                    .as_ref()
                    .map(|context| context.resolve_shape_visible(effective))
                    .unwrap_or(effective.visible)
            })
        {
            let SceneWalkEvent::Enter(id) = event else {
                continue;
            };
            let Some(node) = pool.get(id) else { continue };
            if node.kind != Kind::Text {
                continue;
            }
            let Some(definition) = node.component_prop_refs.and_then(|refs| refs[1]) else {
                continue;
            };
            let Some(PropValue::Text(value)) = props
                .iter()
                .find(|(candidate, _)| *candidate == definition)
                .map(|(_, value)| value)
            else {
                continue;
            };
            let Some(text) = node.text.as_ref() else {
                continue;
            };
            let (box_w, box_h) = effective_layout_box(text.auto_resize, (node.w, node.h), None);
            let version = pool.text_version(id);
            let stroke = text_stroke(node.strokes.as_slice());
            let occurrence_key = OccurrenceTextLayoutKey::new(
                pool.scene_revision(),
                OccurrenceTextSource::Component {
                    values: crate::render::text::OccurrenceComponentValuesSource::Shape {
                        owner: iid,
                    },
                    definition,
                },
                box_w,
                box_h,
                stroke,
            );
            let key = (id, occurrence_key);
            seen.insert(key);
            if destination.get(&key).is_some_and(|cached| {
                cached.version == version && cached.box_w == box_w && cached.box_h == box_h
            }) {
                continue;
            }
            jobs.push(ExportOverrideTextJob {
                node: id,
                key: occurrence_key,
                source: OccurrenceTextSource::Component {
                    values: crate::render::text::OccurrenceComponentValuesSource::Shape {
                        owner: iid,
                    },
                    definition,
                },
                box_w,
                box_h,
                version,
                stroke,
                working_bytes: crate::render::text::text_layout_working_bytes(
                    text,
                    stroke.is_some(),
                )
                .and_then(|bytes| bytes.checked_add(value.len().checked_mul(768)?))
                .unwrap_or(usize::MAX),
            });
        }
    }
    destination.retain(|key, _| seen.contains(key));
    for job in jobs {
        let _ = layout_effective_override_text_job(pool, fonts, &job, destination);
    }
}

pub(super) fn layout_override_text_nodes(state: &mut RenderState) {
    if state.pool.instance_count() == 0 || state.pool.text_count() == 0 {
        state.text_override_layout.clear();
        return;
    }
    let roots = state.pool.roots().to_vec();
    layout_override_text_for_source(
        &state.pool,
        &state.fonts,
        &roots,
        &mut state.text_override_layout,
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::delta::generated_layout_v2::SECTION_BIT_TEXT;
    use crate::scene::paint_data::{
        LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase, TextDecoration,
    };
    use crate::scene::shape::{InstanceNodeOverride, InstanceOverrides, Kind, Shape};
    use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};
    use crate::text::doc::{TextData, TextParagraph, TextSpan};

    fn text_data(content: &str) -> TextData {
        TextData {
            paragraphs: vec![TextParagraph {
                align: TextAlign::default(),
                list_style: ListStyle::default(),
                paragraph_spacing: 0.0,
                paragraph_indent: 0.0,
                list_level: 0,
                spans: vec![TextSpan {
                    font_id: 0,
                    font_alias: "inter-400-normal".to_string(),
                    pm_start: 0,
                    text: content.to_string(),
                    font_size: 16.0,
                    font_weight: 400,
                    color: 0x000000FF,
                    letter_spacing: 0.0,
                    letter_spacing_unit: LetterSpacingUnit::default(),
                    line_height: 0.0,
                    line_height_unit: LineHeightUnit::default(),
                    italic: false,
                    text_case: TextCase::default(),
                    decoration: TextDecoration::default(),
                    decoration_style: 0,
                    decoration_color: 0,
                    decoration_thickness: 0.0,
                    decoration_offset: 0.0,
                }],
            }],
            ..TextData::default()
        }
    }

    #[test]
    fn lays_out_normalized_descendant_text_by_exact_occurrence_source() {
        let mut pool = ShapesPool::new();
        pool.upsert(Shape {
            id: 10,
            parent: ROOT_PARENT,
            kind: Kind::Frame,
            ..Shape::default()
        });
        pool.upsert(Shape {
            id: 11,
            parent: 10,
            kind: Kind::Text,
            w: 120.0,
            h: 30.0,
            text: Some(text_data("Base")),
            ..Shape::default()
        });
        pool.upsert(Shape {
            id: 20,
            parent: ROOT_PARENT,
            kind: Kind::Instance,
            instance_variant: Some(10),
            instance_overrides: Some(InstanceOverrides {
                hash: 123,
                records: vec![InstanceNodeOverride {
                    source_id: 11,
                    section_mask: SECTION_BIT_TEXT,
                    text: Some(text_data("Override")),
                    ..InstanceNodeOverride::default()
                }],
            }),
            ..Shape::default()
        });
        let mut destination = OverrideTextLayoutCache::new();

        layout_override_text_for_source(
            &pool,
            &FontStore::with_bundled(),
            pool.roots(),
            &mut destination,
        );

        let key = OccurrenceTextLayoutKey::new(
            pool.scene_revision(),
            OccurrenceTextSource::Normalized {
                owner: 20,
                record: 0,
            },
            120.0,
            30.0,
            None,
        );
        assert!(destination.contains_key(&(11, key)));
    }
}
