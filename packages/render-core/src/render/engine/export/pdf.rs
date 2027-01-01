//! Vector-PDF export: the queued job behind `RenderState::begin_node_pdf_export`.
//! Shares the bounds/matrix helpers in the parent `export` module.

use skia_safe::{Color, Matrix};

use std::collections::{HashMap, VecDeque};

use super::pdf_images::PdfImages;
use super::{export_bounds, parent_world_matrix, slice_region_base};
use crate::export::framing::{export_paintability, ExportFraming, ExportPaintability};
use crate::export::pdf::{
    effect_disposition, emit_projected_region_pdf_with_resource_limits,
    emit_subtree_pdf_with_resource_limits, DegradationCode, EffectDisposition,
    EffectSubtreeBoundsPlan, EffectSubtreeProjection, ExportReport, PdfExportError,
    PdfExportFailure, PdfImageMemoryBudget, PdfTextLayouts, ProjectionBuildJob,
    ProjectionBuildStep, RasterIsland, SkiaTypefaceEmbedder,
};
use crate::render::engine::providers::{ExportAssets, RenderedInstances, TextLayouts};
use crate::render::engine::resources::pinned_assets::AssetStore;
use crate::render::engine::resources::pinned_fonts::{
    FontExportSnapshotCursor, FontExportSnapshotStep,
};
use crate::render::engine::text_nodes::text_layout_job;
use crate::render::engine::{alloc_render_target, OverrideTextLayoutCache, RenderState};
use crate::render::engine::{ExportRequestId, ExportStatus};
use crate::render::paint::try_paint_export_subtree;
use crate::render::text::{
    layout_text, CachedText, TextLayoutWorkingBytesCursor, TextLayoutWorkingBytesStep, TextStroke,
};
use crate::scene::shape::Kind;
use crate::scene::shapes_pool::ShapeSource;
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
    Islands,
    Images,
    EmitBoundary,
    Emit,
    Done,
}

impl PdfExportPhase {
    #[cfg(feature = "blood")]
    fn next(self) -> Self {
        let phases = [
            Self::Projection,
            Self::Resources,
            Self::Fonts,
            Self::Layout,
            Self::Islands,
            Self::Images,
            Self::EmitBoundary,
            Self::Emit,
            Self::Done,
        ];
        phases[crate::export::blood::advance_phase(self as u8, Self::Done as u8)]
    }

    #[cfg(not(feature = "blood"))]
    fn next(self) -> Self {
        match self {
            Self::Projection => Self::Resources,
            Self::Resources => Self::Fonts,
            Self::Fonts => Self::Layout,
            Self::Layout => Self::Islands,
            Self::Islands => Self::Images,
            Self::Images => Self::EmitBoundary,
            Self::EmitBoundary => Self::Emit,
            Self::Emit => Self::Done,
            Self::Done => Self::Done,
        }
    }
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
    images: PdfImages,
    text_occurrences: Vec<PdfTextOccurrence>,
    font_family_ids: Vec<u32>,
    font_family_set: std::collections::HashSet<u32>,
    font_cursor: FontExportSnapshotCursor,
    snapshot_remaining_bytes: usize,
    fonts: crate::text::fonts::FontStore,
    /// The pictures the islands draw, at the scale they are baked at.
    assets: AssetStore,
    layout_cursor: usize,
    layout_working_cursor: Option<TextLayoutWorkingBytesCursor>,
    layout_meta: Option<(u64, f32, f32, Option<TextStroke>)>,
    text_layouts: std::collections::HashMap<u32, CachedText>,
    override_text_layouts: OverrideTextLayoutCache,
    effect_islands: std::collections::HashMap<u32, RasterIsland>,
    /// The island each occurrence visited so far lies in, by the id its bake is
    /// kept under.
    island_cover: std::collections::HashMap<u32, Option<u32>>,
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
            images: PdfImages::default(),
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
            effect_islands: std::collections::HashMap::new(),
            island_cover: std::collections::HashMap::new(),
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
        #[cfg(feature = "blood")]
        let id = crate::export::blood::request_id(&mut self.next_id, &[]);
        #[cfg(not(feature = "blood"))]
        let id = {
            let id = self.next_id;
            self.next_id = self.next_id.wrapping_add(1);
            id
        };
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

    #[cfg(feature = "blood")]
    fn position(&self, id: ExportRequestId) -> crate::export::blood::QueuePosition {
        crate::export::blood::queue_position(
            id,
            self.active.as_ref().map(|(active, _)| *active),
            self.queued.iter().map(|request| request.id),
        )
    }

    fn status(&self, id: ExportRequestId) -> ExportStatus {
        #[cfg(feature = "blood")]
        {
            use crate::export::blood::QueuePosition;
            match self.position(id) {
                QueuePosition::Active => return ExportStatus::Active,
                QueuePosition::Queued(_) => return ExportStatus::Queued,
                QueuePosition::Absent => {}
            }
        }
        #[cfg(not(feature = "blood"))]
        {
            if self
                .active
                .as_ref()
                .is_some_and(|(active, _)| *active == id)
            {
                return ExportStatus::Active;
            }
            if self.queued.iter().any(|request| request.id == id) {
                return ExportStatus::Queued;
            }
        }
        if let Some(outcome) = self.outcomes.get(&id) {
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

    #[cfg(feature = "blood")]
    fn cancel(&mut self, id: ExportRequestId) -> bool {
        use crate::export::blood::QueuePosition;
        match self.position(id) {
            QueuePosition::Active => {
                self.active = None;
                self.start_next();
            }
            QueuePosition::Queued(index) => {
                self.queued.remove(index);
            }
            QueuePosition::Absent => return false,
        }
        true
    }

    #[cfg(not(feature = "blood"))]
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

// Admit collection storage before allocating it. Each picture can occupy a slot
// of the plan's lists and tables; one KiB is above four worst-case table buckets
// for those concrete entry types. Text payload/layout has its own charge.
const PDF_RESOURCE_COLLECTION_FIXED_BYTES: usize = 64 * 1024;
const PDF_ASSET_COLLECTION_SLOT_BYTES: usize = 1024;
const PDF_TEXT_COLLECTION_SLOT_BYTES: usize = 64;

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
            PdfExportPhase::Islands => self.advance_pdf_islands(&mut job),
            PdfExportPhase::Images => self.advance_pdf_images(&mut job),
            PdfExportPhase::EmitBoundary => job.phase = job.phase.next(),
            PdfExportPhase::Emit => {
                let mut outcome = self.emit_prepared_pdf(&mut job);
                if let Ok((_, report)) = &mut outcome {
                    for &node in &job.images.omitted {
                        report.note(DegradationCode::ImageBudgetRejected, node);
                    }
                }
                job.outcome = Some(outcome);
                job.phase = job.phase.next();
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
            job.phase = job.phase.next();
        }
    }

    fn advance_pdf_resources(&mut self, job: &mut PdfExportJob) {
        let Some(projection) = job.projection.as_ref() else {
            return Self::fail_pdf_job(job, PdfExportError::Serialization);
        };
        let Some((projected, source, text_key, shape)) = projection.occurrence(job.resource_cursor)
        else {
            job.phase = job.phase.next();
            return;
        };

        let island = match job.island_cover.get(&projected) {
            Some(&island) => island,
            None => {
                let vectorize_instances = job.framing == Some(ExportFraming::DocumentRegion);
                let ancestor = (shape.parent != crate::scene::shapes_pool::ROOT_PARENT)
                    .then(|| job.island_cover.get(&shape.parent).copied().flatten())
                    .flatten();
                let target = export_paintability(&shape.kind) == ExportPaintability::Artwork
                    && (matches!(effect_disposition(shape), EffectDisposition::Rasterize)
                        || (!vectorize_instances && matches!(shape.kind, Kind::Instance)));
                let id = if vectorize_instances {
                    projected
                } else {
                    source
                };
                let island = ancestor.or(target.then_some(id));
                if job.island_cover.try_reserve(1).is_err() || !job.image_budget.reserve_bytes(128)
                {
                    return Self::fail_pdf_job(job, PdfExportError::ResourceBytes);
                }
                job.island_cover.insert(projected, island);
                if target && ancestor.is_none() {
                    if job.island_targets.try_reserve(1).is_err()
                        || !job.image_budget.reserve_bytes(64)
                    {
                        return Self::fail_pdf_job(job, PdfExportError::ResourceBytes);
                    }
                    job.island_targets.push((id, projected));
                }
                island
            }
        };
        let assets = self.assets.pinned(&job.pin);
        let size = (shape.w, shape.h);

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
                if job.images.note(image, source, size, island, &assets)
                    && !job
                        .image_budget
                        .reserve_bytes(PDF_ASSET_COLLECTION_SLOT_BYTES)
                {
                    return Self::fail_pdf_job(job, PdfExportError::ResourceBytes);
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
                                if fill.visible
                                    && job.images.note(image, source, size, island, &assets)
                                    && !job
                                        .image_budget
                                        .reserve_bytes(PDF_ASSET_COLLECTION_SLOT_BYTES)
                                {
                                    return Self::fail_pdf_job(job, PdfExportError::ResourceBytes);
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
                job.phase = job.phase.next();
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
            job.phase = job.phase.next();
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

    /// The pictures of the page, once it is known which the islands draw.
    fn advance_pdf_images(&mut self, job: &mut PdfExportJob) {
        let islands = &job.effect_islands;
        if !job.images.prepare_next_for_page(
            |island| islands.contains_key(&island),
            &self.assets.pinned(&job.pin),
            &mut job.image_budget,
        ) {
            job.phase = job.phase.next();
        }
    }

    fn advance_pdf_islands(&mut self, job: &mut PdfExportJob) {
        let Some(projection) = job.projection.as_ref() else {
            return Self::fail_pdf_job(job, PdfExportError::Serialization);
        };
        let vectorize_instances = job.framing == Some(ExportFraming::DocumentRegion);
        if job.island_targets.is_empty() {
            job.phase = job.phase.next();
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
        if job.island_cursor == 0
            && job.images.prepare_next_for_islands(
                EFFECT_ISLAND_SCALE,
                &self.assets,
                &job.pin,
                &mut job.assets,
                &mut job.snapshot_remaining_bytes,
            )
        {
            return;
        }
        let Some(&(id, projected_id)) = job.island_targets.get(job.island_cursor) else {
            job.assets = AssetStore::empty_export();
            job.phase = job.phase.next();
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
                &job.images,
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
            // The projection's OWN layouts, laid out for THIS export, so the page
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
            &job.images,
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
    /// operators via the `export::pdf` emitter, reusing THIS module's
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
    /// vector policy can't represent (drop/inner shadow, layer blur) are
    /// RASTER-ISOLATED (Task 5.5): the smallest safe subtree owning the effect is
    /// baked ONCE (via `paint_export_subtree`, the same effects math the raster
    /// export runs) into an island image and embedded at its place, reported
    /// `effect-rasterized`; a `backgroundBlur` backdrop is reported
    /// `backdrop-unsupported` (omitted). Host wiring (wasm/native FFI + the TS
    /// `ExportChannel`) is Task 5.6. This is the Rust export entry only.
    pub fn export_node_pdf(
        &mut self,
        id: u32,
        contents_only: bool,
    ) -> Result<(Vec<u8>, ExportReport), PdfExportFailure> {
        let request = self.begin_node_pdf_export(id, contents_only);
        loop {
            self.advance_pdf_export();
            if let Some(outcome) = self.take_pdf_export_outcome(request) {
                return outcome;
            }
        }
    }
}

/// Bake one effect or instance island: its SMALLEST safe subtree at
/// `EFFECT_ISLAND_SCALE`× over its effect-inflated LOCAL bounds, via the SAME
/// `paint_export_subtree` walk the raster export runs (so shadow/blur math is
/// never reimplemented), read back as straight-alpha RGBA. The bake cancels the
/// node's own local matrix, so the island is axis-aligned in the node frame; the
/// emitter re-applies `local` when it embeds the image.
///
/// A backdrop (`backgroundBlur`) node is intentionally NOT baked: the emitter
/// reports it `backdrop-unsupported` (omitted) because a minimal subtree bake
/// can't capture the composited backdrop beneath it.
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
/// independent, but a raster-isolated effect is not. This is the fixed DPI factor
/// (in device px per world unit) the island bakes at, a v1 crispness/size tradeoff
/// (capped by `MAX_EFFECT_ISLAND_PX`).
const EFFECT_ISLAND_SCALE: f32 = 2.0;

/// Read a rendered `surface`'s pixels as straight-alpha RGBA8. Uses the SURFACE
/// read-back (not `image_snapshot().read_pixels`, which fails silently on a GPU
/// surface; see `staleness.rs`) so the island bake works on both a GPU offscreen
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
    #[cfg(feature = "blood")]
    let (row_bytes, total_bytes) = crate::export::blood::readback_size(w, h)?;
    #[cfg(not(feature = "blood"))]
    let (row_bytes, total_bytes) = ((w * 4) as usize, (w * h * 4) as usize);
    let mut buf = vec![0u8; total_bytes];
    surface
        .read_pixels(&info, &mut buf, row_bytes, (0, 0))
        .then_some((buf, w as u32, h as u32))
}

#[cfg(test)]
mod budget_tests {
    use crate::export::pdf::PdfImageMemoryBudget;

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
}
