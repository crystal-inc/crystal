//! Presents completed scene pixels, optionally reprojected to a newer camera.
//! Both modes acquire drawables and submit on the same queue, independently
//! of unfinished scene work on the Skia queue.

use std::mem::size_of_val;
use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::thread;
use std::time::{Duration, Instant};

use objc2::rc::{autoreleasepool, Retained};
use objc2::runtime::ProtocolObject;
use objc2_foundation::NSString;
use objc2_metal::{
    MTLCommandBuffer, MTLCommandBufferStatus, MTLCommandEncoder, MTLCommandQueue, MTLDevice,
    MTLLibrary, MTLLoadAction, MTLPixelFormat, MTLPrimitiveType, MTLRenderCommandEncoder,
    MTLRenderPassDescriptor, MTLRenderPipelineDescriptor, MTLRenderPipelineState, MTLStorageMode,
    MTLStoreAction, MTLTexture, MTLTextureDescriptor, MTLTextureUsage,
};
use objc2_quartz_core::CAMetalDrawable;

use crate::native_api::{
    CameraActivation, CameraAdmission, CameraDisplayObserver, CameraOrder, CameraPose,
    CameraPresentation, PresentedFrameCallback, CAMERA_EVENT_CLOCK_MARGIN_MS, STALE_DRAWABLE,
};
use crate::render::background::camera_grid;
use crate::render::overlay::Overlay;
use crate::render::{BackgroundState, RenderState};

use super::output_pace::{fastest_display_ms, OutputPace};
use super::overlay_painter::{OverlayPainter, MASK_AT_REST, MASK_KEPT};
use super::{encode_copy, present_observed, zoom_overview::ZoomOverview, SendLayer};

#[cfg(feature = "blood")]
#[path = "camera_output_blood.rs"]
mod blood_output;

// While the display's rhythm is unknown (nothing was shown for a while), leave
// the scene renderer the first refresh. Once a second refresh is at risk, a
// camera update can use completed pixels while the scene catches up.
const FRESH_FRAME_HEAD_START: Duration = Duration::from_millis(24);
#[cfg(not(feature = "blood"))]
const CAMERA_COMMIT_HEAD_START: Duration = Duration::from_millis(9);
// Keep the latest scene available while one texture is rendered and another
// may still be sampled by an in-flight drawable.
const MAX_SNAPSHOT_TEXTURES: usize = 3;

struct Texture(Retained<ProtocolObject<dyn MTLTexture>>);

// The producer holds a dedicated copy target until the command buffer
// completes. After publication the consumer may only sample it. The producer
// cannot write into it again until the last consumer command has completed.
unsafe impl Send for Texture {}
unsafe impl Sync for Texture {}

#[derive(Clone)]
struct ReadyFrame {
    texture: Arc<Texture>,
    around: Surroundings,
    /// What is missing from the texture. `None` while the presenter cannot paint
    /// it yet and the scene holds it.
    overlay: Option<Overlay>,
    snapshot: SceneSnapshot,
    background: Option<BackgroundState>,
    observer: Option<Arc<SceneObserver>>,
}

/// What a moved picture shows where its own pixels end: the rim first, and the
/// coarse overview beyond it.
#[derive(Clone, Default)]
struct Surroundings {
    rim: Option<Arc<ZoomOverview>>,
    overview: Option<Arc<ZoomOverview>>,
}

/// One of them, painted once the view had come to rest.
#[derive(Clone)]
pub(super) enum IdlePicture {
    Rim(Arc<ZoomOverview>),
    Overview(Arc<ZoomOverview>),
}

struct SceneObserver {
    submitted: Instant,
    callback: Mutex<Option<PresentedFrameCallback>>,
}

impl SceneObserver {
    fn new(callback: PresentedFrameCallback) -> Self {
        Self {
            submitted: Instant::now(),
            callback: Mutex::new(Some(callback)),
        }
    }

    fn take(&self) -> Option<PresentedFrameCallback> {
        self.callback
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take()
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
enum ProjectionMode {
    Unavailable = 0,
    PanOnly = 1,
    PanAndZoom = 2,
}

impl ProjectionMode {
    #[cfg(feature = "blood")]
    fn transform(self, source: CameraPose, next: CameraPose) -> Option<[f32; 3]> {
        if self == Self::Unavailable {
            return None;
        }
        next.transform_from(source, true, self == Self::PanAndZoom)
    }

    #[cfg(not(feature = "blood"))]
    fn transform(self, source: CameraPose, next: CameraPose) -> Option<[f32; 3]> {
        if self == Self::Unavailable {
            return None;
        }
        if source == next {
            return Some([1., 0., 0.]);
        }
        if self == Self::PanOnly && source.viewport().scale != next.viewport().scale {
            return None;
        }
        next.projection_from(source)
    }
}

impl ReadyFrame {
    fn projection_mode(&self, pipeline_ready: bool) -> ProjectionMode {
        if !pipeline_ready || self.background.is_none() {
            ProjectionMode::Unavailable
        } else if self.overlay.is_none() {
            ProjectionMode::PanOnly
        } else {
            ProjectionMode::PanAndZoom
        }
    }
}

type OutputScope = (Option<CameraActivation>, u64);

#[derive(Clone, Copy, Debug, PartialEq)]
struct SceneSnapshot {
    scope: OutputScope,
    ordinal: u64,
    pose: CameraPose,
    order: CameraOrder,
    event_ms: Option<f64>,
}

impl SceneSnapshot {
    fn capture(scope: OutputScope, ordinal: u64, pose: CameraPose, state: &RenderState) -> Self {
        let (intent, event_ms) = state.screen_capture_camera_stamp(scope.0);
        Self {
            scope,
            ordinal,
            pose,
            order: CameraOrder::exact(intent),
            event_ms,
        }
    }

    #[cfg(not(feature = "blood"))]
    fn precedes_native_position(self, pose: CameraPose, through_ms: Option<f64>) -> bool {
        self.pose != pose
            && through_ms
                .zip(self.event_ms)
                .is_some_and(|(through, exact)| through + CAMERA_EVENT_CLOCK_MARGIN_MS >= exact)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct ProjectionRequest {
    scope: OutputScope,
    revision: u64,
    pose: CameraPose,
    order: CameraOrder,
    native_frontier_ms: Option<f64>,
}

impl ProjectionRequest {
    fn latest(camera: &CameraPresentation) -> Option<Self> {
        let ((activation, epoch), revision, pose, order, native_frontier_ms) = camera.latest()?;
        Some(Self {
            scope: (Some(activation), epoch),
            revision,
            pose,
            order,
            native_frontier_ms,
        })
    }

    #[cfg(not(feature = "blood"))]
    fn native_motion_after(self, snapshot: SceneSnapshot) -> bool {
        self.order.native_tail
            && snapshot.precedes_native_position(self.pose, self.native_frontier_ms)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum OutputKind {
    Exact,
    Projection {
        revision: u64,
        native_frontier_ms: Option<f64>,
    },
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct FrameOutput {
    snapshot: SceneSnapshot,
    kind: OutputKind,
    pose: CameraPose,
    order: CameraOrder,
}

impl FrameOutput {
    fn exact(snapshot: SceneSnapshot, latest: Option<ProjectionRequest>) -> Self {
        // The editor can omit SET_VIEWPORT when the accepted terminal pose is
        // already current. Its exact scene still fulfills that receipt.
        let order = latest
            .filter(|latest| {
                latest.scope == snapshot.scope
                    && !latest.order.native_tail
                    && latest.pose == snapshot.pose
            })
            .map_or(snapshot.order, |latest| snapshot.order.max(latest.order));
        Self {
            snapshot,
            kind: OutputKind::Exact,
            pose: snapshot.pose,
            order,
        }
    }

    fn projection(snapshot: SceneSnapshot, request: ProjectionRequest) -> Self {
        Self {
            snapshot,
            kind: OutputKind::Projection {
                revision: request.revision,
                native_frontier_ms: request.native_frontier_ms,
            },
            pose: request.pose,
            order: request.order,
        }
    }
}

#[derive(Clone, Copy)]
struct Submission {
    output: FrameOutput,
    ordinal: u64,
    retried: bool,
    at: Instant,
}

#[derive(Clone, Copy, PartialEq)]
enum SubmissionStatus {
    Pending,
    Shown,
    Skipped,
}

#[derive(Default)]
struct OutputHistory {
    last_exact: Option<(SceneSnapshot, Instant)>,
    last_submission: Option<(Submission, SubmissionStatus)>,
    last_shown: Option<Submission>,
    // Only overlapping drawable submissions. A newer skipped receipt can arrive
    // while an older drawable is still pending. No scene resources are retained.
    earlier_pending: Vec<Submission>,
    next_submission: u64,
}

impl OutputHistory {
    fn visible_or_pending(&self, scope: OutputScope) -> Option<FrameOutput> {
        self.last_submission
            .filter(|(_, status)| *status == SubmissionStatus::Pending)
            .map(|(pending, _)| pending)
            .or_else(|| self.earlier_pending.last().copied())
            .or(self.last_shown)
            .filter(|output| output.output.snapshot.scope == scope)
            .map(|submission| submission.output)
    }

    /// Pictures handed to the display and not seen there yet, newest first.
    fn on_the_way(&self) -> impl Iterator<Item = &Submission> {
        self.last_submission
            .iter()
            .filter(|(_, status)| *status == SubmissionStatus::Pending)
            .map(|(submission, _)| submission)
            .chain(self.earlier_pending.iter().rev())
    }

    /// Whether these are the own pixels of a picture that was handed over moved.
    fn refines(&self, output: FrameOutput) -> bool {
        self.last_submission.is_some_and(|(previous, _)| {
            previous.output.kind != OutputKind::Exact
                && previous.output.pose == output.pose
                && previous.output.snapshot.scope == output.snapshot.scope
        })
    }

    /// When a moved picture finds a drawable, with `depth` of them on their way at
    /// once. A held one is taken as lost.
    fn drawable_due(&self, depth: usize) -> Option<Instant> {
        self.on_the_way()
            .nth(depth - 1)
            .map(|submission| submission.at + STALE_DRAWABLE)
    }

    #[cfg(feature = "blood")]
    fn permits(
        &self,
        output: FrameOutput,
        latest: Option<ProjectionRequest>,
        mode: ProjectionMode,
    ) -> bool {
        blood_output::permits(self, output, latest, mode)
    }

    #[cfg(not(feature = "blood"))]
    fn permits(
        &self,
        output: FrameOutput,
        latest: Option<ProjectionRequest>,
        mode: ProjectionMode,
    ) -> bool {
        use OutputKind::{Exact, Projection};
        let scope = output.snapshot.scope;
        let latest = latest.filter(|latest| latest.scope == scope);
        if self.last_exact.is_some_and(|(exact, _)| {
            exact.scope == scope && exact.ordinal > output.snapshot.ordinal
        }) {
            return false;
        }
        let visible = self.visible_or_pending(scope);
        if let Some(previous) = visible {
            // Cancellation may restore the exact pose underlying a native tail. It
            // cannot restore an older editor intent after a newer one was submitted.
            let cancels_tail = output.kind == Exact
                && previous.order.native_tail
                && previous.order.intent == output.order.intent
                && latest.is_none_or(|latest| latest.order <= output.order);
            // Native input can return to the acknowledged camera while its
            // exact scene is still rendering. The mailbox revision orders
            // those projections even when the native tail becomes empty.
            let advances_projection = previous.order.intent == output.order.intent
                && matches!(
                    (previous.kind, output.kind),
                    (Projection { revision: before, .. }, Projection { revision: after, .. })
                        if after > before
                );
            let rewinds_projection = matches!(
                (previous.kind, output.kind),
                (Projection { revision: before, .. }, Projection { revision: after, .. })
                    if after < before
            );
            if rewinds_projection
                || (previous.order > output.order && !(cancels_tail || advances_projection))
            {
                return false;
            }
        }
        if let Some((previous, status)) = self.last_submission {
            if previous.output.snapshot.scope == scope {
                if output.kind == Exact
                    && previous.output.kind == Exact
                    && previous.output.snapshot == output.snapshot
                    && status != SubmissionStatus::Skipped
                {
                    // A terminal receipt for pixels already queued or displayed
                    // by this exact scene needs no second copy.
                    return false;
                }
                if output == previous.output
                    && (status != SubmissionStatus::Skipped || previous.retried)
                {
                    return false;
                }
            }
        }
        match output.kind {
            Exact => latest.is_none_or(|latest| {
                if mode.transform(output.pose, latest.pose).is_some() {
                    return latest.order <= output.order && !latest.native_motion_after(output.snapshot);
                }
                // Shown as completed, a frame must not carry the display away
                // from the requested camera: a late frame of a reversed zoom
                // would pulse it. A request older than the frame no longer
                // stands for the camera (offers are sent only mid-commit).
                if !latest.order.native_tail {
                    return latest.order < output.order
                        || visible.is_none_or(|previous| {
                            output.pose.lies_between(previous.pose, latest.pose)
                        });
                }
                // Only a native position already shown or submitted can be
                // rewound. A later mailbox request did not move those pixels.
                latest.pose == output.pose || !visible.is_some_and(|previous| {
                    matches!(previous.kind, Projection { native_frontier_ms, .. }
                        if output.snapshot.precedes_native_position(previous.pose, native_frontier_ms))
                })
            }),
            // The choice takes the newest camera. Motions of the same gesture that
            // come while the overlay is painted are left to the next picture.
            Projection { revision, .. } => latest.is_some_and(|latest| {
                latest.revision >= revision
                    && latest.order == output.order
                    && (output.order >= output.snapshot.order
                        || latest.native_motion_after(output.snapshot))
                    && mode.transform(output.snapshot.pose, output.pose).is_some()
            }),
        }
    }

    fn projection(
        &self,
        snapshot: SceneSnapshot,
        request: ProjectionRequest,
        mode: ProjectionMode,
    ) -> Option<[f32; 3]> {
        let output = FrameOutput::projection(snapshot, request);
        if !self.permits(output, Some(request), mode) {
            return None;
        }
        let visible = self.visible_or_pending(snapshot.scope);
        if visible.is_some_and(|previous| {
            previous.snapshot.ordinal == snapshot.ordinal && previous.pose == request.pose
        }) {
            return None;
        }
        mode.transform(snapshot.pose, request.pose)
    }

    fn submit(&mut self, output: FrameOutput) -> Submission {
        let retried = self.last_submission.is_some_and(|(previous, status)| {
            previous.output == output && status == SubmissionStatus::Skipped
        });
        self.next_submission += 1;
        let at = Instant::now();
        let submission = Submission {
            output,
            ordinal: self.next_submission,
            retried,
            at,
        };
        if let Some((previous, status)) = self.last_submission {
            if previous.output.snapshot.scope != output.snapshot.scope {
                self.earlier_pending.clear();
            } else if status == SubmissionStatus::Pending {
                self.earlier_pending.push(previous);
            }
        }
        self.last_submission = Some((submission, SubmissionStatus::Pending));
        if output.kind == OutputKind::Exact {
            self.last_exact = Some((output.snapshot, at));
        }
        submission
    }

    fn complete(&mut self, submission: Submission, shown: bool) {
        let Some((latest, status)) = &mut self.last_submission else {
            return;
        };
        if latest.output.snapshot.scope != submission.output.snapshot.scope {
            return;
        }
        self.earlier_pending.retain(|pending| {
            pending.ordinal != submission.ordinal
                && (!shown || pending.ordinal > submission.ordinal)
        });
        if shown
            && self
                .last_shown
                .is_none_or(|last| last.ordinal < submission.ordinal)
        {
            self.last_shown = Some(submission);
        }
        if latest.ordinal == submission.ordinal {
            *status = if shown {
                SubmissionStatus::Shown
            } else {
                SubmissionStatus::Skipped
            };
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct TextureShape {
    width: usize,
    height: usize,
    format: MTLPixelFormat,
}

impl TextureShape {
    fn of(texture: &ProtocolObject<dyn MTLTexture>) -> Self {
        Self {
            width: texture.width(),
            height: texture.height(),
            format: texture.pixelFormat(),
        }
    }

    fn allocate(self, device: &ProtocolObject<dyn MTLDevice>) -> Option<Arc<Texture>> {
        // SAFETY: all dimensions and the pixel format come from a live Metal surface.
        let descriptor = unsafe {
            MTLTextureDescriptor::texture2DDescriptorWithPixelFormat_width_height_mipmapped(
                self.format,
                self.width,
                self.height,
                false,
            )
        };
        descriptor.setStorageMode(MTLStorageMode::Private);
        descriptor.setUsage(MTLTextureUsage::ShaderRead);
        Some(Arc::new(Texture(
            device.newTextureWithDescriptor(&descriptor)?,
        )))
    }
}

#[derive(Default)]
struct SnapshotPool {
    wanted: Option<TextureShape>,
    unavailable: Option<TextureShape>,
    slots: Vec<(TextureShape, Arc<Texture>)>,
}

impl SnapshotPool {
    fn wanted_slot(&mut self) -> Option<TextureShape> {
        let wanted = self.wanted;
        self.slots
            .retain(|(shape, texture)| Some(*shape) == wanted || Arc::strong_count(texture) > 1);
        wanted.filter(|_| wanted != self.unavailable && self.slots.len() < MAX_SNAPSHOT_TEXTURES)
    }
}

#[derive(Default)]
struct Shared {
    camera: Arc<CameraPresentation>,
    stopped: AtomicBool,
    frames: Mutex<PublishedFrames>,
    snapshots: Mutex<SnapshotPool>,
    observer: Mutex<Option<CameraDisplayObserver>>,
    admission: OnceLock<CameraAdmission>,
    pipeline: OnceLock<Option<ProjectionPipeline>>,
    /// Only the presenter paints with it, and only the drop of the canvas's
    /// derived resources reaches in from outside.
    overlay: OnceLock<Mutex<OverlayPainter>>,
    /// What it held after its last use.
    overlay_bytes: AtomicUsize,
    overlay_failed: AtomicBool,
}

impl Shared {
    fn with_painter<T>(&self, work: impl FnOnce(&mut OverlayPainter) -> T) -> Option<T> {
        let mut painter = self
            .overlay
            .get()?
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let done = work(&mut painter);
        self.overlay_bytes.store(painter.bytes(), Ordering::Release);
        Some(done)
    }
}

enum ScenePublication {
    Frame(Arc<ReadyFrame>),
    Idle(SceneSnapshot, IdlePicture),
}

#[derive(Default)]
struct PublishedFrames {
    ready: Option<Arc<ReadyFrame>>,
    // The marker and scene-copy callbacks can arrive in either order. While
    // waiting for the copy, the renderer alone decides whether to keep the image.
    idle_rim: Option<(SceneSnapshot, Weak<ZoomOverview>)>,
    idle_overview: Option<(SceneSnapshot, Weak<ZoomOverview>)>,
    output: OutputHistory,
    pace: OutputPace,
    retired_through: u64,
}

impl PublishedFrames {
    fn publish(&mut self, publication: &ScenePublication) -> Option<Arc<ReadyFrame>> {
        let retired = match publication {
            ScenePublication::Frame(frame) => {
                if self
                    .ready
                    .as_ref()
                    .is_some_and(|ready| ready.snapshot.ordinal >= frame.snapshot.ordinal)
                {
                    return None;
                }
                self.ready.replace(Arc::clone(frame))
            }
            ScenePublication::Idle(snapshot, picture) => {
                let (waiting, picture) = match picture {
                    IdlePicture::Rim(rim) => (&mut self.idle_rim, rim),
                    IdlePicture::Overview(overview) => (&mut self.idle_overview, overview),
                };
                if waiting
                    .as_ref()
                    .is_some_and(|(newer, _)| newer.ordinal > snapshot.ordinal)
                {
                    return None;
                }
                *waiting = Some((*snapshot, Arc::downgrade(picture)));
                None
            }
        };
        self.attach_idle_pictures();
        retired
    }

    fn attach_idle_pictures(&mut self) {
        let Some(frame) = &mut self.ready else {
            return;
        };
        let scene = frame.snapshot;
        let due = |waiting: &mut Option<(SceneSnapshot, Weak<ZoomOverview>)>| {
            let (snapshot, picture) =
                waiting.take_if(|(snapshot, _)| snapshot.ordinal <= scene.ordinal)?;
            picture.upgrade().filter(|_| scene == snapshot)
        };
        // In-flight drawables keep their original texture leases. The
        // scene identity, display observer and output history stay intact.
        if let Some(rim) = due(&mut self.idle_rim) {
            Arc::make_mut(frame).around.rim = Some(rim);
        }
        if let Some(overview) = due(&mut self.idle_overview) {
            Arc::make_mut(frame).around.overview = Some(overview);
        }
    }
}

struct OutputCandidate {
    source: Arc<ReadyFrame>,
    output: FrameOutput,
    projection: Option<[f32; 3]>,
    /// The display has a picture for this camera or a close one: this one can
    /// wait for something newer as long as the refresh allows.
    patient: bool,
    last_exact_at: Option<Instant>,
    drawable_due: Option<Instant>,
    /// When the moved scene was submitted, unless its own pixels are still on their way.
    moved: Option<Instant>,
}

impl Shared {
    fn prepare_snapshots(&self, device: &ProtocolObject<dyn MTLDevice>) {
        loop {
            let Some(shape) = self
                .snapshots
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .wanted_slot()
            else {
                return;
            };
            // The allocator can block. The render thread only shares the ring
            // bookkeeping lock and never waits on the native allocation.
            let texture = shape.allocate(device);
            let mut snapshots = self.snapshots.lock().unwrap_or_else(|e| e.into_inner());
            if snapshots.wanted != Some(shape) {
                continue;
            }
            if let Some(texture) = texture {
                snapshots.slots.push((shape, texture));
            } else {
                snapshots.unavailable = Some(shape);
                return;
            }
        }
    }

    /// Learn the refresh rate of the connected displays.
    fn read_display(&self) {
        let fastest = fastest_display_ms();
        let mut frames = self.frames.lock().unwrap_or_else(|e| e.into_inner());
        frames.pace.set_fastest_display(fastest);
    }

    /// How long the picture `offered` at that moment waits for its refresh, or
    /// `None` when the display's rhythm is unknown.
    fn paced_wait(&self, patient: bool, offered: Instant) -> Option<Duration> {
        let frames = self.frames.lock().unwrap_or_else(|e| e.into_inner());
        let due = frames.pace.due(on_display_clock(offered), patient)?;
        let left = due - display_now_ms();
        Some(Duration::from_secs_f64(left.max(0.) / 1000.))
    }

    /// Whether a scene may leave its overlay to the presenter.
    fn paints_overlay(&self) -> bool {
        !self.overlay_failed.load(Ordering::Acquire)
            && self.overlay.get().is_some()
            && matches!(self.pipeline.get(), Some(Some(_)))
    }

    /// A scene that holds its overlay cannot follow a zoom. One painted while the
    /// presenter was still getting ready is painted again without it: nothing else
    /// would replace it before the next edit.
    fn ask_for_a_movable_scene(&self) {
        let held = self.paints_overlay() && {
            let frames = self.frames.lock().unwrap_or_else(|e| e.into_inner());
            let ready = frames.ready.as_ref();
            ready.is_some_and(|frame| frame.overlay.is_none())
        };
        if held {
            self.camera.request_scene();
        }
    }

    fn paint_overlay(
        &self,
        ordinal: u64,
        paint: impl FnOnce(&mut OverlayPainter) -> Option<()>,
    ) -> Result<(), PresentResult> {
        let painted = self.with_painter(|painter| {
            // Discard retires the picture before taking the painter lock to clear its mask.
            let retired_through = self
                .frames
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .retired_through;
            if ordinal <= retired_through {
                return Err(PresentResult::Superseded);
            }
            let painted = paint(painter);
            if painted.is_none() {
                painter.release_resources();
                // Another drawable cannot fix this picture. Let the renderer paint future
                // overlays. Set under the lock that a discard clears it under.
                self.overlay_failed.store(true, Ordering::Release);
            }
            Ok(painted)
        });
        if painted.transpose()?.flatten().is_some() {
            return Ok(());
        }
        let failed = self
            .frames
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .ready
            .take_if(|frame| frame.snapshot.ordinal == ordinal);
        drop(failed);
        self.camera.request_scene();
        Err(PresentResult::Superseded)
    }

    fn candidate(&self, allow_preview: bool) -> Option<OutputCandidate> {
        let scope = self.camera.ready_output_scope()?;
        let latest = ProjectionRequest::latest(&self.camera).filter(|latest| latest.scope == scope);
        let frames = self.frames.lock().unwrap_or_else(|e| e.into_inner());
        let source = frames
            .ready
            .as_ref()
            .filter(|frame| frame.snapshot.scope == scope)?;
        let exact = FrameOutput::exact(source.snapshot, latest);
        let mode = source.projection_mode(allow_preview);
        if frames.output.permits(exact, latest, mode) {
            return Some(OutputCandidate {
                source: Arc::clone(source),
                output: exact,
                projection: None,
                patient: frames.output.refines(exact),
                last_exact_at: None,
                drawable_due: None,
                moved: None,
            });
        }
        let latest = latest?;
        let transform = frames.output.projection(source.snapshot, latest, mode)?;
        let own_pixels_coming = frames.output.on_the_way().any(|submission| {
            submission.output.kind == OutputKind::Exact
                && submission.output.snapshot == source.snapshot
        });
        Some(OutputCandidate {
            source: Arc::clone(source),
            output: FrameOutput::projection(source.snapshot, latest),
            projection: Some(transform),
            patient: true,
            last_exact_at: frames
                .output
                .last_exact
                .filter(|(exact, _)| exact.scope == scope)
                .map(|(_, at)| at),
            drawable_due: frames.output.drawable_due(frames.pace.depth()),
            moved: source
                .observer
                .as_ref()
                .filter(|_| !own_pixels_coming)
                .map(|observer| observer.submitted),
        })
    }
}

/// Now, on the clock of a drawable's `presentedTime`.
fn display_now_ms() -> f64 {
    objc2_quartz_core::CACurrentMediaTime() * 1000.
}

/// The moment `at`, on the same clock.
fn on_display_clock(at: Instant) -> f64 {
    display_now_ms() - at.elapsed().as_secs_f64() * 1000.
}

struct OutputReceipt {
    shared: Weak<Shared>,
    submission: Submission,
    exact_observer: Option<Arc<SceneObserver>>,
    preview_observer: Option<PresentedFrameCallback>,
    shown_at: Option<f64>,
}

impl Drop for OutputReceipt {
    fn drop(&mut self) {
        let Some(shared) = self.shared.upgrade() else {
            return;
        };
        let current = {
            let mut frames = shared.frames.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(time) = self.shown_at {
                frames.pace.shown(time * 1000.);
                if self.submission.output.kind != OutputKind::Exact {
                    let handed_over = on_display_clock(self.submission.at);
                    frames.pace.answered(handed_over, time * 1000.);
                }
            }
            let current = !shared.stopped.load(Ordering::Acquire)
                && self.submission.output.snapshot.ordinal > frames.retired_through
                && shared.camera.ready_output_scope()
                    == Some(self.submission.output.snapshot.scope);
            frames
                .output
                .complete(self.submission, current && self.shown_at.is_some());
            current
        };
        #[cfg(feature = "input-presentation-probe")]
        if let (Some(probe), Some(shown)) = (super::OUTPUT_PROBE.get(), self.shown_at) {
            let frame = self.submission.output;
            let v = frame.pose.viewport();
            probe(
                shown * 1000.,
                on_display_clock(self.submission.at),
                [v.tx * v.scale, v.ty * v.scale, v.scale],
                frame.kind != OutputKind::Exact,
            );
        }
        // A skipped first attempt still owns this scene's readiness observer.
        // The retry either proves its display or releases it for a redraw.
        let mut observer = self.preview_observer.take();
        if self.shown_at.is_some() || self.submission.retried || !current {
            observer =
                observer.or_else(|| self.exact_observer.as_deref().and_then(SceneObserver::take));
        }
        if current {
            if let (Some(time), Some(observer)) = (self.shown_at, observer) {
                observer(time);
            }
        }
        shared.camera.wake();
    }
}

pub(super) struct PreparedScene {
    command: Retained<ProtocolObject<dyn MTLCommandBuffer>>,
    frame: ReadyFrame,
}

pub(super) struct CameraPresenter {
    shared: Arc<Shared>,
    ordinal: u64,
    active_frame: Option<(OutputScope, u64)>,
}

impl CameraPresenter {
    pub(super) fn spawn(
        layer: SendLayer,
        queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
    ) -> Option<Self> {
        let shared = Arc::new(Shared::default());
        let worker_state = Arc::clone(&shared);
        let device = queue.device();
        let overlay_queue = queue.clone();
        thread::Builder::new()
            .name("crystal-metal-camera".to_owned())
            .spawn(move || {
                super::mark_utility_thread();
                crate::native_api::mark_presentation_thread();
                worker_state.camera.attach_presenter();
                run(worker_state, &Presentation { layer, queue });
            })
            .ok()?;
        let pipeline_owner = Arc::downgrade(&shared);
        let _ = thread::Builder::new()
            .name("crystal-metal-camera-pipeline".to_owned())
            .spawn(move || {
                super::mark_utility_thread();
                let pipeline = autoreleasepool(|_| projection_pipeline(&device));
                if let Some(shared) = pipeline_owner.upgrade() {
                    let _ = shared.pipeline.set(pipeline);
                    shared.camera.wake();
                    // The first call is slow. No gesture should wait for it.
                    shared.read_display();
                    if let Some(painter) = autoreleasepool(|_| OverlayPainter::new(&overlay_queue))
                    {
                        let _ = shared.overlay.set(Mutex::new(painter));
                        shared.ask_for_a_movable_scene();
                    }
                }
            });
        Some(Self {
            shared,
            ordinal: 0,
            active_frame: None,
        })
    }

    pub(super) fn camera(&self) -> Arc<CameraPresentation> {
        Arc::clone(&self.shared.camera)
    }

    pub(super) fn paints_overlay(&self) -> bool {
        self.shared.paints_overlay()
    }

    pub(super) fn overlay_bytes(&self) -> usize {
        self.shared.overlay_bytes.load(Ordering::Acquire)
    }

    pub(super) fn finish_private_raster(&mut self) {
        self.active_frame = None;
    }

    pub(super) fn begin_frame(&mut self) -> bool {
        let Some(scope) = self.shared.camera.ready_output_scope() else {
            self.active_frame = None;
            return false;
        };
        self.ordinal += 1;
        self.active_frame = Some((scope, self.ordinal));
        true
    }

    pub(super) fn set_observer(&self, observer: CameraDisplayObserver) {
        *self
            .shared
            .observer
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = Some(observer);
    }

    pub(super) fn set_admission(&self, admission: CameraAdmission) {
        let _ = self.shared.admission.set(admission);
    }

    pub(super) fn discard_derived_resources(&mut self) {
        self.active_frame = None;
        let retired = {
            let mut frames = self.shared.frames.lock().unwrap_or_else(|e| e.into_inner());
            frames.retired_through = self.ordinal;
            frames.idle_rim = None;
            frames.idle_overview = None;
            frames.ready.take()
        };
        let snapshots = {
            let mut pool = self
                .shared
                .snapshots
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            std::mem::take(&mut *pool)
        };
        // Metal commands keep their own texture references until completion.
        drop(retired);
        drop(snapshots);
        self.shared.with_painter(|painter| {
            painter.release_resources();
            // What it had no room for may fit now.
            self.shared.overlay_failed.store(false, Ordering::Release);
        });
        self.shared.camera.wake();
    }

    fn prepare_snapshot(&self, source: &ProtocolObject<dyn MTLTexture>) -> Option<Arc<Texture>> {
        let shape = TextureShape::of(source);
        // The worker allocates independently. A later render can take the slot.
        let mut pool = self.shared.snapshots.try_lock().ok()?;
        if pool.wanted != Some(shape) {
            pool.wanted = Some(shape);
            pool.unavailable = None;
            self.shared.camera.wake();
        }
        let available = pool
            .slots
            .iter()
            .find(|(size, texture)| *size == shape && Arc::strong_count(texture) == 1)
            .map(|(_, texture)| Arc::clone(texture));
        if available.is_some() || pool.unavailable != Some(shape) {
            return available;
        }

        // This is the only path that needs both locks. Hold the pool first,
        // then try the frame store so the render thread never waits for it.
        // Once the ready frame is removed, only the ring and this copy may
        // own its texture. A candidate or GPU command still sampling it owns
        // a ReadyFrame lease and prevents recycling.
        let retired = self.shared.frames.try_lock().ok().and_then(|mut frames| {
            let ready = frames.ready.as_ref()?;
            let unleased = Arc::strong_count(ready) == 1
                && Arc::strong_count(&ready.texture) == 2
                && pool
                    .slots
                    .iter()
                    .any(|(size, texture)| *size == shape && Arc::ptr_eq(texture, &ready.texture));
            if unleased {
                frames.ready.take()
            } else {
                None
            }
        });
        if let Some(retired) = retired {
            drop(pool);
            return Some(Arc::clone(&retired.texture));
        }

        // If no compatible texture is safe to reuse, the next render demand
        // can still recover from a transient allocation failure.
        pool.unavailable = None;
        drop(pool);
        self.shared.camera.wake();
        None
    }

    /// Put a scene copy after Skia on the scene queue without acquiring a drawable.
    /// A frame becomes eligible for display only after this copy has completed.
    pub(super) fn prepare_scene(
        &mut self,
        queue: &ProtocolObject<dyn MTLCommandQueue>,
        source: &ProtocolObject<dyn MTLTexture>,
        state: &mut RenderState,
    ) -> Option<PreparedScene> {
        let (scope, ordinal) = self.active_frame.take()?;
        if self.shared.camera.ready_output_scope() != Some(scope) {
            return None;
        }
        let texture = self.prepare_snapshot(source)?;
        // Before the copy, whose completion tells that both are painted.
        let rim = self
            .paints_overlay()
            .then(|| state.zoom_rim_of_scene(&queue.device()))
            .flatten();
        let command = queue.commandBuffer()?;
        if !encode_copy(&command, source, &texture.0) {
            return None;
        }
        let (view, background) = state.screen_capture_camera();
        Some(PreparedScene {
            command,
            frame: ReadyFrame {
                texture,
                around: Surroundings {
                    rim,
                    overview: state.zoom_overview(),
                },
                overlay: state.overlay_left_out().cloned(),
                snapshot: SceneSnapshot::capture(
                    scope,
                    ordinal,
                    CameraPose::from_viewport(view),
                    state,
                ),
                background,
                observer: None,
            },
        })
    }

    pub(super) fn submit_scene(
        &self,
        copy: PreparedScene,
        observer: Option<PresentedFrameCallback>,
    ) {
        let PreparedScene { command, mut frame } = copy;
        frame.observer = observer.map(|observer| Arc::new(SceneObserver::new(observer)));
        self.publish_on_completion(&command, ScenePublication::Frame(Arc::new(frame)));
    }

    /// Skia has submitted the idle write on the scene queue. Only a completed
    /// marker on that queue makes the texture safe for the presentation queue.
    pub(super) fn publish_idle_picture(
        &self,
        queue: &ProtocolObject<dyn MTLCommandQueue>,
        state: &RenderState,
        pose: CameraPose,
        picture: IdlePicture,
    ) {
        let Some(scope) = self.shared.camera.ready_output_scope() else {
            return;
        };
        let snapshot = SceneSnapshot::capture(scope, self.ordinal, pose, state);
        let Some(command) = queue.commandBuffer() else {
            return;
        };
        self.publish_on_completion(&command, ScenePublication::Idle(snapshot, picture));
    }

    fn publish_on_completion(
        &self,
        command: &ProtocolObject<dyn MTLCommandBuffer>,
        publication: ScenePublication,
    ) {
        let snapshot = match &publication {
            ScenePublication::Frame(frame) => frame.snapshot,
            ScenePublication::Idle(snapshot, _) => *snapshot,
        };
        let shared = Arc::clone(&self.shared);
        let on_complete = block2::RcBlock::new(
            move |command: NonNull<ProtocolObject<dyn MTLCommandBuffer>>| {
                // SAFETY: the completion block receives Metal's live command buffer.
                if unsafe { command.as_ref() }.status() != MTLCommandBufferStatus::Completed {
                    return;
                }
                let retired = {
                    let mut frames = shared.frames.lock().unwrap_or_else(|e| e.into_inner());
                    if snapshot.ordinal <= frames.retired_through
                        || shared.camera.ready_output_scope() != Some(snapshot.scope)
                    {
                        return;
                    }
                    frames.publish(&publication)
                };
                drop(retired);
                shared.camera.wake();
                shared.ask_for_a_movable_scene();
            },
        );
        // The block owns the target texture until Metal is done writing it.
        unsafe { command.addCompletedHandler(block2::RcBlock::as_ptr(&on_complete)) };
        command.commit();
    }
}

impl Drop for CameraPresenter {
    fn drop(&mut self) {
        self.shared.stopped.store(true, Ordering::Release);
        self.shared.camera.wake();
        // A system drawable wait may outlive canvas teardown. This worker
        // owns its retained layer and will drop it as soon as the wait ends.
    }
}

struct Presentation {
    layer: SendLayer,
    queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
}

type ProjectionPipeline = Retained<ProtocolObject<dyn MTLRenderPipelineState>>;

fn projection_pipeline(device: &ProtocolObject<dyn MTLDevice>) -> Option<ProjectionPipeline> {
    let library = device
        .newLibraryWithSource_options_error(
            &NSString::from_str(include_str!("camera_presentation.metal")),
            None,
        )
        .ok()?;
    let vertex = library.newFunctionWithName(&NSString::from_str("camera_vertex"))?;
    let fragment = library.newFunctionWithName(&NSString::from_str("camera_fragment"))?;
    let descriptor = MTLRenderPipelineDescriptor::new();
    descriptor.setVertexFunction(Some(&vertex));
    descriptor.setFragmentFunction(Some(&fragment));
    // SAFETY: Metal's color-attachment table always has index zero.
    unsafe { descriptor.colorAttachments().objectAtIndexedSubscript(0) }
        .setPixelFormat(MTLPixelFormat::BGRA8Unorm);
    device
        .newRenderPipelineStateWithDescriptor_error(&descriptor)
        .ok()
}

fn encode_projection(
    pipeline: &ProtocolObject<dyn MTLRenderPipelineState>,
    command: &ProtocolObject<dyn MTLCommandBuffer>,
    target: &ProtocolObject<dyn MTLTexture>,
    frame: &ReadyFrame,
    pose: CameraPose,
    transform: [f32; 3],
) -> Option<()> {
    let background = frame.background.as_ref()?;
    let pass = MTLRenderPassDescriptor::renderPassDescriptor();
    // SAFETY: the Metal attachment table always has index zero.
    let attachment = unsafe { pass.colorAttachments().objectAtIndexedSubscript(0) };
    attachment.setTexture(Some(target));
    attachment.setLoadAction(MTLLoadAction::DontCare);
    attachment.setStoreAction(MTLStoreAction::Store);
    let encoder = command.renderCommandEncoderWithDescriptor(&pass)?;
    // The page goes on as the scene has it, or its dots would jump at the edge.
    let grid = camera_grid(background, &frame.snapshot.pose.viewport());
    // What a picture is missing from is told by its last number.
    let around = |picture: &Option<Arc<ZoomOverview>>| {
        let (picture, [s, x, y]) = picture
            .as_ref()
            .and_then(|picture| Some((picture, picture.projection(pose)?)))?;
        Some((picture.texture.clone(), [s, x, y, 1.]))
    };
    let none = || (frame.texture.0.clone(), [0.; 4]);
    let (rim, rim_at) = around(&frame.around.rim).unwrap_or_else(none);
    let (overview, overview_at) = around(&frame.around.overview).unwrap_or_else(none);
    #[cfg(not(feature = "blood"))]
    let uniform = {
        let rgba = |rgb: u32| {
            let channel = |shift: u32| ((rgb >> shift) & 255) as f32 / 255.;
            [channel(16), channel(8), channel(0), 1.]
        };
        let [scale, x, y] = transform;
        let [step, left, top, radius] = grid.dots;
        let dots = [step, left - x, top - y, radius].map(|length| length / scale);
        [
            [scale, x, y, 0.],
            rgba(background.bg_color),
            rgba(background.dot_color),
            dots,
            [grid.opacity, 0., 0., 0.],
            rim_at,
            overview_at,
        ]
    };
    #[cfg(feature = "blood")]
    let uniform =
        blood_output::projection_uniform(transform, background, grid, rim_at, overview_at);
    encoder.setRenderPipelineState(pipeline);
    // SAFETY: the shader reads seven float4s; Metal copies the bytes now.
    unsafe {
        encoder.setFragmentBytes_length_atIndex(
            NonNull::from(&uniform).cast(),
            size_of_val(&uniform),
            0,
        );
        encoder.setFragmentTexture_atIndex(Some(&frame.texture.0), 0);
        encoder.setFragmentTexture_atIndex(Some(&rim), 1);
        encoder.setFragmentTexture_atIndex(Some(&overview), 2);
        encoder.drawPrimitives_vertexStart_vertexCount(MTLPrimitiveType::Triangle, 0, 3);
    }
    encoder.endEncoding();
    Some(())
}

enum PresentResult {
    Submitted,
    Superseded,
    Unavailable,
}

impl Presentation {
    #[cfg(feature = "blood")]
    fn present(
        &self,
        shared: &Arc<Shared>,
        preview_admitted: bool,
        pipeline: Option<&ProtocolObject<dyn MTLRenderPipelineState>>,
        camera_observer: Option<PresentedFrameCallback>,
    ) -> PresentResult {
        blood_presenter::present(self, shared, preview_admitted, pipeline, camera_observer)
    }
}

impl Presentation {
    #[cfg(not(feature = "blood"))]
    fn present(
        &self,
        shared: &Arc<Shared>,
        preview_admitted: bool,
        pipeline: Option<&ProtocolObject<dyn MTLRenderPipelineState>>,
        camera_observer: Option<PresentedFrameCallback>,
    ) -> PresentResult {
        // SAFETY: the presenter is the only macOS drawable owner on this path.
        let layer = unsafe { self.layer.as_raw_unchecked() };
        let Some(drawable) = layer.nextDrawable() else {
            return PresentResult::Unavailable;
        };
        // Core Animation can wait for a drawable. Select again after the wait
        // so continuous input can replace the queued pose without losing a refresh.
        let Some(candidate) = shared.candidate(pipeline.is_some()) else {
            return PresentResult::Superseded;
        };
        if shared.stopped.load(Ordering::Acquire)
            || (candidate.projection.is_some() && !preview_admitted)
        {
            return PresentResult::Superseded;
        }
        let target = drawable.texture();
        let frame = &candidate.source;
        if TextureShape::of(&target) != TextureShape::of(&frame.texture.0) {
            return PresentResult::Unavailable;
        }
        let Some(command) = self.queue.commandBuffer() else {
            return PresentResult::Unavailable;
        };
        let reproject = |transform| {
            pipeline.is_some_and(|pipeline| {
                encode_projection(
                    pipeline,
                    &command,
                    &target,
                    frame,
                    candidate.output.pose,
                    transform,
                )
                .is_some()
            })
        };
        let drew = match candidate.projection {
            Some(transform) if transform != [1., 0., 0.] => reproject(transform),
            _ => encode_copy(&command, &frame.texture.0, &target),
        };
        if !drew {
            return PresentResult::Unavailable;
        }
        let retained_frame = Arc::clone(frame);
        let retain_frame =
            block2::RcBlock::new(move |_: NonNull<ProtocolObject<dyn MTLCommandBuffer>>| {
                // The ring cannot recycle this sampled input before GPU completion.
                let _retained = &retained_frame;
            });
        unsafe { command.addCompletedHandler(block2::RcBlock::as_ptr(&retain_frame)) };
        let command = match &frame.overlay {
            None => command,
            Some(overlay) => {
                // Skia commits its own commands: the picture before, the hand-over after.
                command.commit();
                let projection = candidate.projection.unwrap_or([1., 0., 0.]);
                if let Err(result) = shared.paint_overlay(frame.snapshot.ordinal, |painter| {
                    painter.paint(&target, overlay, projection)
                }) {
                    return result;
                }
                let Some(command) = self.queue.commandBuffer() else {
                    return PresentResult::Unavailable;
                };
                command
            }
        };
        let submission = {
            let mut frames = shared.frames.lock().unwrap_or_else(|e| e.into_inner());
            if shared.stopped.load(Ordering::Acquire)
                || candidate.output.snapshot.ordinal <= frames.retired_through
                || shared.camera.ready_output_scope() != Some(candidate.output.snapshot.scope)
                || !frames.output.permits(
                    candidate.output,
                    ProjectionRequest::latest(&shared.camera),
                    frame.projection_mode(pipeline.is_some()),
                )
            {
                return PresentResult::Superseded;
            }
            frames.pace.handed_over(display_now_ms());
            frames.output.submit(candidate.output)
        };
        let (exact_observer, preview_observer) = match candidate.output.kind {
            OutputKind::Exact => (frame.observer.clone(), None),
            OutputKind::Projection { .. } => (None, camera_observer),
        };
        let mut receipt = OutputReceipt {
            shared: Arc::downgrade(shared),
            submission,
            exact_observer,
            preview_observer,
            shown_at: None,
        };
        present_observed(
            &command,
            drawable,
            Some(Box::new(move |time| {
                receipt.shown_at = Some(time);
                drop(receipt);
            })),
        );
        PresentResult::Submitted
    }
}

/// The wait of the next picture for its refresh. It chooses one when it is ready
/// and the display has a place for it. Woken too late for that one, it goes at
/// once: choosing anew could hold it back for as long as a busy computer wakes the
/// presenter late.
#[derive(Default)]
struct Waiting {
    /// When the first picture since the last hand-over was ready.
    offered: Option<Instant>,
    /// Since when the display has a place.
    placed: Option<Instant>,
}

impl Waiting {
    /// How long `candidate` still waits. `None` once per picture while the rhythm
    /// of the display is unknown: read its rate and ask again.
    fn left(&mut self, shared: &Shared, candidate: &OutputCandidate) -> Option<Duration> {
        let now = Instant::now();
        let first = self.offered.is_none();
        let offered = *self.offered.get_or_insert(now);
        let full = candidate
            .drawable_due
            .map(|due| due.saturating_duration_since(now))
            .filter(|left| !left.is_zero());
        if full.is_some() {
            self.placed = None;
            return full;
        }
        let placed = *self.placed.get_or_insert(now);
        let paced = shared.paced_wait(candidate.patient, offered.max(placed));
        #[cfg(feature = "blood")]
        {
            paced.or_else(|| {
                blood_output::unknown_wait(
                    first,
                    candidate.output.kind == OutputKind::Exact,
                    now.duration_since(offered),
                    candidate.last_exact_at.map(|at| now.duration_since(at)),
                    FRESH_FRAME_HEAD_START,
                )
            })
        }
        #[cfg(not(feature = "blood"))]
        {
            if candidate.output.kind == OutputKind::Exact {
                return Some(paced.unwrap_or_default());
            }
            if paced.is_none() && first {
                return None;
            }
            Some(paced.unwrap_or_else(|| {
                let mut deadline = offered + CAMERA_COMMIT_HEAD_START;
                if let Some(last_exact_at) = candidate.last_exact_at {
                    deadline = deadline.max(last_exact_at + FRESH_FRAME_HEAD_START);
                }
                deadline.saturating_duration_since(now)
            }))
        }
    }

    fn restart(&mut self) {
        self.offered = None;
    }
}

#[cfg(feature = "blood")]
#[path = "camera_presenter_blood.rs"]
mod blood_presenter;
#[cfg(feature = "blood")]
use blood_presenter::run;

#[cfg(not(feature = "blood"))]
fn run(shared: Arc<Shared>, presentation: &Presentation) {
    let mut waiting = Waiting::default();
    // How long nothing may be shown until the painter puts away more of its masks.
    let mut put_away = None;
    let device = presentation.queue.device();
    while !shared.stopped.load(Ordering::Acquire) {
        let retired = {
            let mut frames = shared.frames.lock().unwrap_or_else(|e| e.into_inner());
            frames
                .ready
                .take_if(|frame| shared.camera.ready_output_scope() != Some(frame.snapshot.scope))
        };
        drop(retired);
        autoreleasepool(|_| shared.prepare_snapshots(&device));
        let pipeline = shared.pipeline.get().and_then(Option::as_deref);
        let Some(candidate) = shared.candidate(pipeline.is_some()) else {
            waiting.restart();
            let Some(after) = put_away else {
                thread::park();
                continue;
            };
            let idle = Instant::now();
            thread::park_timeout(after);
            if idle.elapsed() >= after {
                let (put, next) = if after == MASK_KEPT {
                    (OverlayPainter::tidy as fn(&mut _), Some(MASK_AT_REST))
                } else {
                    (OverlayPainter::release_mask as fn(&mut _), None)
                };
                autoreleasepool(|_| shared.with_painter(put));
                put_away = next;
            }
            continue;
        };
        let Some(wait) = waiting.left(&shared, &candidate) else {
            shared.read_display();
            continue;
        };
        if !wait.is_zero() {
            drop(candidate);
            thread::park_timeout(wait);
            continue;
        }
        let camera_observer = match candidate.output.kind {
            OutputKind::Exact => None,
            OutputKind::Projection { .. } => {
                let observer: Option<PresentedFrameCallback> = shared
                    .observer
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .clone()
                    .map(|observe| Box::new(move |time| observe(time)) as PresentedFrameCallback);
                match shared.admission.get() {
                    Some(admit) => Some(admit(candidate.moved, observer)),
                    None => observer,
                }
            }
        };
        let preview_admitted = candidate.projection.is_some();
        drop(candidate);
        match autoreleasepool(|_| {
            presentation.present(&shared, preview_admitted, pipeline, camera_observer)
        }) {
            PresentResult::Submitted => {
                waiting.restart();
                put_away = Some(MASK_KEPT);
            }
            PresentResult::Superseded => continue,
            PresentResult::Unavailable => thread::park_timeout(FRESH_FRAME_HEAD_START),
        }
    }
}

#[cfg(test)]
mod tests {

    use super::*;
    use crate::render::test_fixtures::FakeClock;
    use ProjectionMode::{PanAndZoom, PanOnly, Unavailable};

    const SCOPE: OutputScope = (Some((1, 21)), 0);

    #[test]
    fn idle_overview_joins_only_its_completed_scene_without_resubmitting_it() {
        use crate::platform::metal::{make_context, zoom_overview::make_overview};
        let Some(mut metal) = make_context() else {
            return;
        };
        let shared = Arc::new(Shared::default());
        shared.camera.activate(SCOPE.0);
        let presenter = CameraPresenter {
            shared: Arc::clone(&shared),
            ordinal: 1,
            active_frame: None,
        };
        let scene = snapshot(1, 1, 0.);
        let wide = [0., 0., 0.25, 16., 16., 1.];
        let (mut surface, _, overview) = make_overview(
            &metal.device,
            &mut metal.skia,
            CameraPose::new(wide).unwrap(),
            (16, 16),
        )
        .unwrap();
        let frame = Arc::new(ReadyFrame {
            texture: TextureShape::of(&overview.texture)
                .allocate(&metal.device)
                .unwrap(),
            around: Default::default(),
            overlay: Some(super::super::overlay_painter::sample()),
            snapshot: scene,
            background: Some(BackgroundState {
                bg_color: 0xffffff,
                dot_color: 0,
                pattern: crate::render::background::BackgroundPattern::Plain,
            }),
            observer: None,
        });
        let copy = ScenePublication::Frame(Arc::clone(&frame));
        let idle =
            |stamp| ScenePublication::Idle(stamp, IdlePicture::Overview(Arc::clone(&overview)));
        {
            let mut frames = shared.frames.lock().unwrap();
            frames.publish(&copy);
            let exact = frames.output.submit(FrameOutput::exact(scene, None));
            frames.output.complete(exact, true);
        }
        surface.canvas().clear(skia_safe::Color::GREEN);
        metal
            .skia
            .flush_and_submit_surface(&mut surface, None)
            .unwrap();
        let marker = metal.queue.commandBuffer().unwrap();
        presenter.publish_on_completion(&marker, idle(scene));
        marker.waitUntilCompleted();
        assert_eq!(marker.status(), MTLCommandBufferStatus::Completed);
        assert!(shared.candidate(true).is_none());
        shared.camera.offer(SCOPE.0.unwrap(), 2, 0, wide);
        let projected = shared
            .candidate(true)
            .expect("projection without a new scene");
        assert!(projected.projection.is_some());
        assert_eq!(projected.source.snapshot, scene);
        assert!(Arc::ptr_eq(
            projected.source.around.overview.as_ref().unwrap(),
            &overview
        ));
        assert!(
            frame.around.overview.is_none(),
            "an existing GPU lease is unchanged"
        );

        // A callback that wins the race must wait for its own scene copy.
        let mut frames = PublishedFrames::default();
        frames.publish(&idle(scene));
        assert!(frames.ready.is_none());
        frames.publish(&copy);
        assert!(frames.ready.unwrap().around.overview.is_some());
        for stale in [
            snapshot(0, 1, 0.),
            snapshot(1, 2, 0.),
            snapshot(1, 1, 10.),
            SceneSnapshot {
                scope: (SCOPE.0, 1),
                ..scene
            },
        ] {
            let mut frames = PublishedFrames::default();
            frames.publish(&copy);
            frames.publish(&idle(stale));
            assert!(frames.ready.unwrap().around.overview.is_none());
        }
    }

    #[test]
    fn zoom_projection_composites_only_uncovered_scene_pixels_over_the_current_background() {
        use crate::platform::metal::{make_context, zoom_overview::make_overview};
        use crate::render::background::BackgroundPattern;
        use skia_safe::{Color, ImageInfo, Paint, Rect};
        let mut metal = make_context().expect("Metal device");
        let pose = |scale| CameraPose::new([0., 0., scale, 64., 32., 1.]).unwrap();
        let wide = pose(0.05);
        let close = pose(0.33);
        let (mut original, _, overview) =
            make_overview(&metal.device, &mut metal.skia, wide, (32, 16)).unwrap();
        original.canvas().clear(Color::TRANSPARENT);
        original.canvas().draw_rect(
            Rect::from_xywh(0., 0., 24., 16.),
            Paint::default().set_color(Color::GREEN),
        );
        metal
            .skia
            .flush_and_submit_surface(&mut original, None)
            .expect("Skia flush");
        let (mut current, _, narrow) =
            make_overview(&metal.device, &mut metal.skia, close, (64, 32)).unwrap();
        current.canvas().clear(Color::BLUE);
        metal
            .skia
            .flush_and_submit_surface(&mut current, None)
            .expect("Skia flush");
        let (mut output, _, destination) =
            make_overview(&metal.device, &mut metal.skia, wide, (64, 32)).unwrap();
        let pipeline = projection_pipeline(&metal.device).unwrap();
        let mut frame = ReadyFrame {
            snapshot: SceneSnapshot {
                pose: close,
                ..snapshot(1, 1, 0.)
            },
            texture: Arc::new(Texture(narrow.texture.clone())),
            around: Surroundings {
                overview: Some(overview),
                rim: None,
            },
            overlay: None,
            background: Some(BackgroundState {
                bg_color: 0xff0000,
                dot_color: 0,
                pattern: BackgroundPattern::Plain,
            }),
            observer: None,
        };
        let mut sample = |frame: &ReadyFrame| {
            let cmd = metal.queue.commandBuffer().unwrap();
            encode_projection(
                &pipeline,
                &cmd,
                &destination.texture,
                frame,
                wide,
                wide.projection_from(close).unwrap(),
            )
            .unwrap();
            cmd.commit();
            cmd.waitUntilCompleted();
            assert_eq!(cmd.status(), MTLCommandBufferStatus::Completed);
            let mut bytes = vec![0u8; 64 * 32 * 4];
            assert!(output.read_pixels(
                &ImageInfo::new(
                    (64, 32),
                    skia_safe::ColorType::RGBA8888,
                    skia_safe::AlphaType::Premul,
                    None
                ),
                &mut bytes,
                64 * 4,
                (0, 0)
            ));
            [3, 32, 60]
                .map(|x| <[u8; 4]>::try_from(&bytes[(64 + x) * 4..(64 + x) * 4 + 4]).unwrap())
        };
        assert_eq!(
            sample(&frame),
            [[0, 0, 255, 255], [0, 255, 0, 255], [255, 0, 0, 255]]
        );
        frame.around.overview = None;
        assert_eq!(
            sample(&frame),
            [[0, 0, 255, 255], [255, 0, 0, 255], [255, 0, 0, 255]]
        );
    }

    /// The real renderer painting into a texture the presenter can move.
    struct Stage {
        state: RenderState,
        shown: Arc<ZoomOverview>,
        output: skia_safe::Surface,
        target: Arc<ZoomOverview>,
        device: Retained<ProtocolObject<dyn MTLDevice>>,
        queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
        pipeline: ProjectionPipeline,
        painter: OverlayPainter,
    }

    impl Stage {
        const W: usize = 1600;
        const H: usize = 800;

        fn view(tx: f32, scale: f32) -> crate::render::Viewport {
            crate::render::Viewport {
                tx,
                ty: 0.,
                scale,
                dpr: 1.,
                surface_w: Self::W as f32,
                surface_h: Self::H as f32,
            }
        }

        fn pose(tx: f32, scale: f32) -> CameraPose {
            CameraPose::from_viewport(Self::view(tx, scale))
        }

        /// A dark page with rows of squares, each in its own colour.
        fn new(pattern: u8, cols: u32, rows: u32) -> Option<Self> {
            use crate::delta::generated_layout_v2::{KIND_RECT, SECTION_BIT_FILLS};
            use crate::platform::metal::{make_context, zoom_overview::make_overview};
            use crate::testing::delta::{bulk_header, core_bytes, solid_fills, write_upsert};
            let mut metal = make_context()?;
            let size = (Self::W as i32, Self::H as i32);
            let mut picture =
                || make_overview(&metal.device, &mut metal.skia, Self::pose(0., 1.), size).unwrap();
            let (screen, _, shown) = picture();
            let (output, _, target) = picture();
            let pipeline = projection_pipeline(&metal.device).unwrap();
            let mut state = RenderState::new(metal.skia, screen, Self::view(0., 1.));
            state.set_background(0x1E1E1E, 0x808080, pattern);
            let mut scene = bulk_header(cols * rows);
            for cell in 0..cols * rows {
                let (col, row) = (cell % cols, cell / cols);
                let rgba = ((40 + col * 37 % 200) << 24)
                    | ((60 + row * 53 % 190) << 16)
                    | ((30 + (col * 71 + row * 29) % 220) << 8)
                    | 255;
                let (x, y) = (col as f32 * 290., row as f32 * 290.);
                let core = core_bytes(cell + 1, 0, KIND_RECT, x, y, 250., 250., SECTION_BIT_FILLS);
                write_upsert(&mut scene, &core, &solid_fills(rgba));
            }
            assert_eq!(state.apply_deltas(&scene), 0);
            Some(Self {
                state,
                shown,
                output,
                target,
                device: metal.device,
                painter: OverlayPainter::new(&metal.queue).unwrap(),
                queue: metal.queue,
                pipeline,
            })
        }

        /// What the display shows at rest.
        fn paint(&mut self, tx: f32, scale: f32) -> Vec<u8> {
            self.render(tx, scale, 50)
        }

        fn render(&mut self, tx: f32, scale: f32, frames: usize) -> Vec<u8> {
            let clock = FakeClock::new(40.);
            let (w, h) = (Self::W as f32, Self::H as f32);
            self.state.set_viewport(tx, 0., scale, w, h, 1.);
            for _ in 0..frames {
                self.state.render(16., &clock);
            }
            self.state.read_screen_rgba_for_test()
        }

        fn frame(&self, tx: f32, scale: f32) -> ReadyFrame {
            let (_, background) = self.state.screen_capture_camera();
            ReadyFrame {
                snapshot: SceneSnapshot {
                    pose: Self::pose(tx, scale),
                    ..snapshot(1, 1, 0.)
                },
                texture: Arc::new(Texture(self.shown.texture.clone())),
                around: Surroundings {
                    rim: self.state.zoom_rim(),
                    overview: self.state.zoom_overview(),
                },
                overlay: self.state.overlay_left_out().cloned(),
                background,
                observer: None,
            }
        }

        /// The last painted picture as the presenter moves it.
        fn moved(&mut self, frame: &ReadyFrame, tx: f32, scale: f32) -> Vec<u8> {
            let pose = Self::pose(tx, scale);
            let transform = frame
                .projection_mode(true)
                .transform(frame.snapshot.pose, pose)
                .expect("the picture may be moved");
            let command = self.queue.commandBuffer().unwrap();
            encode_projection(
                &self.pipeline,
                &command,
                &self.target.texture,
                frame,
                pose,
                transform,
            )
            .unwrap();
            command.commit();
            if let Some(overlay) = &frame.overlay {
                let target = &self.target.texture;
                self.painter.paint(target, overlay, transform).unwrap();
            }
            let mut bytes = vec![0u8; Self::W * Self::H * 4];
            let info = skia_safe::ImageInfo::new(
                (Self::W as i32, Self::H as i32),
                skia_safe::ColorType::RGBA8888,
                skia_safe::AlphaType::Premul,
                None,
            );
            assert!(self
                .output
                .read_pixels(&info, &mut bytes, Self::W * 4, (0, 0)));
            bytes
        }
    }

    /// The strip a pan uncovers shows the right part of the design in its own
    /// colours, on a dark page too, until the next painted picture follows.
    #[test]
    fn a_pan_fills_the_uncovered_strip_with_the_design() {
        const STRIP: usize = 48;
        const SCALE: f32 = 0.5;
        let (w, h) = (Stage::W, Stage::H);
        let Some(mut stage) = Stage::new(1, 24, 6) else {
            return;
        };
        stage.paint(0., SCALE);
        let device = stage.device.clone();
        while stage.state.prepare_idle_zoom_overview(&device) {}
        let tx = -(STRIP as f32) / SCALE;
        let mut frame = stage.frame(0., SCALE);
        assert!(frame.around.overview.is_some());
        let filled = stage.moved(&frame, tx, SCALE);
        frame.around.overview = None;
        let empty = stage.moved(&frame, tx, SCALE);
        let painted = stage.paint(tx, SCALE);

        for y in 0..h {
            let row = y * w * 4..(y * w + w - STRIP) * 4;
            assert!(filled[row.clone()] == painted[row], "line {y}");
        }
        // The overview is coarse, so compare what the eye takes in at a glance.
        let block = |pixels: &[u8], top: usize| {
            [0, 1, 2].map(|channel| {
                let sum: u32 = (top..top + 40)
                    .flat_map(|y| (w - STRIP..w).map(move |x| (y * w + x) * 4 + channel))
                    .map(|index| u32::from(pixels[index]))
                    .sum();
                sum as f32 / (40 * STRIP) as f32
            })
        };
        let distance = |pixels: &[u8]| {
            let blocks = (0..h).step_by(40).map(|top| {
                let (a, b) = (block(pixels, top), block(&painted, top));
                (0..3).map(|c| (a[c] - b[c]).abs()).fold(0., f32::max)
            });
            blocks.fold(0., f32::max)
        };
        let (filled, empty) = (distance(&filled), distance(&empty));
        // Its blurred edges weigh in where one crosses a block.
        assert!(filled < 24. && empty > 200., "{filled} against {empty}");
    }

    /// What a moved picture uncovers is as sharp as the rest to the eye, and in
    /// the same place, in a pan and in a zoom-out.
    #[test]
    fn a_moved_picture_is_sharp_beyond_its_edges() {
        const SCALE: f32 = 0.5;
        let (w, h) = (Stage::W, Stage::H);
        let Some(mut stage) = Stage::new(1, 24, 6) else {
            return;
        };
        stage.state.leave_overlay_out(true, 0);
        stage.paint(0., SCALE);
        let device = stage.device.clone();
        while stage.state.prepare_idle_zoom_overview(&device) {}
        stage.state.idle_zoom_rim(&device).expect("a rim at rest");
        let mut frame = stage.frame(0., SCALE);
        let views = [(-150., SCALE), (0., SCALE * 0.85)];
        let sharp = views.map(|(tx, scale)| stage.moved(&frame, tx, scale));
        frame.around.rim = None;
        let coarse = views.map(|(tx, scale)| stage.moved(&frame, tx, scale));
        for (i, (tx, scale)) in views.into_iter().enumerate() {
            let painted = stage.paint(tx, scale);
            // The last 70 columns are uncovered both times.
            let error = |pixels: &[u8]| {
                let sum: u64 = (0..h)
                    .flat_map(|y| (y * w + w - 70) * 4..(y * w + w) * 4)
                    .map(|i| u64::from(pixels[i].abs_diff(painted[i])))
                    .sum();
                sum as f64 / (h * 70 * 4) as f64
            };
            let (sharp, coarse) = (error(&sharp[i]), error(&coarse[i]));
            assert!(sharp * 3. < coarse, "view {i}: {sharp} against {coarse}");
        }
    }

    /// The dots of the page go on over the edge of a moved picture, also where
    /// a painted picture of the newer camera would have half as many of them.
    #[test]
    fn the_dots_of_the_page_go_on_beyond_a_moved_picture() {
        const EDGE: f32 = 0.8;
        let Some(mut stage) = Stage::new(0, 1, 1) else {
            return;
        };
        stage.state.leave_overlay_out(true, 0);
        stage.paint(0., 1.51);
        let frame = stage.frame(0., 1.51);
        let moved = stage.moved(&frame, 0., 1.51 * EDGE);
        let ink = |from: usize, to: usize| {
            let rows = 200..(Stage::H as f32 * EDGE) as usize;
            let pixels = rows.flat_map(|y| (from..to).map(move |x| (y * Stage::W + x) * 4));
            let light = |at: usize| u64::from(moved[at]).saturating_sub(0x1E);
            pixels.map(light).sum::<u64>() as f64
        };
        let edge = (Stage::W as f32 * EDGE) as usize;
        let (inside, outside) = (ink(edge - 290, edge), ink(edge, edge + 290));
        assert!(
            inside > 0. && (outside / inside - 1.).abs() < 0.2,
            "{outside} against {inside}"
        );
    }

    /// One step of a zoom scales the dots of the page with the picture. They
    /// must sit where the next painted picture has them, and hardly grow.
    #[test]
    fn a_zoomed_picture_keeps_the_dots_of_the_page_in_place() {
        const SCALE: f32 = 0.8;
        const STEP: f32 = 1.05;
        let Some(mut stage) = Stage::new(0, 1, 1) else {
            return;
        };
        stage.state.leave_overlay_out(true, 0);
        stage.paint(0., SCALE);
        let frame = stage.frame(0., SCALE);
        let moved = stage.moved(&frame, 0., SCALE * STEP);
        let painted = stage.paint(0., SCALE * STEP);

        // How much of a dot each picture has around the dots of the painted one.
        let light = |pixels: &[u8], x: usize, y: usize| {
            u32::from(pixels[(y * Stage::W + x) * 4]).saturating_sub(0x1E)
        };
        let mut dots = 0;
        for y in (300..Stage::H - 4).step_by(1) {
            for x in 300..Stage::W - 4 {
                let here = light(&painted, x, y);
                let brightest = (0..9)
                    .filter(|&i| i != 4)
                    .all(|i| light(&painted, x + i % 3 - 1, y + i / 3 - 1) <= here);
                if here < 0x30 || !brightest {
                    continue;
                }
                dots += 1;
                let sum = |pixels: &[u8]| -> (f32, f32, f32) {
                    let mut total = (0., 0., 0.);
                    for (dx, dy) in (0..49).map(|i| (i % 7, i / 7)) {
                        let l = light(pixels, x + dx - 3, y + dy - 3) as f32;
                        total.0 += l;
                        total.1 += l * dx as f32;
                        total.2 += l * dy as f32;
                    }
                    (total.0, total.1 / total.0, total.2 / total.0)
                };
                let (a, b) = (sum(&painted), sum(&moved));
                assert!(
                    (a.1 - b.1).abs() < 0.35 && (a.2 - b.2).abs() < 0.35,
                    "dot at {x},{y}: {a:?} against {b:?}"
                );
                assert!((0.8..1.35).contains(&(b.0 / a.0)), "{a:?} against {b:?}");
            }
        }
        assert!(dots > 400, "{dots}");
    }

    /// Names over a grid of squares, one of them selected and one hovered.
    fn chrome() -> crate::scene::chrome_state::ChromeState {
        use crate::scene::chrome_state::*;
        let at = |cell: usize| ((cell % 6) as f32 * 290., (cell / 6) as f32 * 290.);
        let name = |cell: usize| ChromeLabel {
            anchor_x: at(cell).0,
            anchor_y: at(cell).1,
            tangent_x: 1.,
            tangent_y: 0.,
            normal_x: 0.,
            normal_y: -1.,
            gap_px: 6.,
            font_size: 13.,
            color: 0xFFFFFFFF,
            align: ChromeLabelAlign::Start,
            text: format!("Pricing page {cell}"),
            fit_based_visibility: true,
            pill: None,
        };
        let bbox = ChromeBox {
            x: at(8).0,
            y: at(8).1,
            w: 250.,
            h: 250.,
            ..ChromeBox::default()
        };
        let corner = |(x, y): (f32, f32), first| ChromeContourVertex {
            ax: at(10).0 + x * 250.,
            ay: at(10).1 + y * 250.,
            starts_sub_path: first,
            ..ChromeContourVertex::default()
        };
        ChromeState {
            labels: (0..18).map(name).collect(),
            selection: vec![ChromeSelection {
                contour: Vec::new(),
                bbox: bbox.clone(),
                uses_component_accent: false,
                is_primary: true,
                show_handles: true,
                is_drop_target: false,
                handle_mask: 0xFF,
            }],
            corner_handles: vec![ChromeCornerHandles {
                bbox,
                radii: [0.; 4],
            }],
            hover: vec![
                corner((0., 0.), true),
                corner((1., 0.), false),
                corner((1., 1.), false),
                corner((0., 1.), false),
            ],
            selection_color: 0x0D99FFFF,
            component_selection_color: 0x9747FFFF,
            ..ChromeState::default()
        }
    }

    /// The same with three more layers selected, each by its own outline.
    fn several_selected() -> crate::scene::chrome_state::ChromeState {
        use crate::scene::chrome_state::*;
        let mut chrome = chrome();
        for cell in [1, 9, 14] {
            let (x, y) = ((cell % 6) as f32 * 290., (cell / 6) as f32 * 290.);
            let corner = |dx, dy, first| ChromeContourVertex {
                ax: x + dx,
                ay: y + dy,
                starts_sub_path: first,
                ..ChromeContourVertex::default()
            };
            chrome.selection.push(ChromeSelection {
                contour: vec![
                    corner(0., 0., true),
                    corner(250., 20., false),
                    corner(230., 250., false),
                    corner(0., 250., false),
                ],
                bbox: ChromeBox {
                    x,
                    y,
                    w: 250.,
                    h: 250.,
                    ..ChromeBox::default()
                },
                uses_component_accent: cell == 9,
                is_primary: false,
                show_handles: false,
                is_drop_target: false,
                handle_mask: 0,
            });
        }
        chrome
    }

    /// An agent at work: an outline and a tinted picture that follow the design,
    /// and a dot of a fixed size beside it.
    fn agent_at_work(
        state: &mut RenderState,
        looping: bool,
    ) -> crate::scene::chrome_state::ChromeState {
        use crate::render::animations::{
            player::{AnimationInstance, Placement},
            AnimationClip, ImageFrame, ImageVariant, Primitive, Sample,
        };
        const MASK: u32 = 77;
        let mut mask = skia_safe::surfaces::raster_n32_premul((16, 16)).unwrap();
        let mut white = skia_safe::Paint::default();
        white
            .set_color(skia_safe::Color::WHITE)
            .set_anti_alias(true);
        mask.canvas().draw_circle((8., 8.), 5.3, &white);
        let png = mask
            .image_snapshot()
            .encode(None, skia_safe::EncodedImageFormat::PNG, None)
            .unwrap();
        state.register_asset(MASK, png.as_bytes().to_vec());

        let pose = |time_ms, opacity| Sample {
            time_ms,
            transform: [1., 0., 0., 1., 0., 0.],
            opacity,
        };
        let primitive = |kind| Primitive {
            kind,
            tint_slot: 0,
            bounds: [0., 0., 100., 100.],
            samples: if looping {
                vec![pose(0., 1.), pose(500., 0.4)].into()
            } else {
                vec![pose(0., 0.8)].into()
            },
            variants: Vec::new(),
            points: Vec::new(),
            closed: true,
            width_css_px: 1.5,
            radius: 12.,
        };
        let outline = Primitive {
            points: vec![[0., 0.], [100., 0.], [100., 100.], [0., 100.]],
            ..primitive(2)
        };
        let picture = Primitive {
            variants: vec![ImageVariant {
                density: 1.,
                asset_id: MASK,
                width: 16,
                height: 16,
                padding: 0,
                frames: vec![ImageFrame {
                    time_ms: 0.,
                    rect: [0., 0., 16., 16.],
                }],
            }],
            ..primitive(1)
        };
        let clip = |primitives| AnimationClip {
            duration_ms: 500.,
            intro_duration_ms: 0.,
            looping,
            screen_space: false,
            bounds: [0., 0., 100., 100.],
            clip: None,
            primitives,
            reduced_primitives: Vec::new(),
        };
        let clips = Arc::make_mut(&mut state.animation_clips);
        clips.insert(1, clip(vec![outline, picture]));
        clips.insert(2, clip(vec![primitive(3)]));
        let instance = |id, placement| AnimationInstance {
            id,
            generation: 1,
            clip_id: id,
            elapsed_ms: 0.,
            placement,
            placement_transition: None,
            tints: vec![0xFF6A00CC],
            tint_fade: None,
            reduced_motion: false,
            labels: false,
            follow_node: None,
        };
        crate::scene::chrome_state::ChromeState {
            animations: vec![
                instance(
                    1,
                    Placement::World([330., 40., 480., 40., 480., 160., 330., 160.]),
                ),
                instance(
                    2,
                    Placement::Screen {
                        anchor: [300., 60.],
                        offset: [4., 7.],
                        size: [22., 22.],
                        rotation: 0.3,
                    },
                ),
            ],
            ..chrome()
        }
    }

    /// The presenter owns names, outlines, handles, the pixel grid and an
    /// agent's animations on every picture. They must be those of a frame that
    /// holds them, to the last pixel.
    #[test]
    fn the_presenter_paints_the_overlay_like_a_frame_that_holds_it() {
        let Some(mut stage) = Stage::new(0, 6, 3) else {
            return;
        };
        let agent = agent_at_work(&mut stage.state, false);
        // Its picture is decoded on another thread.
        let middle = (100 * Stage::W + 405) * 4;
        let bare = stage.paint(0., 1.)[middle..][..3].to_vec();
        stage.state.set_chrome_for_test(agent.clone());
        let decoded = (0..500).any(|_| {
            std::thread::sleep(Duration::from_millis(10));
            // On a clock that stands still, so that there is time to take it.
            stage.state.render(16., &FakeClock::new(0.));
            stage.state.read_screen_rgba_for_test()[middle..][..3] != bare
        });
        assert!(decoded, "the agent's picture shows");
        let overlays = [
            ("one", chrome()),
            ("several", several_selected()),
            ("agent", agent),
        ];
        for (name, chrome) in overlays {
            for (tx, scale) in [
                (0., 0.8),
                (-137.3, 0.6137),
                (-61.7, 1.37),
                (-285., 4.4),
                (-285., 7.3),
            ] {
                stage.state.leave_overlay_out(false, 0);
                stage.state.set_chrome_for_test(Default::default());
                let bare = stage.paint(tx, scale);
                stage.state.set_chrome_for_test(chrome.clone());
                let full = stage.paint(tx, scale);
                assert!(
                    name == "one" && scale > 4. || bare != full,
                    "{name} at {scale}"
                );

                stage.state.leave_overlay_out(true, 0);
                stage.paint(tx, scale);
                let frame = stage.frame(tx, scale);
                let added = stage.moved(&frame, tx, scale);
                let off = added.iter().zip(&full).filter(|(a, b)| a != b).count();
                assert_eq!(off, 0, "{name} at {tx}, {scale}");

                let (w, h) = (Stage::W as i32, Stage::H as i32);
                let read = stage.state.sample_pixels(0, 0, w, h);
                assert!(
                    read == full,
                    "a reader of the screen sees {name} at {scale}"
                );
            }
        }
    }

    /// The first picture of a zoom is moved from one at rest. Names, outlines,
    /// handles and the pixel grid have the size and the place of the next painted
    /// picture there too, however close the view is.
    #[test]
    fn a_zoomed_picture_has_its_overlay_painted_for_the_new_camera() {
        for (from, to, least) in [(0.8, 0.88, 6000), (3.9, 4.3, 9000), (5., 5.5, 9000)] {
            let Some(mut stage) = Stage::new(1, 6, 3) else {
                return;
            };
            stage.state.set_chrome_for_test(several_selected());
            stage.state.leave_overlay_out(true, 0);
            stage.paint(0., from);
            let resting = stage.frame(0., from);
            let moved = stage.moved(&resting, 0., to);
            stage.state.leave_overlay_out(false, 0);
            let painted = stage.paint(0., to);

            // Off the squares and their soft edges, all that is on the plain page is overlay.
            let page = |x: usize, y: usize| {
                let on = |v: usize| ((v as f32 / to + 4.) % 290.) < 258.;
                y > 20 && !(on(x) && on(y))
            };
            let (mut ink, mut off) = (0, 0);
            for y in 0..Stage::H {
                for x in (0..Stage::W).filter(|&x| page(x, y)) {
                    let at = (y * Stage::W + x) * 4;
                    let (a, b) = (&painted[at..at + 3], &moved[at..at + 3]);
                    ink += usize::from(a.iter().any(|&c| c.abs_diff(0x1E) > 3));
                    off += usize::from(a != b);
                }
            }
            assert!(
                ink > least && off == 0,
                "{from} to {to}: {off} of {ink} differ"
            );
        }
    }

    /// The frames of an animation are asked for by the renderer, also when
    /// another thread paints them, and only while one is in view.
    #[test]
    fn a_handed_out_animation_keeps_asking_for_frames_while_it_is_in_view() {
        let Some(mut stage) = Stage::new(1, 6, 3) else {
            return;
        };
        let playing = agent_at_work(&mut stage.state, true);
        for handed_out in [false, true] {
            stage.state.leave_overlay_out(handed_out, 0);
            stage.state.set_chrome_for_test(playing.clone());
            stage.paint(0., 0.8);
            assert!(stage.state.has_time_driven_pixels(0.), "{handed_out}");
            stage.paint(-1500., 0.8);
            assert!(!stage.state.has_time_driven_pixels(0.), "{handed_out}");
        }
    }

    /// The mask of several outlines is as large as they are. It goes with them.
    #[test]
    fn the_presenter_keeps_a_mask_only_while_several_layers_are_outlined() {
        let Some(mut stage) = Stage::new(1, 6, 3) else {
            return;
        };
        stage.state.leave_overlay_out(true, 0);
        // Also after a view that showed none of the outlined layers.
        for (chrome, x, kept) in [
            (several_selected(), 0., true),
            (several_selected(), -9000., true),
            (chrome(), 0., false),
        ] {
            stage.state.set_chrome_for_test(chrome);
            stage.paint(x, 0.8);
            let frame = stage.frame(x, 0.8);
            stage.moved(&frame, x, 0.8);
            assert_eq!(stage.painter.keeps_masks(), kept);
        }

        // One given back at rest is painted again for the next picture.
        stage.state.set_chrome_for_test(several_selected());
        stage.paint(0., 0.8);
        let frame = stage.frame(0., 0.8);
        let before = stage.moved(&frame, 0., 0.8);
        stage.painter.release_mask();
        assert!(!stage.painter.keeps_masks());
        assert!(before == stage.moved(&frame, 0., 0.8));
        assert!(stage.painter.keeps_masks());
    }

    /// Scene and overlay belong to two contexts, but to one budget.
    #[test]
    fn the_scene_and_the_outlines_share_the_budget() {
        let Some(mut stage) = Stage::new(1, 24, 6) else {
            return;
        };
        stage.state.leave_overlay_out(true, 0);
        stage.paint(0., 0.8);
        stage.state.idle_zoom_rim(&stage.device).unwrap();
        let whole = crate::budget::VramBudget::desktop().cap_bytes();
        let left = stage.state.overlay_left_out().unwrap().budget.cap_bytes();
        assert!(left < whole - (8 << 20), "{left} of {whole}");

        // Outlines that take nearly all of it cost the scene its spare pictures.
        stage.state.leave_overlay_out(true, whole - (4 << 20));
        stage.paint(0., 0.8);
        assert!(stage.state.zoom_rim().is_none());
    }

    fn pose(x: f32) -> CameraPose {
        CameraPose::new([x, 0., 1., 16., 16., 1.]).unwrap()
    }

    fn snapshot(ordinal: u64, intent: u64, x: f32) -> SceneSnapshot {
        SceneSnapshot {
            scope: SCOPE,
            ordinal,
            pose: pose(x),
            order: CameraOrder::exact(intent),
            event_ms: None,
        }
    }

    fn request(intent: u64, x: f32) -> ProjectionRequest {
        ProjectionRequest {
            scope: SCOPE,
            revision: intent,
            pose: pose(x),
            order: CameraOrder::exact(intent),
            native_frontier_ms: None,
        }
    }

    #[test]
    fn private_portions_keep_the_visible_source_and_only_the_latest_camera_can_upgrade_it() {
        let camera = CameraPresentation::default();
        let activation = SCOPE.0.unwrap();
        camera.activate(Some(activation));
        let mut history = OutputHistory::default();
        let base = snapshot(1, 1, 0.);
        let shown = history.submit(FrameOutput::exact(base, None));
        history.complete(shown, true);

        // Two offers interrupt preparation, followed by a late older offer.
        // Private portions have no submission and cannot displace the source.
        for (intent, x) in [(2, 20.), (3, -15.), (2, 20.)] {
            camera.offer(activation, intent, 0, [x, 0., 1., 16., 16., 1.]);
            assert!(history.visible_or_pending(SCOPE).unwrap().snapshot == base);
        }
        let latest = ProjectionRequest::latest(&camera).unwrap();
        assert_eq!(latest.pose, pose(-15.));
        let late = FrameOutput::exact(snapshot(2, 2, 20.), Some(latest));
        assert!(!history.permits(late, Some(latest), PanAndZoom));
        let next = FrameOutput::projection(base, latest);
        assert!(history.permits(next, Some(latest), PanAndZoom));
        let pending = history.submit(next);
        let exact = FrameOutput::exact(snapshot(4, 3, -15.), Some(latest));
        assert!(history.permits(exact, Some(latest), PanAndZoom));
        let upgrade = history.submit(exact);
        history.complete(upgrade, true);
        history.complete(pending, true);
        assert!(history.visible_or_pending(SCOPE) == Some(exact));
        assert!(!history.permits(late, Some(latest), PanAndZoom));
    }

    #[test]
    fn rejects_late_exact_after_preview_and_upgrades_at_the_same_intent() {
        let first = snapshot(1, 1, 0.);
        let newer = request(2, 20.);
        let mut history = OutputHistory::default();
        history.submit(FrameOutput::exact(first, None));
        let fallback = FrameOutput::projection(first, newer);
        assert!(history.permits(fallback, Some(newer), PanAndZoom));
        history.submit(fallback);

        let late = FrameOutput::exact(snapshot(2, 1, 0.), None);
        assert!(!history.permits(late, None, PanAndZoom));

        let exact = FrameOutput::exact(snapshot(3, 2, 20.), Some(newer));
        assert!(history.permits(exact, Some(newer), PanAndZoom));
        history.submit(exact);
        assert!(history.projection(first, newer, PanAndZoom).is_none());
    }

    #[test]
    fn a_zoom_that_may_not_scale_keeps_presenting_completed_frames() {
        let zoom = |scale| CameraPose::new([0., 0., scale, 16., 16., 1.]).unwrap();
        let first = snapshot(1, 1, 0.);
        let intermediate = SceneSnapshot {
            pose: zoom(1.05),
            ..snapshot(2, 2, 0.)
        };
        let latest = ProjectionRequest {
            pose: zoom(1.1),
            ..request(3, 0.)
        };
        let final_frame = SceneSnapshot {
            pose: latest.pose,
            ..snapshot(3, 3, 0.)
        };
        let mut history = OutputHistory::default();
        let first = history.submit(FrameOutput::exact(first, None));
        history.complete(first, true);

        assert!(history.projection(intermediate, latest, PanOnly).is_none());
        let intermediate = FrameOutput::exact(intermediate, Some(latest));
        assert!(history.permits(intermediate, Some(latest), PanOnly));
        assert!(!history.permits(intermediate, Some(latest), PanAndZoom));
        history.submit(intermediate);
        let final_frame = FrameOutput::exact(final_frame, Some(latest));
        assert!(history.permits(final_frame, Some(latest), PanOnly));
        history.submit(final_frame);
        assert!(!history.permits(intermediate, Some(latest), PanOnly));
    }

    #[test]
    fn a_late_zoom_frame_cannot_pulse_away_from_a_reversed_request() {
        let zoom = |scale| CameraPose::new([0., 0., scale, 16., 16., 1.]).unwrap();
        for mode in [PanOnly, Unavailable] {
            let mut history = OutputHistory::default();
            let first = history.submit(FrameOutput::exact(snapshot(1, 1, 0.), None));
            history.complete(first, true);
            // 1.0 is shown; the user zooms to 1.1 and straight back to 1.0.
            let back = ProjectionRequest {
                pose: zoom(1.),
                ..request(3, 0.)
            };
            let late = SceneSnapshot {
                pose: zoom(1.1),
                ..snapshot(2, 2, 0.)
            };
            assert!(history.projection(late, back, mode).is_none());
            assert!(!history.permits(FrameOutput::exact(late, Some(back)), Some(back), mode));
            // A frame between the shown and the requested scale still advances.
            let ahead = ProjectionRequest {
                pose: zoom(1.2),
                ..request(3, 0.)
            };
            assert!(history.permits(FrameOutput::exact(late, Some(ahead)), Some(ahead), mode));
            let settled = FrameOutput::exact(
                SceneSnapshot {
                    pose: back.pose,
                    ..snapshot(3, 3, 0.)
                },
                Some(back),
            );
            assert!(history.permits(settled, Some(back), mode));
        }
    }

    #[test]
    fn a_newer_frame_presents_when_the_last_request_is_stale() {
        // The host offers a request only while a frame commit is in flight, so
        // an idle zoom or resize lands with the last offer still at 1.5.
        let pose = |scale, width| CameraPose::new([0., 0., scale, width, 16., 1.]).unwrap();
        for (mode, next) in [
            (PanOnly, pose(1., 16.)),
            (Unavailable, pose(1., 16.)),
            (PanAndZoom, pose(1.5, 24.)),
        ] {
            let stale = ProjectionRequest {
                pose: pose(1.5, 16.),
                ..request(2, 0.)
            };
            let shown = SceneSnapshot {
                pose: stale.pose,
                ..snapshot(1, 2, 0.)
            };
            let mut history = OutputHistory::default();
            let shown = history.submit(FrameOutput::exact(shown, Some(stale)));
            history.complete(shown, true);
            let idle = SceneSnapshot {
                pose: next,
                ..snapshot(2, 3, 0.)
            };
            assert!(history.permits(FrameOutput::exact(idle, Some(stale)), Some(stale), mode));
        }
    }

    #[test]
    fn late_preview_can_neither_follow_a_newer_exact_nor_use_newer_pixels() {
        let newer = snapshot(3, 3, 40.);
        let late = request(2, 20.);
        let mut history = OutputHistory::default();
        history.submit(FrameOutput::exact(newer, None));
        assert_eq!(history.projection(newer, late, PanAndZoom), None);
        assert_eq!(
            history.projection(snapshot(1, 1, 0.), late, PanAndZoom),
            None
        );
        assert_eq!(
            history.projection(snapshot(4, 1, 0.), late, PanAndZoom),
            None
        );
        assert_eq!(
            OutputHistory::default().projection(newer, late, PanAndZoom),
            None
        );
    }

    #[test]
    fn a_later_native_tail_defers_earlier_webkit_pixels_through_the_terminal_pose() {
        let first = snapshot(1, 1, 0.);
        let mut tail = request(1, 20.);
        tail.order.native_tail = true;
        tail.native_frontier_ms = Some(30.);
        let exact = SceneSnapshot {
            event_ms: Some(20.),
            ..snapshot(2, 2, 12.)
        };
        let mut history = OutputHistory::default();
        history.submit(FrameOutput::exact(first, None));
        history.submit(FrameOutput::projection(first, tail));
        let next = FrameOutput::exact(exact, Some(tail));
        assert!(!history.permits(next, Some(tail), PanAndZoom));
        assert!(!history.permits(next, Some(tail), Unavailable));
        assert!(OutputHistory::default().permits(next, Some(tail), Unavailable));
        assert!(history.projection(exact, tail, PanAndZoom).is_some());
        assert!(history.permits(next, None, PanAndZoom));

        let terminal = request(3, 12.);
        let next = FrameOutput::exact(exact, Some(terminal));
        assert_eq!(next.order, terminal.order);
        assert!(history.permits(next, Some(terminal), PanAndZoom));

        // The clocks are too close to prove the WebKit frame is newer.
        let close = SceneSnapshot {
            event_ms: Some(100.),
            ..exact
        };
        tail.native_frontier_ms = Some(101.5);
        let next = FrameOutput::exact(close, Some(tail));
        assert!(!history.permits(next, Some(tail), PanAndZoom));
    }

    #[test]
    fn exact_fallback_compares_to_native_samples_sent_for_display() {
        let scene = snapshot(1, 1, 0.);
        let tail = |intent, x, at| ProjectionRequest {
            order: CameraOrder {
                intent,
                native_tail: true,
            },
            native_frontier_ms: Some(at),
            ..request(intent, x)
        };
        let latest = tail(9, -30., 95.);
        let exact = |x, at| {
            FrameOutput::exact(
                SceneSnapshot {
                    event_ms: Some(at),
                    ..snapshot(5, 5, x)
                },
                Some(latest),
            )
        };
        let mut history = OutputHistory::default();
        let first = history.submit(FrameOutput::projection(scene, tail(1, 20., 25.)));
        let admits = |history: &OutputHistory, x, at| {
            history.permits(exact(x, at), Some(latest), Unavailable)
        };

        // The camera is reversing. Timestamp uncertainty protects the submitted
        // point until an exact input is strictly newer, regardless of direction.
        assert!(!admits(&history, 10., 15.));
        assert!(!admits(&history, 12., 27.));
        assert!(admits(&history, 5., 35.));
        assert!(admits(&history, 20., 15.), "the same camera cannot rewind");

        let later = history.submit(FrameOutput::projection(scene, tail(7, -10., 45.)));
        assert!(!admits(&history, 5., 35.));
        history.complete(later, false);
        assert!(
            !admits(&history, 10., 15.),
            "the first drawable is still pending"
        );
        assert!(admits(&history, 5., 35.));
        history.complete(first, true);
        assert!(!admits(&history, 10., 15.), "the first drawable was shown");
        assert!(admits(&history, 5., 35.));

        // A terminal receipt retires the native tail. It can restore its exact pose.
        assert!(history.permits(exact(10., 15.), Some(request(10, 10.)), Unavailable));
    }

    #[test]
    fn cancellation_allows_the_exact_pose_under_a_native_tail() {
        let exact = snapshot(1, 1, 0.);
        let mut tail = request(1, 20.);
        tail.order.native_tail = true;
        let mut history = OutputHistory::default();
        history.submit(FrameOutput::exact(exact, None));
        history.submit(FrameOutput::projection(exact, tail));
        assert!(history.permits(FrameOutput::exact(exact, None), None, PanAndZoom));
        assert!(!history.permits(
            FrameOutput::exact(exact, Some(tail)),
            Some(tail),
            PanAndZoom
        ));
    }

    #[test]
    fn reversal_or_cancellation_restores_a_newer_anchor_before_its_exact_frame_is_ready() {
        use crate::native_api::CameraMotion;

        for (anchor_x, reverse, acknowledge, cancel) in [
            (10., true, false, false),
            (10., false, false, true),
            (10., true, false, true),
            (0., true, true, true),
        ] {
            let activation = SCOPE.0.unwrap();
            let camera = CameraPresentation::default();
            camera.activate(Some(activation));
            let exact = snapshot(1, 1, 0.);
            let mut history = OutputHistory::default();
            let submission = history.submit(FrameOutput::exact(exact, None));
            history.complete(submission, true);

            let anchor_values = [anchor_x, 0., 1., 16., 16., 1.];
            assert!(camera.acknowledge_gesture(activation, 0, 2, 10., anchor_values));
            assert!(camera.offer_gesture_motion(
                activation,
                0,
                11.,
                CameraMotion { delta: [20., 0.] }
            ));
            let tail = ProjectionRequest::latest(&camera).unwrap();
            assert_eq!(
                history.projection(exact, tail, PanAndZoom),
                Some([1., -(anchor_x + 20.), 0.])
            );
            let submission = history.submit(FrameOutput::projection(exact, tail));
            history.complete(submission, true);

            if reverse {
                assert!(camera.offer_gesture_motion(
                    activation,
                    0,
                    12.,
                    CameraMotion { delta: [-20., 0.] }
                ));
            }
            if acknowledge {
                // WebKit sees the original pointer position, so it only
                // acknowledges the motion and emits no new viewport record.
                assert!(camera.acknowledge_gesture(activation, 0, 3, 12., anchor_values));
            }
            if cancel {
                camera.cancel_gesture(activation, 0);
            }
            let anchor = ProjectionRequest::latest(&camera).unwrap();
            assert_eq!(anchor.pose, pose(anchor_x));
            if anchor_x == 0. {
                assert!(history.permits(
                    FrameOutput::exact(exact, Some(anchor)),
                    Some(anchor),
                    PanAndZoom,
                ));
            } else {
                assert_eq!(
                    history.projection(exact, anchor, PanAndZoom),
                    Some([1., -anchor_x, 0.])
                );
            }
            assert!(!history.permits(
                FrameOutput::projection(exact, tail),
                Some(anchor),
                PanAndZoom
            ));
        }
    }

    #[test]
    fn only_motions_of_the_same_gesture_leave_a_picture_being_painted_valid() {
        use crate::native_api::CameraMotion;

        let activation = SCOPE.0.unwrap();
        let at = |x: f32| [x, 0., 1., 16., 16., 1.];
        let drag = |camera: &CameraPresentation, ms, x| {
            let motion = CameraMotion { delta: [x, 0.] };
            assert!(camera.offer_gesture_motion(activation, 0, ms, motion));
        };
        // A scene on the screen, and the hand 20 points further.
        let painting = || {
            let camera = CameraPresentation::default();
            camera.activate(Some(activation));
            let scene = snapshot(1, 1, 0.);
            let mut history = OutputHistory::default();
            let shown = history.submit(FrameOutput::exact(scene, None));
            history.complete(shown, true);
            assert!(camera.acknowledge_gesture(activation, 0, 2, 10., at(0.)));
            drag(&camera, 11., 20.);
            let latest = ProjectionRequest::latest(&camera).unwrap();
            assert!(history.projection(scene, latest, PanAndZoom).is_some());
            (camera, history, FrameOutput::projection(scene, latest))
        };
        let permits = |camera: &CameraPresentation, history: &OutputHistory, output| {
            history.permits(output, ProjectionRequest::latest(camera), PanAndZoom)
        };

        let (camera, mut history, output) = painting();
        for ms in 12..40 {
            drag(&camera, f64::from(ms), 1.);
            assert!(permits(&camera, &history, output), "motion at {ms} ms");
        }
        // The next picture shows where the hand is now, and none goes back from it.
        let latest = ProjectionRequest::latest(&camera).unwrap();
        history.submit(output);
        assert_eq!(
            history.projection(output.snapshot, latest, PanAndZoom),
            Some([1., -48., 0.])
        );
        history.submit(FrameOutput::projection(output.snapshot, latest));
        assert!(!permits(&camera, &history, output));

        type Event = fn(&CameraPresentation);
        let spoiling: [(&str, Event); 5] = [
            ("cancelled", |camera| camera.cancel_gesture((1, 21), 0)),
            ("back at the editor's camera", |camera| {
                let motion = CameraMotion { delta: [-20., 0.] };
                assert!(camera.offer_gesture_motion((1, 21), 0, 12., motion));
            }),
            ("a receipt of the editor", |camera| {
                let values = [-5., 0., 1., 16., 16., 1.];
                assert!(camera.acknowledge_gesture((1, 21), 0, 3, 10., values));
            }),
            ("another scene", CameraPresentation::begin_scene_replacement),
            ("another canvas", |camera| camera.activate(Some((2, 21)))),
        ];
        for (event, happens) in spoiling {
            let (camera, history, output) = painting();
            happens(&camera);
            assert!(!permits(&camera, &history, output), "{event}");
        }

        let (camera, mut history, output) = painting();
        history.submit(FrameOutput::exact(snapshot(2, 2, 0.), None));
        drag(&camera, 12., 1.);
        assert!(!permits(&camera, &history, output), "a newer scene");
    }

    #[test]
    fn cancelled_receipt_restores_an_older_snapshot_at_the_same_anchor_pose() {
        let exact = snapshot(1, 4, 0.);
        let settled = request(5, 0.);
        let mut tail = request(5, 20.);
        tail.order.native_tail = true;
        let mut history = OutputHistory::default();
        history.submit(FrameOutput::exact(exact, None));
        // Merely acknowledging the same viewport does not copy already exact pixels.
        assert!(!history.permits(
            FrameOutput::exact(exact, Some(settled)),
            Some(settled),
            PanAndZoom
        ));
        history.submit(FrameOutput::projection(exact, tail));
        let restore = FrameOutput::exact(exact, Some(settled));
        assert_eq!(restore.order, settled.order);
        assert!(history.permits(restore, Some(settled), PanAndZoom));
    }

    #[test]
    fn skipped_identity_retries_once_per_camera_request_and_snapshot() {
        let exact = snapshot(1, 1, 0.);
        let mut history = OutputHistory::default();
        history.submit(FrameOutput::exact(exact, None));
        let away = history.submit(FrameOutput::projection(exact, request(2, 20.)));
        history.complete(away, true);

        let back = request(3, 0.);
        let output = FrameOutput::projection(exact, back);
        let first = history.submit(output);
        assert_eq!(history.projection(exact, back, PanAndZoom), None);
        history.complete(first, false);
        assert_eq!(
            history.projection(exact, back, PanAndZoom),
            Some([1., 0., 0.])
        );

        let retry = history.submit(output);
        history.complete(retry, false);
        assert_eq!(history.projection(exact, back, PanAndZoom), None);
        assert_eq!(
            history.projection(exact, request(4, 0.), PanAndZoom),
            Some([1., 0., 0.])
        );
        let fresh = SceneSnapshot {
            ordinal: 2,
            ..exact
        };
        assert_eq!(
            history.projection(fresh, back, PanAndZoom),
            Some([1., 0., 0.])
        );
    }

    #[test]
    fn retired_scope_cannot_complete_current_output() {
        let exact = snapshot(1, 1, 0.);
        let mut history = OutputHistory::default();
        let old_scope = (Some((1, 20)), 0);
        let retired = history.submit(FrameOutput::exact(
            SceneSnapshot {
                scope: old_scope,
                ..exact
            },
            None,
        ));
        let pending = history.submit(FrameOutput::exact(exact, None));
        history.complete(retired, true);
        assert!(history.last_shown.is_none());
        history.complete(pending, true);
        assert_eq!(history.last_shown.unwrap().ordinal, pending.ordinal);
    }

    #[test]
    fn retired_preview_releases_its_observer_without_reporting_display() {
        let shared = Arc::new(Shared::default());
        shared.camera.activate(SCOPE.0);
        let mut presenter = CameraPresenter {
            shared: Arc::clone(&shared),
            ordinal: 0,
            active_frame: None,
        };
        assert!(presenter.begin_frame());
        let output = FrameOutput::projection(snapshot(1, 1, 0.), request(2, 20.));
        let submission = shared.frames.lock().unwrap().output.submit(output);
        let (did_display, display) = std::sync::mpsc::channel();
        let receipt = OutputReceipt {
            shared: Arc::downgrade(&shared),
            submission,
            exact_observer: None,
            preview_observer: Some(Box::new(move |time| did_display.send(time).unwrap())),
            shown_at: Some(1.0),
        };
        shared.camera.begin_scene_replacement();
        assert!(!presenter.begin_frame());
        drop(receipt);
        assert_eq!(
            display.try_recv(),
            Err(std::sync::mpsc::TryRecvError::Disconnected)
        );
        assert!(shared.frames.lock().unwrap().output.last_shown.is_none());
        shared.camera.finish_scene_replacement(false, 1);
        assert!(presenter.begin_frame());
    }

    #[test]
    fn exact_fallback_advances_when_resize_or_shader_prevents_projection() {
        let device = objc2_metal::MTLCreateSystemDefaultDevice().expect("offscreen Metal");
        let texture = TextureShape {
            width: 16,
            height: 16,
            format: MTLPixelFormat::BGRA8Unorm,
        }
        .allocate(&device)
        .unwrap();
        for (resizing, pipeline) in [(true, true), (false, false), (false, true)] {
            let shared = Shared::default();
            shared.camera.activate(SCOPE.0);
            let values = |index: usize| {
                let x = [0., 10., 20., 10., 0.][index];
                [x, 0., 1., if resizing { 16. + x } else { 16. }, 16., 1.]
            };
            for index in 0..4 {
                let intent = index as u64 + 1;
                shared
                    .camera
                    .offer(SCOPE.0.unwrap(), intent + 1, 0, values(index + 1));
                let frame = ReadyFrame {
                    snapshot: SceneSnapshot {
                        pose: CameraPose::new(values(index)).unwrap(),
                        ..snapshot(intent, intent, 0.)
                    },
                    texture: Arc::clone(&texture),
                    around: Default::default(),
                    overlay: None,
                    background: Some(BackgroundState {
                        bg_color: 0xffffff,
                        dot_color: 0,
                        pattern: crate::render::background::BackgroundPattern::Plain,
                    }),
                    observer: None,
                };
                shared.frames.lock().unwrap().ready = Some(Arc::new(frame));
                let projects = pipeline && !resizing;
                // The frame at 20 completes after the camera turned back to the
                // 10 already shown; drawn as is, it would pulse the display.
                if index == 2 && !projects {
                    assert!(shared.candidate(pipeline).is_none());
                    continue;
                }
                let candidate = shared
                    .candidate(pipeline)
                    .expect("a completed frame can advance");
                assert_eq!(candidate.projection.is_some(), projects);
                let mut frames = shared.frames.lock().unwrap();
                let submission = frames.output.submit(candidate.output);
                frames.output.complete(submission, true);
            }
            // A delayed completion from before the reversal cannot rewind the display.
            let mut frames = shared.frames.lock().unwrap();
            let ready = Arc::get_mut(frames.ready.as_mut().unwrap()).unwrap();
            ready.snapshot = snapshot(5, 1, 10.);
            drop(frames);
            assert!(shared.candidate(false).is_none());
        }
    }

    /// A finished scene that waits for the display, painted before the camera moves.
    fn finished_scene() -> Option<(Shared, Arc<SceneObserver>)> {
        let device = objc2_metal::MTLCreateSystemDefaultDevice()?;
        let shape = TextureShape {
            width: 16,
            height: 16,
            format: MTLPixelFormat::BGRA8Unorm,
        };
        let shared = Shared::default();
        shared.camera.activate(SCOPE.0);
        let scene = Arc::new(SceneObserver::new(Box::new(|_| {})));
        shared.frames.lock().unwrap().ready = Some(Arc::new(ReadyFrame {
            texture: shape.allocate(&device).unwrap(),
            around: Default::default(),
            overlay: None,
            snapshot: snapshot(1, 1, 0.),
            background: Some(BackgroundState {
                bg_color: 0xffffff,
                dot_color: 0,
                pattern: crate::render::background::BackgroundPattern::Plain,
            }),
            observer: Some(Arc::clone(&scene)),
        }));
        Some((shared, scene))
    }

    fn scene_with_overlay() -> Option<CameraPresenter> {
        let (shared, _) = finished_scene()?;
        let device = objc2_metal::MTLCreateSystemDefaultDevice()?;
        let queue = device.newCommandQueue().unwrap();
        let _ = shared.pipeline.set(projection_pipeline(&device));
        let _ = shared
            .overlay
            .set(Mutex::new(OverlayPainter::new(&queue).unwrap()));
        let mut frames = shared.frames.lock().unwrap();
        Arc::make_mut(frames.ready.as_mut().unwrap()).overlay =
            Some(super::super::overlay_painter::sample());
        drop(frames);
        Some(CameraPresenter {
            shared: Arc::new(shared),
            ordinal: 1,
            active_frame: None,
        })
    }

    #[test]
    fn discard_prevents_a_selected_picture_from_rebuilding_the_mask() {
        let Some(mut presenter) = scene_with_overlay() else {
            return;
        };
        let candidate = presenter.shared.candidate(false).unwrap();
        presenter.discard_derived_resources();
        let result = presenter
            .shared
            .paint_overlay(candidate.source.snapshot.ordinal, |_| {
                panic!("discarded picture reached the painter")
            });
        assert!(matches!(result, Err(PresentResult::Superseded)));
    }

    #[test]
    fn a_failed_overlay_does_not_request_another_drawable_for_the_same_picture() {
        let Some(mut presenter) = scene_with_overlay() else {
            return;
        };
        assert!(presenter.paints_overlay());
        let shared = &presenter.shared;
        let candidate = shared.candidate(false).unwrap();
        let result = shared.paint_overlay(candidate.source.snapshot.ordinal, |_| None);
        assert!(shared.candidate(false).is_none());
        assert!(!presenter.paints_overlay());
        assert!(matches!(result, Err(PresentResult::Superseded)));
        presenter.discard_derived_resources();
        assert!(presenter.paints_overlay(), "there is room again");
    }

    /// Such a scene cannot follow a zoom. It would stay the only one until an edit.
    #[test]
    fn a_scene_painted_before_the_painter_was_ready_is_painted_again() {
        for painter_first in [false, true] {
            let Some(presenter) = scene_with_overlay() else {
                return;
            };
            let shared = &presenter.shared;
            let asked = Arc::new(AtomicUsize::new(0));
            let count = Arc::clone(&asked);
            shared.camera.on_scene_request(move || {
                count.fetch_add(1, Ordering::Relaxed);
            });
            shared.ask_for_a_movable_scene();
            assert_eq!(asked.load(Ordering::Relaxed), 0, "its overlay is apart");

            let mut inline =
                ReadyFrame::clone(shared.frames.lock().unwrap().ready.as_ref().unwrap());
            inline.overlay = None;
            inline.snapshot.ordinal += 1;
            shared
                .overlay_failed
                .store(!painter_first, Ordering::Release);
            let publish = ScenePublication::Frame(Arc::new(inline));
            shared.frames.lock().unwrap().publish(&publish);
            shared.ask_for_a_movable_scene();
            assert_eq!(asked.load(Ordering::Relaxed), usize::from(painter_first));
        }
    }

    #[test]
    fn overlay_failure_preserves_a_newer_picture() {
        let Some(presenter) = scene_with_overlay() else {
            return;
        };
        let shared = &presenter.shared;
        let candidate = shared.candidate(false).unwrap();
        let _ = shared.paint_overlay(candidate.source.snapshot.ordinal, |_| {
            let mut frames = shared.frames.lock().unwrap();
            Arc::make_mut(frames.ready.as_mut().unwrap())
                .snapshot
                .ordinal += 1;
            None
        });
        assert_eq!(shared.candidate(false).unwrap().source.snapshot.ordinal, 2);
    }

    fn move_camera(shared: &Shared, step: u64) {
        let pose = [step as f32, 0., 1., 16., 16., 1.];
        shared.camera.offer(SCOPE.0.unwrap(), step + 1, 0, pose);
    }

    #[test]
    fn a_late_scene_leaves_every_refresh_of_the_gesture_a_moved_picture() {
        // Nobody ever shows this finished scene as it was painted.
        let Some((shared, scene)) = finished_scene() else {
            return;
        };

        // A picture is seen two refreshes after it was handed over.
        let mut on_the_way = std::collections::VecDeque::new();
        for refresh in 1..=30 {
            move_camera(&shared, refresh);
            if on_the_way.len() == 2 {
                let seen = on_the_way.pop_front().unwrap();
                shared.frames.lock().unwrap().output.complete(seen, true);
            }
            let candidate = shared.candidate(true).expect("the camera moved");
            assert!(candidate.projection.is_some());
            assert_eq!(
                candidate.drawable_due, None,
                "refresh {refresh} stays empty"
            );
            assert_eq!(candidate.moved, Some(scene.submitted));
            on_the_way.push_back(
                shared
                    .frames
                    .lock()
                    .unwrap()
                    .output
                    .submit(candidate.output),
            );
        }

        // A third one waits for the display, or until the oldest is taken as lost.
        move_camera(&shared, 31);
        let due = on_the_way[0].at + STALE_DRAWABLE;
        assert_eq!(shared.candidate(true).unwrap().drawable_due, Some(due));

        // Seen three refreshes later, two would leave every third refresh empty.
        {
            let mut frames = shared.frames.lock().unwrap();
            for at in (0..40).map(|refresh| f64::from(refresh) * 10.) {
                frames.pace.shown(at);
                frames.pace.answered(at - 25., at);
            }
        }
        let third = shared.candidate(true).unwrap();
        assert_eq!(third.drawable_due, None);
        let _third = shared.frames.lock().unwrap().output.submit(third.output);
        move_camera(&shared, 32);
        assert_eq!(shared.candidate(true).unwrap().drawable_due, Some(due));
    }

    /// A hand that never rests, and a display that takes one picture with every
    /// refresh it does not miss and shows it on the last of `needs` refreshes after
    /// the hand-over. Gives the pictures allowed on their way at the end, the
    /// refreshes left empty in the calm second half, and after how many refreshes
    /// the last picture was seen.
    fn steady_motion(
        [interval, fastest]: [f64; 2],
        needs: u32,
        misses: impl Fn(u32) -> bool,
    ) -> (usize, u32, f64) {
        const STEPS: u32 = 50;
        const REFRESHES: u32 = 400;
        let mut history = OutputHistory::default();
        let mut pace = OutputPace::default();
        pace.set_fastest_display(Some(fastest));
        (0..9).for_each(|refresh| pace.shown((f64::from(refresh) - 8.) * interval));
        let mut waiting = std::collections::VecDeque::new();
        let mut coming = std::collections::VecDeque::new();
        let (mut placed, mut handed_over) = (None, 0);
        let (mut empty, mut seen_after) = (0, 0.);
        for step in STEPS..REFRESHES * STEPS {
            let (refresh, now) = (step / STEPS, f64::from(step) * interval / f64::from(STEPS));
            if step % STEPS == 0 {
                match coming.pop_front_if(|(at, ..): &mut (u32, _, _)| *at <= refresh) {
                    Some((_, submission, from)) => {
                        history.complete(submission, true);
                        pace.shown(now);
                        pace.answered(from, now);
                        seen_after = ((now - from) / interval).ceil();
                    }
                    None => empty += u32::from(refresh > REFRESHES / 2),
                }
                if !misses(refresh) {
                    if let Some((submission, from)) = waiting.pop_front() {
                        coming.push_back((refresh + needs - 1, submission, from));
                    }
                }
            }
            if history.drawable_due(pace.depth()).is_some() {
                placed = None;
            } else if pace.due(*placed.get_or_insert(now), true).unwrap() <= now {
                handed_over += 1;
                let camera = request(handed_over, handed_over as f32);
                let output = FrameOutput::projection(snapshot(1, 1, 0.), camera);
                waiting.push_back((history.submit(output), now));
                pace.handed_over(now);
                placed = None;
            }
        }
        (pace.depth(), empty, seen_after)
    }

    /// Behind two others every picture is seen a refresh later, so a third one let on
    /// its way in a busy moment would look needed for the rest of the motion.
    #[test]
    fn a_busy_moment_leaves_no_third_picture_on_its_way() {
        let (hz60, hz120) = (1000. / 60., 1000. / 120.);
        // Three times the display misses three refreshes, in mid-motion or at once.
        let mid_motion = |refresh| (40..52).contains(&refresh) && refresh % 4 != 3;
        let at_once = |refresh| refresh < 12 && refresh % 4 != 3;
        for display in [[hz60, hz60], [hz120, hz120], [hz60, hz120]] {
            assert_eq!(steady_motion(display, 2, mid_motion), (2, 0, 2.));
            assert_eq!(steady_motion(display, 2, at_once), (2, 0, 2.));
            // A display that needs three keeps them, or it would miss refreshes.
            assert_eq!(steady_motion(display, 3, mid_motion), (3, 0, 3.));
        }
    }

    #[test]
    fn moved_pictures_measure_the_way_to_the_display() {
        let shared = Arc::new(Shared::default());
        shared.camera.activate(SCOPE.0);
        let start = display_now_ms() - 1000.;
        let mut picture = 0;
        let mut depth_after = |moved: bool, way: f64| {
            picture += 1;
            let seen = start + picture as f64 * 1000. / 60.;
            let scene = snapshot(picture, picture, 0.);
            let output = if moved {
                FrameOutput::projection(scene, request(picture, 5.))
            } else {
                FrameOutput::exact(scene, None)
            };
            let mut submission = shared.frames.lock().unwrap().output.submit(output);
            let ago = Duration::from_secs_f64((display_now_ms() - seen + way) / 1000.);
            submission.at = Instant::now().checked_sub(ago).unwrap();
            drop(OutputReceipt {
                shared: Arc::downgrade(&shared),
                submission,
                exact_observer: None,
                preview_observer: None,
                shown_at: Some(seen / 1000.),
            });
            shared.frames.lock().unwrap().pace.depth()
        };
        // A scene goes as soon as the refresh is free, so it is on its way for longer.
        assert!((0..20).all(|_| depth_after(false, 48.) == 2));
        assert_eq!((0..20).map(|_| depth_after(true, 40.)).last(), Some(3));
        assert_eq!(depth_after(true, 24.), 2);
    }

    #[test]
    fn a_scene_keeps_its_place_while_its_own_pixels_are_on_their_way() {
        let Some((shared, scene)) = finished_scene() else {
            return;
        };
        let output = shared.candidate(true).unwrap().output;
        let exact = shared.frames.lock().unwrap().output.submit(output);
        move_camera(&shared, 1);
        assert_eq!(shared.candidate(true).unwrap().moved, None);
        shared.frames.lock().unwrap().output.complete(exact, true);
        assert_eq!(shared.candidate(true).unwrap().moved, Some(scene.submitted));
    }

    /// A busy computer wakes the presenter late, and again late. Each time the
    /// refresh is missed, so a picture that chose a new one would never leave.
    #[test]
    fn a_picture_woken_too_late_for_its_refresh_goes_at_once() {
        let Some((shared, _scene)) = finished_scene() else {
            return;
        };
        move_camera(&shared, 1);
        let mut candidate = shared.candidate(true).unwrap();
        let mut waiting = Waiting::default();
        assert_eq!(waiting.left(&shared, &candidate), None, "no rhythm known");
        assert!(waiting.left(&shared, &candidate).is_some());

        // The next refresh is 1.7 ms away, too close for either picture.
        {
            let mut frames = shared.frames.lock().unwrap();
            frames.pace.set_fastest_display(Some(1000. / 60.));
            frames.pace.shown(display_now_ms() - 15.);
        }
        let late = Instant::now().checked_sub(Duration::from_millis(10));
        let mut waiting = Waiting {
            offered: late,
            placed: late,
        };
        let old = waiting.left(&shared, &candidate).unwrap();
        assert_eq!(old, Duration::ZERO);
        let new = Waiting::default().left(&shared, &candidate).unwrap();
        assert!(new > Duration::from_millis(5), "{new:?}");

        // Without a place on the display there was no refresh to miss.
        candidate.drawable_due = Some(Instant::now() + Duration::from_millis(50));
        let full = waiting.left(&shared, &candidate).unwrap();
        assert!(full > Duration::from_millis(40), "{full:?}");
        candidate.drawable_due = None;
        let placed = waiting.left(&shared, &candidate).unwrap();
        assert!(placed > Duration::from_millis(5), "{placed:?}");
    }

    #[test]
    fn ready_scene_survives_an_unavailable_drawable_and_reports_the_displayed_retry_once() {
        autoreleasepool(|_| {
            let Some(device) = objc2_metal::MTLCreateSystemDefaultDevice() else {
                return;
            };
            let queue = device.newCommandQueue().unwrap();
            let shape = TextureShape {
                width: 16,
                height: 16,
                format: MTLPixelFormat::BGRA8Unorm,
            };
            let input = shape.allocate(&device).unwrap();
            let texture = shape.allocate(&device).unwrap();
            let command = queue.commandBuffer().unwrap();
            assert!(encode_copy(&command, &input.0, &texture.0));

            let shared = Arc::new(Shared::default());
            shared.camera.activate(SCOPE.0);
            let presenter = CameraPresenter {
                shared: Arc::clone(&shared),
                ordinal: 1,
                active_frame: None,
            };
            let (did_display, display) = std::sync::mpsc::channel();
            let observer = Box::new(move |time| did_display.send(time).unwrap());
            presenter.submit_scene(
                PreparedScene {
                    command: command.clone(),
                    frame: ReadyFrame {
                        around: Default::default(),
                        overlay: None,
                        snapshot: snapshot(1, 1, 0.),
                        texture,
                        background: None,
                        observer: None,
                    },
                },
                Some(observer),
            );
            command.waitUntilCompleted();
            assert_eq!(command.status(), MTLCommandBufferStatus::Completed);

            let candidate = shared.candidate(false).unwrap();
            // A nil drawable does not submit or consume this completed scene.
            assert_eq!(shared.candidate(false).unwrap().output, candidate.output);
            assert!(display.try_recv().is_err());

            let submit = |output| shared.frames.lock().unwrap().output.submit(output);
            let receipt = |submission, shown_at| OutputReceipt {
                shared: Arc::downgrade(&shared),
                submission,
                exact_observer: candidate.source.observer.clone(),
                preview_observer: None,
                shown_at,
            };
            let first = submit(candidate.output);
            drop(receipt(first, None));
            assert!(display.try_recv().is_err());

            let retry = submit(shared.candidate(false).unwrap().output);
            assert!(retry.retried);
            drop(receipt(retry, Some(1.0)));
            assert_eq!(display.try_recv().unwrap(), 1.0);
            assert!(shared.candidate(false).is_none());
            drop(receipt(retry, Some(1.0)));
            assert!(display.try_recv().is_err());
        });
    }

    #[test]
    fn discarding_hidden_resources_retires_snapshots_without_invalidating_gpu_leases() {
        autoreleasepool(|_| {
            let Some(device) = objc2_metal::MTLCreateSystemDefaultDevice() else {
                return;
            };
            let queue = device.newCommandQueue().unwrap();
            let shape = TextureShape {
                width: 16,
                height: 16,
                format: MTLPixelFormat::BGRA8Unorm,
            };
            let input = shape.allocate(&device).unwrap();
            let ready_texture = shape.allocate(&device).unwrap();
            let late_texture = shape.allocate(&device).unwrap();
            let ready_ref = Arc::downgrade(&ready_texture);
            let shared = Arc::new(Shared::default());
            shared.camera.activate(SCOPE.0);
            let mut presenter = CameraPresenter {
                shared: Arc::clone(&shared),
                ordinal: 2,
                active_frame: Some((SCOPE, 2)),
            };
            *shared.snapshots.lock().unwrap() = SnapshotPool {
                wanted: Some(shape),
                slots: vec![
                    (shape, Arc::clone(&ready_texture)),
                    (shape, Arc::clone(&late_texture)),
                ],
                ..SnapshotPool::default()
            };
            let scene = |ordinal, texture: Arc<Texture>| {
                let command = queue.commandBuffer().unwrap();
                assert!(encode_copy(&command, &input.0, &texture.0));
                PreparedScene {
                    command,
                    frame: ReadyFrame {
                        around: Default::default(),
                        overlay: None,
                        snapshot: snapshot(ordinal, 1, 0.),
                        texture,
                        background: None,
                        observer: None,
                    },
                }
            };
            shared.frames.lock().unwrap().ready = Some(Arc::new(ReadyFrame {
                around: Default::default(),
                overlay: None,
                snapshot: snapshot(1, 1, 0.),
                texture: ready_texture,
                background: None,
                observer: None,
            }));
            let gpu_lease = shared.candidate(false).unwrap().source;
            let late = scene(2, late_texture);

            presenter.discard_derived_resources();
            assert!(presenter.active_frame.is_none());
            assert!(shared.snapshots.lock().unwrap().wanted.is_none());
            assert!(shared.snapshots.lock().unwrap().slots.is_empty());
            assert!(shared.candidate(false).is_none());
            assert!(ready_ref.upgrade().is_some());
            drop(gpu_lease);
            assert!(ready_ref.upgrade().is_none());

            let command = late.command.clone();
            presenter.submit_scene(late, None);
            command.waitUntilCompleted();
            assert_eq!(command.status(), MTLCommandBufferStatus::Completed);
            assert!(shared.candidate(false).is_none());

            assert!(presenter.begin_frame());
            let fresh = scene(presenter.ordinal, shape.allocate(&device).unwrap());
            let command = fresh.command.clone();
            presenter.submit_scene(fresh, None);
            command.waitUntilCompleted();
            assert_eq!(command.status(), MTLCommandBufferStatus::Completed);
            assert_eq!(shared.candidate(false).unwrap().source.snapshot.ordinal, 3);
        });
    }

    #[test]
    fn a_single_snapshot_recycles_after_its_presentation_lease_is_released() {
        autoreleasepool(|_| {
            let Some(device) = objc2_metal::MTLCreateSystemDefaultDevice() else {
                return;
            };
            let queue = device.newCommandQueue().unwrap();
            let shape = TextureShape {
                width: 16,
                height: 16,
                format: MTLPixelFormat::BGRA8Unorm,
            };
            let input = shape.allocate(&device).unwrap();
            let texture = shape.allocate(&device).unwrap();
            let snapshot_texture = Arc::downgrade(&texture);
            let shared = Arc::new(Shared::default());
            shared.camera.activate(SCOPE.0);
            let presenter = CameraPresenter {
                shared: Arc::clone(&shared),
                ordinal: 2,
                active_frame: None,
            };
            *shared.snapshots.lock().unwrap() = SnapshotPool {
                wanted: Some(shape),
                slots: vec![(shape, Arc::clone(&texture))],
                ..SnapshotPool::default()
            };
            shared.frames.lock().unwrap().ready = Some(Arc::new(ReadyFrame {
                around: Default::default(),
                overlay: None,
                snapshot: snapshot(1, 1, 0.),
                texture,
                background: None,
                observer: None,
            }));

            // The producer normally preserves the completed frame until the
            // worker allocates another texture.
            assert!(presenter.prepare_snapshot(&input.0).is_none());
            let lease = shared.candidate(false).unwrap().source;
            let fail_allocation = || shared.snapshots.lock().unwrap().unavailable = Some(shape);
            fail_allocation();
            assert!(presenter.prepare_snapshot(&input.0).is_none());
            assert!(shared.snapshots.lock().unwrap().unavailable.is_none());
            assert!(Arc::ptr_eq(
                &lease,
                &shared.candidate(false).unwrap().source
            ));
            let texture_lease = Arc::clone(&lease.texture);
            drop(lease);

            fail_allocation();
            assert!(presenter.prepare_snapshot(&input.0).is_none());
            assert!(shared.candidate(false).is_some());
            drop(texture_lease);

            fail_allocation();
            let reused = presenter
                .prepare_snapshot(&input.0)
                .expect("the only texture is available after its lease ends");
            assert_eq!(Arc::as_ptr(&reused), snapshot_texture.as_ptr());
            assert!(shared.candidate(false).is_none());

            let command = queue.commandBuffer().unwrap();
            assert!(encode_copy(&command, &input.0, &reused.0));
            presenter.submit_scene(
                PreparedScene {
                    command: command.clone(),
                    frame: ReadyFrame {
                        around: Default::default(),
                        overlay: None,
                        snapshot: snapshot(2, 1, 0.),
                        texture: reused,
                        background: None,
                        observer: None,
                    },
                },
                None,
            );
            command.waitUntilCompleted();
            assert_eq!(command.status(), MTLCommandBufferStatus::Completed);
            assert_eq!(shared.candidate(false).unwrap().source.snapshot.ordinal, 2);
        });
    }

    #[test]
    fn camera_background_shader_compiles_in_metal() {
        autoreleasepool(|_| {
            let Some(device) = objc2_metal::MTLCreateSystemDefaultDevice() else {
                return;
            };
            device
                .newLibraryWithSource_options_error(
                    &NSString::from_str(include_str!("camera_presentation.metal")),
                    None,
                )
                .expect("Metal must compile the camera preview shader");
        });
    }

    #[test]
    fn a_scene_that_holds_the_overlay_is_moved_but_never_scaled() {
        let pose = |x, scale| CameraPose::new([x, 0., scale, 600., 800., 2.]).unwrap();
        for scale in [1., 4.5, 64.] {
            let from = pose(0., scale);
            assert!(PanOnly.transform(from, pose(40., scale)).is_some());
            assert!(PanOnly.transform(from, pose(40., scale * 1.1)).is_none());
            assert!(PanAndZoom.transform(from, pose(40., scale)).is_some());
            assert!(PanAndZoom.transform(from, pose(40., scale * 1.1)).is_some());
            assert!(PanAndZoom.transform(from, pose(40., 1. / scale)).is_some());
        }
    }
}
