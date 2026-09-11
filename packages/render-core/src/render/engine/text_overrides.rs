#[cfg(debug_assertions)]
use crate::diagnostics::{self, Pass, PassGuard, Phase, PhaseTimer};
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

pub(super) fn effective_override_text_key(
    pool: &dyn ShapeSource,
    text: &TextData,
    box_size: (f32, f32),
    source: OccurrenceTextSource,
    stroke: Option<TextStroke>,
) -> Option<OccurrenceTextLayoutKey> {
    let (box_w, box_h) = effective_layout_box(text.auto_resize, box_size, None);
    Some(OccurrenceTextLayoutKey::new(
        pool.scene_revision(),
        source,
        box_w,
        box_h,
        stroke,
    ))
}

/// Build the retained locator after the caller has incrementally admitted the
/// base text payload. Component characters remain borrowed from the pinned
/// scene; only their byte length participates before any clone or layout.
#[allow(clippy::too_many_arguments)]
pub(super) fn effective_override_text_job_with_working_bytes(
    pool: &dyn ShapeSource,
    node: u32,
    text: &TextData,
    box_size: (f32, f32),
    source: OccurrenceTextSource,
    base_working_bytes: usize,
    component_text_bytes: usize,
    stroke: Option<TextStroke>,
) -> Option<ExportOverrideTextJob> {
    let (box_w, box_h) = effective_layout_box(text.auto_resize, box_size, None);
    let working_bytes = base_working_bytes.checked_add(component_text_bytes.checked_mul(768)?)?;
    Some(ExportOverrideTextJob {
        node,
        key: effective_override_text_key(pool, text, box_size, source, stroke)?,
        source,
        box_w,
        box_h,
        version: pool.text_version(node),
        stroke,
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
    #[cfg(debug_assertions)]
    let _layout_timer = PhaseTimer::start(Phase::Layout);
    let Some(data) = job_text_data(pool, job) else {
        return false;
    };
    #[cfg(debug_assertions)]
    diagnostics::record(|d| d.layouts = d.layouts.saturating_add(1));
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
) -> bool {
    #[cfg(debug_assertions)]
    let traversal_timer = PhaseTimer::start(Phase::Traversal);
    let mut instances = Vec::new();
    let mut walk = SceneWalk::new(
        pool,
        roots,
        SceneWalkOptions {
            follow_instance_variants: true,
            visible_only: false,
        },
    );
    let complete = loop {
        let event = match walk.next_event() {
            Ok(Some(event)) => event,
            Ok(None) => break true,
            Err(_) => break false,
        };
        let SceneWalkEvent::Enter(id) = event else {
            continue;
        };
        #[cfg(debug_assertions)]
        diagnostics::record(|d| d.source_nodes_visited = d.source_nodes_visited.saturating_add(1));
        let Some(shape) = pool.get(id) else { continue };
        if shape.kind == Kind::Instance {
            instances.push(id);
        }
    };

    #[cfg(debug_assertions)]
    drop(traversal_timer);
    layout_override_text_for_instances(pool, fonts, &instances, destination) && complete
}

/// Lay out character-property values for a caller-provided effective-visible
/// instance set. Raster export obtains this set from its bounded preparation
/// walk, avoiding a second traversal through branches that were already pruned.
pub(super) fn layout_override_text_for_instances(
    pool: &dyn ShapeSource,
    fonts: &FontStore,
    instances: &[u32],
    destination: &mut OverrideTextLayoutCache,
) -> bool {
    #[cfg(debug_assertions)]
    let prepare_timer = PhaseTimer::start(Phase::Prepare);
    let mut complete = true;
    let mut jobs = Vec::new();
    let mut seen = HashSet::new();
    for &iid in instances {
        #[cfg(debug_assertions)]
        diagnostics::record(|d| d.instances_visited = d.instances_visited.saturating_add(1));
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
                #[cfg(debug_assertions)]
                diagnostics::record(|d| {
                    d.normalized_records_visited = d.normalized_records_visited.saturating_add(1)
                });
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
                #[cfg(debug_assertions)]
                diagnostics::cache_lookup(
                    || destination.get(&key).map(|c| (c.version, c.box_w, c.box_h)),
                    version,
                    box_w,
                    box_h,
                );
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
        loop {
            let result =
                variant_walk.next_event_with_visibility(pool, &variant_roots, |id, node, _| {
                    let overridden = overrides
                        .as_ref()
                        .and_then(|context| context.apply_shape(id, node));
                    let effective = overridden.as_ref().unwrap_or(node);
                    overrides
                        .as_ref()
                        .map(|context| context.resolve_shape_visible(effective))
                        .unwrap_or(effective.visible)
                });
            let event = match result {
                Ok(Some(event)) => event,
                Ok(None) => break,
                Err(_) => {
                    complete = false;
                    break;
                }
            };
            let SceneWalkEvent::Enter(id) = event else {
                continue;
            };
            #[cfg(debug_assertions)]
            diagnostics::record(|d| {
                d.variant_nodes_visited = d.variant_nodes_visited.saturating_add(1)
            });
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
            #[cfg(debug_assertions)]
            diagnostics::cache_lookup(
                || destination.get(&key).map(|c| (c.version, c.box_w, c.box_h)),
                version,
                box_w,
                box_h,
            );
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
    #[cfg(debug_assertions)]
    drop(prepare_timer);
    #[cfg(debug_assertions)]
    let retain_timer = PhaseTimer::start(Phase::Retain);
    #[cfg(debug_assertions)]
    let previous_len = destination.len();
    destination.retain(|key, _| seen.contains(key));
    #[cfg(debug_assertions)]
    diagnostics::record(|d| {
        d.cache_removed = d
            .cache_removed
            .saturating_add((previous_len - destination.len()) as u64)
    });
    #[cfg(debug_assertions)]
    drop(retain_timer);
    for job in jobs {
        complete &= layout_effective_override_text_job(pool, fonts, &job, destination);
    }
    complete
}

pub(super) fn layout_override_text_nodes(state: &mut RenderState) {
    #[cfg(debug_assertions)]
    let _pass = PassGuard::begin(Pass::Overrides);
    // Shapes and font registrations advance the same PinRegistry. The live
    // pass reads those committed inputs only: camera, tile budgets and paint
    // progress cannot create new override layouts. Export preparation remains
    // scoped to its own source/roots and never consumes this live completion.
    let revision = state.pool.scene_revision();
    if state.override_text_prepared_revision == Some(revision) {
        return;
    }
    state.override_text_prepared_revision = None;
    if state.pool.instance_count() == 0 || state.pool.text_count() == 0 {
        #[cfg(debug_assertions)]
        let _retain_timer = PhaseTimer::start(Phase::Retain);
        #[cfg(debug_assertions)]
        diagnostics::record(|d| {
            d.cache_removed = d
                .cache_removed
                .saturating_add(state.text_override_layout.len() as u64)
        });
        state.text_override_layout.clear();
        state.override_text_prepared_revision = Some(revision);
        return;
    }
    #[cfg(debug_assertions)]
    let prepare_timer = PhaseTimer::start(Phase::Prepare);
    let roots = state.pool.roots().to_vec();
    #[cfg(debug_assertions)]
    drop(prepare_timer);
    let complete = layout_override_text_for_source(
        &state.pool,
        &state.fonts,
        &roots,
        &mut state.text_override_layout,
    );
    // A limit/cycle or an unresolved job is not a completed preparation.
    if complete {
        state.override_text_prepared_revision = Some(revision);
    }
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
    #[cfg(debug_assertions)]
    #[test]
    fn text_diagnostics_distinguish_cold_warm_and_scene_revision_churn() {
        use crate::diagnostics::{self, Pass, PassGuard};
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

        let fonts = FontStore::with_bundled();
        diagnostics::set_enabled(true);
        diagnostics::reset();
        {
            let _pass = PassGuard::begin(Pass::Overrides);
            layout_override_text_for_source(&pool, &fonts, pool.roots(), &mut destination);
        }
        let cold = diagnostics::snapshot().overrides;
        assert_eq!(cold.instances_visited, 1);
        assert!(cold.source_nodes_visited >= 3);
        assert_eq!(cold.normalized_records_visited, 1);
        assert_eq!(cold.candidates, 1);
        assert_eq!(cold.cache_checked, 1);
        assert_eq!(cold.cache_miss_absent, 1);
        assert_eq!(cold.layouts, 1);
        diagnostics::reset();
        {
            let _pass = PassGuard::begin(Pass::Overrides);
            layout_override_text_for_source(&pool, &fonts, pool.roots(), &mut destination);
        }
        let warm = diagnostics::snapshot().overrides;
        assert_eq!(warm.cache_hits, 1);
        assert_eq!(warm.layouts, 0);
        // The occurrence cache includes the scene revision, even when this edit
        // is unrelated to text. Report that real miss and the evicted old key.
        pool.upsert(Shape {
            id: 99,
            parent: ROOT_PARENT,
            kind: Kind::Rect,
            ..Shape::default()
        });
        diagnostics::reset();
        {
            let _pass = PassGuard::begin(Pass::Overrides);
            layout_override_text_for_source(&pool, &fonts, pool.roots(), &mut destination);
        }
        let changed = diagnostics::snapshot().overrides;
        assert_eq!(changed.cache_miss_absent, 1);
        assert_eq!(changed.cache_removed, 1);
        assert_eq!(changed.layouts, 1);
        assert_eq!(destination.len(), 1);
        diagnostics::reset();
        layout_override_text_for_source(&pool, &fonts, pool.roots(), &mut destination);
        assert_eq!(
            diagnostics::snapshot(),
            diagnostics::TextDiagnosticsSnapshot::default(),
            "an export helper outside the frame pass stays uncounted while recording"
        );
        diagnostics::set_enabled(false);
        diagnostics::reset();
        {
            let _pass = PassGuard::begin(Pass::Overrides);
            layout_override_text_for_source(&pool, &fonts, pool.roots(), &mut destination);
        }
        assert_eq!(
            diagnostics::snapshot(),
            diagnostics::TextDiagnosticsSnapshot::default()
        );
    }

    #[cfg(all(target_os = "macos", feature = "metal", debug_assertions))]
    fn live_override_state() -> RenderState {
        let (ctx, screen) = crate::platform::metal::offscreen_pair(128, 128)
            .expect("native text preparation regression requires Metal");
        let mut state = RenderState::new(ctx, screen, crate::render::Viewport::default());
        state.pool.upsert(Shape {
            id: 10,
            parent: ROOT_PARENT,
            kind: Kind::Frame,
            ..Shape::default()
        });
        state.pool.upsert(Shape {
            id: 11,
            parent: 10,
            kind: Kind::Text,
            w: 120.0,
            h: 30.0,
            text: Some(text_data("Base")),
            ..Shape::default()
        });
        state.pool.upsert(Shape {
            id: 20,
            parent: ROOT_PARENT,
            kind: Kind::Instance,
            instance_variant: Some(10),
            ..Shape::default()
        });
        state
    }

    #[cfg(all(target_os = "macos", feature = "metal", debug_assertions))]
    #[test]
    fn unchanged_live_frame_does_not_rescan_empty_override_work() {
        let mut state = live_override_state();
        diagnostics::set_enabled(true);
        diagnostics::reset();
        layout_override_text_nodes(&mut state);
        assert_eq!(diagnostics::snapshot().overrides.source_nodes_visited, 3);
        assert!(state.text_override_layout.is_empty());
        diagnostics::reset();
        layout_override_text_nodes(&mut state);
        let repeated = diagnostics::snapshot().overrides;
        diagnostics::set_enabled(false);
        assert_eq!(repeated.layouts, 0);
        assert_eq!(
            repeated.source_nodes_visited, 0,
            "unchanged live frame must reuse completed preparation, including an empty result"
        );
        assert_eq!(repeated.instances_visited, 0);
    }

    #[cfg(all(target_os = "macos", feature = "metal", debug_assertions))]
    #[test]
    #[ignore = "manual unchanged 10k text preparation timing; diagnostics disabled"]
    fn live_override_preparation_10k_probe() {
        let mut state = live_override_state();
        for id in 21..=10_017 {
            state.pool.upsert(Shape {
                id,
                parent: ROOT_PARENT,
                kind: Kind::Rect,
                ..Shape::default()
            });
        }
        assert_eq!(state.pool.len(), 10_000);
        diagnostics::set_enabled(false);
        layout_override_text_nodes(&mut state);
        for round in 0..5 {
            let start = std::time::Instant::now();
            for _ in 0..100 {
                layout_override_text_nodes(std::hint::black_box(&mut state));
            }
            println!(
                "10k override preparation round={round} frames=100 elapsed_ms={:.3}",
                start.elapsed().as_secs_f64() * 1000.0
            );
        }
    }

    #[cfg(all(target_os = "macos", feature = "metal", debug_assertions))]
    fn set_live_override(state: &mut RenderState, content: &str) {
        let mut instance = state.pool.get(20).unwrap().clone();
        instance.instance_overrides = Some(InstanceOverrides {
            hash: 123,
            records: vec![InstanceNodeOverride {
                source_id: 11,
                section_mask: SECTION_BIT_TEXT,
                text: Some(text_data(content)),
                ..InstanceNodeOverride::default()
            }],
        });
        state.pool.upsert(instance);
    }

    #[cfg(all(target_os = "macos", feature = "metal", debug_assertions))]
    #[test]
    fn live_override_preparation_reuses_layout_on_camera_changes() {
        let mut state = live_override_state();
        set_live_override(&mut state, "A");
        layout_override_text_nodes(&mut state);
        let width = state
            .text_override_layout
            .values()
            .next()
            .unwrap()
            .content_width;
        let revision = state.pool.scene_revision();
        state.set_viewport(400.0, -100.0, 2.0, 128.0, 128.0, 1.0);
        assert_eq!(state.pool.scene_revision(), revision);
        diagnostics::set_enabled(true);
        diagnostics::reset();
        layout_override_text_nodes(&mut state);
        let work = diagnostics::snapshot().overrides;
        diagnostics::set_enabled(false);
        assert_eq!(work.source_nodes_visited, 0);
        assert_eq!(work.layouts, 0);
        assert_eq!(state.text_override_layout.len(), 1);
        assert_eq!(
            state
                .text_override_layout
                .values()
                .next()
                .unwrap()
                .content_width,
            width
        );
    }

    #[cfg(all(target_os = "macos", feature = "metal", debug_assertions))]
    #[test]
    fn live_override_preparation_tracks_edits_visibility_and_removal() {
        let mut state = live_override_state();
        layout_override_text_nodes(&mut state); // completed empty result
        set_live_override(&mut state, "A");
        layout_override_text_nodes(&mut state);
        let width = state
            .text_override_layout
            .values()
            .next()
            .unwrap()
            .content_width;
        set_live_override(&mut state, "AAAA");
        layout_override_text_nodes(&mut state);
        assert_eq!(state.text_override_layout.len(), 1);
        assert!(
            state
                .text_override_layout
                .values()
                .next()
                .unwrap()
                .content_width
                > width
        );

        let mut text = state.pool.get(11).unwrap().clone();
        text.w = 60.0;
        state.pool.upsert(text);
        layout_override_text_nodes(&mut state);
        assert_eq!(
            state.text_override_layout.values().next().unwrap().box_w,
            60.0
        );
        let mut variant = state.pool.get(10).unwrap().clone();
        variant.visible = false;
        state.pool.upsert(variant.clone());
        layout_override_text_nodes(&mut state);
        assert!(state.text_override_layout.is_empty());
        variant.visible = true;
        state.pool.upsert(variant);
        layout_override_text_nodes(&mut state);
        assert_eq!(state.text_override_layout.len(), 1);
        let saved = state.pool.get(20).unwrap().clone();
        state.pool.remove(20);
        layout_override_text_nodes(&mut state);
        assert!(state.text_override_layout.is_empty());
        state.pool.upsert(saved);
        layout_override_text_nodes(&mut state);
        assert_eq!(state.text_override_layout.len(), 1);
        state.pool.clear();
        layout_override_text_nodes(&mut state);
        assert!(state.text_override_layout.is_empty());
    }

    #[cfg(all(target_os = "macos", feature = "metal", debug_assertions))]
    #[test]
    fn live_override_preparation_rebuilds_after_font_registration() {
        let mut state = live_override_state();
        set_live_override(&mut state, "Late font");
        layout_override_text_nodes(&mut state);
        let revision = state.pool.scene_revision();
        state.register_font(
            0,
            0,
            include_bytes!("../../text/text_fonts/Inter-Regular.ttf"),
            400,
            0,
            0,
        );
        assert!(
            state.pool.scene_revision() > revision,
            "font registration must advance the same clock as live shapes"
        );
        diagnostics::set_enabled(true);
        diagnostics::reset();
        layout_override_text_nodes(&mut state);
        let work = diagnostics::snapshot().overrides;
        diagnostics::set_enabled(false);
        assert_eq!(work.layouts, 1);
        assert_eq!(state.text_override_layout.len(), 1);
    }

    #[cfg(all(target_os = "macos", feature = "metal", debug_assertions))]
    #[test]
    fn live_override_preparation_does_not_memoize_an_incomplete_walk() {
        let mut state = live_override_state();
        // Reach a physical cycle through an instance variant edge.
        let mut variant = state.pool.get(10).unwrap().clone();
        variant.parent = 10;
        state.pool.upsert(variant);
        layout_override_text_nodes(&mut state);
        diagnostics::set_enabled(true);
        diagnostics::reset();
        layout_override_text_nodes(&mut state);
        let work = diagnostics::snapshot().overrides;
        diagnostics::set_enabled(false);
        assert!(
            work.source_nodes_visited > 0,
            "a truncated traversal must not suppress subsequent preparation"
        );
    }
}
