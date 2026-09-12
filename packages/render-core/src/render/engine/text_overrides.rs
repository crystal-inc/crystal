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
    match job.source {
        OccurrenceTextSource::Base { .. } => Some(pool.get(job.node)?.text.as_ref()?.clone()),
        OccurrenceTextSource::Normalized { owner, record } => pool
            .get(owner)?
            .instance_overrides
            .as_ref()?
            .records
            .get(usize::try_from(record).ok()?)?
            .text
            .clone(),
        OccurrenceTextSource::Component { values, definition } => {
            let base = pool.get(job.node)?.text.as_ref()?;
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
    destination.insert(
        (job.node, job.key),
        layout_text(fonts, &data, job.box_w, job.box_h, job.version, job.stroke),
    );
    true
}
