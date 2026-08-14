use std::collections::HashSet;

use crate::delta::generated_layout_v2::SECTION_BIT_STROKES;
use crate::render::text::{
    effective_layout_box, layout_text, override_text_data, override_text_hash, TextStroke,
};
use crate::render::OverrideContext;
use crate::scene::paint_data::Paint as PaintData;
use crate::scene::shape::{scoped_instance_override_hash, Kind, PropValue, Shape};
use crate::scene::shapes_pool::{
    SceneWalk, SceneWalkEvent, SceneWalkOptions, SceneWalkState, ShapeSource,
    SCENE_WALK_VISIT_LIMIT,
};
use crate::text::doc::TextData;
use crate::text::fonts::FontStore;

use super::{OverrideTextLayoutCache, RenderState};

pub(super) struct ExportOverrideTextJob {
    pub(super) node: u32,
    pub(super) hash: u64,
    data: TextData,
    box_w: f32,
    box_h: f32,
    version: u64,
    stroke: Option<TextStroke>,
}

pub(super) fn effective_override_text_job(
    pool: &dyn ShapeSource,
    node: u32,
    effective: &Shape,
    normalized_hash: Option<u64>,
    component_text: Option<&str>,
) -> Option<ExportOverrideTextJob> {
    let (hash, data) = if let Some(hash) = normalized_hash {
        (hash, effective.text.clone()?)
    } else {
        let value = component_text?;
        let text = effective.text.as_ref()?;
        (override_text_hash(value), override_text_data(text, value)?)
    };
    let (box_w, box_h) = effective_layout_box(data.auto_resize, (effective.w, effective.h), None);
    Some(ExportOverrideTextJob {
        node,
        hash,
        data,
        box_w,
        box_h,
        version: pool.text_version(node),
        stroke: text_stroke(effective.strokes.as_slice()),
    })
}

pub(super) fn layout_effective_override_text_jobs(
    fonts: &FontStore,
    jobs: &[ExportOverrideTextJob],
    destination: &mut OverrideTextLayoutCache,
) {
    destination.clear();
    for job in jobs {
        destination.insert(
            (job.node, job.hash),
            layout_text(
                fonts,
                &job.data,
                job.box_w,
                job.box_h,
                job.version,
                job.stroke,
            ),
        );
    }
}

fn text_stroke(strokes: &[crate::scene::paint_data::Stroke]) -> Option<TextStroke> {
    strokes
        .iter()
        .find(|stroke| stroke.visible && stroke.width > 0.0)
        .and_then(|stroke| match &stroke.paint {
            PaintData::Solid { rgba } => Some(TextStroke {
                width: stroke.width,
                color: *rgba,
                position: stroke.position,
            }),
            _ => None,
        })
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
        if let Some(overrides) = instance.instance_overrides.as_ref() {
            for record in &overrides.records {
                let Some(data) = record.text.as_ref() else {
                    continue;
                };
                let Some(source) = pool.get(record.source_id) else {
                    continue;
                };
                let record_hash = scoped_instance_override_hash(overrides.hash, &record.scope);
                let key = (record.source_id, record_hash);
                seen.insert(key);
                let (box_w, box_h) =
                    effective_layout_box(data.auto_resize, (source.w, source.h), None);
                let version = pool.text_version(record.source_id);
                if destination.get(&key).is_some_and(|cached| {
                    cached.version == version && cached.box_w == box_w && cached.box_h == box_h
                }) {
                    continue;
                }
                let strokes = if record.section_mask & SECTION_BIT_STROKES != 0 {
                    record.strokes.as_slice()
                } else {
                    source.strokes.as_slice()
                };
                let stroke = text_stroke(strokes);
                jobs.push(ExportOverrideTextJob {
                    node: record.source_id,
                    hash: record_hash,
                    data: data.clone(),
                    box_w,
                    box_h,
                    version,
                    stroke,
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
            let hash = override_text_hash(value);
            let key = (id, hash);
            seen.insert(key);
            let Some(text) = node.text.as_ref() else {
                continue;
            };
            let (box_w, box_h) = effective_layout_box(text.auto_resize, (node.w, node.h), None);
            let version = pool.text_version(id);
            if destination.get(&key).is_some_and(|cached| {
                cached.version == version && cached.box_w == box_w && cached.box_h == box_h
            }) {
                continue;
            }
            let Some(data) = override_text_data(text, value) else {
                continue;
            };
            let stroke = text_stroke(node.strokes.as_slice());
            jobs.push(ExportOverrideTextJob {
                node: id,
                hash,
                data,
                box_w,
                box_h,
                version,
                stroke,
            });
        }
    }
    destination.retain(|key, _| seen.contains(key));
    for job in jobs {
        destination.insert(
            (job.node, job.hash),
            layout_text(
                fonts,
                &job.data,
                job.box_w,
                job.box_h,
                job.version,
                job.stroke,
            ),
        );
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
    fn lays_out_normalized_descendant_text_by_instance_override_hash() {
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

        assert!(destination.contains_key(&(11, 123)));
    }
}
