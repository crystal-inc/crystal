#[cfg(debug_assertions)]
use crate::diagnostics::{self, Phase, PhaseTimer};
#[cfg(test)]
use std::cell::Cell;

use crate::render::text::{
    effective_layout_box, layout_text, override_text_data, OccurrenceTextLayoutKey,
    OccurrenceTextSource, TextStroke,
};
use crate::scene::shape::PropValue;
use crate::scene::shapes_pool::ShapeSource;

use crate::text::doc::TextData;
use crate::text::fonts::FontStore;

use super::OverrideTextLayoutCache;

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
    Some(OccurrenceTextLayoutKey::for_occurrence(
        pool,
        occurrence.node,
        occurrence.source,
        occurrence.text,
        occurrence.box_size,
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
    text_data_for_source(pool, job.node, job.source)
}

fn text_data_for_source(
    pool: &dyn ShapeSource,
    node: u32,
    source: OccurrenceTextSource,
) -> Option<TextData> {
    match source {
        OccurrenceTextSource::Base { .. } => Some(pool.get(node)?.text.as_ref()?.clone()),
        OccurrenceTextSource::Normalized { owner, record } => pool
            .get(owner)?
            .instance_overrides
            .as_ref()?
            .records
            .get(usize::try_from(record).ok()?)?
            .text
            .clone(),
        OccurrenceTextSource::Component { values, definition } => {
            let base = pool.get(node)?.text.as_ref()?;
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
    images: &dyn crate::render::images::ImageProvider,
    job: &ExportOverrideTextJob,
    destination: &mut OverrideTextLayoutCache,
) -> bool {
    #[cfg(debug_assertions)]
    let _layout_timer = PhaseTimer::start(Phase::Layout);
    #[cfg(test)]
    super::resource_text::record_test_materialization_attempt();
    let Some(data) = job_text_data(pool, job) else {
        return false;
    };
    #[cfg(debug_assertions)]
    diagnostics::record(|d| d.layouts = d.layouts.saturating_add(1));
    #[cfg(test)]
    EXPORT_OVERRIDE_JOB_CLONES.set(EXPORT_OVERRIDE_JOB_CLONES.get() + 1);
    #[cfg(test)]
    EXPORT_OVERRIDE_JOB_LAYOUTS.set(EXPORT_OVERRIDE_JOB_LAYOUTS.get() + 1);
    let mut cached = layout_text(fonts, &data, job.box_w, job.box_h, job.version, job.stroke);
    crate::render::text::prepare_text_paints(
        fonts,
        &data,
        &mut cached,
        images,
        f32::from_bits(job.key.paint_box_w),
        f32::from_bits(job.key.paint_box_h),
    );
    destination.insert((job.node, job.key), cached);
    true
}

/// An arriving/replaced image changes paint, while the canonical paragraph stays current.
pub(super) struct EffectiveTextPaintRefresh {
    pub changed: std::collections::HashSet<(u32, OccurrenceTextLayoutKey)>,
    pub deferred: std::collections::HashSet<(u32, OccurrenceTextLayoutKey)>,
}

pub(super) fn refresh_effective_text_paints(
    pool: &dyn ShapeSource,
    fonts: &FontStore,
    images: &dyn crate::render::images::ImageProvider,
    destination: &mut OverrideTextLayoutCache,
    budget: &mut super::text_nodes::TextPreparationBudget,
    now_ms: impl Fn() -> f64,
) -> EffectiveTextPaintRefresh {
    let mut changed = std::collections::HashSet::new();
    let mut deferred = std::collections::HashSet::new();
    for (&(node, key), cached) in destination.iter_mut() {
        if cached.has_simple_paints() || !key.inputs_current(pool, node) {
            continue;
        }
        let width = f32::from_bits(key.paint_box_w);
        let height = f32::from_bits(key.paint_box_h);
        if !crate::render::text::text_paints_need_refresh(cached, images, width, height) {
            continue;
        }
        if !budget.admit(now_ms()) {
            crate::render::text::release_text_paints(cached);
            deferred.insert((node, key));
            continue;
        }
        let Some(data) = text_data_for_source(pool, node, key.source) else {
            continue;
        };
        if crate::render::text::prepare_text_paints(fonts, &data, cached, images, width, height) {
            changed.insert((node, key));
        }
    }
    EffectiveTextPaintRefresh { changed, deferred }
}
