//! Raster (PNG/JPEG/raw RGBA) export entry: the id-addressed request entry points, queue,
//! step loop, explicit outcome surface, three phase bodies, and `encode_export`. Shares the
//! bounds/size/matrix helpers in the parent `export` module and the continuation
//! types in `export::job`.

use skia_safe::{gpu, ClipOp, Color, Image, Matrix, Rect};

use super::super::resource_walk::{
    EffectiveOccurrenceResourceStep, EffectiveOccurrenceResourceWalk,
};
use super::job::{
    ExportFramingPlan, ExportJob, ExportJobFailure, ExportPhase, ResourceOccurrenceCursor,
    ResourceOccurrenceStep, EXPORT_PAINT_ROOTS_PER_SLICE, EXPORT_TEXT_LAYOUTS_PER_STEP,
    EXPORT_WALK_POPS_PER_CHUNK,
};
use super::parts::{exportable, fits_one_surface, ExportPart, ExportParts};
use super::request::{
    export_text_working_bytes, AcceptedExport, DEFAULT_EXPORT_TEXT_WORKING_BYTES,
};
use super::rows::{RowEncoder, RowError};
use super::{
    compute_node_export_geometry, export_encoded_format, parent_world_matrix,
    raster_export_format_supported, region_export_geometry, selection_device_geometry,
    selection_export_bounds, slice_raster_geometry, slice_region_base, ExportOutcome,
    ExportRequest, ExportRequestId, ExportStatus, NodeExportRequest, RegionExportFormat,
    RegionExportRequest, SelectionExportRequest, EXPORT_FORMAT_JPEG, EXPORT_FORMAT_PNG,
    EXPORT_FORMAT_RGBA, PREVIEW_JPEG_QUALITY,
};
use crate::export::framing::ExportFraming;
use crate::render::engine::frame::remaining_budget_ms;
use crate::render::engine::providers::{ExportAssets, RenderedInstances, TextLayouts};
use crate::render::engine::resources::pinned_assets::RasterAssetSnapshot;
use crate::render::engine::resources::pinned_fonts::{
    FontExportSnapshotCursor, FontExportSnapshotStep,
};
use crate::render::engine::text_nodes::{layout_text_batch_with_paints, TextLayoutBatch};
use crate::render::engine::{
    alloc_render_target, AssetStore, RenderState, TextLayoutCache, MAX_TEXT_LAYOUTS_PER_FRAME,
};
use crate::render::paint::try_paint_export_root_slice;
use crate::render::text::{EmptyTextLayoutProvider, OccurrenceTextSource};
use crate::render::{Clock, FrameType};
use crate::scene::modifiers::Modifiers;
use crate::scene::shapes_pool::{SceneWalkError, SCENE_WALK_VISIT_LIMIT};

const RESOURCE_ID_SLOT_BYTES: usize = 128;
const RASTER_RESOURCE_SNAPSHOT_BYTES: usize = 128 * 1024 * 1024;
/// The same for a picture painted in parts: a photo behind all of it is held whole.
const PARTED_RESOURCE_SNAPSHOT_BYTES: usize = 256 * 1024 * 1024;
const ROOT_ID_ADMISSION_BYTES: usize = 16;

#[derive(Clone, Copy)]
enum ExportRootSelection {
    Single(u32),
    Document,
    Selection,
}

#[derive(Clone, Copy)]
enum ExportJobBuildError {
    Allocation,
    Export(ExportJobFailure),
}

fn materialize_export_roots_with(
    roots: &[u32],
    remaining_bytes: usize,
    copy: impl FnOnce(&[u32]) -> Result<Vec<u32>, ()>,
) -> Result<(Vec<u32>, usize), ExportJobFailure> {
    crate::scene::shapes_pool::SceneWalkBudget::production()
        .preflight(roots.len())
        .map_err(|_| ExportJobFailure::ResourceLimit)?;
    let reservation = roots
        .len()
        .checked_mul(ROOT_ID_ADMISSION_BYTES)
        .ok_or(ExportJobFailure::ResourceBytes)?;
    let remaining = remaining_bytes
        .checked_sub(reservation)
        .ok_or(ExportJobFailure::ResourceBytes)?;
    let owned = copy(roots).map_err(|_| ExportJobFailure::ResourceBytes)?;
    Ok((owned, remaining))
}

fn materialize_export_roots(
    roots: &[u32],
    remaining_bytes: usize,
) -> Result<(Vec<u32>, usize), ExportJobFailure> {
    materialize_export_roots_with(roots, remaining_bytes, |roots| {
        let mut owned = Vec::new();
        owned.try_reserve_exact(roots.len()).map_err(|_| ())?;
        owned.extend_from_slice(roots);
        Ok(owned)
    })
}

pub(super) fn admit_resource_id(
    id: u32,
    ids: &mut Vec<u32>,
    seen: &mut std::collections::HashSet<u32>,
    remaining_bytes: &mut usize,
) -> bool {
    if seen.contains(&id) {
        return true;
    }
    let Some(remaining) = remaining_bytes.checked_sub(RESOURCE_ID_SLOT_BYTES) else {
        return false;
    };
    if ids.try_reserve(1).is_err() || seen.try_reserve(1).is_err() {
        return false;
    }
    seen.insert(id);
    ids.push(id);
    *remaining_bytes = remaining;
    true
}

/// Encode a rendered surface `image` to `format` bytes (PNG or JPEG @ `quality`,
/// clamped to a sane 1..=100). `ctx` is the GPU context (`Some` for a GPU image
/// read-back, `None` for a CPU raster image: the test path). `None` on an
/// unknown format code or an encode failure (never-silent).
pub(super) fn encode_export(
    image: &Image,
    ctx: Option<&mut gpu::DirectContext>,
    format: u32,
    quality: u32,
) -> Option<Vec<u8>> {
    let fmt = export_encoded_format(format)?;
    let q = quality.clamp(1, 100);
    let data = image.encode(ctx, fmt, Some(q))?;
    Some(data.as_bytes().to_vec())
}

/// The straight (unpremultiplied) RGBA8 pixels of `surface`, row-major: the
/// `EXPORT_FORMAT_RGBA` artifact. `None` when the read-back fails.
fn read_raw_rgba(surface: &mut skia_safe::Surface) -> Option<Vec<u8>> {
    let (width, height) = (surface.width(), surface.height());
    let info = skia_safe::ImageInfo::new(
        (width, height),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let row_bytes = usize::try_from(width).ok()? * 4;
    let mut pixels = vec![0u8; row_bytes * usize::try_from(height).ok()?];
    // `Surface::read_pixels` reads a GPU target through its own context
    // (`image_snapshot().read_pixels` fails silently on one).
    surface
        .read_pixels(&info, &mut pixels, row_bytes, (0, 0))
        .then_some(pixels)
}

/// Copy what `part` gives of the picture into its place in the encoder's band.
/// `None` when there is no room for the band or the read-back fails.
fn read_part(
    surface: &mut skia_safe::Surface,
    part: ExportPart,
    encoder: &mut RowEncoder,
    row_bytes: usize,
) -> Option<()> {
    let ExportPart { inner, surface: at } = part;
    let band = encoder.band(inner.height())?;
    let info = skia_safe::ImageInfo::new(
        (inner.width(), inner.height()),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Premul,
        None,
    );
    surface
        .read_pixels(
            &info,
            &mut band[inner.left as usize * 4..],
            row_bytes,
            (inner.left - at.left, inner.top - at.top),
        )
        .then_some(())
}

/// Everything a validated export request has settled by the time it becomes a
/// job. Explicit crops carry fixed framing; ordinary nodes carry a deferred
/// framing plan whose geometry is resolved from export-owned text layouts.
struct ExportStart {
    roots: ExportRootSelection,
    /// The gesture-overlay SNAPSHOT the job paints against: the live map for a
    /// node export, an empty one for a region (preview) export.
    modifiers: Modifiers,
    framing: ExportFramingPlan,
    paint_scale: f32,
    clear: Color,
    format: u32,
    quality: u32,
    /// The program time every program of the job draws at (seconds).
    program_time_s: f32,
    /// The smallest picture the request can become: text ink may still widen it.
    at_least: (i32, i32),
}

impl RenderState {
    /// Exact outward-aligned device rectangle used by raster export.
    pub fn node_export_geometry(
        &self,
        id: u32,
        scale: f32,
        contents_only: bool,
    ) -> Option<(i32, i32, i32, i32)> {
        compute_node_export_geometry(
            &self.pool,
            &self.modifiers,
            &self.text_layouts(),
            id,
            scale,
            contents_only,
        )
    }

    /// ENQUEUE an offscreen export of node `id`'s subtree at `scale`× its world
    /// visual bounds, as `format` (0 = PNG, 1 = JPEG @ `quality`, 2 = raw
    /// straight RGBA8), with every program drawn at `request.time_s`. The
    /// bake reuses the same `paint_subtree` walk the tile raster runs, with
    /// request-local retained shapes, resources, modifiers, and text layouts.
    ///
    /// Produces a stable request id. The caller drives the queue with
    /// [`RenderState::export_step`] and takes this id's explicit outcome.
    ///
    /// It also does not necessarily START one: a request asked for while another
    /// export is unanswered WAITS its turn (see [`RenderState::export_queue`]) and
    /// later starts from the revision retained when it was accepted. Two clicks on
    /// two Export rows therefore produce two files without host-side queueing.
    ///
    /// The request receives `Rejected`, never a truncated/placeholder image, on a
    /// non-finite/non-positive `scale`, unknown `format` code/id, or certainly
    /// invalid, degenerate, or too large box-only geometry (`parts::exportable`).
    /// Authoritative node bounds are finalized after export-owned layout; ink that
    /// expands an otherwise valid lower bound beyond what the format holds, or a GPU
    /// surface-allocation failure, then receives `Failed`.
    ///
    /// JPEG (no alpha) flattens onto a WHITE background (the mainstream tools'
    /// JPG convention); PNG clears to transparent.
    pub fn begin_node_export(&mut self, request: NodeExportRequest) -> ExportRequestId {
        self.accept_export(ExportRequest::from(request), self.modifiers.clone())
    }

    /// [`RenderState::begin_node_export`] with its own text-layout working
    /// budget (`export_text_working_bytes`; `0` = the default, which is also the
    /// most). A caller drawing pages off any frame, the server's previews, sizes
    /// it to the page.
    pub fn begin_node_export_with_text_budget(
        &mut self,
        request: NodeExportRequest,
        text_working_bytes: usize,
    ) -> ExportRequestId {
        self.accept_export_with(
            ExportRequest::from(request),
            self.modifiers.clone(),
            export_text_working_bytes(text_working_bytes),
        )
    }

    /// Paint selected subtrees into one retained surface, with export-owned text framing.
    pub fn begin_selection_export(&mut self, request: SelectionExportRequest) -> ExportRequestId {
        self.begin_selection_export_with_text_budget(request, DEFAULT_EXPORT_TEXT_WORKING_BYTES)
    }

    pub fn begin_selection_export_with_text_budget(
        &mut self,
        request: SelectionExportRequest,
        text_working_bytes: usize,
    ) -> ExportRequestId {
        self.accept_export_with(
            ExportRequest::Selection(request),
            self.modifiers.clone(),
            export_text_working_bytes(text_working_bytes),
        )
    }

    /// ENQUEUE an export of the complete ordered root list through the same
    /// resource preparation, offscreen paint and encoder as node export.
    /// `viewport_*` is a world-to-screen camera, so this never observes the live
    /// editor viewport or modifiers. Like node export it produces no bytes and
    /// waits its turn: drive the job with [`RenderState::export_step`].
    ///
    /// Default opaque JPEG bake for dashboard previews.
    pub fn begin_region_export(&mut self, request: RegionExportRequest) -> ExportRequestId {
        self.begin_region_export_with_format(request, RegionExportFormat::Jpeg)
    }

    pub fn begin_region_export_with_format(
        &mut self,
        request: RegionExportRequest,
        format: RegionExportFormat,
    ) -> ExportRequestId {
        self.begin_region_export_with_text_budget(
            request,
            format,
            DEFAULT_EXPORT_TEXT_WORKING_BYTES,
        )
    }

    /// [`RenderState::begin_region_export_with_format`] with its own text-layout
    /// working budget (`export_text_working_bytes`; `0` = the default). A region
    /// lays out every text of the document, so a page preview sizes it to the page.
    pub fn begin_region_export_with_text_budget(
        &mut self,
        request: RegionExportRequest,
        format: RegionExportFormat,
        text_working_bytes: usize,
    ) -> ExportRequestId {
        self.accept_export_with(
            ExportRequest::Region(request, format),
            Modifiers::new(),
            export_text_working_bytes(text_working_bytes),
        )
    }

    /// Put `request` at the back of the export queue, and, when nothing is ahead
    /// of it, give it its turn in this very call.
    ///
    /// Starts the first accepted request eagerly and leaves later requests queued.
    fn accept_export(&mut self, request: ExportRequest, modifiers: Modifiers) -> ExportRequestId {
        self.accept_export_with(request, modifiers, DEFAULT_EXPORT_TEXT_WORKING_BYTES)
    }

    fn accept_export_with(
        &mut self,
        request: ExportRequest,
        modifiers: Modifiers,
        text_working_bytes: usize,
    ) -> ExportRequestId {
        let mut accepted = AcceptedExport::new(request, self.pool.pin(), modifiers);
        accepted.text_working_bytes = text_working_bytes;
        accepted.programs = self.programs.pinned();
        let id = self.export_queue.accept(accepted);
        self.start_next_export();
        id
    }

    /// Give the request at the front of the queue its turn using only its
    /// acceptance-time pin, modifier copy, and resource registrations.
    ///
    /// Validation and allocation use the accepted pin. Rejection and allocation
    /// failure terminalize only that id; the next queued id may then start.
    fn start_next_export(&mut self) {
        if self.export_queue.active().is_some() {
            return;
        }
        while let Some(accepted) = self.export_queue.pop_queued() {
            let id = accepted.id;
            let start = {
                let shapes = self.pool.pinned(&accepted.pin);
                match &accepted.request {
                    ExportRequest::Node(request) => {
                        self.node_export_start(&shapes, &accepted.modifiers, *request)
                    }
                    ExportRequest::Region(request, format) => {
                        self.region_export_start(*request, *format)
                    }
                    ExportRequest::Selection(request) => {
                        self.selection_export_start(&shapes, &accepted.modifiers, request)
                    }
                }
            };
            let Some(start) = start else {
                drop(accepted);
                self.export_queue.terminalize(id, ExportOutcome::Rejected);
                self.collect_export_version_history();
                continue;
            };
            match self.build_export_job(accepted, start) {
                Ok(job) => {
                    self.export_queue.activate(id, job);
                    break;
                }
                Err(ExportJobBuildError::Allocation) => {
                    self.export_queue.terminalize(id, ExportOutcome::Failed);
                    self.collect_export_version_history();
                }
                Err(ExportJobBuildError::Export(failure)) => {
                    let outcome = match failure {
                        ExportJobFailure::ResourceLimit => ExportOutcome::ResourceLimit,
                        ExportJobFailure::ResourceBytes => ExportOutcome::ResourceBytes,
                        ExportJobFailure::FileTooLarge => ExportOutcome::FileTooLarge,
                        ExportJobFailure::SceneCycle => ExportOutcome::SceneCycle,
                    };
                    self.export_queue.terminalize(id, outcome);
                    self.collect_export_version_history();
                }
            }
        }
    }

    /// Validate and plan a node request from the accepted pinned scene and copied
    /// modifiers. No live logical state participates when a queued request starts.
    fn node_export_start(
        &self,
        pool: &dyn crate::scene::shapes_pool::ShapeSource,
        modifiers: &Modifiers,
        request: NodeExportRequest,
    ) -> Option<ExportStart> {
        let NodeExportRequest {
            node_id: id,
            scale,
            format,
            quality,
            contents_only,
            time_s,
        } = request;
        if !scale.is_finite()
            || scale <= 0.0
            || !raster_export_format_supported(format)
            || !time_s.is_finite()
            || time_s < 0.0
        {
            return None;
        }
        if ExportFraming::for_kind(&pool.get(id)?.kind) == ExportFraming::DocumentRegion {
            let shape = pool.get(id)?;
            let committed = Modifiers::new();
            let eff = committed.effective_local(shape);
            let raster_geometry = slice_raster_geometry(eff.w, eff.h, scale)?;
            if !exportable(format, raster_geometry.device) {
                return None;
            }
            let base = slice_region_base(pool, &committed, id, scale)?;
            let clear = if format == EXPORT_FORMAT_JPEG {
                Color::WHITE
            } else {
                Color::TRANSPARENT
            };
            return Some(ExportStart {
                // Slice owns a crop region, not content: preserve complete root
                // order and let the surface boundary perform the final crop.
                // TODO: Composite document masks in this full-scene pass
                // before the Slice crop, with PNG/JPG/SVG/PDF parity coverage.
                roots: ExportRootSelection::Document,
                // Editor drag/resize previews, selection, pan, zoom, and chrome
                // are not document content and cannot affect an exported asset.
                modifiers: Modifiers::new(),
                framing: ExportFramingPlan::Fixed {
                    base,
                    device: raster_geometry.device,
                    paint_clip: Some(raster_geometry.exact_clip),
                    // Slice bytes use its own crop axes, including rotated Slices.
                    node_geometry: Some([0, 0, raster_geometry.device.0, raster_geometry.device.1]),
                },
                paint_scale: scale,
                clear,
                format,
                quality,
                program_time_s: time_s,
                at_least: raster_geometry.device,
            });
        }
        // CHEAP CERTAIN-FAILURE GATE. Text ink can only expand this box-only
        // geometry, never repair an invalid/degenerate box or shrink a picture its
        // format cannot hold. Reject those requests before resource discovery and
        // layout; valid lower bounds still defer their authoritative framing to
        // the export-owned layouts populated by `Prepare`.
        let (_, _, width, height) = compute_node_export_geometry(
            pool,
            modifiers,
            &EmptyTextLayoutProvider,
            id,
            scale,
            contents_only,
        )?;
        if !exportable(format, (width, height)) {
            return None;
        }
        let clear = if format == EXPORT_FORMAT_JPEG {
            Color::WHITE
        } else {
            Color::TRANSPARENT
        };
        Some(ExportStart {
            roots: ExportRootSelection::Single(id),
            // The acceptance-time modifier copy used by both bounds and paint.
            modifiers: modifiers.clone(),
            framing: ExportFramingPlan::Node {
                id,
                scale,
                contents_only,
            },
            paint_scale: scale,
            clear,
            format,
            quality,
            program_time_s: time_s,
            at_least: (width, height),
        })
    }

    fn selection_export_start(
        &self,
        pool: &dyn crate::scene::shapes_pool::ShapeSource,
        modifiers: &Modifiers,
        request: &SelectionExportRequest,
    ) -> Option<ExportStart> {
        if !request.scale.is_finite()
            || request.scale <= 0.0
            || !raster_export_format_supported(request.format)
        {
            return None;
        }
        let bounds = selection_export_bounds(
            pool,
            modifiers,
            &EmptyTextLayoutProvider,
            &request.node_ids,
            request.contents_only,
        )?;
        if request.contents_only && request.preview_window.is_some() {
            return None;
        }
        let (_, _, width, height) =
            selection_device_geometry(bounds, request.scale, request.preview_window)?;
        if !exportable(request.format, (width, height)) {
            return None;
        }
        Some(ExportStart {
            roots: ExportRootSelection::Selection,
            modifiers: modifiers.clone(),
            framing: ExportFramingPlan::Selection {
                scale: request.scale,
                contents_only: request.contents_only,
                preview_window: request.preview_window,
            },
            paint_scale: request.scale,
            clear: if request.format == EXPORT_FORMAT_JPEG {
                Color::WHITE
            } else {
                Color::TRANSPARENT
            },
            format: request.format,
            quality: request.quality,
            program_time_s: 0.0,
            at_least: (width, height),
        })
    }

    /// The region twin of [`RenderState::node_export_start`].
    fn region_export_start(
        &self,
        request: RegionExportRequest,
        format: RegionExportFormat,
    ) -> Option<ExportStart> {
        let background_rgb = request.background_rgb;
        let geometry = region_export_geometry(request)?;
        if background_rgb > 0x00ff_ffff {
            return None;
        }
        let base = Matrix::translate((geometry.offset_x, geometry.offset_y))
            * Matrix::scale((geometry.factor, geometry.factor));
        let (clear, format) = match format {
            RegionExportFormat::Jpeg => (
                Color::from_rgb(
                    ((background_rgb >> 16) & 0xff) as u8,
                    ((background_rgb >> 8) & 0xff) as u8,
                    (background_rgb & 0xff) as u8,
                ),
                EXPORT_FORMAT_JPEG,
            ),
            RegionExportFormat::TransparentPng => (Color::TRANSPARENT, EXPORT_FORMAT_PNG),
        };
        Some(ExportStart {
            roots: ExportRootSelection::Document,
            // The preview bake never observes live gesture overlays.
            modifiers: Modifiers::new(),
            framing: ExportFramingPlan::Fixed {
                base,
                device: geometry.device,
                paint_clip: None,
                node_geometry: None,
            },
            paint_scale: geometry.factor,
            clear,
            format,
            quality: PREVIEW_JPEG_QUALITY,
            program_time_s: 0.0,
            at_least: geometry.device,
        })
    }

    /// Turn a validated request into the in-flight job. Fixed crop surfaces are
    /// allocated up front; ordinary node surfaces stay absent until `Prepare`
    /// owns every text layout that can affect their bounds, and those of a picture
    /// painted in parts until it knows how far its filters reach.
    ///
    /// A queue holds at most one offscreen target, that of the active job.
    /// Waiting callers allocate nothing, at the 4096² cap, 67 MB in total rather
    /// than 67 MB times the queue's length, all charged to the tile pool (see
    /// `ExportJob::surface`). Shapes and modifiers were planned through the pin;
    /// assets and fonts below are materialized from that same accepted revision.
    fn build_export_job(
        &mut self,
        accepted: AcceptedExport,
        start: ExportStart,
    ) -> Result<ExportJob, ExportJobBuildError> {
        let ExportStart {
            roots,
            modifiers,
            framing,
            paint_scale,
            clear,
            format,
            quality,
            program_time_s,
            at_least,
        } = start;
        let images_by_band = !fits_one_surface(at_least);
        let text_working_remaining_bytes = accepted.text_working_bytes;
        let roots_selection = roots;
        let (roots, resource_snapshot_remaining_bytes) = {
            let shapes = self.pool.pinned(&accepted.pin);
            let single;
            let borrowed = match roots {
                ExportRootSelection::Single(id) => {
                    single = [id];
                    &single[..]
                }
                ExportRootSelection::Document => shapes.roots(),
                ExportRootSelection::Selection => match &accepted.request {
                    ExportRequest::Selection(request) => request.node_ids.as_slice(),
                    _ => unreachable!("selection roots belong to a selection request"),
                },
            };
            let resource_bytes = if images_by_band {
                PARTED_RESOURCE_SNAPSHOT_BYTES
            } else {
                RASTER_RESOURCE_SNAPSHOT_BYTES
            };
            materialize_export_roots(borrowed, resource_bytes)
                .map_err(ExportJobBuildError::Export)?
        };
        // Effective discovery owns admission. Starting with empty export-local
        // stores prevents hidden or unreferenced registrations from being
        // decoded/parsed before the bounded occurrence walk selects them.
        let assets = AssetStore::empty_export();
        let fonts = crate::text::fonts::FontStore::with_bundled();
        // Only a fixed crop of the whole document can leave content unshown;
        // every other export draws everything it walks.
        let image_view = match (&roots_selection, &framing) {
            (ExportRootSelection::Document, ExportFramingPlan::Fixed { base, device, .. }) => {
                Some((base, *device))
            }
            _ => None,
        };
        let image_plan = super::image_plan::ExportImagePlan::new(image_view, paint_scale);
        let mut job = ExportJob {
            pin: accepted.pin,
            programs: accepted.programs,
            effects_omitted: Vec::new(),
            omission_parts: Default::default(),
            assets,
            fonts,
            framing,
            parts: ExportParts::new((0, 0), 0.0),
            encoder: None,
            surface: None,
            base: Matrix::new_identity(),
            to_picture: Matrix::new_identity(),
            paint_scale,
            clear,
            modifiers,
            format,
            quality,
            program_time_s,
            paint_clip: None,
            phase: ExportPhase::Prepare,
            // This prepares text into an id-keyed map before paint, so traversal
            // order cannot move a pixel. The persistent iterator also lets the
            // job enforce cycle and resource limits before encoding any bytes.
            // Both Slice and ordinary node exports must discover the resources of
            // the EFFECTIVE occurrence tree. A physical SceneWalk misses images,
            // text and swaps introduced by instance overrides, which used to be
            // masked by eagerly snapshotting every registered resource.
            resource_walk: EffectiveOccurrenceResourceWalk::new(),
            resource_occurrence: None,
            resource_items_inspected: 0,
            #[cfg(test)]
            prepare_work_units: 0,
            roots,
            painted_roots: 0,
            cleared: false,
            pending_text: Vec::new(),
            pending_text_keys: std::collections::HashSet::new(),
            laid_out_text: 0,
            subtree_text: TextLayoutCache::new(),
            override_text: crate::render::engine::OverrideTextLayoutCache::new(),
            effective_override_text: Vec::new(),
            effective_override_laid_out: 0,
            effective_override_text_keys: std::collections::HashSet::new(),
            text_working_remaining_bytes,
            resources_snapshotted: false,
            resources_finalized: false,
            snapshotted_assets: 0,
            images_by_band,
            held_images: std::collections::HashMap::new(),
            font_snapshot_cursor: FontExportSnapshotCursor::new(),
            resource_snapshot_remaining_bytes,
            asset_ids: Vec::new(),
            asset_id_set: std::collections::HashSet::new(),
            image_plan,
            images_omitted: Vec::new(),
            font_family_ids: Vec::new(),
            font_family_id_set: std::collections::HashSet::new(),
            node_geometry: None,
            bytes: None,
            failure: None,
        };
        if matches!(&job.framing, ExportFramingPlan::Fixed { .. })
            && !self.finalize_export_framing(&mut job)
        {
            return Err(ExportJobBuildError::Allocation);
        }
        Ok(job)
    }

    /// Resolve exactly one job-owned framing plan and allocate its target, unless
    /// the picture needs several. Ordinary node geometry uses the same retained
    /// scene/modifiers and the same export-owned base/override layouts that paint
    /// will consume.
    fn finalize_export_framing(&mut self, job: &mut ExportJob) -> bool {
        let (base, to_picture, device, paint_clip) = match &job.framing {
            ExportFramingPlan::Fixed {
                base,
                device,
                paint_clip,
                node_geometry,
            } => {
                job.node_geometry = *node_geometry;
                (*base, *base, *device, *paint_clip)
            }
            ExportFramingPlan::Selection {
                scale,
                contents_only,
                preview_window,
            } => {
                let shapes = self.pool.pinned(&job.pin);
                let Some(bounds) = selection_export_bounds(
                    &shapes,
                    &job.modifiers,
                    &TextLayouts(&job.subtree_text, &job.override_text, None),
                    &job.roots,
                    *contents_only,
                ) else {
                    return false;
                };
                let Some((left, top, width, height)) =
                    selection_device_geometry(bounds, *scale, *preview_window)
                else {
                    return false;
                };
                job.node_geometry = Some([left, top, width, height]);
                let base = Matrix::scale((*scale, *scale))
                    * Matrix::translate((-(left as f32 / *scale), -(top as f32 / *scale)));
                (base, base, (width, height), None)
            }
            ExportFramingPlan::Node {
                id,
                scale,
                contents_only,
            } => {
                let shapes = self.pool.pinned(&job.pin);
                let Some((device_left, device_top, dw, dh)) = compute_node_export_geometry(
                    &shapes,
                    &job.modifiers,
                    &TextLayouts(&job.subtree_text, &job.override_text, None),
                    *id,
                    *scale,
                    *contents_only,
                ) else {
                    return false;
                };
                job.node_geometry = Some([device_left, device_top, dw, dh]);
                let origin_x = device_left as f32 / *scale;
                let origin_y = device_top as f32 / *scale;
                let parent_world = parent_world_matrix(&shapes, &job.modifiers, *id);
                let to_picture =
                    Matrix::scale((*scale, *scale)) * Matrix::translate((-origin_x, -origin_y));
                (to_picture * parent_world, to_picture, (dw, dh), None)
            }
        };
        if !exportable(job.format, device) {
            return false;
        }
        job.base = base;
        job.to_picture = to_picture;
        job.paint_clip = paint_clip;
        job.parts = ExportParts::new(device, 0.0);
        !job.parts.is_whole() || self.begin_export_part(job)
    }

    /// Cut the picture into its parts and make the first one ready to paint.
    fn begin_export_parts(&mut self, job: &mut ExportJob) -> bool {
        if job.surface.is_some() {
            return true;
        }
        let picture = job.parts.picture();
        job.parts = ExportParts::new(picture, job.image_plan.sampled());
        job.encoder = RowEncoder::new(job.format, job.quality, picture);
        job.encoder.is_some() && self.begin_export_part(job)
    }

    /// Allocate the current part's surface. A new band lets go of the images whose
    /// last rows are above it, and takes its own as it is painted.
    fn begin_export_part(&mut self, job: &mut ExportJob) -> bool {
        let at = job.parts.current().surface;
        if job.images_by_band && job.parts.starts_band() {
            let ExportJob {
                held_images,
                image_plan,
                to_picture,
                assets,
                resource_snapshot_remaining_bytes: remaining,
                ..
            } = &mut *job;
            held_images.retain(|&id, charged| {
                let held = image_plan
                    .rows(id, to_picture)
                    .is_none_or(|(_, bottom)| bottom > at.top as f32);
                if !held && assets.remove(id).is_some() {
                    *remaining += *charged;
                }
                held
            });
            job.snapshotted_assets = 0;
        }
        job.painted_roots = 0;
        job.cleared = false;
        job.surface = alloc_render_target(&mut self.ctx, at.width(), at.height());
        job.surface.is_some()
    }

    /// Materialize the images that `wanted` names, from where the job's cursor
    /// stands. `false` when the deadline came first or the job has failed.
    fn materialize_export_images(
        &self,
        job: &mut ExportJob,
        wanted: impl Fn(&ExportJob, u32) -> bool,
        deadline_ms: f64,
        clock: &impl Clock,
    ) -> bool {
        while let Some(&id) = job.asset_ids.get(job.snapshotted_assets) {
            job.snapshotted_assets += 1;
            if job.held_images.contains_key(&id) || !wanted(job, id) {
                continue;
            }
            let snapshot = self.assets.export_raster_snapshot_into(
                &job.pin,
                id,
                job.image_plan.footprint(id),
                &mut job.assets,
                &mut job.resource_snapshot_remaining_bytes,
            );
            let charged = match snapshot {
                RasterAssetSnapshot::Added { retained } => retained,
                // Painted as the placeholder, as an unregistered asset is.
                RasterAssetSnapshot::Missing => 0,
                // Painted as the placeholder and reported, rather than
                // failing every other pixel of the export.
                RasterAssetSnapshot::Omitted => {
                    if let Some(node) = job.image_plan.node(id) {
                        if job.images_omitted.try_reserve(1).is_err() {
                            job.failure = Some(ExportJobFailure::ResourceBytes);
                            job.surface = None;
                            job.phase = ExportPhase::Done;
                            return false;
                        }
                        job.images_omitted.push(node);
                    }
                    0
                }
            };
            job.held_images.insert(id, charged);
            if clock.now_ms() >= deadline_ms && job.snapshotted_assets < job.asset_ids.len() {
                return false;
            }
        }
        true
    }

    /// Advance the in-flight export within `budget_ms`. `Full` means the bytes are
    /// ready (or there is no job); `Partial` means call again. Mirrors `render`:
    /// same injected `Clock`, same `remaining_budget_ms` deadline rule, same
    /// Full/Partial contract, so a host that already drives frames drives exports
    /// with the machinery it has.
    ///
    /// Every call ADVANCES BEFORE IT CHECKS the budget, and every phase body makes
    /// progress before honouring its deadline. That pair is what guarantees the
    /// drain converges under ANY budget, including `0.0` and `NaN`, both of which
    /// leave nothing to spend, and either of which would otherwise return `Partial`
    /// having done no work at all, forever.
    pub fn export_step(&mut self, budget_ms: f64, clock: &impl Clock) -> FrameType {
        let raster_pending = self.export_queue.active().is_some();
        let raster = self.advance_raster_export(budget_ms, clock);
        if raster == FrameType::Partial {
            return FrameType::Partial;
        }
        if self.has_pending_pdf_export() {
            // A raster completion already consumed this host turn. Leave the PDF
            // queued so one pump cannot concatenate two unrelated heavy units.
            if raster_pending {
                return FrameType::Partial;
            }
            let start_ms = clock.now_ms();
            let phase = self.pdf_export_phase();
            loop {
                let step = self.advance_pdf_export();
                if step == FrameType::Full
                    || self.pdf_export_phase() != phase
                    || remaining_budget_ms(budget_ms, start_ms, clock.now_ms()) <= 0.0
                {
                    return step;
                }
            }
        }
        FrameType::Full
    }

    fn advance_raster_export(&mut self, budget_ms: f64, clock: &impl Clock) -> FrameType {
        self.start_next_export();
        if self.export_queue.active().is_none() {
            return FrameType::Full;
        }
        let start_ms = clock.now_ms();
        loop {
            self.advance_export_phase(budget_ms, start_ms, clock);
            let finished = self
                .export_queue
                .active()
                .is_none_or(|(_, job)| job.phase == ExportPhase::Done);
            if finished {
                let (id, mut job) = self
                    .export_queue
                    .take_active()
                    .expect("finished active export");
                let outcome = match job.bytes.take() {
                    Some(bytes) => ExportOutcome::Completed(super::RasterExportArtifact {
                        bytes,
                        node_geometry: job.node_geometry,
                        effects_omitted: std::mem::take(&mut job.effects_omitted),
                        images_omitted: std::mem::take(&mut job.images_omitted),
                    }),
                    None => match job.failure {
                        Some(ExportJobFailure::ResourceLimit) => ExportOutcome::ResourceLimit,
                        Some(ExportJobFailure::ResourceBytes) => ExportOutcome::ResourceBytes,
                        Some(ExportJobFailure::FileTooLarge) => ExportOutcome::FileTooLarge,
                        Some(ExportJobFailure::SceneCycle) => ExportOutcome::SceneCycle,
                        None => ExportOutcome::Failed,
                    },
                };
                self.export_queue.restore_active(id, job);
                self.export_queue.terminalize_active(outcome);
                self.collect_export_version_history();
                self.start_next_export();
                return FrameType::Full;
            }
            if self
                .export_queue
                .active()
                .is_some_and(|(_, job)| job.phase == ExportPhase::EncodeBoundary)
            {
                return FrameType::Partial;
            }
            if remaining_budget_ms(budget_ms, start_ms, clock.now_ms()) <= 0.0 {
                return FrameType::Partial;
            }
        }
    }

    pub fn export_status(&self, id: ExportRequestId) -> ExportStatus {
        self.export_queue.status(id)
    }

    pub fn take_export_outcome(&mut self, id: ExportRequestId) -> Option<ExportOutcome> {
        self.export_queue.take_outcome(id)
    }

    pub fn cancel_export(&mut self, id: ExportRequestId) -> bool {
        let cancelled = self.export_queue.cancel(id);
        if cancelled {
            self.collect_export_version_history();
            self.start_next_export();
        }
        cancelled
    }

    fn collect_export_version_history(&mut self) {
        self.pool.collect_version_history();
        self.assets.collect_version_history();
        self.fonts.collect_version_history();
    }

    /// Run ONE phase body against what is left of this step's budget.
    ///
    /// The job is TAKEN OUT for the duration and put back after: a phase body
    /// needs `&mut` on the job's surface AND disjoint field borrows of
    /// `RenderState` (`pool` / `assets` / `fonts` / `text_layout`) at the same
    /// time, which is impossible while the job is still a field of the state.
    fn advance_export_phase(&mut self, budget_ms: f64, start_ms: f64, clock: &impl Clock) {
        let Some((id, mut job)) = self.export_queue.take_active() else {
            return;
        };
        // ONE clock read: `now + (budget - (now - start))` is `start + budget`
        // however many times `now` is sampled, so sampling twice would only add a
        // read and a chance for the two to disagree.
        let now_ms = clock.now_ms();
        let deadline_ms = now_ms + remaining_budget_ms(budget_ms, start_ms, now_ms);
        match job.phase {
            ExportPhase::Prepare => self.advance_prepare(&mut job, deadline_ms, clock),
            ExportPhase::Paint => self.advance_paint(&mut job, deadline_ms, clock),
            ExportPhase::EncodeBoundary => job.phase = ExportPhase::Encode,
            ExportPhase::Encode => self.advance_encode(&mut job, deadline_ms, clock),
            ExportPhase::Done => {}
        }
        self.export_queue.restore_active(id, job);
    }

    /// PREPARE: walk the roots for referenced assets and text candidates,
    /// materialize the assets, then lay the text out.
    ///
    /// All three yield: the walk per [`EXPORT_WALK_POPS_PER_CHUNK`], the selected
    /// asset snapshot per decode, and the layout per batch. Snapshotting owns the
    /// export-local store and decodes each retained asset before advancing its
    /// cursor; later phases never need to rescan that immutable store.
    fn advance_prepare(&mut self, job: &mut ExportJob, deadline_ms: f64, clock: &impl Clock) {
        let shapes = self.pool.pinned(&job.pin);
        let pool = &shapes;
        // The job's OWN overlay snapshot, never the live map; see `ExportJob`.
        let modifiers = &job.modifiers;

        // ── The walk ─────────────────────────────────────────────────────────
        let mut inspected_this_call = 0usize;
        loop {
            if job.resource_occurrence.is_none() {
                let next = job.resource_walk.advance(pool, &job.roots);
                let node = match next {
                    Ok(EffectiveOccurrenceResourceStep::Inspected) => {
                        inspected_this_call += 1;
                        #[cfg(test)]
                        {
                            job.prepare_work_units += 1;
                        }
                        if inspected_this_call >= EXPORT_WALK_POPS_PER_CHUNK {
                            if clock.now_ms() >= deadline_ms {
                                return;
                            }
                            inspected_this_call = 0;
                        }
                        continue;
                    }
                    Ok(EffectiveOccurrenceResourceStep::Node(node)) => *node,
                    Ok(EffectiveOccurrenceResourceStep::Complete) => break,
                    Err(error) => {
                        job.failure = Some(match error {
                            SceneWalkError::Cycle => ExportJobFailure::SceneCycle,
                            SceneWalkError::Limit => ExportJobFailure::ResourceLimit,
                        });
                        job.surface = None;
                        job.phase = ExportPhase::Done;
                        return;
                    }
                };
                job.image_plan.enter(pool, modifiers, &node);
                let component_text_bytes =
                    node.occurrence.component_text.map(str::len).unwrap_or(0);
                let Some(cursor) = ResourceOccurrenceCursor::new(
                    node.source_id,
                    node.occurrence.text_source,
                    component_text_bytes,
                    node.occurrence.resources,
                    pool,
                ) else {
                    job.failure = Some(ExportJobFailure::ResourceBytes);
                    job.surface = None;
                    job.phase = ExportPhase::Done;
                    return;
                };
                job.resource_occurrence = Some(cursor);
            }

            let mut occurrence = job
                .resource_occurrence
                .take()
                .expect("resource occurrence installed above");
            match occurrence.advance(pool) {
                ResourceOccurrenceStep::InspectedImage(image) => {
                    job.resource_items_inspected = match job.resource_items_inspected.checked_add(1)
                    {
                        Some(items) if items <= SCENE_WALK_VISIT_LIMIT => items,
                        _ => {
                            job.failure = Some(ExportJobFailure::ResourceLimit);
                            job.surface = None;
                            job.phase = ExportPhase::Done;
                            return;
                        }
                    };
                    // An image the export cannot show is never prepared.
                    let assets = &self.assets;
                    let pin = &job.pin;
                    let shown = image.filter(|image| {
                        job.image_plan.image(image, || {
                            assets.pinned(pin).get(image.asset_id)?.pixel_dimensions()
                        })
                    });
                    if shown.is_some_and(|image| {
                        !admit_resource_id(
                            image.asset_id,
                            &mut job.asset_ids,
                            &mut job.asset_id_set,
                            &mut job.resource_snapshot_remaining_bytes,
                        )
                    }) {
                        job.failure = Some(ExportJobFailure::ResourceBytes);
                        job.surface = None;
                        job.phase = ExportPhase::Done;
                        return;
                    }
                    job.resource_occurrence = Some(occurrence);
                }
                ResourceOccurrenceStep::InspectedStroke => {
                    job.resource_items_inspected = match job.resource_items_inspected.checked_add(1)
                    {
                        Some(items) if items <= SCENE_WALK_VISIT_LIMIT => items,
                        _ => {
                            job.failure = Some(ExportJobFailure::ResourceLimit);
                            job.surface = None;
                            job.phase = ExportPhase::Done;
                            return;
                        }
                    };
                    job.resource_occurrence = Some(occurrence);
                }
                ResourceOccurrenceStep::InspectedText(font_id) => {
                    job.resource_items_inspected = match job.resource_items_inspected.checked_add(1)
                    {
                        Some(items) if items <= SCENE_WALK_VISIT_LIMIT => items,
                        _ => {
                            job.failure = Some(ExportJobFailure::ResourceLimit);
                            job.surface = None;
                            job.phase = ExportPhase::Done;
                            return;
                        }
                    };
                    if font_id.is_some_and(|font_id| {
                        !admit_resource_id(
                            font_id,
                            &mut job.font_family_ids,
                            &mut job.font_family_id_set,
                            &mut job.resource_snapshot_remaining_bytes,
                        )
                    }) {
                        job.failure = Some(ExportJobFailure::ResourceBytes);
                        job.surface = None;
                        job.phase = ExportPhase::Done;
                        return;
                    }
                    job.resource_occurrence = Some(occurrence);
                }
                ResourceOccurrenceStep::Complete { working_bytes } => {
                    let nid = occurrence.source_id;
                    let text_stroke = occurrence.text_stroke();
                    let Some(text) = occurrence.text(pool) else {
                        continue;
                    };
                    let text_box = occurrence.text_box(modifiers);
                    if let Some(working_bytes) = working_bytes {
                        if matches!(occurrence.text_source, OccurrenceTextSource::Base { .. })
                            && !job.pending_text_keys.contains(&nid)
                        {
                            let Some(reservation) = working_bytes
                                .checked_add(std::mem::size_of::<u32>())
                                .and_then(|bytes| {
                                    bytes.checked_add(3 * std::mem::size_of::<(u32, usize)>())
                                })
                            else {
                                job.failure = Some(ExportJobFailure::ResourceBytes);
                                job.surface = None;
                                job.phase = ExportPhase::Done;
                                return;
                            };
                            let Some(remaining) =
                                job.text_working_remaining_bytes.checked_sub(reservation)
                            else {
                                job.failure = Some(ExportJobFailure::ResourceBytes);
                                job.surface = None;
                                job.phase = ExportPhase::Done;
                                return;
                            };
                            if job.pending_text.try_reserve(1).is_err()
                                || job.pending_text_keys.try_reserve(1).is_err()
                            {
                                job.failure = Some(ExportJobFailure::ResourceBytes);
                                job.surface = None;
                                job.phase = ExportPhase::Done;
                                return;
                            }
                            job.text_working_remaining_bytes = remaining;
                            job.pending_text_keys.insert(nid);
                            job.pending_text.push(nid);
                        }
                        // The base queue above still owns layout and font validity.
                        // Preserve the completion work charge and deadline below;
                        // only the duplicate auxiliary admission is omitted.
                        if !occurrence.uses_base_text_layout(pool, modifiers) {
                            let text_occurrence = crate::render::engine::text_overrides::EffectiveOverrideTextOccurrence {
                                node: nid,
                                text,
                                box_size: text_box,
                                source: occurrence.text_source,
                                stroke: text_stroke,
                            };
                            if let Some(occurrence_key) =
                                crate::render::engine::text_overrides::effective_override_text_key(
                                    pool,
                                    &text_occurrence,
                                )
                            {
                                let key = (nid, occurrence_key);
                                if !job.effective_override_text_keys.contains(&key) {
                                    let Some(text_job) = crate::render::engine::text_overrides::effective_override_text_job_with_working_bytes(
                                        pool,
                                        &text_occurrence,
                                        crate::render::engine::text_overrides::EffectiveOverrideTextWorkingBytes {
                                            base: working_bytes,
                                            component_text: occurrence.component_text_bytes(),
                                        },
                                    ) else {
                                        continue;
                                    };
                                    let Some(reservation) = text_job
                                        .working_bytes
                                        .checked_add(std::mem::size_of_val(&text_job))
                                        .and_then(|bytes| {
                                            bytes.checked_add(
                                                3 * std::mem::size_of::<(
                                                    u32,
                                                    crate::render::text::OccurrenceTextLayoutKey,
                                                )>(
                                                ),
                                            )
                                        })
                                    else {
                                        job.failure = Some(ExportJobFailure::ResourceBytes);
                                        job.surface = None;
                                        job.phase = ExportPhase::Done;
                                        return;
                                    };
                                    let Some(remaining) =
                                        job.text_working_remaining_bytes.checked_sub(reservation)
                                    else {
                                        job.failure = Some(ExportJobFailure::ResourceBytes);
                                        job.surface = None;
                                        job.phase = ExportPhase::Done;
                                        return;
                                    };
                                    if job.effective_override_text.try_reserve(1).is_err()
                                        || job.effective_override_text_keys.try_reserve(1).is_err()
                                    {
                                        job.failure = Some(ExportJobFailure::ResourceBytes);
                                        job.surface = None;
                                        job.phase = ExportPhase::Done;
                                        return;
                                    }
                                    job.text_working_remaining_bytes = remaining;
                                    debug_assert_eq!(text_job.key, occurrence_key);
                                    job.effective_override_text_keys.insert(key);
                                    job.effective_override_text.push(text_job);
                                }
                            }
                        }
                    }
                }
                ResourceOccurrenceStep::Overflow => {
                    job.failure = Some(ExportJobFailure::ResourceBytes);
                    job.surface = None;
                    job.phase = ExportPhase::Done;
                    return;
                }
            }

            inspected_this_call += 1;
            #[cfg(test)]
            {
                job.prepare_work_units += 1;
            }
            // Checked after a bounded payload item, so every call still makes
            // progress under a zero or already-spent deadline.
            if inspected_this_call >= EXPORT_WALK_POPS_PER_CHUNK {
                if clock.now_ms() >= deadline_ms {
                    return;
                }
                inspected_this_call = 0;
            }
        }

        if !job.resources_finalized {
            // First-seen order is deterministic because the scene and payload
            // cursors are deterministic. Avoid an atomic O(N log N) sort at the
            // end of an otherwise resumable discovery phase.
            job.resources_finalized = true;
        }

        if !job.resources_snapshotted {
            // An image of a picture painted in parts waits for the band it is in,
            // unless a text takes it into its layout.
            let whole_time = |job: &ExportJob, id| {
                !job.images_by_band || job.image_plan.rows(id, &job.to_picture).is_none()
            };
            if !self.materialize_export_images(job, whole_time, deadline_ms, clock) {
                return;
            }
            loop {
                match self.fonts.export_snapshot_selected_next(
                    &job.pin,
                    &job.font_family_ids,
                    &mut job.font_snapshot_cursor,
                    &mut job.fonts,
                    &mut job.resource_snapshot_remaining_bytes,
                ) {
                    FontExportSnapshotStep::Progress => {
                        if clock.now_ms() >= deadline_ms {
                            return;
                        }
                    }
                    FontExportSnapshotStep::Done => break,
                    FontExportSnapshotStep::ResourceLimit => {
                        job.failure = Some(ExportJobFailure::ResourceLimit);
                        job.surface = None;
                        job.phase = ExportPhase::Done;
                        return;
                    }
                    FontExportSnapshotStep::ResourceBytes => {
                        job.failure = Some(ExportJobFailure::ResourceBytes);
                        job.surface = None;
                        job.phase = ExportPhase::Done;
                        return;
                    }
                }
            }
            job.resources_snapshotted = true;
        }
        let shapes = self.pool.pinned(&job.pin);
        let pool = &shapes;
        let modifiers = &job.modifiers;
        let fonts = &job.fonts;

        // ── The text ─────────────────────────────────────────────────────────
        // THE JOB OWNS EVERY LAYOUT IT PAINTS. The frame cache is deliberately NOT
        // consulted: `layout_text_nodes` retains it to the VISIBLE working set on
        // every `render()`, so a pan between two steps could take the glyphs out of
        // a node this job had already accounted for and the export would silently
        // paint it blank. Owning the layouts makes that impossible rather than
        // unlikely. It also means an off-screen node needs no special case, and a
        // variant that several instances push onto the walk stack is laid out once
        // (the accumulated map is the hot cache for every later batch).
        //
        // The cost is the on-screen text the export used to get free: a good trade
        // now that the cost is budgeted and spread, which is this model's premise.
        //
        // ONE BATCH SEES AT MOST `MAX_TEXT_LAYOUTS_PER_FRAME` CANDIDATES. A batch
        // has no early break: once over budget it keeps walking to the end of its
        // slice to build `deferred`, computing `text_layout_job` for every
        // remaining candidate. Handing it the whole remainder would therefore cost
        // O(n² / max_layouts) across the drain: ~195k probes on `text-5k` against
        // ~5k when the export was one synchronous call. Bounding the slice to what
        // one batch can actually lay out makes the total linear again.
        //
        // [`EXPORT_TEXT_LAYOUTS_PER_STEP`] + `hard_extra_ms: INFINITY`: the export
        // keeps its own queue and resumes, so it needs a PROGRESS guarantee rather
        // than the render pre-pass's eight-node floor. Past a spent deadline that
        // floor is also the CEILING, which is what makes one layout, not the
        // 64-candidate slice, the export's indivisible unit of text.
        // `deferred` is ignored: it is only the
        // cache-miss subset of the tail, and the resume point is `consumed`.
        // `overflowed` is ignored too: an export paints the whole subtree, so
        // there is no tile grid to re-index.
        //
        // Convergence: a batch that deferred anything laid out at least one node
        // AND advanced `consumed`; a batch that deferred nothing consumed its whole
        // slice. Hot and non-text candidates are consumed without counting toward
        // the cap, so even a slice made entirely of them advances the drain.
        let end =
            (job.laid_out_text + MAX_TEXT_LAYOUTS_PER_FRAME as usize).min(job.pending_text.len());
        // A staging map: `layout_text_batch` reads the hot cache while writing its
        // destination, so the two cannot be one map. Merged straight after, so the
        // next batch sees this one's output as hot.
        let mut fresh = TextLayoutCache::new();
        let result = layout_text_batch_with_paints(
            pool,
            fonts,
            &ExportAssets(&job.assets),
            modifiers,
            &job.subtree_text,
            TextLayoutBatch {
                candidates: &job.pending_text[job.laid_out_text..end],
                destination: &mut fresh,
                deadline_ms,
                max_layouts: MAX_TEXT_LAYOUTS_PER_FRAME,
                min_progress: EXPORT_TEXT_LAYOUTS_PER_STEP,
                hard_extra_ms: f64::INFINITY,
            },
            || clock.now_ms(),
        );
        job.subtree_text.extend(fresh);
        job.laid_out_text += result.consumed;
        if job.laid_out_text >= job.pending_text.len() {
            let end = (job.effective_override_laid_out + EXPORT_TEXT_LAYOUTS_PER_STEP as usize)
                .min(job.effective_override_text.len());
            while job.effective_override_laid_out < end {
                crate::render::engine::text_overrides::layout_effective_override_text_job(
                    pool,
                    fonts,
                    &ExportAssets(&job.assets),
                    &job.effective_override_text[job.effective_override_laid_out],
                    &mut job.override_text,
                );
                job.effective_override_laid_out += 1;
                if clock.now_ms() >= deadline_ms
                    && job.effective_override_laid_out < job.effective_override_text.len()
                {
                    return;
                }
            }
            if job.effective_override_laid_out < job.effective_override_text.len() {
                return;
            }
            let framed = matches!(&job.framing, ExportFramingPlan::Fixed { .. })
                || self.finalize_export_framing(job);
            if !framed || !self.begin_export_parts(job) {
                job.surface = None;
                job.phase = ExportPhase::Done;
                return;
            }
            job.phase = ExportPhase::Paint;
        }
    }

    /// PAINT: the band's images, one clear, then the roots a slice at a time.
    fn advance_paint(&mut self, job: &mut ExportJob, deadline_ms: f64, clock: &impl Clock) {
        let at = job.parts.current().surface;
        let in_band = |job: &ExportJob, id| {
            let rows = job.image_plan.rows(id, &job.to_picture);
            rows.is_none_or(|(top, bottom)| top < at.bottom as f32 && bottom > at.top as f32)
        };
        if job.images_by_band && !self.materialize_export_images(job, in_band, deadline_ms, clock) {
            return;
        }
        // TAKEN for the paint and put back after: the canvas and the rest of the
        // job's fields need disjoint mutable borrows at the same time.
        let Some(mut surface) = job.surface.take() else {
            // `Encode` takes the surface and the phases run strictly forward, so a
            // `Paint` without one is unreachable. Fail CLOSED regardless: a phase
            // the step loop cannot advance would spin it under an unbounded
            // budget; terminalizing as `Failed` leaves no ambiguous partial result.
            job.phase = ExportPhase::Done;
            return;
        };
        let mut slice_failure = None;
        {
            let selection = match &job.framing {
                ExportFramingPlan::Selection { contents_only, .. } => Some(*contents_only),
                _ => None,
            };
            let union_geometry = job.node_geometry;
            // Everything below is placed in the picture; the part only moves it.
            let to_surface = Matrix::translate((-at.left as f32, -at.top as f32));
            let view = job.parts.view(job.image_plan.carried());
            let inner = job.parts.current().inner;
            let part = (inner.left, inner.top);
            let whole = job.parts.is_whole();
            let shapes = self.pool.pinned(&job.pin);
            let ExportJob {
                roots,
                painted_roots,
                cleared,
                subtree_text,
                base,
                paint_scale,
                clear,
                paint_clip,
                modifiers,
                assets,
                override_text,
                programs: pinned_programs,
                program_time_s,
                effects_omitted,
                omission_parts,
                ..
            } = &mut *job;
            // The job's OWN overlay snapshot, never the live map; see `ExportJob`.
            let modifiers = &*modifiers;

            // Deliberately provide no viewport-step snapshots: export paints every
            // instance inline at requested scale so output cannot depend on canvas
            // zoom/cache residency. Inline painting reads each instance's component
            // override lens directly; props hashes are only snapshot lookup keys.
            let instance_images = std::collections::HashMap::new();
            let instance_hashes = std::collections::HashMap::new();
            let instances = RenderedInstances(&instance_images, &instance_hashes);
            // Reads the retained full-resolution CPU rasters, not the viewport-sized
            // GPU working set, so export pixels are independent of pan/zoom/eviction.
            let images = ExportAssets(assets);

            // Base and character-override text both come from export-local maps
            // created from this request's retained shapes and fonts.
            let text = TextLayouts(&*subtree_text, &*override_text, None);
            // Programs draw at the export's frozen frame (its time, no pointer,
            // a stateful fill's first frame), never the canvas's live state.
            let programs = crate::render::programs::ExportPrograms::new(
                pinned_programs,
                crate::render::programs::ExportPrograms::frame_at(*program_time_s),
            );
            let canvas = surface.canvas();

            // THE ONE CLEAR. Split out of `paint_export_roots` precisely so a
            // resumed paint does not erase the roots it already painted.
            if !*cleared {
                canvas.clear(*clear);
                canvas.set_matrix(&to_surface.into());
                if let Some((width, height)) = paint_clip {
                    canvas.clip_rect(
                        Rect::from_xywh(0.0, 0.0, *width, *height),
                        ClipOp::Intersect,
                        true,
                    );
                }
                *cleared = true;
            }
            while *painted_roots < roots.len() {
                let count = if selection.is_some() {
                    1
                } else {
                    EXPORT_PAINT_ROOTS_PER_SLICE
                };
                let end = (*painted_roots + count).min(roots.len());
                let selected_base;
                let root_base = if selection.is_some() {
                    selected_base =
                        *base * parent_world_matrix(&shapes, modifiers, roots[*painted_roots]);
                    &selected_base
                } else {
                    &*base
                };
                canvas.save();
                if selection == Some(true) {
                    // Each ordinary Node export crops on its outward integer surface.
                    // Preserve that crop when several nodes share this surface.
                    let Some((left, top, width, height)) = compute_node_export_geometry(
                        &shapes,
                        modifiers,
                        &text,
                        roots[*painted_roots],
                        *paint_scale,
                        true,
                    ) else {
                        canvas.restore();
                        job.surface = None;
                        job.phase = ExportPhase::Done;
                        return;
                    };
                    let [union_left, union_top, _, _] =
                        union_geometry.expect("selection framing is final");
                    canvas.set_matrix(&to_surface.into());
                    canvas.clip_rect(
                        Rect::from_xywh(
                            (left - union_left) as f32,
                            (top - union_top) as f32,
                            width as f32,
                            height as f32,
                        ),
                        ClipOp::Intersect,
                        false,
                    );
                }
                let paint_result = try_paint_export_root_slice(
                    canvas,
                    &shapes,
                    modifiers,
                    &images,
                    &instances,
                    &text,
                    &programs,
                    &roots[*painted_roots..end],
                    root_base,
                    *paint_scale,
                    view,
                );
                canvas.restore();
                if let Err(error) = paint_result {
                    slice_failure = Some(match error {
                        crate::render::paint::PaintWalkError::Cycle => ExportJobFailure::SceneCycle,
                        crate::render::paint::PaintWalkError::ResourceLimit => {
                            ExportJobFailure::ResourceLimit
                        }
                    });
                    break;
                }
                *painted_roots = end;
                if *painted_roots < roots.len() && clock.now_ms() >= deadline_ms {
                    break;
                }
            }
            for (node, path) in programs.take_omitted_effects() {
                if whole || *omission_parts.entry((node, path)).or_insert(part) == part {
                    effects_omitted.push(node);
                }
            }
            drop(programs);
            // What the pinned definitions diagnosed is the live store's to show.
            for diagnostic in pinned_programs.take_diagnostics() {
                self.programs.report(diagnostic.wire_id, diagnostic.message);
            }
        }
        if slice_failure.is_some() {
            job.failure = slice_failure;
        }
        job.surface = Some(surface);
        if job.failure.is_some() {
            job.surface = None;
            job.phase = ExportPhase::Done;
        } else if job.painted_roots >= job.roots.len() {
            job.phase = ExportPhase::EncodeBoundary;
        }
    }

    /// ENCODE. A picture on one surface is one atomic step: Skia's codecs cannot be
    /// divided, which is exactly why the default preview bake encodes JPEG (2–4 ms,
    /// versus 15–19 ms for PNG). A part of a larger one is read back, a complete
    /// band is packed row by row, and the job goes on with the next part.
    ///
    /// The surface is TAKEN, so it is released here rather than at
    /// terminalization: it is budgeted GPU memory the tile pool is charged for
    /// (see `ExportJob::surface`), and once the pixels are read nothing needs it.
    /// With neither a surface nor a band the job reports `Failed`.
    fn advance_encode(&mut self, job: &mut ExportJob, deadline_ms: f64, clock: &impl Clock) {
        let surface = job.surface.take();
        let Some(encoder) = &mut job.encoder else {
            job.bytes = surface.and_then(|mut surface| {
                if job.format == EXPORT_FORMAT_RGBA {
                    return read_raw_rgba(&mut surface);
                }
                let image = surface.image_snapshot();
                encode_export(&image, Some(&mut self.ctx), job.format, job.quality)
            });
            job.phase = ExportPhase::Done;
            return;
        };
        if let Some(mut surface) = surface {
            let row_bytes = job.parts.picture().0 as usize * 4;
            if read_part(&mut surface, job.parts.current(), encoder, row_bytes).is_none() {
                job.phase = ExportPhase::Done;
                return;
            }
        }
        let packed = if job.parts.ends_band() {
            encoder.pack(deadline_ms, clock)
        } else {
            Ok(true)
        };
        match packed {
            Ok(false) => return,
            Ok(true) if job.parts.advance() => {
                job.phase = if self.begin_export_part(job) {
                    ExportPhase::Paint
                } else {
                    ExportPhase::Done
                };
                return;
            }
            Ok(true) | Err(_) => job.phase = ExportPhase::Done,
        }
        let file = packed.and_then(|_| {
            let encoder = job.encoder.take().ok_or(RowError::Encoder)?;
            encoder.finish()
        });
        match file {
            Ok(bytes) => job.bytes = Some(bytes),
            Err(RowError::TooLarge) => job.failure = Some(ExportJobFailure::FileTooLarge),
            Err(RowError::Encoder) => {}
        }
    }
}

#[cfg(test)]
mod root_admission_tests {
    use std::cell::Cell;

    use super::*;

    #[test]
    fn root_admission_rejects_work_and_bytes_before_copying() {
        let roots = vec![1u32; SCENE_WALK_VISIT_LIMIT + 1];
        let copies = Cell::new(0usize);
        let scene_error = materialize_export_roots_with(&roots, usize::MAX, |roots| {
            copies.set(copies.get() + 1);
            Ok(roots.to_vec())
        });
        assert_eq!(
            scene_error.map(|_| ()),
            Err(ExportJobFailure::ResourceLimit)
        );
        assert_eq!(
            copies.get(),
            0,
            "over-wide roots were copied before admission"
        );

        let bytes_error = materialize_export_roots_with(&roots[..2], 1, |roots| {
            copies.set(copies.get() + 1);
            Ok(roots.to_vec())
        });
        assert_eq!(
            bytes_error.map(|_| ()),
            Err(ExportJobFailure::ResourceBytes)
        );
        assert_eq!(
            copies.get(),
            0,
            "root storage was copied before byte admission"
        );
    }
}
