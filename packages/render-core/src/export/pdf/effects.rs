//! Effect isolation (Task 5.5): the raster-isolation input seam
//! (`PdfEffectRasterizer` + `RasterIsland`), the per-node effect classification
//! (`effect_disposition` → `EffectDisposition`), and canonical isolation-region
//! geometry (`effect_subtree_island_geometry` → `EffectIslandGeometry`).

use std::collections::HashMap;
use std::sync::Arc;

use skia_safe::{Matrix, Rect};

use super::report::PdfExportError;

#[cfg(test)]
use crate::delta::generated_layout_v2::SECTION_BIT_FILLS;
use crate::render::effects::{
    body_painted_outset_per_side, degrades_in_pdf, requires_pdf_raster,
    subtree_effect_outset_per_side,
};
use crate::render::text::{
    effective_layout_box, override_text_data, text_paint_extent, text_stroke, CachedText,
    OccurrenceTextLayoutKey, OccurrenceTextSource, TextLayoutProvider,
};
use crate::render::transform::{instance_source_pose_base_matrix, local_matrix};
use crate::scene::modifiers::Modifiers;
use crate::scene::resource_accounting::{
    prop_values_payload_bytes, PayloadMeasureCursor, PayloadMeasureStep,
};
use crate::scene::shape::{InstanceNodeOverride, Kind, PropValue, Shape};
use crate::scene::shapes_pool::{
    local_affine, Aabb, SceneWalk, SceneWalkBudget, SceneWalkEvent, SceneWalkOptions, ShapeSource,
    ROOT_PARENT, SCENE_WALK_VISIT_LIMIT,
};

/// The device cap for an effect island (same 4096² limit the raster export honors).
/// An island whose reach-inflated box exceeds it in either axis is not baked — the
/// failed island is reported honestly and the emitter preserves vector content
/// without the unsupported effect.
pub const MAX_EFFECT_ISLAND_PX: i32 = 4096;
const MAX_PDF_PROJECTION_BYTES: usize = 192 * 1024 * 1024;

/// Export-owned, override-applied scene projection used by both island bounds and
/// island paint. Every occurrence in an instance tree receives a distinct id, so
/// two instances of one source variant can carry different visibility, swaps,
/// appearance, and text without mutating or ambiguously keying the shared scene.
///
/// The projection is built once per PDF export. Instance record application is
/// delegated to the same canonical helpers used by the live paint walk; the
/// materialized shapes then need no second override interpretation while baking.
pub struct EffectSubtreeProjection<'a> {
    shapes: HashMap<u32, Shape>,
    children: HashMap<u32, Vec<u32>>,
    roots: Vec<u32>,
    source_roots: HashMap<u32, u32>,
    text_keys: HashMap<u32, (u32, Option<OccurrenceTextLayoutKey>)>,
    occurrence_order: Vec<u32>,
    text: ProjectionText<'a>,
    visits: usize,
    work_units: usize,
    memory_bytes: usize,
}

enum ProjectionText<'a> {
    Borrowed(&'a dyn TextLayoutProvider),
    Owned {
        base: HashMap<u32, CachedText>,
        overrides: HashMap<(u32, OccurrenceTextLayoutKey), CachedText>,
    },
}

struct ProjectionPending {
    source_id: u32,
    projected_id: u32,
    parent: u32,
    overrides: Option<ProjectionOverrides>,
    structural: bool,
}

enum ProjectionFrame {
    Enter(ProjectionPending),
    Exit(u32),
}

pub(crate) enum ProjectionBuildStep {
    Inspected,
    Complete(Box<EffectSubtreeProjection<'static>>),
}

pub(crate) type ProjectionOwnedTextLayouts = (
    HashMap<u32, CachedText>,
    HashMap<(u32, OccurrenceTextLayoutKey), CachedText>,
);

pub(crate) struct ProjectionBuildJob {
    budget: SceneWalkBudget,
    override_plan: ProjectionOverridePlan,
    memory_limit: usize,
    next_id: u32,
    projected_roots: Vec<u32>,
    pending: Vec<ProjectionFrame>,
    shapes: HashMap<u32, Shape>,
    children: HashMap<u32, Vec<u32>>,
    source_roots: HashMap<u32, u32>,
    text_keys: HashMap<u32, (u32, Option<OccurrenceTextLayoutKey>)>,
    occurrence_order: Vec<u32>,
    active: std::collections::HashSet<u32>,
    pending_enters: usize,
}

impl ProjectionBuildJob {
    pub(crate) fn owned(roots: &[u32], memory_limit: usize) -> Result<Self, PdfExportError> {
        let budget = SceneWalkBudget::production();
        budget
            .preflight(roots.len())
            .map_err(|_| PdfExportError::SceneWalkLimit)?;
        let mut override_plan = ProjectionOverridePlan::with_memory_limit(memory_limit);
        let root_storage = roots
            .len()
            .checked_mul(std::mem::size_of::<u32>() + std::mem::size_of::<ProjectionFrame>() + 64)
            .ok_or(PdfExportError::ResourceBytes)?;
        override_plan.reserve_memory(root_storage)?;
        let mut next_id = 1u32;
        let mut projected_roots = Vec::with_capacity(roots.len());
        let mut pending = Vec::with_capacity(roots.len());
        for &source_id in roots.iter().rev() {
            let projected_id = next_id;
            next_id = next_id
                .checked_add(1)
                .ok_or(PdfExportError::SceneWalkLimit)?;
            projected_roots.push(projected_id);
            pending.push(ProjectionFrame::Enter(ProjectionPending {
                source_id,
                projected_id,
                parent: ROOT_PARENT,
                overrides: None,
                structural: true,
            }));
        }
        projected_roots.reverse();
        Ok(Self {
            budget,
            override_plan,
            memory_limit,
            next_id,
            projected_roots,
            pending,
            shapes: HashMap::new(),
            children: HashMap::new(),
            source_roots: HashMap::new(),
            text_keys: HashMap::new(),
            occurrence_order: Vec::new(),
            active: std::collections::HashSet::new(),
            pending_enters: roots.len(),
        })
    }

    fn allocate(&mut self) -> Result<u32, PdfExportError> {
        let id = self.next_id;
        self.next_id = self
            .next_id
            .checked_add(1)
            .ok_or(PdfExportError::SceneWalkLimit)?;
        Ok(id)
    }

    pub(crate) fn advance(
        &mut self,
        pool: &dyn ShapeSource,
        modifiers: &Modifiers,
    ) -> Result<ProjectionBuildStep, PdfExportError> {
        let Some(frame) = self.pending.pop() else {
            return Ok(ProjectionBuildStep::Complete(Box::new(
                self.take_projection(),
            )));
        };
        let ProjectionFrame::Enter(job) = frame else {
            let ProjectionFrame::Exit(source_id) = frame else {
                unreachable!()
            };
            self.active.remove(&source_id);
            return Ok(ProjectionBuildStep::Inspected);
        };
        self.pending_enters = self.pending_enters.saturating_sub(1);
        self.override_plan.spend(1)?;
        let Some(source) = pool.get(job.source_id) else {
            return Ok(ProjectionBuildStep::Inspected);
        };
        let occurrence_visible = match job.overrides.as_ref() {
            Some(lens) => self
                .override_plan
                .resolve_visibility(lens, job.source_id, source)?,
            None => source.visible,
        };
        if !occurrence_visible {
            return Ok(ProjectionBuildStep::Inspected);
        }
        if !self.active.insert(job.source_id) {
            return Err(PdfExportError::SceneCycle);
        }
        self.pending.push(ProjectionFrame::Exit(job.source_id));
        let payload = match job.overrides.as_ref() {
            Some(lens) => {
                self.override_plan
                    .effective_shape_payload_bound(lens, job.source_id, source)?
            }
            None => self.override_plan.measure_shape_payload(source)?,
        };
        self.override_plan.reserve_memory(
            payload
                .checked_add(512)
                .ok_or(PdfExportError::ResourceBytes)?,
        )?;
        let mut effective = match job.overrides.as_ref() {
            Some(lens) => self
                .override_plan
                .apply_shape(lens, job.source_id, source)?,
            None => source.clone(),
        };
        if matches!(source.kind, Kind::Instance)
            && (!effective.fills.is_empty()
                || !effective.strokes.is_empty()
                || !effective.effects.is_empty())
        {
            effective.fills.clear();
            effective.strokes.clear();
            effective.effects.clear();
        }
        effective.visible = occurrence_visible;
        let values_source = match job.overrides.as_ref() {
            Some(lens) => self
                .override_plan
                .effective_values_source(lens, job.source_id)?,
            None => crate::render::paint::ComponentValuesSource::Shape(job.source_id),
        };
        let values = match job.overrides.as_ref() {
            Some(lens) if values_source == lens.values_source => lens.values.as_ref(),
            _ => effective.component_props.as_deref().unwrap_or(&[]),
        };
        let normalized_text_source = match job.overrides.as_ref() {
            Some(lens) => self
                .override_plan
                .normalized_text_source(lens, job.source_id)?,
            None => None,
        };
        let text_selection = crate::render::paint::select_occurrence_text_source(
            job.source_id,
            effective.component_prop_refs.and_then(|refs| refs[1]),
            normalized_text_source,
            crate::render::paint::ComponentValueBinding {
                source: values_source,
                values,
            },
        );
        let text_source = text_selection.source;
        if let Some(value) = text_selection.component_text {
            if let Some(base_text) = effective.text.as_ref() {
                effective.text = override_text_data(base_text, value);
            }
        }
        let effective_local = modifiers.effective_local(&effective);
        effective.x = effective_local.x;
        effective.y = effective_local.y;
        effective.w = effective_local.w;
        effective.h = effective_local.h;
        effective.rotation = effective_local.rotation;
        effective.skew = effective_local.skew;
        effective.flip_horizontal = effective_local.flip_horizontal;
        effective.corner_radius = effective_local.corner_radius;
        let text_key = effective.text.as_ref().map(|text| {
            let (box_w, box_h) =
                effective_layout_box(text.auto_resize, (effective.w, effective.h), None);
            OccurrenceTextLayoutKey::new(
                text_source.revision(pool, job.source_id),
                text_source,
                box_w,
                box_h,
                text_stroke(effective.strokes.as_slice()),
            )
        });
        self.text_keys
            .insert(job.projected_id, (job.source_id, text_key));
        let structural_children = pool.children_of(job.source_id);
        let variant = if matches!(effective.kind, Kind::Instance) {
            let swapped = job.overrides.as_ref().and_then(|lens| {
                source
                    .component_prop_refs
                    .and_then(|refs| refs[2])
                    .and_then(|definition| lens.resolve_swap(definition))
            });
            if let Some(variant_id) = swapped.or(effective.instance_variant) {
                if pool.get(variant_id).is_some() {
                    let nested = ProjectionOverrides::for_nested_instance(
                        &effective,
                        source,
                        source.id,
                        variant_id,
                        job.overrides.as_ref(),
                        values_source,
                        &mut self.override_plan,
                    )?;
                    Some((variant_id, nested))
                } else {
                    None
                }
            } else {
                None
            }
        } else {
            None
        };
        let scheduled = structural_children
            .len()
            .saturating_add(usize::from(variant.is_some()));
        self.budget
            .enter_with_pending(self.pending_enters, scheduled)
            .map_err(|_| PdfExportError::SceneWalkLimit)?;
        self.pending_enters = self.pending_enters.saturating_add(scheduled);
        let scheduled_storage = scheduled
            .checked_mul(
                std::mem::size_of::<ProjectionFrame>() + std::mem::size_of::<u32>() * 2 + 32,
            )
            .ok_or(PdfExportError::ResourceBytes)?;
        self.override_plan.reserve_memory(scheduled_storage)?;
        let mut projected_children = Vec::with_capacity(structural_children.len());
        for _ in structural_children {
            projected_children.push(self.allocate()?);
        }
        for (&child, &child_id) in structural_children
            .iter()
            .zip(projected_children.iter())
            .rev()
        {
            self.pending.push(ProjectionFrame::Enter(ProjectionPending {
                source_id: child,
                projected_id: child_id,
                parent: job.projected_id,
                overrides: job.overrides.clone(),
                structural: job.structural,
            }));
        }
        self.children.insert(job.projected_id, projected_children);
        if job.structural {
            self.source_roots
                .entry(job.source_id)
                .or_insert(job.projected_id);
        }
        if let Some((variant_id, nested)) = variant {
            let projected_variant = self.allocate()?;
            self.pending.push(ProjectionFrame::Enter(ProjectionPending {
                source_id: variant_id,
                projected_id: projected_variant,
                parent: ROOT_PARENT,
                overrides: nested,
                structural: false,
            }));
            effective.instance_variant = Some(projected_variant);
        } else if matches!(effective.kind, Kind::Instance) {
            effective.instance_variant = None;
        }
        effective.id = job.projected_id;
        effective.parent = job.parent;
        effective.component_prop_refs = None;
        effective.component_props = None;
        effective.instance_overrides = None;
        effective.instance_appearance_overrides = 0;
        self.shapes.insert(job.projected_id, effective);
        self.occurrence_order.push(job.projected_id);
        Ok(ProjectionBuildStep::Inspected)
    }

    fn take_projection(&mut self) -> EffectSubtreeProjection<'static> {
        EffectSubtreeProjection {
            shapes: std::mem::take(&mut self.shapes),
            children: std::mem::take(&mut self.children),
            roots: std::mem::take(&mut self.projected_roots),
            source_roots: std::mem::take(&mut self.source_roots),
            text_keys: std::mem::take(&mut self.text_keys),
            occurrence_order: std::mem::take(&mut self.occurrence_order),
            text: ProjectionText::Owned {
                base: HashMap::new(),
                overrides: HashMap::new(),
            },
            visits: self.budget.visits(),
            work_units: self
                .budget
                .visits()
                .saturating_add(self.override_plan.work_units),
            memory_bytes: self
                .memory_limit
                .saturating_sub(self.override_plan.memory_remaining),
        }
    }
}

type ScopeId = u32;
const ROOT_SCOPE: ScopeId = 0;

#[derive(Clone)]
struct IndexedOverrideRecord {
    owner: u32,
    records: Arc<[InstanceNodeOverride]>,
    index: usize,
    depth: u32,
}

/// Export-owned scope interner + record index. Every authored scope edge is
/// interned once, then a projected occurrence resolves its applicable records by
/// `(scope, source)` in O(1) plus the number of records that actually apply.
/// The explicit work cap includes scope payload, so a small scene carrying an
/// adversarially large override table cannot allocate without bound.
struct ProjectionOverridePlan {
    scope_edges: HashMap<(ScopeId, u32), ScopeId>,
    next_scope: ScopeId,
    records: HashMap<(ScopeId, u32), Vec<IndexedOverrideRecord>>,
    work_units: usize,
    work_limit: usize,
    inspection_units: usize,
    memory_remaining: usize,
}

struct ProjectionLayerAdapter<'a> {
    values: crate::render::paint::ComponentValueBinding<'a>,
    inherited: &'a [IndexedOverrideRecord],
    body: Option<&'a [IndexedOverrideRecord]>,
    appearance: Option<(u16, &'a Shape)>,
    current: &'a [IndexedOverrideRecord],
    depth: u32,
}

impl<'a> ProjectionLayerAdapter<'a> {
    fn normalized_layer(
        binding: &'a IndexedOverrideRecord,
    ) -> crate::render::paint::OverrideRecordLayer<'a> {
        crate::render::paint::OverrideRecordLayer {
            owner: binding.owner,
            index: binding.index,
            record: &binding.records[binding.index],
        }
    }
}

impl<'a> crate::render::paint::OrderedOverrideLayerAdapter<'a> for ProjectionLayerAdapter<'a> {
    type Error = PdfExportError;

    fn initial_values(&self) -> crate::render::paint::ComponentValueBinding<'a> {
        self.values
    }

    fn apply_inherited(
        &mut self,
        base: Option<&Shape>,
        reduction: &mut crate::render::paint::OverrideReduction<'a>,
    ) -> Result<(), Self::Error> {
        for binding in self
            .inherited
            .iter()
            .filter(|binding| binding.depth < self.depth)
        {
            reduction.apply_normalized(base, Self::normalized_layer(binding), true);
        }
        Ok(())
    }

    fn apply_body(
        &mut self,
        base: Option<&Shape>,
        reduction: &mut crate::render::paint::OverrideReduction<'a>,
    ) -> Result<(), Self::Error> {
        if let Some(bindings) = self.body {
            for binding in bindings.iter().filter(|binding| binding.depth < self.depth) {
                reduction.apply_body(base, &binding.records[binding.index]);
            }
        }
        Ok(())
    }

    fn apply_appearance(
        &mut self,
        base: Option<&Shape>,
        reduction: &mut crate::render::paint::OverrideReduction<'a>,
    ) -> Result<(), Self::Error> {
        if let Some((mask, appearance)) = self.appearance {
            reduction.apply_appearance(
                base,
                mask,
                &appearance.fills,
                &appearance.strokes,
                &appearance.effects,
            );
        }
        Ok(())
    }

    fn apply_current(
        &mut self,
        base: Option<&Shape>,
        reduction: &mut crate::render::paint::OverrideReduction<'a>,
    ) -> Result<(), Self::Error> {
        for binding in self
            .current
            .iter()
            .filter(|binding| binding.depth == self.depth)
        {
            reduction.apply_normalized(base, Self::normalized_layer(binding), true);
        }
        Ok(())
    }
}

impl ProjectionOverridePlan {
    fn with_memory_limit(memory_remaining: usize) -> Self {
        Self::with_limits(memory_remaining, SCENE_WALK_VISIT_LIMIT)
    }

    fn with_limits(memory_remaining: usize, work_limit: usize) -> Self {
        Self {
            scope_edges: HashMap::new(),
            next_scope: 1,
            records: HashMap::new(),
            work_units: 0,
            work_limit,
            inspection_units: 0,
            memory_remaining,
        }
    }

    #[cfg(test)]
    fn production() -> Self {
        Self::with_memory_limit(MAX_PDF_PROJECTION_BYTES)
    }

    fn reserve_memory(&mut self, bytes: usize) -> Result<(), PdfExportError> {
        self.memory_remaining = self
            .memory_remaining
            .checked_sub(bytes)
            .ok_or(PdfExportError::ResourceBytes)?;
        Ok(())
    }

    fn spend(&mut self, units: usize) -> Result<(), PdfExportError> {
        self.work_units = self
            .work_units
            .checked_add(units)
            .ok_or(PdfExportError::SceneWalkLimit)?;
        if self.work_units > self.work_limit {
            return Err(PdfExportError::SceneWalkLimit);
        }
        Ok(())
    }

    fn spend_inspection(&mut self) -> Result<(), PdfExportError> {
        self.inspection_units = self.inspection_units.saturating_add(1);
        self.spend(1)
    }

    #[cfg(test)]
    fn inspection_units(&self) -> usize {
        self.inspection_units
    }

    fn measure_shape_payload(&mut self, shape: &Shape) -> Result<usize, PdfExportError> {
        let mut cursor = PayloadMeasureCursor::shape();
        loop {
            match cursor
                .advance_shape(shape)
                .ok_or(PdfExportError::ResourceBytes)?
            {
                PayloadMeasureStep::Inspected => self.spend_inspection()?,
                PayloadMeasureStep::Complete(bytes) => return Ok(bytes),
            }
        }
    }

    fn measure_record_payload(
        &mut self,
        record: &InstanceNodeOverride,
    ) -> Result<usize, PdfExportError> {
        let mut cursor = PayloadMeasureCursor::record();
        loop {
            match cursor
                .advance_record(record)
                .ok_or(PdfExportError::ResourceBytes)?
            {
                PayloadMeasureStep::Inspected => self.spend_inspection()?,
                PayloadMeasureStep::Complete(bytes) => return Ok(bytes),
            }
        }
    }

    fn child_scope(&mut self, parent: ScopeId, source_id: u32) -> Result<ScopeId, PdfExportError> {
        self.spend(1)?;
        if let Some(scope) = self.scope_edges.get(&(parent, source_id)) {
            return Ok(*scope);
        }
        let scope = self.next_scope;
        self.next_scope = self
            .next_scope
            .checked_add(1)
            .ok_or(PdfExportError::SceneWalkLimit)?;
        self.reserve_memory(128)?;
        self.scope_edges.insert((parent, source_id), scope);
        Ok(scope)
    }

    fn extend_scope(
        &mut self,
        mut scope: ScopeId,
        path: &[u32],
    ) -> Result<ScopeId, PdfExportError> {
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
        records: &[InstanceNodeOverride],
    ) -> Result<(), PdfExportError> {
        if records.is_empty() {
            return Ok(());
        }
        self.spend(records.len())?;
        let mut bytes = records
            .len()
            .checked_mul(std::mem::size_of::<InstanceNodeOverride>())
            .ok_or(PdfExportError::ResourceBytes)?;
        for record in records {
            bytes = bytes
                .checked_add(self.measure_record_payload(record)?)
                .ok_or(PdfExportError::ResourceBytes)?;
        }
        bytes = bytes
            .checked_add(
                records
                    .len()
                    .checked_mul(std::mem::size_of::<IndexedOverrideRecord>() + 128)
                    .ok_or(PdfExportError::ResourceBytes)?,
            )
            .ok_or(PdfExportError::ResourceBytes)?;
        self.reserve_memory(bytes)?;
        let records: Arc<[InstanceNodeOverride]> = records.into();
        for (index, record) in records.iter().enumerate() {
            let scope = self.extend_scope(base_scope, &record.scope)?;
            let entry = self.records.entry((scope, record.source_id)).or_default();
            // Canonical policy uses the first matching record from one instance.
            if entry.last().is_some_and(|binding| binding.depth == depth) {
                continue;
            }
            entry.push(IndexedOverrideRecord {
                owner,
                records: Arc::clone(&records),
                index,
                depth,
            });
        }
        Ok(())
    }

    fn record_slice(
        &mut self,
        scope: ScopeId,
        source_id: u32,
    ) -> Result<&[IndexedOverrideRecord], PdfExportError> {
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

    fn apply_shape(
        &mut self,
        lens: &ProjectionOverrides,
        id: u32,
        base: &Shape,
    ) -> Result<Shape, PdfExportError> {
        let inherited_count = self.record_slice(lens.scope, id)?.len();
        let body_key = lens
            .inherited_body
            .filter(|(_, _, root_id)| id == *root_id)
            .map(|(scope, source, _)| (scope, source));
        if let Some((scope, source)) = body_key {
            self.record_slice(scope, source)?;
        }
        let inherited = self
            .records
            .get(&(lens.scope, id))
            .map(Vec::as_slice)
            .unwrap_or(&[]);
        debug_assert_eq!(inherited.len(), inherited_count);
        let body = body_key.and_then(|key| self.records.get(&key).map(Vec::as_slice));
        let appearance = lens
            .appearance
            .as_ref()
            .and_then(|(root_id, mask, source)| {
                (id == *root_id).then_some((*mask, source.as_ref()))
            });
        let mut adapter = ProjectionLayerAdapter {
            values: crate::render::paint::ComponentValueBinding {
                source: lens.values_source,
                values: &lens.values,
            },
            inherited,
            body,
            appearance,
            current: inherited,
            depth: lens.depth,
        };
        let reduction =
            crate::render::paint::reduce_ordered_override_layers(Some(base), &mut adapter)?;
        Ok(reduction.shape.unwrap_or_else(|| base.clone()))
    }

    fn effective_shape_payload_bound(
        &mut self,
        lens: &ProjectionOverrides,
        id: u32,
        base: &Shape,
    ) -> Result<usize, PdfExportError> {
        let mut bytes = self.measure_shape_payload(base)?;
        let add_record = |plan: &mut Self, bytes: &mut usize, record: &InstanceNodeOverride| {
            *bytes = bytes
                .checked_add(plan.measure_record_payload(record)?)
                .ok_or(PdfExportError::ResourceBytes)?;
            Ok::<(), PdfExportError>(())
        };
        {
            let count = self.record_slice(lens.scope, id)?.len();
            for index in 0..count {
                let binding = self.records[&(lens.scope, id)][index].clone();
                if binding.depth < lens.depth {
                    add_record(self, &mut bytes, &binding.records[binding.index])?;
                }
            }
        }
        if let Some((parent_scope, source_id, root_id)) = lens.inherited_body {
            if id == root_id {
                let count = self.record_slice(parent_scope, source_id)?.len();
                for index in 0..count {
                    let binding = self.records[&(parent_scope, source_id)][index].clone();
                    if binding.depth < lens.depth {
                        add_record(self, &mut bytes, &binding.records[binding.index])?;
                    }
                }
            }
        }
        if let Some((root_id, _, appearance)) = lens.appearance.as_ref() {
            if id == *root_id {
                bytes = bytes
                    .checked_add(self.measure_shape_payload(appearance)?)
                    .ok_or(PdfExportError::ResourceBytes)?;
            }
        }
        {
            let count = self.record_slice(lens.scope, id)?.len();
            for index in 0..count {
                let binding = self.records[&(lens.scope, id)][index].clone();
                if binding.depth == lens.depth {
                    add_record(self, &mut bytes, &binding.records[binding.index])?;
                }
            }
        }
        Ok(bytes)
    }

    fn resolve_visibility(
        &mut self,
        lens: &ProjectionOverrides,
        id: u32,
        base: &Shape,
    ) -> Result<bool, PdfExportError> {
        let mut visible = base.visible;
        let mut refs = base.component_prop_refs;
        let mut apply = |record: &InstanceNodeOverride| {
            if record.core_mask
                & crate::delta::generated_layout_v2::INSTANCE_OVERRIDE_CORE_FLAG_VISIBLE
                != 0
            {
                visible = record.visible;
            }
            if record.section_mask & crate::delta::generated_layout_v2::SECTION_BIT_COMPONENT_PROPS
                != 0
            {
                refs = record.component_prop_refs;
            }
        };
        {
            let records = self.record_slice(lens.scope, id)?;
            for binding in records.iter().filter(|binding| binding.depth < lens.depth) {
                apply(&binding.records[binding.index]);
            }
        }
        {
            let records = self.record_slice(lens.scope, id)?;
            for binding in records.iter().filter(|binding| binding.depth == lens.depth) {
                apply(&binding.records[binding.index]);
            }
        }
        Ok(refs
            .and_then(|refs| refs[0])
            .and_then(|definition| lens.resolve_visible(definition))
            .unwrap_or(visible))
    }

    fn normalized_text_source(
        &mut self,
        lens: &ProjectionOverrides,
        id: u32,
    ) -> Result<Option<OccurrenceTextSource>, PdfExportError> {
        Ok(self
            .record_slice(lens.scope, id)?
            .iter()
            .rev()
            .find(|binding| {
                let record = &binding.records[binding.index];
                record.section_mask & crate::delta::generated_layout_v2::SECTION_BIT_TEXT != 0
                    && record.text.is_some()
            })
            .map(|binding| OccurrenceTextSource::Normalized {
                owner: binding.owner,
                record: u32::try_from(binding.index).unwrap_or(u32::MAX),
            }))
    }

    fn effective_values_source(
        &mut self,
        lens: &ProjectionOverrides,
        id: u32,
    ) -> Result<crate::render::paint::ComponentValuesSource, PdfExportError> {
        let mut source = lens.values_source;
        let records = self.record_slice(lens.scope, id)?;
        for binding in records {
            let record = &binding.records[binding.index];
            if record.section_mask & crate::delta::generated_layout_v2::SECTION_BIT_COMPONENT_PROPS
                != 0
            {
                source = crate::render::paint::ComponentValuesSource::Record {
                    owner: binding.owner,
                    index: binding.index,
                };
            }
        }
        Ok(source)
    }
}

/// Export-local owned adapter for the canonical instance override records. Live
/// paint keeps its zero-copy borrowed `OverrideContext`; only a retained PDF
/// projection clones the small override payloads it must carry between iterator
/// frames. Shape mutation policy stays centralized in `render::paint` helpers.
#[derive(Clone)]
struct ProjectionOverrides {
    values_source: crate::render::paint::ComponentValuesSource,
    values: Arc<[(u32, PropValue)]>,
    appearance: Option<(u32, u16, Arc<Shape>)>,
    inherited_body: Option<(ScopeId, u32, u32)>,
    scope: ScopeId,
    depth: u32,
}

impl ProjectionOverrides {
    fn for_nested_instance(
        instance: &Shape,
        appearance_source: &Shape,
        source_id: u32,
        root_id: u32,
        parent: Option<&Self>,
        values_source: crate::render::paint::ComponentValuesSource,
        plan: &mut ProjectionOverridePlan,
    ) -> Result<Option<Self>, PdfExportError> {
        let values = instance.component_props.as_deref().unwrap_or(&[]);
        let normalized = instance
            .instance_overrides
            .as_ref()
            .map(|overrides| overrides.records.as_slice())
            .unwrap_or(&[]);
        let mask = appearance_source.instance_appearance_overrides;
        if values.is_empty() && normalized.is_empty() && mask == 0 && parent.is_none() {
            return Ok(None);
        }
        let parent_scope = parent.map(|context| context.scope).unwrap_or(ROOT_SCOPE);
        let scope = plan.child_scope(parent_scope, source_id)?;
        let depth = parent
            .map(|context| context.depth.saturating_add(1))
            .unwrap_or(1);
        plan.register_records(instance.id, scope, depth, normalized)?;
        plan.reserve_memory(
            prop_values_payload_bytes(values).ok_or(PdfExportError::ResourceBytes)?,
        )?;
        if mask != 0 {
            let appearance_bytes = plan.measure_shape_payload(appearance_source)?;
            plan.reserve_memory(appearance_bytes)?;
        }
        Ok(Some(Self {
            values_source,
            values: values.into(),
            appearance: (mask != 0).then(|| (root_id, mask, Arc::new(appearance_source.clone()))),
            inherited_body: parent.map(|_| (parent_scope, source_id, root_id)),
            scope,
            depth,
        }))
    }

    fn resolve_visible(&self, definition: u32) -> Option<bool> {
        self.policy().resolve_visible(definition)
    }

    #[cfg(test)]
    fn resolve_text(&self, definition: u32) -> Option<&str> {
        self.policy().resolve_text(definition)
    }

    fn resolve_swap(&self, definition: u32) -> Option<u32> {
        self.policy().resolve_swap(definition)
    }

    fn policy(&self) -> crate::render::paint::OverridePolicyView<'_> {
        crate::render::paint::OverridePolicyView::new(&self.values)
    }
}

impl<'a> EffectSubtreeProjection<'a> {
    /// Materialize the effective export scene. `None` means malformed/cyclic or
    /// over-budget input; callers then omit all islands and the PDF emitter's
    /// honest vector fallback keeps artwork visible.
    pub fn build(
        pool: &dyn ShapeSource,
        modifiers: &Modifiers,
        roots: &[u32],
        text: &'a dyn TextLayoutProvider,
    ) -> Result<Self, PdfExportError> {
        Self::build_inner(
            pool,
            modifiers,
            roots,
            ProjectionText::Borrowed(text),
            MAX_PDF_PROJECTION_BYTES,
        )
    }

    #[cfg(test)]
    pub(crate) fn build_with_memory_limit(
        pool: &dyn ShapeSource,
        modifiers: &Modifiers,
        roots: &[u32],
        text: &'a dyn TextLayoutProvider,
        memory_limit: usize,
    ) -> Result<Self, PdfExportError> {
        Self::build_inner(
            pool,
            modifiers,
            roots,
            ProjectionText::Borrowed(text),
            memory_limit,
        )
    }

    pub(crate) fn build_owned_with_memory_limit(
        pool: &dyn ShapeSource,
        modifiers: &Modifiers,
        roots: &[u32],
        memory_limit: usize,
    ) -> Result<EffectSubtreeProjection<'static>, PdfExportError> {
        EffectSubtreeProjection::build_inner(
            pool,
            modifiers,
            roots,
            ProjectionText::Owned {
                base: HashMap::new(),
                overrides: HashMap::new(),
            },
            memory_limit,
        )
    }

    fn build_inner(
        pool: &dyn ShapeSource,
        modifiers: &Modifiers,
        roots: &[u32],
        text: ProjectionText<'a>,
        memory_limit: usize,
    ) -> Result<Self, PdfExportError> {
        let mut builder = ProjectionBuildJob::owned(roots, memory_limit)?;
        loop {
            match builder.advance(pool, modifiers)? {
                ProjectionBuildStep::Inspected => {}
                ProjectionBuildStep::Complete(projection) => {
                    let mut projection = *projection;
                    projection.text = text;
                    return Ok(projection);
                }
            }
        }
    }

    pub fn projected_id(&self, source_id: u32) -> Option<u32> {
        self.source_roots.get(&source_id).copied()
    }

    pub fn visits(&self) -> usize {
        self.visits
    }

    /// Cumulative projected-node + override-scope work consumed while building.
    /// Exposed alongside `visits` so callers and stress tests can verify the
    /// projection stayed inside its documented linear work envelope.
    pub fn work_units(&self) -> usize {
        self.work_units
    }

    pub(crate) fn memory_bytes(&self) -> usize {
        self.memory_bytes
    }

    pub fn source_id(&self, projected_id: u32) -> Option<u32> {
        self.text_keys.get(&projected_id).map(|(source, _)| *source)
    }

    pub(crate) fn text_key(
        &self,
        projected_id: u32,
    ) -> Option<(u32, Option<OccurrenceTextLayoutKey>)> {
        self.text_keys.get(&projected_id).copied()
    }

    /// Storage admission for the virtual instance→variant edges used only by
    /// document-region vector emission. The projection already owns every
    /// occurrence; this accounts solely for one child-list slot per instance.
    pub(crate) fn vector_pdf_link_bytes(&self) -> Result<usize, PdfExportError> {
        self.occurrence_order
            .iter()
            .filter(|&&id| {
                self.shapes
                    .get(&id)
                    .is_some_and(|shape| matches!(shape.kind, Kind::Instance))
            })
            .count()
            .checked_mul(64)
            .ok_or(PdfExportError::ResourceBytes)
    }

    /// Materialize each resolved variant as the first child of its physical
    /// instance for vector PDF traversal. Island bounds/paint must run before
    /// this conversion: the raster walk follows `instance_variant` itself and
    /// would otherwise paint the same occurrence twice.
    pub(crate) fn prepare_vector_pdf(&mut self) -> Result<(), PdfExportError> {
        for &id in &self.occurrence_order {
            let Some(variant) = self.shapes.get(&id).and_then(|shape| {
                matches!(shape.kind, Kind::Instance)
                    .then_some(shape.instance_variant)
                    .flatten()
            }) else {
                continue;
            };
            let children = self
                .children
                .get_mut(&id)
                .ok_or(PdfExportError::Serialization)?;
            if !children.contains(&variant) {
                children
                    .try_reserve(1)
                    .map_err(|_| PdfExportError::ResourceBytes)?;
            }
        }
        for &id in &self.occurrence_order {
            let Some(variant) = self.shapes.get(&id).and_then(|shape| {
                matches!(shape.kind, Kind::Instance)
                    .then_some(shape.instance_variant)
                    .flatten()
            }) else {
                continue;
            };
            let children = self
                .children
                .get_mut(&id)
                .ok_or(PdfExportError::Serialization)?;
            if !children.contains(&variant) {
                children.insert(0, variant);
            }
            let variant_root = self
                .shapes
                .get_mut(&variant)
                .ok_or(PdfExportError::Serialization)?;
            variant_root.parent = id;
            variant_root.x = 0.0;
            variant_root.y = 0.0;
            variant_root.rotation = 0.0;
        }
        Ok(())
    }

    pub(crate) fn occurrences(
        &self,
    ) -> impl Iterator<Item = (u32, u32, Option<OccurrenceTextLayoutKey>, &Shape)> {
        self.shapes.iter().filter_map(|(&projected, shape)| {
            let &(source, text_hash) = self.text_keys.get(&projected)?;
            Some((projected, source, text_hash, shape))
        })
    }

    pub(crate) fn occurrence(
        &self,
        index: usize,
    ) -> Option<(u32, u32, Option<OccurrenceTextLayoutKey>, &Shape)> {
        let projected = *self.occurrence_order.get(index)?;
        let shape = self.shapes.get(&projected)?;
        let &(source, text_hash) = self.text_keys.get(&projected)?;
        Some((projected, source, text_hash, shape))
    }

    pub(crate) fn set_owned_text_layouts(
        &mut self,
        base: HashMap<u32, CachedText>,
        overrides: HashMap<(u32, OccurrenceTextLayoutKey), CachedText>,
    ) -> Result<(), PdfExportError> {
        match &mut self.text {
            ProjectionText::Owned {
                base: stored_base,
                overrides: stored_overrides,
            } => {
                *stored_base = base;
                *stored_overrides = overrides;
                Ok(())
            }
            ProjectionText::Borrowed(_) => Err(PdfExportError::Serialization),
        }
    }

    pub(crate) fn take_owned_text_layouts(
        &mut self,
    ) -> Result<ProjectionOwnedTextLayouts, PdfExportError> {
        match &mut self.text {
            ProjectionText::Owned { base, overrides } => {
                Ok((std::mem::take(base), std::mem::take(overrides)))
            }
            ProjectionText::Borrowed(_) => Err(PdfExportError::Serialization),
        }
    }
}

impl ShapeSource for EffectSubtreeProjection<'_> {
    fn get(&self, id: u32) -> Option<&Shape> {
        self.shapes.get(&id)
    }

    fn children_of(&self, parent: u32) -> &[u32] {
        if parent == ROOT_PARENT {
            &self.roots
        } else {
            self.children.get(&parent).map(Vec::as_slice).unwrap_or(&[])
        }
    }

    fn text_version(&self, id: u32) -> u64 {
        self.text_keys
            .get(&id)
            .map(|(source, _)| *source as u64)
            .unwrap_or(0)
    }

    fn scene_revision(&self) -> u64 {
        self.text_keys
            .values()
            .find_map(|(_, key)| key.map(|key| key.revision))
            .unwrap_or(0)
    }
}

impl TextLayoutProvider for EffectSubtreeProjection<'_> {
    fn layout(&self, node_id: u32) -> Option<&CachedText> {
        let (source, override_key) = self.text_keys.get(&node_id)?;
        match &self.text {
            ProjectionText::Borrowed(text) => override_key
                .and_then(|key| text.layout_override(node_id, key))
                .or_else(|| override_key.and_then(|key| text.layout_override(*source, key)))
                .or_else(|| text.layout(*source)),
            ProjectionText::Owned { base, overrides } => override_key
                .and_then(|key| overrides.get(&(node_id, key)))
                .or_else(|| override_key.and_then(|key| overrides.get(&(*source, key))))
                .or_else(|| base.get(source)),
        }
    }
}

/// A raster-isolated effect subtree (Task 5.5): the RGBA pixels of a node's subtree
/// (with its non-vector effects — drop/inner shadow, layer blur — baked IN) plus the
/// node-LOCAL rect the image covers. The emitter draws it under the node's own
/// already-pushed `local` matrix, so a rotated node's island rotates with it.
#[derive(Clone, Debug)]
pub struct RasterIsland {
    /// Straight-alpha RGBA8, row-major, `px_w × px_h`.
    pub rgba: Arc<[u8]>,
    pub px_w: u32,
    pub px_h: u32,
    /// `[x, y, w, h]` in the node's LOCAL space. It encloses the complete painted
    /// subtree and scales to fill this rect exactly.
    pub local_rect: (f32, f32, f32, f32),
    /// A backdrop-dependent blend owned by the active variant root. It cannot
    /// be baked against the island's transparent clear; the emitter reapplies
    /// it immediately around the island, inside the physical instance scope.
    pub inner_blend: Option<(crate::scene::paint_data::BlendMode, u32)>,
    /// Losses discovered while planning this exact effective subtree. The emitter
    /// consumes them only after the island was actually drawn, so a failed bake
    /// cannot claim limitations for pixels it did not replace.
    pub limitations: EffectSubtreeLimitations,
}

/// Limitations of one effective raster-island subtree. Node ids name the
/// offending nodes (not merely the island root), keeping the export report honest
/// for effects nested inside resolved/swapped instance variants.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct EffectSubtreeLimitations {
    pub backdrop_unsupported_nodes: Vec<u32>,
}

/// Bakes a node's subtree (INCLUDING its non-vector effects) into a [`RasterIsland`]
/// for embedding as a PDF image. The emitter calls this ONLY for a node the vector
/// policy can't represent faithfully (see [`effect_disposition`]). Dependency-
/// inverted exactly like [`PdfImageResolver`](super::image::PdfImageResolver): the
/// emitter never sees a Skia surface or the asset store — production wires the
/// `paint_export_subtree` bake behind it (`RenderState::export_node_pdf`), tests pass
/// a pre-baked map.
pub trait PdfEffectRasterizer {
    /// The island for node `id`, or `None` when it can't be produced (degenerate /
    /// over-cap size, or no rasterizer wired). `None` makes the emitter preserve
    /// vector content and report `effect-rasterization-failed`.
    fn rasterize(&self, id: u32) -> Option<RasterIsland>;
}

/// A rasterizer that never produces an island — the default for a subtree with no
/// effect nodes (a fully-vector export).
pub struct NoEffects;

impl PdfEffectRasterizer for NoEffects {
    fn rasterize(&self, _id: u32) -> Option<RasterIsland> {
        None
    }
}

/// A pre-baked island map IS a rasterizer (the production + parity wiring bakes every
/// island up front — mirroring how images/text are pre-materialized — then hands the
/// emitter a plain lookup).
impl PdfEffectRasterizer for HashMap<u32, RasterIsland> {
    fn rasterize(&self, id: u32) -> Option<RasterIsland> {
        self.get(&id).cloned()
    }
}

/// How the vector emitter must treat a node's effects.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EffectDisposition {
    /// No visible effect the vector policy can't represent — the normal vector path.
    Plain,
    /// A visible drop/inner shadow or layer blur — raster-isolate the smallest safe
    /// subtree (the node + descendants + effect reach) and embed it as one image.
    Rasterize,
    /// The node emits as ordinary vector content and the effect itself is lost.
    /// Raster isolation could not reproduce it either — an island bakes the
    /// node's OWN subtree, and a backdrop filter reads everything OUTSIDE it —
    /// so rasterizing would trade the node's vector fidelity for a blur of an
    /// empty backdrop. The emitter reports the loss instead of hiding it.
    VectorWithoutEffect,
}

/// Classify a node's effects for the emitter. A kind the registry marks as
/// unreproducible in raster wins and degrades the node to vector-without-effect;
/// otherwise a visible drop/inner/layer effect triggers raster isolation;
/// otherwise the node is a plain vector node. Deterministic in the shape's
/// effect bag.
///
/// Degrading concerns the EFFECT only — the node's body emits either way, the
/// same as the raster walk paints it. Both paths lose the frosted region and
/// keep the node.
pub fn effect_disposition(shape: &Shape) -> EffectDisposition {
    if text_requires_raster(shape) || paints_program_fill(shape) {
        return EffectDisposition::Rasterize;
    }
    // Read per-kind policy from the effect registry rather than re-deciding it
    // here: `render/effects/registry` is where an effect states what a vector
    // emitter can do with it, and a kind added there must not need a second
    // answer in this file.
    let mut disposition = EffectDisposition::Plain;
    for effect in shape.effects.iter().filter(|e| e.visible) {
        if requires_pdf_raster(effect) {
            return EffectDisposition::Rasterize;
        }
        if degrades_in_pdf(effect) {
            disposition = EffectDisposition::VectorWithoutEffect;
        }
    }
    disposition
}

/// A program fill is a shader with no vector form: its node is raster-isolated
/// exactly as a program effect is (the registry's `Rasterize` row), so the
/// island draws the program and the report says it was rasterized.
fn paints_program_fill(shape: &Shape) -> bool {
    shape.fills.iter().any(|fill| {
        fill.visible && matches!(fill.paint, crate::scene::paint_data::Paint::Program { .. })
    })
}

/// Paint combinations without an exact embedded-glyph representation use the
/// same raster-island owner as effects, preserving the composed appearance.
pub(super) fn text_requires_raster(shape: &Shape) -> bool {
    use crate::scene::paint_data::{BlendMode, Paint};
    shape.text.as_ref().is_some_and(|text| text.paragraphs.iter().any(|paragraph| {
        paragraph.spans.iter().any(|span| {
            let mut visible = span.fills.iter().filter(|fill| fill.visible && fill.opacity > 0.0);
            let Some(fill) = visible.next() else { return false; };
            if visible.next().is_some() { return true; }
            matches!(fill.blend_mode, BlendMode::LinearBurn | BlendMode::LinearDodge)
                || match &fill.paint {
                    Paint::Solid { .. } => false,
                    Paint::Linear { transform, .. } | Paint::Radial { transform, .. } => transform.is_some(),
                    // A program paint has no vector form: the run is island-rasterized.
                    Paint::Angular { .. } | Paint::Diamond { .. } | Paint::Image { .. } | Paint::Program { .. } => true,
                }
        })
    }))
}

/// The leaf-compatible device size, world-cancel base matrix, and node-local rect
/// for a box plus authored reach. Production subtree baking uses
/// [`effect_subtree_island_geometry`], which delegates to the same capped rect
/// geometry after calculating descendant visual bounds.
///
/// `reach` is `painted_outset_per_side(shape)` (`[left, top, right, bottom]`, LOCAL
/// units). `local` is the node's own local matrix; it is CANCELED in the bake base
/// (`base · local == S(scale) · T(l, t)`), so `paint_export_subtree(id, base, scale)`
/// paints the subtree AXIS-ALIGNED in the node's own frame — the emitter re-applies
/// `local` (rotation included) when drawing the image. `None` when the island would
/// be degenerate (≤ 0) or exceed [`MAX_EFFECT_ISLAND_PX`] in either axis.
pub fn effect_island_geometry(
    w: f32,
    h: f32,
    reach: [f32; 4],
    local: &Matrix,
    scale: f32,
) -> Option<EffectIslandGeometry> {
    let [l, t, r, b] = reach;
    let (l, t, r, b) = (l.max(0.0), t.max(0.0), r.max(0.0), b.max(0.0));
    effect_island_geometry_for_rect(
        Aabb {
            x: -l,
            y: -t,
            w: w + l + r,
            h: h + t + b,
        },
        local,
        scale,
    )
}

/// The canonical raster-island geometry for an effect-bearing node's complete
/// painted subtree. Bounds are accumulated bottom-up in each node's local
/// coordinate space so nested transforms, descendant strokes/effects, and open
/// container overflow are retained. A clipping frame intersects descendant
/// bounds with its own silhouette AABB; its own body remains unclipped. Effects
/// that wrap a subtree expand the body+descendant union exactly once.
///
/// The walk is iterative and capped. Malformed cycles or a graph beyond the
/// normal scene-walk limit return `None` rather than producing a truncated,
/// falsely-safe island.
pub fn effect_subtree_island_geometry(
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    id: u32,
    text_layout: &dyn TextLayoutProvider,
    scale: f32,
) -> Option<EffectIslandGeometry> {
    let plan = EffectSubtreeBoundsPlan::build(pool, modifiers, &[id], text_layout)?;
    plan.geometry(pool, modifiers, id, scale)
}

/// One bottom-up visual-bounds pass for all effect/instance island candidates.
/// Production builds this once over the override-applied projection, then every
/// island lookup is O(1); target count can no longer multiply subtree-walk work.
pub struct EffectSubtreeBoundsPlan {
    bounds: HashMap<u32, Option<Aabb>>,
    limitations: HashMap<u32, LimitationNode>,
    visits: usize,
}

#[derive(Default)]
struct LimitationNode {
    backdrop: bool,
    edges: Vec<u32>,
}

impl EffectSubtreeBoundsPlan {
    pub fn build(
        pool: &dyn ShapeSource,
        modifiers: &Modifiers,
        roots: &[u32],
        text_layout: &dyn TextLayoutProvider,
    ) -> Option<Self> {
        let mut bounds: HashMap<u32, Option<Aabb>> = HashMap::new();
        let mut limitations: HashMap<u32, LimitationNode> = HashMap::new();
        let mut walk = SceneWalk::new(
            pool,
            roots,
            SceneWalkOptions {
                follow_instance_variants: true,
                visible_only: true,
            },
        );
        while let Some(event) = walk.next_event().ok()? {
            let SceneWalkEvent::Exit(nid) = event else {
                continue;
            };
            let Some(shape) = pool.get(nid) else {
                continue;
            };
            let eff = modifiers.effective_local(shape);
            let reach = body_painted_outset_per_side(shape);
            let [left, top, right, bottom] = reach;
            // A text node's body is the region it PAINTS, in four directions —
            // the same `text_paint_extent` the tile index and the cull cover, so
            // an island planned here cannot be narrower than the region the
            // renderer would have painted into it.
            let [body_l, body_t, body_r, body_b] =
                if matches!(shape.kind, crate::scene::shape::Kind::Text) {
                    text_paint_extent(shape.text.as_ref(), eff.w, eff.h, text_layout.layout(nid))
                } else {
                    [0.0, 0.0, eff.w, eff.h]
                };
            let mut union = valid_aabb(Aabb {
                x: body_l - left,
                y: body_t - top,
                w: (body_r - body_l) + left + right,
                h: (body_b - body_t) + top + bottom,
            });
            let descendant_clip = (matches!(shape.kind, crate::scene::shape::Kind::Frame)
                && shape.clip_content)
                .then_some(Aabb {
                    x: 0.0,
                    y: 0.0,
                    w: eff.w,
                    h: eff.h,
                });
            let backdrop = shape
                .effects
                .iter()
                .any(|effect| effect.visible && degrades_in_pdf(effect));
            let mut limitation_edges = Vec::new();

            for &child in pool.children_of(nid) {
                if limitations.contains_key(&child) {
                    limitation_edges.push(child);
                }
                let Some(Some(child_bounds)) = bounds.get(&child).copied() else {
                    continue;
                };
                let Some(child_shape) = pool.get(child) else {
                    continue;
                };
                let child_local = local_affine(&modifiers.effective_local(child_shape));
                let mapped = child_local.map_rect_aabb_ltrb(
                    child_bounds.x,
                    child_bounds.y,
                    child_bounds.x + child_bounds.w,
                    child_bounds.y + child_bounds.h,
                );
                let visible = descendant_clip
                    .and_then(|clip| intersect_aabb(mapped, clip))
                    .or_else(|| descendant_clip.is_none().then_some(mapped));
                union = union_aabb(union, visible);
            }

            if matches!(shape.kind, crate::scene::shape::Kind::Instance) {
                if let Some(variant_id) = shape.instance_variant {
                    if limitations.contains_key(&variant_id) {
                        limitation_edges.push(variant_id);
                    }
                    if let (Some(Some(variant_bounds)), Some(variant)) =
                        (bounds.get(&variant_id).copied(), pool.get(variant_id))
                    {
                        let local = modifiers.effective_local(variant);
                        let variant_matrix =
                            instance_source_pose_base_matrix(&local) * local_matrix(&local);
                        union = union_aabb(union, map_matrix_aabb(&variant_matrix, variant_bounds));
                    }
                }
            }

            if let Some(mut subtree) = union {
                let [left, top, right, bottom] = subtree_effect_outset_per_side(shape);
                subtree.x -= left;
                subtree.y -= top;
                subtree.w += left + right;
                subtree.h += top + bottom;
                union = valid_aabb(subtree);
            }
            bounds.insert(nid, union);
            limitations.insert(
                nid,
                LimitationNode {
                    backdrop,
                    edges: limitation_edges,
                },
            );
        }

        let visits = walk.visits();
        Some(Self {
            bounds,
            limitations,
            visits,
        })
    }

    pub fn geometry(
        &self,
        pool: &dyn ShapeSource,
        modifiers: &Modifiers,
        id: u32,
        scale: f32,
    ) -> Option<EffectIslandGeometry> {
        let root = pool.get(id)?;
        let root_local = local_matrix(&modifiers.effective_local(root));
        let local_rect = self.bounds.get(&id).copied().flatten()?;
        effect_island_geometry_for_rect(local_rect, &root_local, scale)
    }

    pub fn visits(&self) -> usize {
        self.visits
    }

    pub fn limitations(&self, id: u32) -> EffectSubtreeLimitations {
        let mut result = EffectSubtreeLimitations::default();
        let mut stack = vec![id];
        let mut seen = std::collections::HashSet::new();
        while let Some(node_id) = stack.pop() {
            if !seen.insert(node_id) {
                continue;
            }
            let Some(node) = self.limitations.get(&node_id) else {
                continue;
            };
            if node.backdrop {
                result.backdrop_unsupported_nodes.push(node_id);
            }
            stack.extend(node.edges.iter().copied());
        }
        result
    }

    #[cfg(test)]
    fn stored_limitation_edges(&self) -> usize {
        self.limitations.values().map(|node| node.edges.len()).sum()
    }
}

fn map_matrix_aabb(matrix: &Matrix, bounds: Aabb) -> Option<Aabb> {
    let (mapped, _) = matrix.map_rect(Rect::from_xywh(bounds.x, bounds.y, bounds.w, bounds.h));
    valid_aabb(Aabb {
        x: mapped.left,
        y: mapped.top,
        w: mapped.width(),
        h: mapped.height(),
    })
}

fn effect_island_geometry_for_rect(
    rect: Aabb,
    local: &Matrix,
    scale: f32,
) -> Option<EffectIslandGeometry> {
    if !scale.is_finite() || scale <= 0.0 || !rect.w.is_finite() || !rect.h.is_finite() {
        return None;
    }
    let dev_w = (rect.w * scale).ceil() as i32;
    let dev_h = (rect.h * scale).ceil() as i32;
    if dev_w <= 0 || dev_h <= 0 || dev_w > MAX_EFFECT_ISLAND_PX || dev_h > MAX_EFFECT_ISLAND_PX {
        return None;
    }
    let inv = local.invert()?;
    let base = Matrix::scale((scale, scale)) * Matrix::translate((-rect.x, -rect.y)) * inv;
    Some(EffectIslandGeometry {
        dev_w,
        dev_h,
        base,
        local_rect: (rect.x, rect.y, rect.w, rect.h),
    })
}

fn valid_aabb(bounds: Aabb) -> Option<Aabb> {
    (bounds.x.is_finite()
        && bounds.y.is_finite()
        && bounds.w.is_finite()
        && bounds.h.is_finite()
        && bounds.w > 0.0
        && bounds.h > 0.0)
        .then_some(bounds)
}

fn union_aabb(left: Option<Aabb>, right: Option<Aabb>) -> Option<Aabb> {
    match (left, right) {
        (None, bounds) | (bounds, None) => bounds,
        (Some(a), Some(b)) => {
            let x = a.x.min(b.x);
            let y = a.y.min(b.y);
            let right = (a.x + a.w).max(b.x + b.w);
            let bottom = (a.y + a.h).max(b.y + b.h);
            Some(Aabb {
                x,
                y,
                w: right - x,
                h: bottom - y,
            })
        }
    }
}

fn intersect_aabb(left: Aabb, right: Aabb) -> Option<Aabb> {
    let x = left.x.max(right.x);
    let y = left.y.max(right.y);
    let far_x = (left.x + left.w).min(right.x + right.w);
    let far_y = (left.y + left.h).min(right.y + right.h);
    valid_aabb(Aabb {
        x,
        y,
        w: far_x - x,
        h: far_y - y,
    })
}

/// The bake geometry for one effect island (see [`effect_island_geometry`]).
#[derive(Clone, Debug)]
pub struct EffectIslandGeometry {
    /// Device pixel size of the bake surface.
    pub dev_w: i32,
    pub dev_h: i32,
    /// World-cancel bake base: `paint_export_subtree(id, &base, scale)` paints the
    /// subtree axis-aligned in the node's local frame at `scale`× over the visual bounds.
    pub base: Matrix,
    /// The node-local rect the baked image covers (`[x, y, w, h]`).
    pub local_rect: (f32, f32, f32, f32),
}

#[cfg(test)]
mod bounded_walk_tests {
    use std::cell::Cell;

    use super::*;
    use crate::render::text::EmptyTextLayoutProvider;
    use crate::scene::paint_data::{BlendMode, Effect, EffectKind};
    use crate::scene::shape::{Kind, PropValue};
    use crate::scene::shapes_pool::ShapesPool;

    #[test]
    fn source_root_pose_does_not_expand_pdf_instance_islands() {
        for live in [false, true] {
            let mut pool = ShapesPool::new();
            pool.upsert(Shape {
                id: 10,
                kind: Kind::Frame,
                x: 31.0,
                y: 27.0,
                w: 100.0,
                h: 80.0,
                rotation: 37.0,
                clip_content: true,
                ..Shape::default()
            });
            pool.upsert(Shape {
                id: 11,
                parent: 10,
                kind: Kind::Rect,
                x: 20.0,
                y: 10.0,
                w: 30.0,
                h: 10.0,
                rotation: 90.0,
                ..Shape::default()
            });
            pool.upsert(Shape {
                id: 20,
                kind: Kind::Instance,
                x: 200.0,
                y: 200.0,
                w: 100.0,
                h: 80.0,
                rotation: 90.0,
                instance_variant: Some(10),
                ..Shape::default()
            });
            let mut modifiers = Modifiers::new();
            if live {
                modifiers.set_box(10, 131.0, 97.0, 100.0, 80.0, 90.0, 0.0, false);
            }
            let geometry =
                effect_subtree_island_geometry(&pool, &modifiers, 20, &EmptyTextLayoutProvider, 1.0)
                    .unwrap();
            let (x, y, w, h) = geometry.local_rect;
            assert!(
                x.abs() < 0.001
                    && y.abs() < 0.001
                    && (w - 100.0).abs() < 0.001
                    && (h - 80.0).abs() < 0.001,
                "source root pose must not expand instance islands: {:?}",
                geometry.local_rect
            );
        }
    }

    #[test]
    fn source_root_pose_is_removed_when_pdf_materializes_vector_instances() {
        let mut pool = ShapesPool::new();
        pool.upsert(Shape {
            id: 10,
            kind: Kind::Frame,
            x: 31.0,
            y: 27.0,
            w: 100.0,
            h: 80.0,
            rotation: 37.0,
            skew: 23.0,
            flip_horizontal: true,
            ..Shape::default()
        });
        pool.upsert(Shape {
            id: 11,
            parent: 10,
            kind: Kind::Rect,
            w: 30.0,
            h: 10.0,
            rotation: 45.0,
            ..Shape::default()
        });
        pool.upsert(Shape {
            id: 20,
            kind: Kind::Instance,
            x: 200.0,
            y: 200.0,
            w: 100.0,
            h: 80.0,
            rotation: 90.0,
            instance_variant: Some(10),
            ..Shape::default()
        });
        let mut modifiers = Modifiers::new();
        modifiers.set_box(10, 131.0, 97.0, 100.0, 80.0, 73.0, 23.0, true);
        let mut projection =
            EffectSubtreeProjection::build(&pool, &modifiers, &[20], &EmptyTextLayoutProvider).unwrap();
        projection.prepare_vector_pdf().unwrap();
        let instance = projection
            .get(projection.projected_id(20).unwrap())
            .unwrap();
        let variant = projection.get(instance.instance_variant.unwrap()).unwrap();
        assert_eq!((variant.x, variant.y, variant.rotation), (0.0, 0.0, 0.0));
        assert_eq!(
            (variant.w, variant.h, variant.skew, variant.flip_horizontal),
            (100.0, 80.0, 23.0, true)
        );
        assert_eq!(instance.rotation, 90.0);
        let child = projection
            .get(projection.children_of(variant.id)[0])
            .unwrap();
        assert_eq!(child.rotation, 45.0);
        assert_eq!(pool.get(10).unwrap().rotation, 37.0);
    }

    struct WideSource {
        root: Shape,
        children: Vec<u32>,
        get_calls: Cell<usize>,
    }

    struct HiddenCycleSource {
        root: Shape,
        hidden: Shape,
        root_children: [u32; 1],
        hidden_children: [u32; 1],
    }

    impl ShapeSource for HiddenCycleSource {
        fn get(&self, id: u32) -> Option<&Shape> {
            match id {
                1 => Some(&self.root),
                2 => Some(&self.hidden),
                _ => None,
            }
        }

        fn children_of(&self, parent: u32) -> &[u32] {
            match parent {
                1 => &self.root_children,
                2 => &self.hidden_children,
                _ => &[],
            }
        }

        fn text_version(&self, _id: u32) -> u64 {
            0
        }
    }

    impl ShapeSource for WideSource {
        fn get(&self, id: u32) -> Option<&Shape> {
            self.get_calls.set(self.get_calls.get() + 1);
            (id == self.root.id).then_some(&self.root)
        }

        fn children_of(&self, parent: u32) -> &[u32] {
            if parent == self.root.id {
                &self.children
            } else {
                &[]
            }
        }

        fn text_version(&self, _id: u32) -> u64 {
            0
        }
    }

    #[test]
    fn rejects_wide_fanout_before_scheduling_child_enters() {
        let source = WideSource {
            root: Shape {
                id: 1,
                kind: Kind::Frame,
                visible: true,
                w: 10.0,
                h: 10.0,
                ..Shape::default()
            },
            children: (2..=100_002).collect(),
            get_calls: Cell::new(0),
        };

        assert!(effect_subtree_island_geometry(
            &source,
            &Modifiers::new(),
            1,
            &EmptyTextLayoutProvider,
            1.0,
        )
        .is_none());
        assert!(
            source.get_calls.get() <= 2,
            "fanout must be rejected before child nodes are scheduled or visited"
        );
    }

    #[test]
    fn projection_rejects_too_many_roots_before_reading_or_reserving_nodes() {
        let source = WideSource {
            root: Shape {
                id: 1,
                visible: true,
                ..Shape::default()
            },
            children: Vec::new(),
            get_calls: Cell::new(0),
        };
        let roots = vec![1; crate::scene::shapes_pool::SCENE_WALK_VISIT_LIMIT + 1];

        assert!(EffectSubtreeProjection::build(
            &source,
            &Modifiers::new(),
            &roots,
            &EmptyTextLayoutProvider,
        )
        .is_err());
        assert_eq!(source.get_calls.get(), 0);
    }

    #[test]
    fn projection_prunes_hidden_subtree_before_cycle_and_budget_work() {
        let source = HiddenCycleSource {
            root: Shape {
                id: 1,
                kind: Kind::Frame,
                visible: true,
                ..Shape::default()
            },
            hidden: Shape {
                id: 2,
                parent: 1,
                kind: Kind::Frame,
                visible: false,
                ..Shape::default()
            },
            root_children: [2],
            hidden_children: [2],
        };

        let projection = EffectSubtreeProjection::build(
            &source,
            &Modifiers::new(),
            &[1],
            &EmptyTextLayoutProvider,
        )
        .expect("hidden malformed content does not participate in export");

        assert!(projection.projected_id(2).is_none());
        assert!(projection.work_units() <= 4);
    }

    #[test]
    fn projection_rejects_cloned_shape_payload_before_exceeding_memory_budget() {
        let mut pool = ShapesPool::new();
        pool.upsert(Shape {
            id: 1,
            kind: Kind::Path,
            visible: true,
            path: Some(crate::scene::paint_data::PathData {
                fill_rule: crate::scene::paint_data::FillRule::NonZero,
                sub_paths: vec![crate::scene::paint_data::SubPath::new(
                    true,
                    (0..128)
                        .map(|index| crate::scene::paint_data::PathVertex {
                            x: index as f32,
                            y: 0.0,
                            handle_in: None,
                            handle_out: None,
                            vertex_type: crate::scene::paint_data::VertexType::Straight,
                        })
                        .collect(),
                )],
            }),
            ..Shape::default()
        });

        assert!(matches!(
            EffectSubtreeProjection::build_with_memory_limit(
                &pool,
                &Modifiers::new(),
                &[1],
                &EmptyTextLayoutProvider,
                512,
            ),
            Err(PdfExportError::ResourceBytes)
        ));
    }

    #[test]
    fn projection_payload_inspection_is_capped_and_exact_limit_completes() {
        let shape_with_fills = |count: usize| Shape {
            id: 1,
            visible: true,
            fills: (0..count)
                .map(|_| crate::scene::paint_data::Fill {
                    visible: true,
                    blend_mode: BlendMode::Normal,
                    opacity: 1.0,
                    paint: crate::scene::paint_data::Paint::Solid { rgba: 0xff00ffff },
                })
                .collect(),
            ..Shape::default()
        };

        let exactly_under = shape_with_fills(7);
        let mut exact = ProjectionOverridePlan::with_limits(usize::MAX, 8);
        assert!(exact.measure_shape_payload(&exactly_under).is_ok());
        assert_eq!(exact.inspection_units(), 8);

        let over = shape_with_fills(8);
        let mut capped = ProjectionOverridePlan::with_limits(usize::MAX, 8);
        assert_eq!(
            capped.measure_shape_payload(&over),
            Err(PdfExportError::SceneWalkLimit)
        );
        assert_eq!(capped.inspection_units(), 9);
    }

    #[test]
    fn repeated_completed_root_does_not_stall_the_bounds_plan() {
        let mut pool = ShapesPool::new();
        pool.upsert(Shape {
            id: 1,
            kind: Kind::Rect,
            visible: true,
            w: 10.0,
            h: 10.0,
            ..Shape::default()
        });

        let plan = EffectSubtreeBoundsPlan::build(
            &pool,
            &Modifiers::new(),
            &[1, 1],
            &EmptyTextLayoutProvider,
        )
        .expect("a repeated completed node is reused, not re-entered");

        assert_eq!(plan.visits(), 2);
        assert!(plan.geometry(&pool, &Modifiers::new(), 1, 1.0).is_some());
    }

    #[test]
    fn projected_plan_finds_backdrop_inside_a_swapped_variant() {
        const SWAP_DEF: u32 = 70;
        let mut pool = ShapesPool::new();
        pool.upsert(Shape {
            id: 10,
            kind: Kind::Frame,
            ..Shape::default()
        });
        pool.upsert(Shape {
            id: 11,
            parent: 10,
            kind: Kind::Instance,
            instance_variant: Some(20),
            component_prop_refs: Some([None, None, Some(SWAP_DEF)]),
            ..Shape::default()
        });
        pool.upsert(Shape {
            id: 20,
            kind: Kind::Frame,
            ..Shape::default()
        });
        pool.upsert(Shape {
            id: 30,
            kind: Kind::Frame,
            ..Shape::default()
        });
        pool.upsert(Shape {
            id: 31,
            parent: 30,
            kind: Kind::Rect,
            visible: true,
            w: 20.0,
            h: 20.0,
            effects: vec![Effect { program: None,
                kind: EffectKind::BackgroundBlur,
                visible: true,
                blend_mode: BlendMode::Normal,
                rgba: 0,
                offset: (0.0, 0.0),
                radius: 8.0,
                spread: 0.0,
            }],
            ..Shape::default()
        });
        pool.upsert(Shape {
            id: 1,
            kind: Kind::Instance,
            visible: true,
            instance_variant: Some(10),
            component_props: Some(vec![(SWAP_DEF, PropValue::Ref(30))]),
            ..Shape::default()
        });

        let modifiers = Modifiers::new();
        let text = EmptyTextLayoutProvider;
        let projection = EffectSubtreeProjection::build(&pool, &modifiers, &[1], &text).unwrap();
        let plan = EffectSubtreeBoundsPlan::build(
            &projection,
            &Modifiers::new(),
            projection.roots(),
            &projection,
        )
        .unwrap();
        let root = projection.projected_id(1).unwrap();
        let sources: Vec<u32> = plan
            .limitations(root)
            .backdrop_unsupported_nodes
            .iter()
            .filter_map(|id| projection.source_id(*id))
            .collect();
        assert_eq!(sources, vec![31]);
    }

    #[test]
    fn projection_rejects_an_override_selected_swap_cycle() {
        const SWAP_DEF: u32 = 70;
        let mut pool = ShapesPool::new();
        pool.upsert(Shape {
            id: 10,
            kind: Kind::Frame,
            ..Shape::default()
        });
        pool.upsert(Shape {
            id: 11,
            parent: 10,
            kind: Kind::Instance,
            instance_variant: Some(20),
            component_prop_refs: Some([None, None, Some(SWAP_DEF)]),
            ..Shape::default()
        });
        pool.upsert(Shape {
            id: 20,
            kind: Kind::Frame,
            ..Shape::default()
        });
        pool.upsert(Shape {
            id: 1,
            kind: Kind::Instance,
            visible: true,
            instance_variant: Some(10),
            component_props: Some(vec![(SWAP_DEF, PropValue::Ref(10))]),
            ..Shape::default()
        });

        assert!(matches!(
            EffectSubtreeProjection::build(
                &pool,
                &Modifiers::new(),
                &[1],
                &EmptyTextLayoutProvider,
            ),
            Err(PdfExportError::SceneCycle)
        ));
    }

    #[test]
    fn projection_resolves_hidden_repeated_variant_before_cycle_admission() {
        let mut pool = ShapesPool::new();
        pool.upsert(Shape {
            id: 10,
            kind: Kind::Frame,
            visible: true,
            ..Shape::default()
        });
        pool.upsert(Shape {
            id: 30,
            parent: 10,
            kind: Kind::Instance,
            visible: true,
            instance_variant: Some(40),
            ..Shape::default()
        });
        pool.upsert(Shape {
            id: 40,
            kind: Kind::Frame,
            visible: true,
            ..Shape::default()
        });
        pool.upsert(Shape {
            id: 41,
            parent: 40,
            kind: Kind::Instance,
            visible: true,
            instance_variant: Some(40),
            ..Shape::default()
        });
        pool.upsert(Shape {
            id: 20,
            kind: Kind::Instance,
            visible: true,
            instance_variant: Some(10),
            instance_overrides: Some(crate::scene::shape::InstanceOverrides {
                hash: 1,
                records: vec![InstanceNodeOverride {
                    source_id: 40,
                    scope: vec![30, 41],
                    core_mask:
                        crate::delta::generated_layout_v2::INSTANCE_OVERRIDE_CORE_FLAG_VISIBLE,
                    visible: false,
                    ..InstanceNodeOverride::default()
                }],
            }),
            ..Shape::default()
        });

        let projection = EffectSubtreeProjection::build(
            &pool,
            &Modifiers::new(),
            &[20],
            &EmptyTextLayoutProvider,
        )
        .expect("the hidden repeated variant paints nothing and is not a cycle");

        assert!(projection.work_units() < 100);
    }

    #[test]
    fn projection_override_scope_work_is_linear_in_nested_instance_depth() {
        const DEPTH: u32 = 2_000;
        const FIRST_VARIANT: u32 = 10_000;
        const FIRST_INSTANCE: u32 = 20_000;
        let mut pool = ShapesPool::new();

        pool.upsert(Shape {
            id: 1,
            kind: Kind::Instance,
            visible: true,
            instance_variant: Some(FIRST_VARIANT),
            // One root value keeps the owned override projection active through
            // every nested occurrence without adding per-level override payload.
            component_props: Some(vec![(77, PropValue::Bool(true))]),
            ..Shape::default()
        });

        for level in 0..DEPTH {
            let variant_id = FIRST_VARIANT + level;
            pool.upsert(Shape {
                id: variant_id,
                kind: Kind::Frame,
                visible: true,
                w: 10.0,
                h: 10.0,
                ..Shape::default()
            });
            if level + 1 < DEPTH {
                pool.upsert(Shape {
                    id: FIRST_INSTANCE + level,
                    parent: variant_id,
                    kind: Kind::Instance,
                    visible: true,
                    instance_variant: Some(variant_id + 1),
                    ..Shape::default()
                });
            }
        }

        let projection = EffectSubtreeProjection::build(
            &pool,
            &Modifiers::new(),
            &[1],
            &EmptyTextLayoutProvider,
        )
        .expect("a deep acyclic instance chain remains projectable");
        let projected_nodes = usize::try_from(DEPTH * 2).unwrap();
        assert!(
            projection.work_units() <= projected_nodes * 12,
            "ancestry, scope and inherited-policy work must stay linear"
        );
    }

    #[test]
    fn limitation_storage_is_linear_in_a_deep_backdrop_chain() {
        let mut pool = ShapesPool::new();
        const NODES: u32 = 2_000;
        for id in 1..=NODES {
            pool.upsert(Shape {
                id,
                parent: if id == 1 { ROOT_PARENT } else { id - 1 },
                kind: Kind::Frame,
                visible: true,
                w: 10.0,
                h: 10.0,
                effects: vec![Effect { program: None,
                    kind: EffectKind::BackgroundBlur,
                    visible: true,
                    blend_mode: BlendMode::Normal,
                    rgba: 0,
                    offset: (0.0, 0.0),
                    radius: 1.0,
                    spread: 0.0,
                }],
                ..Shape::default()
            });
        }

        let plan = EffectSubtreeBoundsPlan::build(
            &pool,
            &Modifiers::new(),
            &[1],
            &EmptyTextLayoutProvider,
        )
        .expect("bounded chain");
        assert!(plan.stored_limitation_edges() < NODES as usize);
        assert_eq!(
            plan.limitations(1).backdrop_unsupported_nodes.len(),
            NODES as usize
        );
    }

    #[test]
    fn borrowed_and_owned_override_adapters_apply_the_same_policy() {
        const VISIBLE_DEF: u32 = 7;
        const TEXT_DEF: u32 = 8;
        const SWAP_DEF: u32 = 9;
        let instance = Shape {
            id: 1,
            component_props: Some(vec![
                (VISIBLE_DEF, PropValue::Bool(true)),
                (TEXT_DEF, PropValue::Text("override".into())),
                (SWAP_DEF, PropValue::Ref(99)),
            ]),
            instance_overrides: Some(crate::scene::shape::InstanceOverrides {
                hash: 123,
                records: vec![InstanceNodeOverride {
                    source_id: 42,
                    core_mask:
                        crate::delta::generated_layout_v2::INSTANCE_OVERRIDE_CORE_FLAG_OPACITY
                            | crate::delta::generated_layout_v2::INSTANCE_OVERRIDE_CORE_FLAG_VISIBLE,
                    opacity: 0.4,
                    visible: false,
                    section_mask: crate::delta::generated_layout_v2::SECTION_BIT_TEXT,
                    text: Some(crate::text::doc::TextData::default()),
                    ..InstanceNodeOverride::default()
                }],
            }),
            instance_appearance_overrides: SECTION_BIT_FILLS,
            fills: vec![crate::scene::paint_data::Fill {
                visible: true,
                blend_mode: BlendMode::Normal,
                opacity: 1.0,
                paint: crate::scene::paint_data::Paint::Solid { rgba: 0x123456FF },
            }],
            ..Shape::default()
        };
        let base = Shape {
            id: 42,
            visible: true,
            opacity: 1.0,
            ..Shape::default()
        };
        let borrowed = crate::render::paint::OverrideContext::for_instance(&instance, 42)
            .expect("borrowed lens");
        let mut owned_plan = ProjectionOverridePlan::production();
        let owned = ProjectionOverrides::for_nested_instance(
            &instance,
            &instance,
            1,
            42,
            None,
            crate::render::paint::ComponentValuesSource::Shape(instance.id),
            &mut owned_plan,
        )
        .expect("bounded owned plan")
        .expect("owned export adapter");

        assert_eq!(
            borrowed.resolve_visible(VISIBLE_DEF),
            owned.resolve_visible(VISIBLE_DEF)
        );
        assert_eq!(
            borrowed.resolve_text(TEXT_DEF),
            owned.resolve_text(TEXT_DEF)
        );
        assert_eq!(
            borrowed.resolve_swap(SWAP_DEF),
            owned.resolve_swap(SWAP_DEF)
        );
        assert_eq!(
            borrowed.text_source(42, None),
            owned_plan
                .normalized_text_source(&owned, 42)
                .unwrap()
                .unwrap()
        );
        let borrowed_shape = borrowed.apply_shape(42, &base).unwrap();
        let owned_shape = owned_plan.apply_shape(&owned, 42, &base).unwrap();
        assert_eq!(borrowed_shape.visible, owned_shape.visible);
        assert_eq!(borrowed_shape.opacity, owned_shape.opacity);
        assert_eq!(borrowed_shape.fills.len(), owned_shape.fills.len());
        assert_eq!(borrowed_shape.fills[0].paint, owned_shape.fills[0].paint);
    }
}
