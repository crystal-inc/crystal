//! Vector-PDF export entry: `RenderState::export_node_pdf` + `bake_effect_islands`.
//! Shares the bounds/matrix helpers in the parent `export` module.

use skia_safe::{Color, Image, Matrix};

use std::collections::{HashMap, VecDeque};

use super::{export_bounds, parent_world_matrix, slice_region_base};
use crate::export::framing::{export_paintability, ExportFraming, ExportPaintability};
use crate::export::pdf::{
    effect_disposition, emit_pdf_with_resource_limits,
    emit_projected_region_pdf_with_resource_limits, emit_subtree_pdf_with_resource_limits,
    EffectDisposition, EffectSubtreeBoundsPlan, EffectSubtreeProjection, ExportReport,
    PdfExportError, PdfExportFailure, PdfImageMemoryBudget, PdfImageResolution, PdfImageResolver,
    PdfTextLayouts, ProjectionBuildJob, ProjectionBuildStep, RasterIsland, SkiaTypefaceEmbedder,
};
use crate::render::engine::providers::{ExportAssets, RenderedInstances, TextLayouts};
use crate::render::engine::raster::ensure_cpu_source;
use crate::render::engine::resources::pinned_assets::AssetStore;
use crate::render::engine::resources::pinned_fonts::{
    FontExportSnapshotCursor, FontExportSnapshotStep,
};
use crate::render::engine::text_nodes::text_layout_job;
use crate::render::engine::{alloc_render_target, OverrideTextLayoutCache, RenderState};
use crate::render::engine::{ExportRequestId, ExportStatus};
use crate::render::paint::try_paint_export_subtree;
use crate::render::text::{
    layout_text, text_layout_working_bytes, CachedText, TextLayoutWorkingBytesCursor,
    TextLayoutWorkingBytesStep, TextStroke,
};
use crate::scene::shape::Kind;
use crate::scene::shapes_pool::{
    SceneWalk, SceneWalkBudget, SceneWalkError, SceneWalkEvent, SceneWalkOptions, ShapeSource,
};
use crate::scene::versioned::ScenePin;

type PdfTextOccurrence = (
    u32,
    u32,
    Option<crate::render::text::OccurrenceTextLayoutKey>,
);

type PdfJobOutcome = Result<(Vec<u8>, ExportReport), PdfExportFailure>;

struct AcceptedPdfExport {
    id: ExportRequestId,
    node_id: u32,
    contents_only: bool,
    pin: ScenePin,
    modifiers: crate::scene::modifiers::Modifiers,
    /// The program definitions registered when the export was accepted.
    programs: crate::render::programs::ProgramStore,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PdfExportPhase {
    Projection,
    Resources,
    Fonts,
    Layout,
    Assets,
    Islands,
    EmitBoundary,
    Emit,
    Done,
}

struct PdfExportJob {
    node_id: u32,
    contents_only: bool,
    phase: PdfExportPhase,
    outcome: Option<PdfJobOutcome>,
    pin: ScenePin,
    modifiers: crate::scene::modifiers::Modifiers,
    /// The program definitions every island of this export draws with.
    programs: crate::render::programs::ProgramStore,
    framing: Option<ExportFraming>,
    projection: Option<EffectSubtreeProjection<'static>>,
    projection_builder: Option<ProjectionBuildJob>,
    image_budget: PdfImageMemoryBudget,
    resource_cursor: usize,
    resource_field_cursor: usize,
    resource_text_done: bool,
    resource_text_registered: bool,
    resource_paragraph_cursor: usize,
    resource_span_cursor: usize,
    resource_span_fill_cursor: usize,
    asset_ids: Vec<u32>,
    asset_set: std::collections::HashSet<u32>,
    text_occurrences: Vec<PdfTextOccurrence>,
    font_family_ids: Vec<u32>,
    font_family_set: std::collections::HashSet<u32>,
    font_cursor: FontExportSnapshotCursor,
    snapshot_remaining_bytes: usize,
    fonts: crate::text::fonts::FontStore,
    assets: AssetStore,
    layout_cursor: usize,
    layout_working_cursor: Option<TextLayoutWorkingBytesCursor>,
    layout_meta: Option<(u64, f32, f32, Option<TextStroke>)>,
    text_layouts: std::collections::HashMap<u32, CachedText>,
    override_text_layouts: OverrideTextLayoutCache,
    asset_cursor: usize,
    images: std::collections::HashMap<u32, (std::sync::Arc<[u8]>, u32, u32)>,
    rejected_images: std::collections::HashSet<u32>,
    effect_islands: std::collections::HashMap<u32, RasterIsland>,
    island_discovery_cursor: usize,
    island_covered: std::collections::HashMap<u32, bool>,
    island_targets: Vec<(u32, u32)>,
    island_bounds: Option<EffectSubtreeBoundsPlan>,
    island_cursor: usize,
}

impl PdfExportJob {
    fn new(request: AcceptedPdfExport) -> Self {
        Self {
            node_id: request.node_id,
            contents_only: request.contents_only,
            phase: PdfExportPhase::Projection,
            outcome: None,
            pin: request.pin,
            modifiers: request.modifiers,
            programs: request.programs,
            framing: None,
            projection: None,
            projection_builder: None,
            image_budget: PdfImageMemoryBudget::production(),
            resource_cursor: 0,
            resource_field_cursor: 0,
            resource_text_done: false,
            resource_text_registered: false,
            resource_paragraph_cursor: 0,
            resource_span_cursor: 0,
            resource_span_fill_cursor: 0,
            asset_ids: Vec::new(),
            asset_set: std::collections::HashSet::new(),
            text_occurrences: Vec::new(),
            font_family_ids: Vec::new(),
            font_family_set: std::collections::HashSet::new(),
            font_cursor: FontExportSnapshotCursor::new(),
            snapshot_remaining_bytes: PdfImageMemoryBudget::production().remaining_bytes(),
            fonts: crate::text::fonts::FontStore::with_bundled(),
            assets: AssetStore::empty_export(),
            layout_cursor: 0,
            layout_working_cursor: None,
            layout_meta: None,
            text_layouts: std::collections::HashMap::new(),
            override_text_layouts: OverrideTextLayoutCache::new(),
            asset_cursor: 0,
            images: std::collections::HashMap::new(),
            rejected_images: std::collections::HashSet::new(),
            effect_islands: std::collections::HashMap::new(),
            island_discovery_cursor: 0,
            island_covered: std::collections::HashMap::new(),
            island_targets: Vec::new(),
            island_bounds: None,
            island_cursor: 0,
        }
    }
}

pub(crate) struct PdfExportQueue {
    next_id: ExportRequestId,
    queued: VecDeque<AcceptedPdfExport>,
    active: Option<(ExportRequestId, PdfExportJob)>,
    outcomes: HashMap<ExportRequestId, PdfJobOutcome>,
}

impl PdfExportQueue {
    pub(crate) fn new() -> Self {
        Self {
            next_id: 1 << 31,
            queued: VecDeque::new(),
            active: None,
            outcomes: HashMap::new(),
        }
    }

    fn accept(
        &mut self,
        node_id: u32,
        contents_only: bool,
        pin: ScenePin,
        modifiers: crate::scene::modifiers::Modifiers,
        programs: crate::render::programs::ProgramStore,
    ) -> ExportRequestId {
        let id = self.next_id;
        self.next_id = self.next_id.wrapping_add(1);
        self.queued.push_back(AcceptedPdfExport {
            id,
            node_id,
            contents_only,
            pin,
            modifiers,
            programs,
        });
        self.start_next();
        id
    }

    fn start_next(&mut self) {
        if self.active.is_some() {
            return;
        }
        if let Some(request) = self.queued.pop_front() {
            let id = request.id;
            self.active = Some((id, PdfExportJob::new(request)));
        }
    }

    fn status(&self, id: ExportRequestId) -> ExportStatus {
        if self
            .active
            .as_ref()
            .is_some_and(|(active, _)| *active == id)
        {
            ExportStatus::Active
        } else if self.queued.iter().any(|request| request.id == id) {
            ExportStatus::Queued
        } else if let Some(outcome) = self.outcomes.get(&id) {
            match outcome {
                Ok(_) => ExportStatus::Completed,
                Err(failure) => match failure.error {
                    PdfExportError::SceneWalkLimit => ExportStatus::ResourceLimit,
                    PdfExportError::SceneCycle => ExportStatus::SceneCycle,
                    PdfExportError::ResourceBytes => ExportStatus::ResourceBytes,
                    _ => ExportStatus::Failed,
                },
            }
        } else {
            ExportStatus::Unknown
        }
    }

    fn cancel(&mut self, id: ExportRequestId) -> bool {
        if self
            .active
            .as_ref()
            .is_some_and(|(active, _)| *active == id)
        {
            self.active = None;
            self.start_next();
            return true;
        }
        let Some(index) = self.queued.iter().position(|request| request.id == id) else {
            return false;
        };
        self.queued.remove(index);
        true
    }
}

/// One-shape view used only while baking an instance island. The active
/// variant-root blend needs the real document backdrop, so the transparent
/// bake sees that root as normal and returns the authored blend as metadata for
/// the PDF emitter to apply around the finished image.
struct NeutralizedBlendSource<'a> {
    inner: &'a dyn ShapeSource,
    id: u32,
    shape: crate::scene::shape::Shape,
}

impl ShapeSource for NeutralizedBlendSource<'_> {
    fn get(&self, id: u32) -> Option<&crate::scene::shape::Shape> {
        if id == self.id {
            Some(&self.shape)
        } else {
            self.inner.get(id)
        }
    }

    fn children_of(&self, parent: u32) -> &[u32] {
        self.inner.children_of(parent)
    }

    fn text_version(&self, id: u32) -> u64 {
        self.inner.text_version(id)
    }

    fn scene_revision(&self) -> u64 {
        self.inner.scene_revision()
    }
}

// Admit collection storage before allocating it. Each asset candidate can
// occupy the ordered-id Vec, resolver HashMap/HashSet storage, and the emitter's
// materialization cache. One KiB per candidate is above four worst-case table
// buckets for those concrete entry types; text payload/layout has its own charge.
const PDF_RESOURCE_COLLECTION_FIXED_BYTES: usize = 64 * 1024;
const PDF_ASSET_COLLECTION_SLOT_BYTES: usize = 1024;
const PDF_TEXT_COLLECTION_SLOT_BYTES: usize = 64;

#[derive(Clone, Copy)]
struct PdfResourceCollectionPlan {
    asset_capacity: usize,
    text_capacity: usize,
    memory_bytes: usize,
}

struct PdfResourceCollections {
    asset_ids: Vec<u32>,
    text_occurrences: Vec<PdfTextOccurrence>,
}

impl PdfResourceCollectionPlan {
    fn with_counts(asset_capacity: usize, text_capacity: usize) -> Option<Self> {
        let memory_bytes = PDF_RESOURCE_COLLECTION_FIXED_BYTES
            .checked_add(asset_capacity.checked_mul(PDF_ASSET_COLLECTION_SLOT_BYTES)?)?
            .checked_add(text_capacity.checked_mul(PDF_TEXT_COLLECTION_SLOT_BYTES)?)?;
        Some(Self {
            asset_capacity,
            text_capacity,
            memory_bytes,
        })
    }

    fn for_projection(projection: &EffectSubtreeProjection<'_>) -> Result<Self, PdfExportError> {
        let mut assets = 0usize;
        let mut text = 0usize;
        for (_, _, _, shape) in projection.occurrences() {
            assets = assets
                .checked_add(shape.visible_image_refs().count())
                .ok_or(PdfExportError::ResourceBytes)?;
            text = text
                .checked_add(usize::from(shape.text.is_some()))
                .ok_or(PdfExportError::ResourceBytes)?;
        }
        Self::with_counts(assets, text).ok_or(PdfExportError::ResourceBytes)
    }

    #[cfg(test)]
    fn memory_bytes(self) -> usize {
        self.memory_bytes
    }

    fn allocate(
        self,
        budget: &mut PdfImageMemoryBudget,
    ) -> Result<PdfResourceCollections, PdfExportError> {
        if !budget.reserve_bytes(self.memory_bytes) {
            return Err(PdfExportError::ResourceBytes);
        }
        let mut asset_ids = Vec::new();
        asset_ids
            .try_reserve_exact(self.asset_capacity)
            .map_err(|_| PdfExportError::ResourceBytes)?;
        let mut text_occurrences = Vec::new();
        text_occurrences
            .try_reserve_exact(self.text_capacity)
            .map_err(|_| PdfExportError::ResourceBytes)?;
        Ok(PdfResourceCollections {
            asset_ids,
            text_occurrences,
        })
    }
}

struct ProjectionPdfTextLayouts<'projection, 'text> {
    projection: &'projection EffectSubtreeProjection<'text>,
    base: &'projection mut std::collections::HashMap<u32, CachedText>,
    overrides: &'projection mut OverrideTextLayoutCache,
}

impl PdfTextLayouts for ProjectionPdfTextLayouts<'_, '_> {
    fn layout_mut(&mut self, node: u32) -> Option<&mut CachedText> {
        let (source, key) = self.projection.text_key(node)?;
        if let Some(key) = key {
            if self.overrides.contains_key(&(node, key)) {
                return self.overrides.get_mut(&(node, key));
            }
            if self.overrides.contains_key(&(source, key)) {
                return self.overrides.get_mut(&(source, key));
            }
        }
        self.base.get_mut(&source)
    }

    fn visit_unique(&mut self, visitor: &mut dyn FnMut(&mut CachedText)) {
        for layout in self.base.values_mut() {
            visitor(layout);
        }
        for layout in self.overrides.values_mut() {
            visitor(layout);
        }
    }
}

fn estimate_projection_text_bytes(
    projection: &EffectSubtreeProjection<'_>,
    occurrences: &[(
        u32,
        u32,
        Option<crate::render::text::OccurrenceTextLayoutKey>,
    )],
    fonts: &crate::text::fonts::FontStore,
    max_bytes: usize,
) -> Result<usize, PdfExportError> {
    estimate_projection_text_bytes_with(projection, occurrences, fonts, max_bytes, || {})
}

fn estimate_projection_text_bytes_with(
    projection: &EffectSubtreeProjection<'_>,
    occurrences: &[PdfTextOccurrence],
    fonts: &crate::text::fonts::FontStore,
    max_bytes: usize,
    before_face_set_allocation: impl FnOnce(),
) -> Result<usize, PdfExportError> {
    // Admit layout from the actual authored document shape: occurrence count,
    // paragraph/run tables, UTF-8 inputs, and a structural per-input-byte upper
    // bound for shaped glyph/position slots. Physical font faces are charged
    // below from their exact sfnt table sizes, once per face.
    const GLYPH_LAYOUT_SLOT_BYTES: usize = std::mem::size_of::<u32>() * 4
        + std::mem::size_of::<f32>() * 8
        + std::mem::size_of::<usize>() * 2;
    let mut bytes = occurrences
        .len()
        .checked_mul(std::mem::size_of::<CachedText>() + std::mem::size_of::<PdfTextOccurrence>())
        .ok_or(PdfExportError::ResourceBytes)?;
    let mut alias_slots = fonts
        .layout_global_font_alias_slots()
        .ok_or(PdfExportError::ResourceBytes)?;
    let admit = |bytes: usize| {
        if bytes > max_bytes {
            Err(PdfExportError::ResourceBytes)
        } else {
            Ok(bytes)
        }
    };
    bytes = admit(bytes)?;
    for &(projected, _, _) in occurrences {
        let Some(text) = projection
            .get(projected)
            .and_then(|shape| shape.text.as_ref())
        else {
            continue;
        };
        let has_stroke = text_layout_job(
            projection,
            &crate::scene::modifiers::Modifiers::new(),
            projected,
        )
        .and_then(|(_, _, _, stroke)| stroke)
        .is_some();
        bytes = bytes
            .checked_add(
                text_layout_working_bytes(text, has_stroke).ok_or(PdfExportError::ResourceBytes)?,
            )
            .ok_or(PdfExportError::ResourceBytes)?;
        bytes = bytes
            .checked_add(std::mem::size_of_val(text))
            .and_then(|total| {
                total.checked_add(
                    text.paragraphs
                        .len()
                        .checked_mul(std::mem::size_of::<crate::text::doc::TextParagraph>())?,
                )
            })
            .ok_or(PdfExportError::ResourceBytes)?;
        bytes = admit(bytes)?;
        for paragraph in &text.paragraphs {
            bytes = bytes
                .checked_add(
                    paragraph
                        .spans
                        .len()
                        .checked_mul(std::mem::size_of::<crate::text::doc::TextSpan>())
                        .ok_or(PdfExportError::ResourceBytes)?,
                )
                .ok_or(PdfExportError::ResourceBytes)?;
            bytes = admit(bytes)?;
            for span in &paragraph.spans {
                alias_slots = alias_slots
                    .checked_add(
                        fonts
                            .layout_font_alias_slots(span.font_alias.as_str())
                            .ok_or(PdfExportError::ResourceBytes)?,
                    )
                    .ok_or(PdfExportError::ResourceBytes)?;
                let input = span
                    .text
                    .len()
                    .checked_add(span.font_alias.len())
                    .ok_or(PdfExportError::ResourceBytes)?;
                let shaped = span
                    .text
                    .len()
                    .checked_mul(GLYPH_LAYOUT_SLOT_BYTES)
                    .ok_or(PdfExportError::ResourceBytes)?;
                let payload = input
                    .checked_add(shaped)
                    .ok_or(PdfExportError::ResourceBytes)?;
                bytes = bytes
                    .checked_add(payload)
                    .ok_or(PdfExportError::ResourceBytes)?;
                bytes = admit(bytes)?;
            }
        }
    }
    // Reserve the alias/face set before constructing it. Four pointer-sized
    // words per possible slot conservatively cover HashSet bucket/control data;
    // duplicate aliases intentionally over-admit rather than allocate first.
    bytes = bytes
        .checked_add(
            alias_slots
                .checked_mul(std::mem::size_of::<usize>() * 4)
                .ok_or(PdfExportError::ResourceBytes)?,
        )
        .ok_or(PdfExportError::ResourceBytes)?;
    bytes = admit(bytes)?;
    let aliases = occurrences.iter().flat_map(|(projected, _, _)| {
        projection
            .get(*projected)
            .and_then(|shape| shape.text.as_ref())
            .into_iter()
            .flat_map(|text| text.paragraphs.iter())
            .flat_map(|paragraph| paragraph.spans.iter())
            .map(|span| span.font_alias.as_str())
    });
    before_face_set_allocation();
    bytes = bytes
        .checked_add(
            fonts
                .layout_font_table_bytes_bounded(aliases, alias_slots)
                .ok_or(PdfExportError::ResourceBytes)?,
        )
        .ok_or(PdfExportError::ResourceBytes)?;
    admit(bytes)
}

impl RenderState {
    /// Queue a vector-PDF export. The host advances it through `export_step`, so
    /// accepting a request never performs scene traversal, shaping, raster-island
    /// work, or serialization on the caller's stack.
    pub fn begin_node_pdf_export(&mut self, id: u32, contents_only: bool) -> ExportRequestId {
        let requested = self.pool.get(id);
        let modifiers = if requested.is_some_and(|shape| {
            ExportFraming::for_kind(&shape.kind) == ExportFraming::DocumentRegion
        }) {
            crate::scene::modifiers::Modifiers::new()
        } else {
            self.modifiers.clone()
        };
        let programs = self.programs.pinned();
        self.pdf_export_queue
            .accept(id, contents_only, self.pool.pin(), modifiers, programs)
    }

    pub fn pdf_export_status(&self, id: ExportRequestId) -> ExportStatus {
        self.pdf_export_queue.status(id)
    }

    pub fn take_pdf_export_outcome(&mut self, id: ExportRequestId) -> Option<PdfJobOutcome> {
        self.pdf_export_queue.outcomes.remove(&id)
    }

    pub fn cancel_pdf_export(&mut self, id: ExportRequestId) -> bool {
        self.pdf_export_queue.cancel(id)
    }

    pub(super) fn has_pending_pdf_export(&self) -> bool {
        self.pdf_export_queue.active.is_some() || !self.pdf_export_queue.queued.is_empty()
    }

    /// Advance exactly one persistent PDF phase. Each phase transition remains
    /// observable even with an infinite caller budget, preserving a scheduling
    /// boundary before the serializer's indivisible finalization.
    pub(super) fn advance_pdf_export(&mut self) -> crate::render::FrameType {
        self.pdf_export_queue.start_next();
        let Some((id, mut job)) = self.pdf_export_queue.active.take() else {
            return crate::render::FrameType::Full;
        };
        match job.phase {
            PdfExportPhase::Projection => self.advance_pdf_projection(&mut job),
            PdfExportPhase::Resources => self.advance_pdf_resources(&mut job),
            PdfExportPhase::Fonts => self.advance_pdf_fonts(&mut job),
            PdfExportPhase::Layout => self.advance_pdf_layout(&mut job),
            PdfExportPhase::Assets => self.advance_pdf_assets(&mut job),
            PdfExportPhase::Islands => self.advance_pdf_islands(&mut job),
            PdfExportPhase::EmitBoundary => job.phase = PdfExportPhase::Emit,
            PdfExportPhase::Emit => {
                job.outcome = Some(self.emit_prepared_pdf(&mut job));
                job.phase = PdfExportPhase::Done;
            }
            PdfExportPhase::Done => {}
        }
        if job.phase == PdfExportPhase::Done {
            let outcome = job
                .outcome
                .take()
                .unwrap_or_else(|| Err(PdfExportError::Serialization.into()));
            self.pdf_export_queue.outcomes.insert(id, outcome);
            self.pdf_export_queue.start_next();
            crate::render::FrameType::Full
        } else {
            self.pdf_export_queue.active = Some((id, job));
            crate::render::FrameType::Partial
        }
    }

    fn fail_pdf_job(job: &mut PdfExportJob, failure: impl Into<PdfExportFailure>) {
        job.outcome = Some(Err(failure.into()));
        job.phase = PdfExportPhase::Done;
    }

    fn advance_pdf_projection(&mut self, job: &mut PdfExportJob) {
        let shapes = self.pool.pinned(&job.pin);
        if job.projection_builder.is_none() {
            let Some(requested) = shapes.get(job.node_id) else {
                return Self::fail_pdf_job(job, PdfExportError::UnknownNode);
            };
            let framing = ExportFraming::for_kind(&requested.kind);
            if framing == ExportFraming::NodeSubtree && !requested.visible {
                return Self::fail_pdf_job(job, PdfExportError::HiddenRoot);
            }
            let single_root = [job.node_id];
            let roots = if framing == ExportFraming::DocumentRegion {
                shapes.roots()
            } else {
                &single_root
            };
            let builder = match ProjectionBuildJob::owned(roots, job.image_budget.remaining_bytes())
            {
                Ok(builder) => builder,
                Err(error) => return Self::fail_pdf_job(job, error),
            };
            job.framing = Some(framing);
            job.projection_builder = Some(builder);
        }
        let step = match job
            .projection_builder
            .as_mut()
            .expect("initialized PDF projection builder")
            .advance(&shapes, &job.modifiers)
        {
            Ok(step) => step,
            Err(error) => return Self::fail_pdf_job(job, error),
        };
        if let ProjectionBuildStep::Complete(projection) = step {
            if !job.image_budget.reserve_bytes(projection.memory_bytes())
                || !job
                    .image_budget
                    .reserve_bytes(PDF_RESOURCE_COLLECTION_FIXED_BYTES)
            {
                return Self::fail_pdf_job(job, PdfExportError::ResourceBytes);
            }
            job.snapshot_remaining_bytes = job.image_budget.remaining_bytes();
            job.projection_builder = None;
            job.projection = Some(*projection);
            job.phase = PdfExportPhase::Resources;
        }
    }

    fn advance_pdf_resources(&mut self, job: &mut PdfExportJob) {
        let Some(projection) = job.projection.as_ref() else {
            return Self::fail_pdf_job(job, PdfExportError::Serialization);
        };
        let Some((projected, source, text_key, shape)) = projection.occurrence(job.resource_cursor)
        else {
            job.phase = PdfExportPhase::Fonts;
            return;
        };

        let image = if job.resource_field_cursor == 0 {
            shape.image.as_ref()
        } else {
            let fill = shape.fills.get(job.resource_field_cursor - 1);
            fill.and_then(|fill| {
                if !fill.visible {
                    return None;
                }
                match &fill.paint {
                    crate::scene::paint_data::Paint::Image { image } => Some(image),
                    _ => None,
                }
            })
        };
        if job.resource_field_cursor <= shape.fills.len() {
            job.resource_field_cursor += 1;
            if let Some(image) = image {
                if job.asset_set.insert(image.asset_id) {
                    if !job
                        .image_budget
                        .reserve_bytes(PDF_ASSET_COLLECTION_SLOT_BYTES)
                        || job.asset_ids.try_reserve(1).is_err()
                    {
                        return Self::fail_pdf_job(job, PdfExportError::ResourceBytes);
                    }
                    job.asset_ids.push(image.asset_id);
                }
            }
            return;
        }

        if !job.resource_text_done {
            if let Some(text) = shape.text.as_ref() {
                if !job.resource_text_registered {
                    if !job
                        .image_budget
                        .reserve_bytes(PDF_TEXT_COLLECTION_SLOT_BYTES)
                        || job.text_occurrences.try_reserve(1).is_err()
                    {
                        return Self::fail_pdf_job(job, PdfExportError::ResourceBytes);
                    }
                    job.text_occurrences.push((projected, source, text_key));
                    job.resource_text_registered = true;
                }
                if let Some(paragraph) = text.paragraphs.get(job.resource_paragraph_cursor) {
                    if let Some(span) = paragraph.spans.get(job.resource_span_cursor) {
                        if let Some(fill) = span.fills.get(job.resource_span_fill_cursor) {
                            job.resource_span_fill_cursor += 1;
                            if let crate::scene::paint_data::Paint::Image { image } = &fill.paint {
                                if fill.visible && job.asset_set.insert(image.asset_id) {
                                    if !job
                                        .image_budget
                                        .reserve_bytes(PDF_ASSET_COLLECTION_SLOT_BYTES)
                                        || job.asset_ids.try_reserve(1).is_err()
                                    {
                                        return Self::fail_pdf_job(
                                            job,
                                            PdfExportError::ResourceBytes,
                                        );
                                    }
                                    job.asset_ids.push(image.asset_id);
                                }
                            }
                            return;
                        }
                        job.resource_span_fill_cursor = 0;
                        job.resource_span_cursor += 1;
                        if job.font_family_set.insert(span.font_id) {
                            job.font_family_ids.push(span.font_id);
                        }
                        return;
                    }
                    job.resource_paragraph_cursor += 1;
                    job.resource_span_cursor = 0;
                    return;
                }
            }
            job.resource_text_done = true;
            return;
        }

        job.resource_cursor += 1;
        job.resource_field_cursor = 0;
        job.resource_text_done = false;
        job.resource_text_registered = false;
        job.resource_paragraph_cursor = 0;
        job.resource_span_cursor = 0;
    }

    fn advance_pdf_fonts(&mut self, job: &mut PdfExportJob) {
        match self.fonts.export_snapshot_selected_next(
            &job.pin,
            &job.font_family_ids,
            &mut job.font_cursor,
            &mut job.fonts,
            &mut job.snapshot_remaining_bytes,
        ) {
            FontExportSnapshotStep::Progress => {}
            FontExportSnapshotStep::Done => {
                job.phase = PdfExportPhase::Layout;
            }
            FontExportSnapshotStep::ResourceLimit => {
                Self::fail_pdf_job(job, PdfExportError::SceneWalkLimit)
            }
            FontExportSnapshotStep::ResourceBytes => {
                Self::fail_pdf_job(job, PdfExportError::ResourceBytes)
            }
        }
    }

    fn advance_pdf_layout(&mut self, job: &mut PdfExportJob) {
        let Some(&(projected_id, source_id, text_hash)) =
            job.text_occurrences.get(job.layout_cursor)
        else {
            let Some(projection) = job.projection.as_mut() else {
                return Self::fail_pdf_job(job, PdfExportError::Serialization);
            };
            let base = std::mem::take(&mut job.text_layouts);
            let overrides = std::mem::take(&mut job.override_text_layouts);
            if let Err(error) = projection.set_owned_text_layouts(base, overrides) {
                return Self::fail_pdf_job(job, error);
            }
            job.phase = PdfExportPhase::Assets;
            return;
        };
        let Some(projection) = job.projection.as_ref() else {
            return Self::fail_pdf_job(job, PdfExportError::Serialization);
        };
        let Some(text) = projection
            .get(projected_id)
            .and_then(|shape| shape.text.as_ref())
        else {
            job.layout_cursor += 1;
            return;
        };
        if job.layout_working_cursor.is_none() {
            let Some(meta) = text_layout_job(
                projection,
                &crate::scene::modifiers::Modifiers::new(),
                projected_id,
            ) else {
                job.layout_cursor += 1;
                return;
            };
            let Some(cursor) = TextLayoutWorkingBytesCursor::new(text, meta.3.is_some()) else {
                return Self::fail_pdf_job(job, PdfExportError::ResourceBytes);
            };
            job.layout_meta = Some(meta);
            job.layout_working_cursor = Some(cursor);
        }
        match job
            .layout_working_cursor
            .as_mut()
            .expect("initialized PDF text admission")
            .advance(text)
        {
            Some(TextLayoutWorkingBytesStep::Inspected { .. }) => return,
            Some(TextLayoutWorkingBytesStep::Complete(bytes)) => {
                if !job.image_budget.reserve_bytes(bytes) {
                    return Self::fail_pdf_job(job, PdfExportError::ResourceBytes);
                }
            }
            None => return Self::fail_pdf_job(job, PdfExportError::ResourceBytes),
        }
        let (version, box_w, box_h, stroke) = job
            .layout_meta
            .take()
            .expect("admitted PDF text layout metadata");
        job.layout_working_cursor = None;
        let layout = layout_text(&job.fonts, text, box_w, box_h, version, stroke);
        if projection.projected_id(source_id) == Some(projected_id) {
            job.text_layouts.entry(source_id).or_insert(layout);
        } else if let Some(key) = text_hash {
            job.override_text_layouts
                .entry((projected_id, key))
                .or_insert(layout);
        } else {
            job.text_layouts.entry(source_id).or_insert(layout);
        }
        job.layout_cursor += 1;
    }

    fn advance_pdf_assets(&mut self, job: &mut PdfExportJob) {
        let Some(&asset_id) = job.asset_ids.get(job.asset_cursor) else {
            job.phase = PdfExportPhase::Islands;
            return;
        };
        match self.assets.export_snapshot_selected_into(
            &job.pin,
            asset_id,
            &mut job.assets,
            &mut job.snapshot_remaining_bytes,
        ) {
            crate::render::engine::resources::pinned_assets::AssetExportSnapshot::Missing => {}
            crate::render::engine::resources::pinned_assets::AssetExportSnapshot::ResourceBytes => {
                return Self::fail_pdf_job(job, PdfExportError::ResourceBytes);
            }
            crate::render::engine::resources::pinned_assets::AssetExportSnapshot::Added => {
                let Some(entry) = job.assets.get_mut(&asset_id) else {
                    return Self::fail_pdf_job(job, PdfExportError::Serialization);
                };
                match prepare_pdf_asset(entry, &mut job.image_budget) {
                    PreparedPdfAsset::Ready(rgba) => {
                        job.images.insert(asset_id, rgba);
                    }
                    PreparedPdfAsset::BudgetRejected => {
                        job.rejected_images.insert(asset_id);
                    }
                    PreparedPdfAsset::Missing => {}
                }
            }
        }
        job.asset_cursor += 1;
    }

    fn advance_pdf_islands(&mut self, job: &mut PdfExportJob) {
        let Some(projection) = job.projection.as_ref() else {
            return Self::fail_pdf_job(job, PdfExportError::Serialization);
        };
        let vectorize_instances = job.framing == Some(ExportFraming::DocumentRegion);
        if let Some((projected_id, source_id, _, shape)) =
            projection.occurrence(job.island_discovery_cursor)
        {
            job.island_discovery_cursor += 1;
            let ancestor_covered = shape.parent != crate::scene::shapes_pool::ROOT_PARENT
                && job
                    .island_covered
                    .get(&shape.parent)
                    .copied()
                    .unwrap_or(false);
            let target = export_paintability(&shape.kind) == ExportPaintability::Artwork
                && (matches!(effect_disposition(shape), EffectDisposition::Rasterize)
                    || (!vectorize_instances && matches!(shape.kind, Kind::Instance)));
            let covered = ancestor_covered || target;
            if job.island_covered.try_reserve(1).is_err() || !job.image_budget.reserve_bytes(128) {
                return Self::fail_pdf_job(job, PdfExportError::ResourceBytes);
            }
            job.island_covered.insert(projected_id, covered);
            if target && !ancestor_covered {
                if job.island_targets.try_reserve(1).is_err() || !job.image_budget.reserve_bytes(64)
                {
                    return Self::fail_pdf_job(job, PdfExportError::ResourceBytes);
                }
                job.island_targets.push((
                    if vectorize_instances {
                        projected_id
                    } else {
                        source_id
                    },
                    projected_id,
                ));
            }
            return;
        }
        if job.island_targets.is_empty() {
            job.phase = PdfExportPhase::EmitBoundary;
            return;
        }
        if job.island_bounds.is_none() {
            let Some(bounds) = EffectSubtreeBoundsPlan::build(
                projection,
                &crate::scene::modifiers::Modifiers::new(),
                projection.roots(),
                projection,
            ) else {
                return Self::fail_pdf_job(job, PdfExportError::SceneWalkLimit);
            };
            job.island_bounds = Some(bounds);
            return;
        }
        let Some(&(id, projected_id)) = job.island_targets.get(job.island_cursor) else {
            job.phase = PdfExportPhase::EmitBoundary;
            return;
        };
        let baked = bake_effect_island_target(
            &mut self.ctx,
            &mut job.programs,
            &job.assets,
            projection,
            job.island_bounds
                .as_ref()
                .expect("planned PDF island bounds"),
            &mut job.image_budget,
            vectorize_instances,
            id,
            projected_id,
        );
        // What the pinned definitions diagnosed is the live store's to show.
        for diagnostic in job.programs.take_diagnostics() {
            self.programs.report(diagnostic.wire_id, diagnostic.message);
        }
        match baked {
            Ok(Some(island)) => {
                job.effect_islands.insert(id, island);
                job.island_cursor += 1;
            }
            Ok(None) => job.island_cursor += 1,
            Err(error) => Self::fail_pdf_job(job, error),
        }
    }

    fn emit_prepared_pdf(&mut self, job: &mut PdfExportJob) -> PdfJobOutcome {
        let framing = job.framing.ok_or(PdfExportError::Serialization)?;
        let projection = job
            .projection
            .as_mut()
            .ok_or(PdfExportError::Serialization)?;
        let (mut text_layouts, mut override_text_layouts) = projection.take_owned_text_layouts()?;
        let resolver = MapImageResolver {
            images: std::mem::take(&mut job.images),
            budget_rejected: std::mem::take(&mut job.rejected_images),
        };
        let shapes = self.pool.pinned(&job.pin);
        let mut embedder = SkiaTypefaceEmbedder::new();
        if framing == ExportFraming::DocumentRegion {
            let base = slice_region_base(&shapes, &job.modifiers, job.node_id, 1.0)
                .ok_or(PdfExportError::EmptyBounds)?;
            let slice = shapes.get(job.node_id).ok_or(PdfExportError::UnknownNode)?;
            let effective = job.modifiers.effective_local(slice);
            let link_bytes = projection.vector_pdf_link_bytes()?;
            if !job.image_budget.reserve_bytes(link_bytes) {
                return Err(PdfExportError::ResourceBytes.into());
            }
            projection.prepare_vector_pdf()?;
            let mut projected_text = ProjectionPdfTextLayouts {
                projection,
                base: &mut text_layouts,
                overrides: &mut override_text_layouts,
            };
            // TODO: document masks join this full-scene composition
            // before the final Slice page crop.
            return emit_projected_region_pdf_with_resource_limits(
                projection,
                projection.roots(),
                effective.w,
                effective.h,
                &base,
                &resolver,
                &job.effect_islands,
                &mut projected_text,
                projection,
                &mut embedder,
                crate::scene::shapes_pool::SCENE_WALK_VISIT_LIMIT,
                job.image_budget.remaining_bytes(),
            );
        }
        let Some((origin_x, origin_y, w, h)) = export_bounds(
            &shapes,
            &job.modifiers,
            // The projection's OWN layouts, laid out for THIS export — so the page
            // frames around where each text node's marks actually land.
            &TextLayouts(&text_layouts, &override_text_layouts, None),
            job.node_id,
            job.contents_only,
        ) else {
            return Err(match shapes.get(job.node_id) {
                None => PdfExportError::UnknownNode,
                Some(shape) if !shape.visible => PdfExportError::HiddenRoot,
                _ => PdfExportError::EmptyBounds,
            }
            .into());
        };
        let parent_world = parent_world_matrix(&shapes, &job.modifiers, job.node_id);
        let base = Matrix::translate((-origin_x, -origin_y)) * parent_world;
        emit_subtree_pdf_with_resource_limits(
            &shapes,
            &job.modifiers,
            job.node_id,
            w,
            h,
            &base,
            &resolver,
            &job.effect_islands,
            &mut text_layouts,
            &mut embedder,
            crate::scene::shapes_pool::SCENE_WALK_VISIT_LIMIT,
            job.image_budget.remaining_bytes(),
        )
    }

    /// Export node `id`'s subtree as a resolution-independent **vector PDF** (Task
    /// 5.3). Unlike `export_node` (which bakes to a raster surface), this walks the
    /// SAME scene mirror and emits geometry / paints / clips / images as PDF
    /// operators via the `export::pdf` emitter — reusing THIS module's
    /// `export_bounds` / `parent_world_matrix` for the page size + world→page base,
    /// so the vector page frames the exact region the raster bake would.
    ///
    /// `contents_only` matches `export_node`: `true` sizes the page to the node's
    /// own box (children outside it are clipped by the media box), `false` unions
    /// the whole subtree's visual bounds. Returns the PDF bytes + an `ExportReport`
    /// of every lossy conversion (angular/diamond flatten, stroke-alignment
    /// approximation, deferred text, …), or a typed `PdfExportError` for a hard
    /// failure. Deterministic for a given scene.
    ///
    /// TEXT is emitted as SUBSET-EMBEDDED font glyphs (Task 5.4). EFFECTS that the
    /// vector policy can't represent — drop/inner shadow, layer blur — are
    /// RASTER-ISOLATED (Task 5.5): the smallest safe subtree owning the effect is
    /// baked ONCE (via `paint_export_subtree`, the same effects math the raster
    /// export runs) into an island image and embedded at its place, reported
    /// `effect-rasterized`; a `backgroundBlur` backdrop is reported
    /// `backdrop-unsupported` (omitted). Host wiring (wasm/native FFI + the TS
    /// `ExportChannel`) is Task 5.6 — this is the Rust export entry only.
    pub fn export_node_pdf(
        &mut self,
        id: u32,
        contents_only: bool,
    ) -> Result<(Vec<u8>, ExportReport), PdfExportFailure> {
        self.export_node_pdf_now(id, contents_only)
    }

    fn export_node_pdf_now(
        &mut self,
        id: u32,
        contents_only: bool,
    ) -> Result<(Vec<u8>, ExportReport), PdfExportFailure> {
        let requested = self.pool.get(id).ok_or(PdfExportError::UnknownNode)?;
        let framing = ExportFraming::for_kind(&requested.kind);
        if framing == ExportFraming::NodeSubtree && !requested.visible {
            return Err(PdfExportError::HiddenRoot.into());
        }
        // Slice export is committed document output: live drag/resize overlays,
        // just like pan/zoom and chrome, cannot move either artwork or crop.
        let export_modifiers = if framing == ExportFraming::DocumentRegion {
            crate::scene::modifiers::Modifiers::new()
        } else {
            self.modifiers.clone()
        };
        let single_root = [id];
        let roots: &[u32] = if framing == ExportFraming::DocumentRegion {
            self.pool.roots()
        } else {
            &single_root
        };
        SceneWalkBudget::production()
            .preflight(roots.len())
            .map_err(|_| PdfExportError::SceneWalkLimit)?;

        let mut image_budget = PdfImageMemoryBudget::production();
        let mut projection = EffectSubtreeProjection::build_owned_with_memory_limit(
            &self.pool,
            &export_modifiers,
            roots,
            image_budget.remaining_bytes(),
        )?;
        if !image_budget.reserve_bytes(projection.memory_bytes()) {
            return Err(PdfExportError::ResourceBytes.into());
        }

        // Resource discovery consumes the same effective occurrence projection as
        // island bounds and paint. Raw-hidden library nodes, stale variants and
        // overridden-away cycles never participate; override-revealed/swapped
        // images and text do, even in a cold renderer.
        let collection_plan = PdfResourceCollectionPlan::for_projection(&projection)?;
        let mut collections = collection_plan.allocate(&mut image_budget)?;
        let mut text_layouts: std::collections::HashMap<u32, CachedText> =
            std::collections::HashMap::new();
        let mut override_text_layouts = OverrideTextLayoutCache::new();
        for (projected_id, source_id, text_hash, shape) in projection.occurrences() {
            for image in shape.visible_image_refs() {
                collections.asset_ids.push(image.asset_id);
            }
            if shape.text.is_some() {
                collections
                    .text_occurrences
                    .push((projected_id, source_id, text_hash));
            }
        }
        collections
            .text_occurrences
            .sort_unstable_by_key(|(projected, _, _)| *projected);
        let text_allowance = estimate_projection_text_bytes(
            &projection,
            &collections.text_occurrences,
            &self.fonts,
            image_budget.remaining_bytes(),
        )?;
        if !image_budget.reserve_bytes(text_allowance) {
            return Err(PdfExportError::ResourceBytes.into());
        }
        for (projected_id, source_id, text_hash) in collections.text_occurrences {
            if let Some((version, box_w, box_h, stroke)) = text_layout_job(
                &projection,
                &crate::scene::modifiers::Modifiers::new(),
                projected_id,
            ) {
                if let Some(text) = projection.get(projected_id).and_then(|s| s.text.as_ref()) {
                    let layout = layout_text(&self.fonts, text, box_w, box_h, version, stroke);
                    if projection.projected_id(source_id) == Some(projected_id) {
                        text_layouts.entry(source_id).or_insert(layout);
                    } else if let Some(key) = text_hash {
                        override_text_layouts
                            .entry((projected_id, key))
                            .or_insert(layout);
                    } else {
                        text_layouts.entry(source_id).or_insert(layout);
                    }
                }
            }
        }
        projection.set_owned_text_layouts(text_layouts, override_text_layouts)?;

        // Materialize the subtree's image assets to RGBA (the SAME retained
        // `cpu_source` the raster export uses), then hand the emitter a resolver
        // over them so it never touches the asset store.
        let mut images: std::collections::HashMap<u32, (std::sync::Arc<[u8]>, u32, u32)> =
            std::collections::HashMap::new();
        let mut budget_rejected_images = std::collections::HashSet::new();
        collections.asset_ids.sort_unstable();
        collections.asset_ids.dedup();
        images
            .try_reserve(collections.asset_ids.len())
            .map_err(|_| PdfExportError::ResourceBytes)?;
        budget_rejected_images
            .try_reserve(collections.asset_ids.len())
            .map_err(|_| PdfExportError::ResourceBytes)?;
        for asset_id in collections.asset_ids {
            let Some(entry) = self.assets.get_mut(&asset_id) else {
                continue;
            };
            match prepare_pdf_asset(entry, &mut image_budget) {
                PreparedPdfAsset::Ready(rgba) => {
                    images.insert(asset_id, rgba);
                }
                PreparedPdfAsset::BudgetRejected => {
                    budget_rejected_images.insert(asset_id);
                }
                PreparedPdfAsset::Missing => {}
            }
        }
        let resolver = MapImageResolver {
            images,
            budget_rejected: budget_rejected_images,
        };

        // Raster-isolate every effect node's subtree (Task 5.5) into an island map
        // BEFORE the walk — mirroring how images/text are pre-materialized. The
        // emitter then treats the map as a plain lookup, so no GPU work runs during
        // the emit and there's no borrow clash with `&self.pool`.
        let mut pinned_programs = self.programs.pinned();
        let effect_islands = Self::bake_effect_islands(
            &mut self.ctx,
            &mut pinned_programs,
            &self.assets,
            &projection,
            &mut image_budget,
            framing == ExportFraming::DocumentRegion,
        );
        for diagnostic in pinned_programs.take_diagnostics() {
            self.programs.report(diagnostic.wire_id, diagnostic.message);
        }
        let effect_islands = effect_islands?;

        let (mut text_layouts, mut override_text_layouts) = projection.take_owned_text_layouts()?;

        let mut embedder = SkiaTypefaceEmbedder::new();
        if framing == ExportFraming::DocumentRegion {
            let base = slice_region_base(&self.pool, &export_modifiers, id, 1.0)
                .ok_or(PdfExportError::EmptyBounds)?;
            let slice = self.pool.get(id).ok_or(PdfExportError::UnknownNode)?;
            let effective = export_modifiers.effective_local(slice);
            let link_bytes = projection.vector_pdf_link_bytes()?;
            if !image_budget.reserve_bytes(link_bytes) {
                return Err(PdfExportError::ResourceBytes.into());
            }
            projection.prepare_vector_pdf()?;
            let mut projected_text = ProjectionPdfTextLayouts {
                projection: &projection,
                base: &mut text_layouts,
                overrides: &mut override_text_layouts,
            };
            // TODO: document masks join this full-scene composition
            // before the final Slice page crop.
            return emit_projected_region_pdf_with_resource_limits(
                &projection,
                projection.roots(),
                effective.w,
                effective.h,
                &base,
                &resolver,
                &effect_islands,
                &mut projected_text,
                &projection,
                &mut embedder,
                crate::scene::shapes_pool::SCENE_WALK_VISIT_LIMIT,
                image_budget.remaining_bytes(),
            );
        }

        // Page size + world→page base — the SAME `export_bounds` the raster export
        // frames with, so the two framings cannot diverge in their rule. They can
        // differ in one input: PDF asks with the layouts it owns (always complete),
        // while the raster export asks before its own text is laid out and has only
        // the frame's working set — see `node_export_start`.
        let Some((origin_x, origin_y, w, h)) = export_bounds(
            &self.pool,
            &export_modifiers,
            &TextLayouts(&text_layouts, &override_text_layouts, None),
            id,
            contents_only,
        ) else {
            // Distinguish the hard errors the emitter would otherwise raise once a
            // page exists: no node, hidden root, or a degenerate box.
            return match self.pool.get(id) {
                None => Err(PdfExportError::UnknownNode.into()),
                Some(s) if !s.visible => Err(PdfExportError::HiddenRoot.into()),
                _ => Err(PdfExportError::EmptyBounds.into()),
            };
        };
        let parent_world = parent_world_matrix(&self.pool, &export_modifiers, id);
        let base = Matrix::translate((-origin_x, -origin_y)) * parent_world;
        // The face bytes ride on each laid-out run's own Skia typeface, so the
        // embedder needs no external state beyond its per-export dedup cache.
        emit_pdf_with_resource_limits(
            &self.pool,
            &export_modifiers,
            id,
            w,
            h,
            &base,
            &resolver,
            &effect_islands,
            &mut text_layouts,
            &mut embedder,
            crate::scene::shapes_pool::SCENE_WALK_VISIT_LIMIT,
            image_budget.remaining_bytes(),
        )
    }

    /// Bake every effect node in `root`'s subtree into a `{ id → RasterIsland }` map
    /// (Task 5.5). An effect node (non-backdrop, with a visible drop/inner shadow or
    /// layer blur — see `effect_disposition`) has its SMALLEST safe subtree baked at
    /// `EFFECT_ISLAND_SCALE`× over its effect-inflated LOCAL bounds via the SAME
    /// `paint_export_subtree` walk the raster export runs (so shadow/blur math is
    /// never reimplemented), then read back as straight-alpha RGBA. The bake cancels
    /// the node's own local matrix, so the island is axis-aligned in the node frame;
    /// the emitter re-applies `local` when it embeds the image.
    ///
    /// A backdrop (`backgroundBlur`) node is intentionally NOT baked here — the
    /// emitter reports it `backdrop-unsupported` (omitted) because a minimal subtree
    /// bake can't capture the composited backdrop beneath it.
    fn bake_effect_islands(
        ctx: &mut skia_safe::gpu::DirectContext,
        programs: &mut crate::render::programs::ProgramStore,
        assets: &crate::render::engine::AssetStore,
        projection: &EffectSubtreeProjection<'_>,
        budget: &mut PdfImageMemoryBudget,
        vectorize_instances: bool,
    ) -> Result<std::collections::HashMap<u32, RasterIsland>, PdfExportError> {
        // Collect effect-node ids (DFS with the crate's malformed-cycle hop cap).
        let mut targets: Vec<(u32, u32)> = Vec::new();
        let mut walk = SceneWalk::new(
            projection,
            projection.roots(),
            SceneWalkOptions {
                follow_instance_variants: vectorize_instances,
                visible_only: true,
            },
        );
        let mut covered = Vec::new();
        loop {
            let event = match walk.next_event() {
                Ok(Some(event)) => event,
                Ok(None) => break,
                Err(error) => return Err(pdf_walk_error(error)),
            };
            let SceneWalkEvent::Enter(nid) = event else {
                covered.pop();
                continue;
            };
            let Some(shape) = projection.get(nid) else {
                covered.push(covered.last().copied().unwrap_or(false));
                continue;
            };
            let target = export_paintability(&shape.kind) == ExportPaintability::Artwork
                && (matches!(effect_disposition(shape), EffectDisposition::Rasterize)
                    || (!vectorize_instances && matches!(shape.kind, Kind::Instance)));
            let ancestor_covered = covered.last().copied().unwrap_or(false);
            if target && !ancestor_covered {
                if let Some(source_id) = projection.source_id(nid) {
                    targets.push((if vectorize_instances { nid } else { source_id }, nid));
                }
            }
            covered.push(ancestor_covered || target);
        }
        let mut islands = std::collections::HashMap::new();
        if targets.is_empty() {
            return Ok(islands);
        }

        let projected_modifiers = crate::scene::modifiers::Modifiers::new();
        let Some(bounds) = EffectSubtreeBoundsPlan::build(
            projection,
            &projected_modifiers,
            projection.roots(),
            projection,
        ) else {
            return Err(PdfExportError::SceneWalkLimit);
        };
        for (id, projected_id) in targets {
            if let Some(island) = bake_effect_island_target(
                ctx,
                programs,
                assets,
                projection,
                &bounds,
                budget,
                vectorize_instances,
                id,
                projected_id,
            )? {
                islands.insert(id, island);
            }
        }
        Ok(islands)
    }
}

#[allow(clippy::too_many_arguments)]
fn bake_effect_island_target(
    ctx: &mut skia_safe::gpu::DirectContext,
    programs: &mut crate::render::programs::ProgramStore,
    assets: &crate::render::engine::AssetStore,
    projection: &EffectSubtreeProjection<'_>,
    bounds: &EffectSubtreeBoundsPlan,
    budget: &mut PdfImageMemoryBudget,
    vectorize_instances: bool,
    _id: u32,
    projected_id: u32,
) -> Result<Option<RasterIsland>, PdfExportError> {
    let projected_modifiers = crate::scene::modifiers::Modifiers::new();
    let Some(geo) = bounds.geometry(
        projection,
        &projected_modifiers,
        projected_id,
        EFFECT_ISLAND_SCALE,
    ) else {
        return Ok(None);
    };
    with_effect_island_reservation(budget, geo.dev_w, geo.dev_h, || {
        let Some(mut surface) = alloc_render_target(ctx, geo.dev_w, geo.dev_h) else {
            return Ok(None);
        };
        let inner_blend = (!vectorize_instances)
            .then(|| projection.get(projected_id))
            .flatten()
            .filter(|shape| matches!(shape.kind, Kind::Instance))
            .and_then(|shape| shape.instance_variant)
            .and_then(|variant_id| {
                let variant = projection.get(variant_id)?;
                (!matches!(
                    variant.blend_mode,
                    crate::scene::paint_data::BlendMode::PassThrough
                        | crate::scene::paint_data::BlendMode::Normal
                ))
                .then_some((
                    variant_id,
                    variant.blend_mode,
                    projection.source_id(variant_id)?,
                ))
            });
        let neutralized_target = if vectorize_instances {
            projection.get(projected_id).and_then(|shape| {
                (!matches!(
                    shape.blend_mode,
                    crate::scene::paint_data::BlendMode::PassThrough
                        | crate::scene::paint_data::BlendMode::Normal
                ))
                .then_some(projected_id)
            })
        } else {
            inner_blend.map(|(variant_id, _, _)| variant_id)
        };
        let neutralized = neutralized_target.and_then(|neutralized_id| {
            let mut shape = projection.get(neutralized_id)?.clone();
            shape.blend_mode = crate::scene::paint_data::BlendMode::Normal;
            Some(NeutralizedBlendSource {
                inner: projection,
                id: neutralized_id,
                shape,
            })
        });
        let paint_source: &dyn ShapeSource = neutralized
            .as_ref()
            .map(|source| source as &dyn ShapeSource)
            .unwrap_or(projection);
        let images = ExportAssets(assets);
        let instance_images = std::collections::HashMap::new();
        let instance_hashes = std::collections::HashMap::new();
        let instances = RenderedInstances(&instance_images, &instance_hashes);
        // The island draws programs at the export's frozen frame, like the
        // raster export, so a PDF and a PNG of one scene agree.
        let export_programs = crate::render::programs::ExportPrograms::new(
            programs,
            crate::render::programs::ExportPrograms::frame_at(0.0),
        );
        try_paint_export_subtree(
            surface.canvas(),
            paint_source,
            &projected_modifiers,
            &images,
            &instances,
            projection,
            &export_programs,
            projected_id,
            &geo.base,
            EFFECT_ISLAND_SCALE,
            Color::TRANSPARENT,
        )
        .map_err(|error| match error {
            crate::render::paint::PaintWalkError::Cycle => PdfExportError::SceneCycle,
            crate::render::paint::PaintWalkError::ResourceLimit => PdfExportError::SceneWalkLimit,
        })?;
        // A program effect inside drew WITHOUT its effect (its content could
        // not be baked): the island is not what the canvas shows, so it is not
        // embedded and the emitter reports `effect-rasterization-failed`.
        if !export_programs.take_omitted_effects().is_empty() {
            return Ok(None);
        }
        let Some((rgba, pw, ph)) = read_surface_rgba(&mut surface, geo.dev_w, geo.dev_h) else {
            return Ok(None);
        };
        let mut limitations = bounds.limitations(projected_id);
        if !vectorize_instances {
            for node in &mut limitations.backdrop_unsupported_nodes {
                if let Some(source_id) = projection.source_id(*node) {
                    *node = source_id;
                }
            }
        }
        limitations.backdrop_unsupported_nodes.sort_unstable();
        limitations.backdrop_unsupported_nodes.dedup();
        Ok(Some(RasterIsland {
            rgba: rgba.into(),
            px_w: pw,
            px_h: ph,
            local_rect: geo.local_rect,
            inner_blend: inner_blend.map(|(_, mode, node)| (mode, node)),
            limitations,
        }))
    })
}

fn with_effect_island_reservation<T>(
    budget: &mut PdfImageMemoryBudget,
    width: i32,
    height: i32,
    work: impl FnOnce() -> Result<Option<T>, PdfExportError>,
) -> Result<Option<T>, PdfExportError> {
    let Some(reserved) = budget.reserve_rgba_bytes(width, height) else {
        return Ok(None);
    };
    let result = work();
    if !matches!(result, Ok(Some(_))) {
        budget.release_bytes(reserved);
    }
    result
}

fn pdf_walk_error(error: SceneWalkError) -> PdfExportError {
    match error {
        SceneWalkError::Limit => PdfExportError::SceneWalkLimit,
        SceneWalkError::Cycle => PdfExportError::SceneCycle,
    }
}

#[cfg(test)]
mod reservation_tests {
    use super::*;

    #[test]
    fn failed_island_refunds_budget_for_the_next_target() {
        let required = PdfImageMemoryBudget::required_bytes(4, 4).expect("bounded fixture");
        let mut budget = PdfImageMemoryBudget::with_bytes(required);

        let first = with_effect_island_reservation(&mut budget, 4, 4, || {
            Ok::<Option<()>, PdfExportError>(None)
        })
        .expect("allocation failure is a soft island miss");
        let second = with_effect_island_reservation(&mut budget, 4, 4, || {
            Ok::<Option<()>, PdfExportError>(Some(()))
        })
        .expect("refunded budget admits the next target");

        assert!(first.is_none());
        assert_eq!(second, Some(()));
        assert_eq!(budget.remaining_bytes(), 0);
    }
}

/// The device scale an effect island is baked at. PDF pages are resolution-
/// independent, but a raster-isolated effect is not — this is the fixed DPI factor
/// (in device px per world unit) the island bakes at, a v1 crispness/size tradeoff
/// (capped by `MAX_EFFECT_ISLAND_PX`).
const EFFECT_ISLAND_SCALE: f32 = 2.0;

/// Read a rendered `surface`'s pixels as straight-alpha RGBA8. Uses the SURFACE
/// read-back (not `image_snapshot().read_pixels`, which fails silently on a GPU
/// surface — see `staleness.rs`) so the island bake works on both a GPU offscreen
/// (production) and a CPU raster surface (tests).
fn read_surface_rgba(
    surface: &mut skia_safe::Surface,
    w: i32,
    h: i32,
) -> Option<(Vec<u8>, u32, u32)> {
    if w <= 0 || h <= 0 {
        return None;
    }
    let info = skia_safe::ImageInfo::new(
        (w, h),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let mut buf = vec![0u8; (w * h * 4) as usize];
    surface
        .read_pixels(&info, &mut buf, (w * 4) as usize, (0, 0))
        .then_some((buf, w as u32, h as u32))
}

enum PreparedPdfAsset {
    Ready((std::sync::Arc<[u8]>, u32, u32)),
    Missing,
    BudgetRejected,
}

/// Reserve from cheap metadata before the only potentially expensive encoded
/// decode. This ordering is part of the PDF memory interface: rejected assets
/// cannot allocate their decoded raster merely to discover that it does not fit.
fn prepare_pdf_asset(
    entry: &mut crate::render::engine::assets::AssetEntry,
    budget: &mut PdfImageMemoryBudget,
) -> PreparedPdfAsset {
    let dimensions = entry
        .cpu_source
        .as_ref()
        .map(|image| (image.width(), image.height()))
        .or_else(|| {
            entry
                .registration
                .rgba_source()
                .and_then(|(_, width, height)| {
                    Some((i32::try_from(width).ok()?, i32::try_from(height).ok()?))
                })
        })
        .or_else(|| {
            let (width, height) = entry.registration.pixel_dimensions()?;
            Some((i32::try_from(width).ok()?, i32::try_from(height).ok()?))
        });
    let Some((width, height)) = dimensions else {
        return PreparedPdfAsset::Missing;
    };
    let Some(reserved) = budget.reserve_rgba_bytes(width, height) else {
        return PreparedPdfAsset::BudgetRejected;
    };
    if !ensure_cpu_source(entry) {
        budget.release_bytes(reserved);
        return PreparedPdfAsset::Missing;
    }
    let prepared = entry
        .cpu_source
        .as_ref()
        .and_then(read_image_rgba)
        .map(PreparedPdfAsset::Ready);
    match prepared {
        Some(ready) => ready,
        None => {
            budget.release_bytes(reserved);
            PreparedPdfAsset::Missing
        }
    }
}

/// Read a decoded raster `Image`'s pixels as straight-alpha RGBA8 + dimensions,
/// for the PDF emitter's image resolver. `None` on a degenerate size or a
/// read-back failure.
fn read_image_rgba(img: &Image) -> Option<(std::sync::Arc<[u8]>, u32, u32)> {
    let (w, h) = (img.width(), img.height());
    if w <= 0 || h <= 0 {
        return None;
    }
    let info = skia_safe::ImageInfo::new(
        (w, h),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let mut buf = vec![0u8; (w * h * 4) as usize];
    img.read_pixels(
        &info,
        &mut buf,
        (w * 4) as usize,
        (0, 0),
        skia_safe::image::CachingHint::Allow,
    )
    .then_some((buf.into(), w as u32, h as u32))
}

/// Resolves image-node asset ids against a pre-materialized RGBA map (built once
/// per export from the retained `cpu_source` rasters).
struct MapImageResolver {
    images: std::collections::HashMap<u32, (std::sync::Arc<[u8]>, u32, u32)>,
    budget_rejected: std::collections::HashSet<u32>,
}

impl PdfImageResolver for MapImageResolver {
    fn resolve(&self, asset_id: u32) -> PdfImageResolution {
        if let Some((pixels, width, height)) = self.images.get(&asset_id) {
            return PdfImageResolution::Rgba {
                pixels: std::sync::Arc::clone(pixels),
                width: *width,
                height: *height,
            };
        }
        if self.budget_rejected.contains(&asset_id) {
            PdfImageResolution::BudgetRejected
        } else {
            PdfImageResolution::Missing
        }
    }
}

#[cfg(test)]
mod island_budget_tests {
    use std::cell::Cell;
    use std::sync::Arc;

    use crate::export::pdf::{EffectSubtreeProjection, PdfImageMemoryBudget};
    use crate::render::engine::assets::AssetEntry;
    use crate::render::engine::resources::pinned_assets::AssetRegistration;
    use crate::render::text::EmptyTextLayoutProvider;
    use crate::scene::modifiers::Modifiers;
    use crate::scene::paint_data::{
        LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase, TextDecoration,
    };
    use crate::scene::shape::{Kind, Shape};
    use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};
    use crate::text::doc::{TextData, TextParagraph, TextSpan};
    use crate::text::fonts::FontStore;

    use super::{estimate_projection_text_bytes_with, prepare_pdf_asset, PreparedPdfAsset};

    #[test]
    fn tiny_text_budget_rejects_before_face_set_allocation() {
        let span = TextSpan {
            font_id: 0,
            font_alias: "inter-400-normal".to_string(),
            pm_start: 0,
            text: String::new(),
            font_size: 16.0,
            font_weight: 400,
            fills: vec![crate::scene::paint_data::Fill {
                visible: true,
                opacity: 1.0,
                blend_mode: crate::scene::paint_data::BlendMode::Normal,
                paint: crate::scene::paint_data::Paint::Solid { rgba: 0x000000ff },
            }],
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
        };
        let mut pool = ShapesPool::new();
        pool.upsert(Shape {
            id: 1,
            parent: ROOT_PARENT,
            kind: Kind::Text,
            visible: true,
            w: 32.0,
            h: 32.0,
            text: Some(TextData {
                paragraphs: vec![TextParagraph {
                    align: TextAlign::default(),
                    list_style: ListStyle::default(),
                    paragraph_spacing: 0.0,
                    paragraph_indent: 0.0,
                    list_level: 0,
                    wrap_strategy: Default::default(),
                    spans: vec![span; 10_000],
                }],
                ..TextData::default()
            }),
            ..Shape::default()
        });
        let projection = EffectSubtreeProjection::build(
            &pool,
            &Modifiers::new(),
            &[1],
            &EmptyTextLayoutProvider,
        )
        .unwrap();
        let occurrences: Vec<_> = projection
            .occurrences()
            .map(|(projected, source, hash, _)| (projected, source, hash))
            .collect();
        let allocated = Cell::new(false);
        let result = estimate_projection_text_bytes_with(
            &projection,
            &occurrences,
            &FontStore::new(),
            128,
            || allocated.set(true),
        );
        assert_eq!(
            result,
            Err(crate::export::pdf::PdfExportError::ResourceBytes)
        );
        assert!(!allocated.get());
    }

    #[test]
    fn resource_collections_are_admitted_before_allocating_wide_asset_fanout() {
        let plan = super::PdfResourceCollectionPlan::with_counts(100_000, 0)
            .expect("bounded collection plan");
        let required = plan.memory_bytes();
        let mut too_small = PdfImageMemoryBudget::with_bytes(required.saturating_sub(1) as u64);
        assert_eq!(
            plan.allocate(&mut too_small).map(|_| ()),
            Err(crate::export::pdf::PdfExportError::ResourceBytes),
        );

        let mut exact = PdfImageMemoryBudget::with_bytes(required as u64);
        let collections = plan.allocate(&mut exact).expect("exact budget admits plan");
        assert!(collections.asset_ids.capacity() >= 100_000);
        assert_eq!(exact.remaining_bytes(), 0);
    }

    #[test]
    fn shared_budget_charges_retained_split_stream_chunk_and_output_copies() {
        // 2×2 is deliberately tiny: zlib headers dominate and prove the budget
        // counts real stored streams, not a coarse N×RGBA multiplier.
        let charge = PdfImageMemoryBudget::required_bytes(2, 2).unwrap();
        assert_eq!(charge, 3_218);
        let mut budget = PdfImageMemoryBudget::with_bytes(charge * 2);
        // The same reservation interface is consumed first by a regular asset
        // and then by an effect island; they cannot each spend a private cap.
        assert!(budget.reserve_rgba(2, 2));
        assert!(budget.reserve_rgba(2, 2));
        assert!(!budget.reserve_rgba(1, 1));
    }

    #[test]
    fn shared_budget_rejects_invalid_or_overflowing_dimensions() {
        let mut budget = PdfImageMemoryBudget::with_bytes(u64::MAX);
        assert!(!budget.reserve_rgba(-1, 10));
        assert!(!budget.reserve_rgba(i32::MAX, i32::MAX));
    }

    #[test]
    fn oversized_encoded_asset_is_rejected_before_decode() {
        // A PNG signature + IHDR declaring 65,536² pixels. The metadata is
        // sufficient for a dimensions probe; no pixel payload should ever be
        // decoded because its reservation cannot fit the injected budget.
        let bytes = vec![
            137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, b'I', b'H', b'D', b'R', 0, 1, 0, 0, 0, 1,
            0, 0, 8, 6, 0, 0, 0, 0, 0, 0, 0,
        ];
        let registration = Arc::new(AssetRegistration::encoded(bytes));
        let mut entry = AssetEntry::new(registration, None);
        let mut budget = PdfImageMemoryBudget::with_bytes(1);
        crate::metrics::reset_frame_metrics();

        let outcome = prepare_pdf_asset(&mut entry, &mut budget);

        assert!(matches!(outcome, PreparedPdfAsset::BudgetRejected));
        assert_eq!(crate::metrics::frame_metrics().image_decodes, 0);
        assert!(entry.cpu_source.is_none());
    }

    #[test]
    fn failed_encoded_decode_releases_its_export_reservation() {
        let malformed_png = vec![
            137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, b'I', b'H', b'D', b'R', 0, 0, 0, 1, 0, 0,
            0, 1, 8, 6, 0, 0, 0, 0, 0, 0, 0,
        ];
        let mut malformed =
            AssetEntry::new(Arc::new(AssetRegistration::encoded(malformed_png)), None);
        let valid_rgba = vec![255, 0, 0, 255];
        let mut valid = AssetEntry::new(
            Arc::new(AssetRegistration::rgba(valid_rgba.clone(), 1, 1)),
            crate::render::engine::assets::raster_from_rgba(&valid_rgba, 1, 1),
        );
        let one_asset = PdfImageMemoryBudget::required_bytes(1, 1).unwrap();
        let mut budget = PdfImageMemoryBudget::with_bytes(one_asset);

        assert!(matches!(
            prepare_pdf_asset(&mut malformed, &mut budget),
            PreparedPdfAsset::Missing
        ));
        assert!(matches!(
            prepare_pdf_asset(&mut valid, &mut budget),
            PreparedPdfAsset::Ready(_)
        ));
    }
}
