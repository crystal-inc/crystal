//! Presents exact scene frames from the render thread and, when the scene
//! renderer misses its refresh, reprojects the last completed scene to a newer
//! camera from a dedicated worker. Both paths submit through one ordered chain:
//! every drawable command buffer waits on the GPU for the previous submission,
//! and drawables are presented in submission order, so display order follows
//! submission order across the two queues.

use std::mem::size_of_val;
use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::thread;
use std::time::{Duration, Instant};

use objc2::rc::{autoreleasepool, Retained};
use objc2::runtime::ProtocolObject;
use objc2_foundation::NSString;
use objc2_metal::{
    MTLCommandBuffer, MTLCommandBufferStatus, MTLCommandEncoder, MTLCommandQueue, MTLDevice,
    MTLDrawable, MTLLibrary, MTLSharedEvent, MTLLoadAction, MTLPixelFormat, MTLPrimitiveType, MTLRenderCommandEncoder,
    MTLRenderPassDescriptor, MTLRenderPipelineDescriptor, MTLRenderPipelineState, MTLStorageMode,
    MTLStoreAction, MTLTexture, MTLTextureDescriptor, MTLTextureUsage,
};
use objc2_quartz_core::{CAMetalDrawable, CAMetalLayer};

use crate::native_api::{
    CameraActivation, CameraAdmission, CameraDisplayObserver, CameraFrameAdmission, CameraOrder,
    CameraPose, CameraPresentation, PresentedFrameCallback, SceneDrawableGate, SceneDrawableLease,
    CAMERA_EVENT_CLOCK_MARGIN_MS,
};
use crate::render::background::{camera_grid, pixel_grid_presence};
use crate::render::{BackgroundState, RenderState};

use super::{encode_copy, observe_presented, SendLayer};

// Leave the scene renderer the first refresh. Once a second refresh is at
// risk, a camera update can use completed pixels while the scene catches up.
const FRESH_FRAME_HEAD_START: Duration = Duration::from_millis(24);
const CAMERA_COMMIT_HEAD_START: Duration = Duration::from_millis(9);
// One texture holds the latest completed scene while the next copy lands in
// the other. Exact frames never read either: they present the screen itself.
const MAX_SNAPSHOT_TEXTURES: usize = 2;
// After this long without a rendered frame, release the spare texture. The
// latest scene stays available as the projection source.
const SNAPSHOT_IDLE_RECLAIM: Duration = Duration::from_secs(1);
// Exact frames are copied for projection only this long after camera input.
const CAMERA_INPUT_LIVE: Duration = Duration::from_secs(1);

struct Texture(Retained<ProtocolObject<dyn MTLTexture>>);

// The producer holds a dedicated copy target until the command buffer
// completes. After publication the consumer may only sample it. The producer
// cannot write into it again until the last consumer command has completed.
unsafe impl Send for Texture {}
unsafe impl Sync for Texture {}

struct ReadyFrame {
    texture: Arc<Texture>,
    snapshot: SceneSnapshot,
    background: Option<BackgroundState>,
    fixed_chrome: bool,
    observer: Option<Arc<SceneObserver>>,
}

struct SceneObserver(Mutex<Option<PresentedFrameCallback>>);

impl SceneObserver {
    fn take(&self) -> Option<PresentedFrameCallback> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).take()
    }
}

/// Whether two poses describe the same backing surface.
fn same_surface(a: CameraPose, b: CameraPose) -> bool {
    let (a, b) = (a.viewport(), b.viewport());
    (a.surface_w, a.surface_h, a.dpr) == (b.surface_w, b.surface_h, b.dpr)
}

fn compatible_camera_projection(source: CameraPose, next: CameraPose, fixed_chrome: bool) -> bool {
    let source_scale = source.viewport().scale;
    let next_scale = next.viewport().scale;
    // Zooming a baked selection outline or pixel grid changes its device width.
    // Keep the exact scene on these zooms. Translation preserves those widths.
    source_scale == next_scale
        || (!fixed_chrome
            && pixel_grid_presence(source_scale) <= 0.
            && pixel_grid_presence(next_scale) <= 0.)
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

    fn native_motion_after(self, snapshot: SceneSnapshot) -> bool {
        self.order.native_tail
            && self.pose != snapshot.pose
            && self
                .native_frontier_ms
                .zip(snapshot.event_ms)
                .is_some_and(|(frontier, exact)| frontier + CAMERA_EVENT_CLOCK_MARGIN_MS >= exact)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum OutputKind {
    Exact,
    Projection { revision: u64 },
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
    next_submission: u64,
}

impl OutputHistory {
    fn permits(&self, output: FrameOutput, latest: Option<ProjectionRequest>) -> bool {
        use OutputKind::{Exact, Projection};
        let scope = output.snapshot.scope;
        let latest = latest.filter(|latest| latest.scope == scope);
        if self.last_exact.is_some_and(|(exact, _)| {
            exact.scope == scope && exact.ordinal > output.snapshot.ordinal
        }) {
            return false;
        }
        if let Some((previous, status)) = self.last_submission {
            if previous.output.snapshot.scope == scope {
                // Cancellation may restore the exact pose underlying a native tail. It
                // cannot restore an older editor intent after a newer one was submitted.
                let cancels_tail = output.kind == Exact
                    && previous.output.order.native_tail
                    && previous.output.order.intent == output.order.intent
                    && latest.is_none_or(|latest| latest.order <= output.order);
                // Native input can return to the acknowledged camera while its
                // exact scene is still rendering. The mailbox revision orders
                // those projections even when the native tail becomes empty.
                let advances_projection = previous.output.order.intent == output.order.intent
                    && matches!(
                        (previous.output.kind, output.kind),
                        (Projection { revision: before }, Projection { revision: after })
                            if after > before
                    );
                if previous.output.order > output.order && !(cancels_tail || advances_projection) {
                    return false;
                }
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
                latest.order <= output.order && !latest.native_motion_after(output.snapshot)
            }),
            Projection { revision } => latest.is_some_and(|latest| {
                latest.revision == revision
                    && latest.order == output.order
                    && (output.order >= output.snapshot.order
                        || latest.native_motion_after(output.snapshot))
            }),
        }
    }

    fn projection(
        &self,
        snapshot: SceneSnapshot,
        request: ProjectionRequest,
        fixed_chrome: bool,
    ) -> Option<[f32; 3]> {
        let output = FrameOutput::projection(snapshot, request);
        if !self.permits(output, Some(request))
            || !compatible_camera_projection(snapshot.pose, request.pose, fixed_chrome)
        {
            return None;
        }
        let visible = self
            .last_submission
            .filter(|(_, status)| *status == SubmissionStatus::Pending)
            .map(|(pending, _)| pending)
            .or(self.last_shown)
            .filter(|output| output.output.snapshot.scope == snapshot.scope);
        if visible.is_some_and(|previous| {
            previous.output.snapshot.ordinal == snapshot.ordinal
                && previous.output.pose == request.pose
        }) {
            return None;
        }
        if request.pose == snapshot.pose {
            return Some([1., 0., 0.]);
        }
        request.pose.projection_from(snapshot.pose)
    }

    fn submit(&mut self, output: FrameOutput) -> Submission {
        let retried = self.last_submission.is_some_and(|(previous, status)| {
            previous.output == output && status == SubmissionStatus::Skipped
        });
        self.next_submission += 1;
        let submission = Submission {
            output,
            ordinal: self.next_submission,
            retried,
        };
        self.last_submission = Some((submission, SubmissionStatus::Pending));
        if output.kind == OutputKind::Exact {
            self.last_exact = Some((output.snapshot, Instant::now()));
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
    last_demand: Option<Instant>,
}

impl SnapshotPool {
    fn wanted_slot(&mut self) -> Option<TextureShape> {
        let wanted = self.wanted;
        self.slots
            .retain(|(shape, texture)| Some(*shape) == wanted || Arc::strong_count(texture) > 1);
        wanted.filter(|_| wanted != self.unavailable && self.slots.len() < MAX_SNAPSHOT_TEXTURES)
    }

    /// Release every texture nothing reads once frames stop. Returns how long
    /// to wait before checking again, or `None` when nothing is held for reuse.
    fn reclaim_idle(&mut self, now: Instant) -> Option<Duration> {
        self.wanted?;
        let idle = now.saturating_duration_since(self.last_demand.unwrap_or(now));
        if idle < SNAPSHOT_IDLE_RECLAIM {
            return Some(SNAPSHOT_IDLE_RECLAIM - idle);
        }
        // The published scene and any in-flight copy or sample keep a lease.
        self.wanted = None;
        self.unavailable = None;
        self.slots.retain(|(_, texture)| Arc::strong_count(texture) > 1);
        None
    }
}

/// Orders drawable submissions from the render and presenter queues.
struct PresentChain(Retained<ProtocolObject<dyn MTLSharedEvent>>);

// SAFETY: Metal events are thread-safe; both queues only encode waits and signals.
unsafe impl Send for PresentChain {}
unsafe impl Sync for PresentChain {}

/// Presents drawables in submission order. The event chain orders the GPU
/// work, but a drawable is handed to Core Animation when its command buffer
/// is scheduled, and each queue schedules on its own: a backed-up scene queue
/// would present exact frame N after a camera frame N + 1, and the display
/// would show the camera stepping back. Each submission is released once
/// scheduled and presented only after every earlier one.
struct PresentOrder<T> {
    presented_through: u64,
    released: std::collections::BTreeMap<u64, Option<T>>,
}

impl<T> Default for PresentOrder<T> {
    fn default() -> Self {
        Self {
            presented_through: 0,
            released: Default::default(),
        }
    }
}

impl<T> PresentOrder<T> {
    /// Release submission `ordinal` (`None` when it has nothing to show) and
    /// present every submission now unblocked, in order. A repeated release
    /// keeps the first.
    fn release(&mut self, ordinal: u64, item: Option<T>, mut present: impl FnMut(T)) {
        if ordinal <= self.presented_through {
            return;
        }
        self.released.entry(ordinal).or_insert(item);
        while let Some(item) = self.released.remove(&(self.presented_through + 1)) {
            self.presented_through += 1;
            if let Some(item) = item {
                present(item);
            }
        }
    }
}

struct PendingDrawable(Retained<ProtocolObject<dyn MTLDrawable>>);

// SAFETY: a drawable may be presented from any thread; Metal does so itself
// from the scheduled handler `presentDrawable:` installs.
unsafe impl Send for PendingDrawable {}

enum SubmitOutcome {
    Submitted,
    Refused,
    Failed,
}

#[derive(Default)]
struct Shared {
    camera: Arc<CameraPresentation>,
    stopped: AtomicBool,
    frames: Mutex<PublishedFrames>,
    snapshots: Mutex<SnapshotPool>,
    observer: Mutex<Option<CameraDisplayObserver>>,
    admission: OnceLock<CameraAdmission>,
    /// Whether the render thread may take a drawable without waiting.
    drawable_gate: OnceLock<SceneDrawableGate>,
    pipeline: OnceLock<Option<ProjectionPipeline>>,
    chain: OnceLock<PresentChain>,
    order: Mutex<PresentOrder<PendingDrawable>>,
    /// Held across `nextDrawable`: the layer hands out drawables to one
    /// thread at a time.
    drawable_turn: Mutex<()>,
    /// The queue the scene renders on, so a copy of its screen lands before
    /// the next frame draws over it.
    scene_queue: OnceLock<SceneQueue>,
    /// The last exact scene, presented without a copy, while the screen
    /// still holds it.
    idle_screen: Mutex<Option<IdleScreen>>,
}

struct SceneQueue(Retained<ProtocolObject<dyn MTLCommandQueue>>);

// SAFETY: Metal command queues are thread-safe.
unsafe impl Send for SceneQueue {}
unsafe impl Sync for SceneQueue {}

/// An exact scene still on the screen. Copying it is valid until the render
/// thread takes it back at the start of its next frame: both sides hold the
/// `idle_screen` lock and the copy is committed on the scene queue, ahead of
/// every command of that frame.
struct IdleScreen {
    source: Retained<ProtocolObject<dyn MTLTexture>>,
    snapshot: SceneSnapshot,
    background: Option<BackgroundState>,
    fixed_chrome: bool,
}

// SAFETY: the screen texture is only read by a copy, under the lock above.
unsafe impl Send for IdleScreen {}

impl PublishedFrames {
    /// The readiness observer of a ready frame a newer exact frame replaced
    /// on screen. Its retry can never be shown, and until it reports, its
    /// display credit holds a drawable: a later frame would get no lease and
    /// take the copy path. An observer a submission in flight still holds
    /// (`exact_observer`) is left to that submission's receipt.
    fn superseded_observer(&self) -> Option<PresentedFrameCallback> {
        let ready = self.ready.as_ref()?;
        let (exact, _) = self.output.last_exact?;
        if exact.scope != ready.snapshot.scope || exact.ordinal <= ready.snapshot.ordinal {
            return None;
        }
        let observer = ready.observer.as_ref()?;
        (Arc::strong_count(observer) == 1)
            .then(|| observer.take())
            .flatten()
    }
}

#[derive(Default)]
struct PublishedFrames {
    ready: Option<Arc<ReadyFrame>>,
    output: OutputHistory,
    retired_through: u64,
}

struct OutputCandidate {
    source: Arc<ReadyFrame>,
    output: FrameOutput,
    projection: Option<[f32; 3]>,
    last_exact_at: Option<Instant>,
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

    fn candidate(&self, allow_preview: bool) -> Option<OutputCandidate> {
        let scope = self.camera.ready_output_scope()?;
        let latest = ProjectionRequest::latest(&self.camera).filter(|latest| latest.scope == scope);
        let frames = self.frames.lock().unwrap_or_else(|e| e.into_inner());
        let source = frames
            .ready
            .as_ref()
            .filter(|frame| frame.snapshot.scope == scope)?;
        let exact = FrameOutput::exact(source.snapshot, latest);
        if frames.output.permits(exact, latest) {
            return Some(OutputCandidate {
                source: Arc::clone(source),
                output: exact,
                projection: None,
                last_exact_at: None,
            });
        }
        if !allow_preview || source.background.is_none() {
            return None;
        }
        let latest = latest?;
        let transform = frames
            .output
            .projection(source.snapshot, latest, source.fixed_chrome)?;
        Some(OutputCandidate {
            source: Arc::clone(source),
            output: FrameOutput::projection(source.snapshot, latest),
            projection: Some(transform),
            last_exact_at: frames
                .output
                .last_exact
                .filter(|(exact, _)| exact.scope == scope)
                .map(|(_, at)| at),
        })
    }

    /// Both presenting threads take drawables from the layer one at a time.
    /// The worker waits for its turn, and may wait for a drawable, on its own
    /// thread. The render thread asks only under a drawable lease, so its own
    /// request returns at once, and never waits for the turn: while the
    /// worker holds it the render thread gets `None` and the frame takes the
    /// hand-off path, exactly as without a lease.
    fn next_drawable(
        &self,
        layer: &CAMetalLayer,
        render_thread: bool,
    ) -> Option<Retained<ProtocolObject<dyn CAMetalDrawable>>> {
        let _turn = if render_thread {
            match self.drawable_turn.try_lock() {
                Ok(turn) => turn,
                Err(std::sync::TryLockError::Poisoned(poisoned)) => poisoned.into_inner(),
                Err(std::sync::TryLockError::WouldBlock) => return None,
            }
        } else {
            self.drawable_turn.lock().unwrap_or_else(|e| e.into_inner())
        };
        layer.nextDrawable()
    }

    /// `Some` when the render thread may take a drawable, with the lease that
    /// keeps it free. Without a gate (no display pacing) it acquires as before.
    fn scene_drawable_lease(&self) -> Option<Option<SceneDrawableLease>> {
        match self.drawable_gate.get() {
            Some(gate) => gate().map(Some),
            None => Some(None),
        }
    }

    /// Whether an exact frame would be shown now. A later camera can still
    /// refuse it at submission.
    fn admits_exact(&self, snapshot: SceneSnapshot) -> bool {
        let latest =
            ProjectionRequest::latest(&self.camera).filter(|latest| latest.scope == snapshot.scope);
        let frames = self.frames.lock().unwrap_or_else(|e| e.into_inner());
        snapshot.ordinal > frames.retired_through
            && frames
                .output
                .permits(FrameOutput::exact(snapshot, latest), latest)
    }

    /// Validate and submit one output under the frame lock. The command buffer
    /// waits for the previous submission and signals its own ordinal before the
    /// lock is released, so the GPU chain never waits for an uncommitted value.
    #[allow(clippy::too_many_arguments)]
    fn submit_output(
        self: &Arc<Self>,
        queue: &ProtocolObject<dyn MTLCommandQueue>,
        drawable: Retained<ProtocolObject<dyn CAMetalDrawable>>,
        output: impl FnOnce(Option<ProjectionRequest>) -> FrameOutput,
        encode: impl FnOnce(&ProtocolObject<dyn MTLCommandBuffer>, &ProtocolObject<dyn MTLTexture>) -> bool,
        retain: Option<Arc<ReadyFrame>>,
        exact_observer: Option<Arc<SceneObserver>>,
        preview_observer: Option<PresentedFrameCallback>,
    ) -> SubmitOutcome {
        let Some(command) = queue.commandBuffer() else {
            return SubmitOutcome::Failed;
        };
        // Register the display callback before taking the frame lock. Core
        // Animation may run a drawable's presented handler inside `present`,
        // under its own lock, and the receipt then takes the frame lock: adding
        // a handler while holding the frame lock would invert the two.
        let presentable: Retained<ProtocolObject<dyn MTLDrawable>> = (&drawable).into();
        let receipt_slot: Arc<Mutex<Option<OutputReceipt>>> = Arc::new(Mutex::new(None));
        {
            let receipt_slot = Arc::clone(&receipt_slot);
            observe_presented(
                &presentable,
                Some(Box::new(move |time| {
                    let receipt = receipt_slot.lock().unwrap_or_else(|e| e.into_inner()).take();
                    if let Some(mut receipt) = receipt {
                        receipt.shown_at = Some(time);
                    }
                })),
            );
        }
        let mut frames = self.frames.lock().unwrap_or_else(|e| e.into_inner());
        let latest = ProjectionRequest::latest(&self.camera);
        let output = output(latest);
        if self.stopped.load(Ordering::Acquire)
            || output.snapshot.ordinal <= frames.retired_through
            || self.camera.ready_output_scope() != Some(output.snapshot.scope)
            || !frames.output.permits(output, latest)
        {
            // A refused retry of the ready frame releases its own lease first.
            drop(exact_observer);
            let superseded = frames.superseded_observer();
            drop(frames);
            drop(superseded);
            return SubmitOutcome::Refused;
        }
        let submission = frames.output.submit(output);
        let chain = self.chain.get();
        if let Some(chain) = chain {
            command.encodeWaitForEvent_value(ProtocolObject::from_ref(&*chain.0), submission.ordinal - 1);
        }
        let drew = encode(&command, &drawable.texture());
        if let Some(chain) = chain {
            command.encodeSignalEvent_value(ProtocolObject::from_ref(&*chain.0), submission.ordinal);
        }
        if !drew {
            // The signal still has to reach the GPU for later submissions,
            // and later presents must not wait for this one.
            command.commit();
            frames.output.complete(submission, false);
            drop(frames);
            self.release_present(submission.ordinal, None);
            return SubmitOutcome::Failed;
        }
        if let Some(retained_frame) = retain {
            let retain_frame =
                block2::RcBlock::new(move |_: NonNull<ProtocolObject<dyn MTLCommandBuffer>>| {
                    // The ring cannot recycle this sampled input before GPU completion.
                    let _retained = &retained_frame;
                });
            unsafe { command.addCompletedHandler(block2::RcBlock::as_ptr(&retain_frame)) };
        }
        *receipt_slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(OutputReceipt {
            shared: Arc::downgrade(self),
            submission,
            exact_observer,
            preview_observer,
            shown_at: None,
        });
        // Released when scheduled, as `presentDrawable:` would present it;
        // completion releases a buffer that never reports scheduling.
        let ordinal = submission.ordinal;
        let pending = Arc::new(Mutex::new(Some(PendingDrawable(presentable))));
        let release = {
            let shared = Arc::clone(self);
            let event = chain.map(|chain| chain.0.clone());
            block2::RcBlock::new(move |command: NonNull<ProtocolObject<dyn MTLCommandBuffer>>| {
                // A buffer that failed before its signal must not stall later presents.
                if let Some(event) = &event {
                    if unsafe { command.as_ref() }.status() == MTLCommandBufferStatus::Error
                        && event.signaledValue() < ordinal
                    {
                        event.setSignaledValue(ordinal);
                    }
                }
                let drawable = pending.lock().unwrap_or_else(|e| e.into_inner()).take();
                shared.release_present(ordinal, drawable);
            })
        };
        unsafe {
            command.addScheduledHandler(block2::RcBlock::as_ptr(&release));
            command.addCompletedHandler(block2::RcBlock::as_ptr(&release));
        }
        command.commit();
        let superseded = frames.superseded_observer();
        drop(frames);
        // Reported unshown outside the frame lock, like any receipt.
        drop(superseded);
        // The display callback, or the drawable's release, now owns the receipt.
        drop(receipt_slot);
        SubmitOutcome::Submitted
    }

    fn release_present(&self, ordinal: u64, drawable: Option<PendingDrawable>) {
        self.order
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .release(ordinal, drawable, |drawable| drawable.0.present());
    }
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
            let current = !shared.stopped.load(Ordering::Acquire)
                && self.submission.output.snapshot.ordinal > frames.retired_through
                && shared.camera.ready_output_scope()
                    == Some(self.submission.output.snapshot.scope);
            if current {
                frames
                    .output
                    .complete(self.submission, self.shown_at.is_some());
            }
            current
        };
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
        // A skipped attempt left the observer for its retry. A newer exact
        // frame already submitted makes that retry impossible.
        drop(self.exact_observer.take());
        let superseded = shared
            .frames
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .superseded_observer();
        drop(superseded);
        shared.camera.wake();
    }
}

/// A rendered scene, before the render thread presents it.
pub(super) struct PreparedScene {
    source: Retained<ProtocolObject<dyn MTLTexture>>,
    snapshot: SceneSnapshot,
    background: Option<BackgroundState>,
    fixed_chrome: bool,
    admitted: bool,
    /// Held until the present is submitted (the scene is dropped after it).
    _lease: Option<SceneDrawableLease>,
    drawable: Option<Retained<ProtocolObject<dyn CAMetalDrawable>>>,
    slot: Option<SnapshotSlot>,
}

/// A snapshot texture, and the readiness observer of the ready frame whose
/// texture it took (`snapshot_slot`). That frame was superseded by the scene
/// being copied, not lost: its observer is held until the newer frame was
/// observed, so the pacing does not take it for the latest pose and redraw it.
pub(super) struct SnapshotSlot {
    texture: Arc<Texture>,
    _superseded: Option<Arc<SceneObserver>>,
}

/// A copy of a presented scene that becomes the projection source once it completes.
struct SnapshotCopy {
    command: Retained<ProtocolObject<dyn MTLCommandBuffer>>,
    frame: ReadyFrame,
}

impl Shared {
    /// A free snapshot texture of the source's shape.
    ///
    /// A `render_demand` copies the scene the render thread just drew, which
    /// is newer than any ready frame. It waits for the two bookkeeping locks
    /// (each held only for bounded work, never across a GPU or drawable
    /// wait) rather than dropping the frame, and once the pool is full it
    /// reuses an unleased ready frame that copy supersedes. A frame handed to
    /// the worker therefore always finds a texture in steady state, with two
    /// textures: one the worker is presenting, one for the newest copy. After
    /// a failed allocation only a render demand asks the worker to try again:
    /// the worker's own idle copy asking would wake it straight back into the
    /// same failure, spinning while camera input is live.
    fn snapshot_slot(
        &self,
        source: &ProtocolObject<dyn MTLTexture>,
        render_demand: bool,
    ) -> Option<SnapshotSlot> {
        let shape = TextureShape::of(source);
        // The worker allocates independently and never waits for the pool.
        let mut pool = if render_demand {
            self.snapshots.lock().unwrap_or_else(|e| e.into_inner())
        } else {
            self.snapshots.try_lock().ok()?
        };
        pool.last_demand = Some(Instant::now());
        if pool.wanted != Some(shape) {
            pool.wanted = Some(shape);
            pool.unavailable = None;
            self.camera.wake();
        }
        let available = pool
            .slots
            .iter()
            .find(|(size, texture)| *size == shape && Arc::strong_count(texture) == 1)
            .map(|(_, texture)| Arc::clone(texture));
        if let Some(texture) = available {
            return Some(SnapshotSlot {
                texture,
                _superseded: None,
            });
        }
        let exhausted = pool.unavailable == Some(shape);
        let full = pool.slots.iter().filter(|(size, _)| *size == shape).count()
            >= MAX_SNAPSHOT_TEXTURES;
        let supersedes = render_demand && full;

        // This is the only path that needs both locks. Hold the pool first,
        // then try the frame store so the render thread never waits for it.
        // Once the ready frame is removed, only the ring and this copy may
        // own its texture. A candidate or GPU command still sampling it owns
        // a ReadyFrame lease and prevents recycling. A ready frame older than
        // the last exact frame can never be projected again, so its texture
        // is reused before a new one is allocated.
        let frames = if render_demand {
            Some(self.frames.lock().unwrap_or_else(|e| e.into_inner()))
        } else {
            self.frames.try_lock().ok()
        };
        let retired = frames.and_then(|mut frames| {
            let ready = frames.ready.as_ref()?;
            let stale = frames.output.last_exact.is_some_and(|(exact, _)| {
                exact.scope == ready.snapshot.scope && exact.ordinal > ready.snapshot.ordinal
            });
            if !(exhausted || stale || supersedes) {
                return None;
            }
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
            return Some(SnapshotSlot {
                texture: Arc::clone(&retired.texture),
                _superseded: retired.observer.clone(),
            });
        }
        if !(exhausted && render_demand) {
            return None;
        }

        // If no compatible texture is safe to reuse, the next render demand
        // can still recover from a transient allocation failure.
        pool.unavailable = None;
        drop(pool);
        self.camera.wake();
        None
    }

    /// Publish a snapshot once its copy has completed on the GPU.
    fn publish(self: &Arc<Self>, copy: SnapshotCopy) {
        let SnapshotCopy { command, frame } = copy;
        let frame = Arc::new(frame);
        let shared = Arc::clone(self);
        let on_complete = block2::RcBlock::new(
            move |command: NonNull<ProtocolObject<dyn MTLCommandBuffer>>| {
                // SAFETY: the completion block receives Metal's live command buffer.
                if unsafe { command.as_ref() }.status() != MTLCommandBufferStatus::Completed {
                    return;
                }
                let retired = {
                    let mut frames = shared.frames.lock().unwrap_or_else(|e| e.into_inner());
                    // A newer exact frame already submitted supersedes the
                    // copy: it can neither be retried nor projected.
                    let superseded = frames.output.last_exact.is_some_and(|(exact, _)| {
                        exact.scope == frame.snapshot.scope
                            && exact.ordinal > frame.snapshot.ordinal
                    });
                    if superseded
                        || frame.snapshot.ordinal <= frames.retired_through
                        || shared.camera.ready_output_scope() != Some(frame.snapshot.scope)
                        || frames
                            .ready
                            .as_ref()
                            .is_some_and(|ready| ready.snapshot.ordinal >= frame.snapshot.ordinal)
                    {
                        return;
                    }
                    frames.ready.replace(Arc::clone(&frame))
                };
                drop(retired);
                shared.camera.wake();
            },
        );
        // The block owns the target texture until Metal is done writing it.
        unsafe { command.addCompletedHandler(block2::RcBlock::as_ptr(&on_complete)) };
        command.commit();
    }

    /// Copy the last uncopied exact scene for a camera that has nothing to
    /// project. The scene renderer copies only while camera input is live, so
    /// a gesture that starts after a quiet spell finds no copy of the frame on
    /// screen; this takes it from the screen before the next frame draws.
    ///
    /// Only while camera input is live: the last pose outlives the gesture,
    /// and an idle frame copied for it would cost a full-screen pass per frame.
    fn copy_idle_screen(self: &Arc<Self>, latest: Option<ProjectionRequest>) -> bool {
        if !self.camera.input_within(CAMERA_INPUT_LIVE) {
            return false;
        }
        let mut idle = self.idle_screen.lock().unwrap_or_else(|e| e.into_inner());
        let Some(screen) = idle.as_ref() else {
            return false;
        };
        // A copy of another scope or surface size could never be projected.
        if latest.is_none_or(|latest| {
            latest.scope != screen.snapshot.scope || !same_surface(latest.pose, screen.snapshot.pose)
        }) {
            return false;
        }
        let Some(queue) = self.scene_queue.get() else {
            return false;
        };
        // Without a free texture the worker allocates one and comes back.
        let Some(slot) = self.snapshot_slot(&screen.source, false) else {
            return false;
        };
        // A failed copy leaves the scene to the next attempt.
        let copied = self.copy_screen(&queue.0, screen, slot.texture);
        if copied {
            *idle = None;
        }
        copied
    }

    fn copy_screen(
        self: &Arc<Self>,
        queue: &ProtocolObject<dyn MTLCommandQueue>,
        screen: &IdleScreen,
        slot: Arc<Texture>,
    ) -> bool {
        let Some(command) = queue.commandBuffer() else {
            return false;
        };
        if !encode_copy(&command, &screen.source, &slot.0) {
            return false;
        }
        self.publish(SnapshotCopy {
            command,
            frame: ReadyFrame {
                texture: slot,
                snapshot: screen.snapshot,
                background: screen.background,
                fixed_chrome: screen.fixed_chrome,
                observer: None,
            },
        });
        true
    }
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
        scene_queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
    ) -> Option<Self> {
        let device = queue.device();
        let shared = Arc::new(Shared::default());
        let _ = shared.scene_queue.set(SceneQueue(scene_queue));
        // Without the chain the two queues could show frames out of order.
        let _ = shared.chain.set(PresentChain(device.newSharedEvent()?));
        let worker_state = Arc::clone(&shared);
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

    pub(super) fn begin_frame(&mut self) -> bool {
        let Some(scope) = self.shared.camera.ready_output_scope() else {
            self.active_frame = None;
            return false;
        };
        self.ordinal += 1;
        self.active_frame = Some((scope, self.ordinal));
        // This frame draws over the screen. Keep the scene it shows if a
        // camera may want to project it.
        let idle = self
            .shared
            .idle_screen
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take();
        if let (Some(screen), Some(queue)) = (idle, self.shared.scene_queue.get()) {
            if self.shared.camera.input_within(CAMERA_INPUT_LIVE) {
                if let Some(slot) = self.shared.snapshot_slot(&screen.source, true) {
                    self.shared.copy_screen(&queue.0, &screen, slot.texture);
                }
            }
        }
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

    pub(super) fn set_drawable_gate(&self, gate: SceneDrawableGate) {
        let _ = self.shared.drawable_gate.set(gate);
    }

    pub(super) fn discard_derived_resources(&mut self) {
        self.active_frame = None;
        let retired = {
            let mut frames = self.shared.frames.lock().unwrap_or_else(|e| e.into_inner());
            frames.retired_through = self.ordinal;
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
        let idle = self
            .shared
            .idle_screen
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take();
        // Metal commands keep their own texture references until completion.
        drop(idle);
        drop(retired);
        drop(snapshots);
        self.shared.camera.wake();
    }

    /// Stamp the rendered scene and take what presenting it needs: a drawable
    /// when the exact frame would be shown, and a snapshot slot when a later
    /// camera may project it. `None` only when neither could be had.
    pub(super) fn prepare_scene(
        &mut self,
        layer: &CAMetalLayer,
        source: Retained<ProtocolObject<dyn MTLTexture>>,
        state: &RenderState,
    ) -> Option<PreparedScene> {
        let (scope, ordinal) = self.active_frame.take()?;
        if self.shared.camera.ready_output_scope() != Some(scope) {
            return None;
        }
        let (view, background, fixed_chrome) = state.screen_capture_camera();
        let (intent, event_ms) = state.screen_capture_camera_stamp(scope.0);
        let snapshot = SceneSnapshot {
            scope,
            ordinal,
            pose: CameraPose::from_viewport(view),
            order: CameraOrder::exact(intent),
            event_ms,
        };
        let admitted = self.shared.admits_exact(snapshot);
        // The render thread waits in `nextDrawable` only for a drawable that is
        // certainly free. Otherwise the frame is presented by the worker from
        // its copy, so a display that holds every drawable (an occluded
        // window, late callbacks) never stalls deltas, reads and exports.
        let lease = admitted.then(|| self.shared.scene_drawable_lease()).flatten();
        let drawable = lease
            .as_ref()
            .and_then(|_| self.shared.next_drawable(layer, true))
            .filter(|drawable| TextureShape::of(&drawable.texture()) == TextureShape::of(&source));
        let retry = admitted && drawable.is_none();
        // An admitted frame without a drawable keeps a copy to be retried
        // from. Otherwise only a projection can use one, which needs a camera
        // owner and a background; a copy is a full-screen GPU pass, so an idle
        // camera takes none: a projection from an older copy is refused once
        // a newer exact frame was submitted.
        let projectable = scope.0.is_some()
            && background.is_some()
            && self.shared.camera.input_within(CAMERA_INPUT_LIVE);
        let slot = (retry || projectable)
            .then(|| self.shared.snapshot_slot(&source, true))
            .flatten();
        if admitted && drawable.is_none() && slot.is_none() {
            return None;
        }
        Some(PreparedScene {
            source,
            snapshot,
            background,
            fixed_chrome,
            admitted,
            _lease: drawable.as_ref().and(lease.flatten()),
            drawable,
            slot,
        })
    }

    /// Present the exact scene straight from the screen on the scene queue.
    pub(super) fn present_scene(
        &self,
        queue: &ProtocolObject<dyn MTLCommandQueue>,
        scene: &mut PreparedScene,
        observer: Option<PresentedFrameCallback>,
    ) -> PresentedScene {
        let observer =
            observer.map(|observer| Arc::new(SceneObserver(Mutex::new(Some(observer)))));
        let Some(drawable) = scene.drawable.take() else {
            // A refused frame is superseded by a newer camera. An admitted one
            // without a drawable can still be retried from its snapshot.
            return PresentedScene {
                observer,
                shown: !scene.admitted,
            };
        };
        let snapshot = scene.snapshot;
        let source = &scene.source;
        let outcome = self.shared.submit_output(
            queue,
            drawable,
            |latest| {
                FrameOutput::exact(snapshot, latest.filter(|latest| latest.scope == snapshot.scope))
            },
            |command, target| encode_copy(command, source, target),
            None,
            observer.clone(),
            None,
        );
        PresentedScene {
            observer,
            shown: !matches!(outcome, SubmitOutcome::Failed),
        }
    }

    /// Copy the presented scene for later projection or a skipped-frame retry.
    /// The copy follows the present on the same queue and is off its latency
    /// path. `true` when the copy was submitted.
    pub(super) fn retain_scene(
        &self,
        queue: &ProtocolObject<dyn MTLCommandQueue>,
        scene: PreparedScene,
        presented: PresentedScene,
    ) -> bool {
        let mut idle = self.shared.idle_screen.lock().unwrap_or_else(|e| e.into_inner());
        // The observer of a ready frame this copy superseded reports with
        // this function's end, after the scene's own frame was observed.
        let Some(SnapshotSlot {
            texture,
            _superseded,
        }) = scene.slot
        else {
            // Uncopied, the scene stays copyable until the next frame starts.
            *idle = (scene.snapshot.scope.0.is_some() && scene.background.is_some()).then(|| {
                IdleScreen {
                    source: scene.source,
                    snapshot: scene.snapshot,
                    background: scene.background,
                    fixed_chrome: scene.fixed_chrome,
                }
            });
            return false;
        };
        *idle = None;
        drop(idle);
        let Some(command) = queue.commandBuffer() else {
            return false;
        };
        if !encode_copy(&command, &scene.source, &texture.0) {
            return false;
        }
        self.shared.publish(SnapshotCopy {
            command,
            frame: ReadyFrame {
                texture,
                snapshot: scene.snapshot,
                background: scene.background,
                fixed_chrome: scene.fixed_chrome,
                observer: presented.observer,
            },
        });
        true
    }

}

#[cfg(test)]
impl CameraPresenter {
    /// Snapshot textures the pool holds, leased or not.
    pub(super) fn snapshot_textures(&self) -> usize {
        self.shared.snapshots.lock().unwrap().slots.len()
    }

    /// The last submitted output's ordinal and whether it was an exact frame.
    pub(super) fn last_submission(&self) -> Option<(u64, bool)> {
        let frames = self.shared.frames.lock().unwrap();
        frames
            .output
            .last_submission
            .map(|(submission, _)| (submission.ordinal, submission.output.kind == OutputKind::Exact))
    }

    /// The scene ordinal of the last submitted exact frame.
    pub(super) fn last_exact_ordinal(&self) -> Option<u64> {
        let frames = self.shared.frames.lock().unwrap();
        frames.output.last_exact.map(|(exact, _)| exact.ordinal)
    }

    /// The ordinal of the published projection source, if any.
    /// Hold the drawable turn on another thread, as the worker does while it
    /// acquires, until the returned sender is dropped.
    pub(super) fn hold_drawable_turn(&self) -> std::sync::mpsc::Sender<()> {
        let shared = Arc::clone(&self.shared);
        let (release, released) = std::sync::mpsc::channel::<()>();
        let (held, holding) = std::sync::mpsc::channel();
        thread::spawn(move || {
            let _turn = shared.drawable_turn.lock().unwrap();
            held.send(()).unwrap();
            let _ = released.recv();
        });
        holding.recv().unwrap();
        release
    }

    pub(super) fn ready_ordinal(&self) -> Option<u64> {
        let frames = self.shared.frames.lock().unwrap();
        frames.ready.as_ref().map(|ready| ready.snapshot.ordinal)
    }
}

/// The exact present's outcome, carried to the snapshot that can retry it.
pub(super) struct PresentedScene {
    observer: Option<Arc<SceneObserver>>,
    shown: bool,
}

impl PresentedScene {
    /// The frame was submitted, or a newer camera superseded it.
    pub(super) fn shown(&self) -> bool {
        self.shown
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
    [scale, x, y]: [f32; 3],
) -> Option<()> {
    let background = frame.background.as_ref()?;
    let pass = MTLRenderPassDescriptor::renderPassDescriptor();
    // SAFETY: the Metal attachment table always has index zero.
    let attachment = unsafe { pass.colorAttachments().objectAtIndexedSubscript(0) };
    attachment.setTexture(Some(target));
    attachment.setLoadAction(MTLLoadAction::DontCare);
    attachment.setStoreAction(MTLStoreAction::Store);
    let encoder = command.renderCommandEncoderWithDescriptor(&pass)?;
    let rgba = |rgb: u32| {
        let channel = |shift: u32| ((rgb >> shift) & 255) as f32 / 255.;
        [channel(16), channel(8), channel(0), 1.]
    };
    let grid = camera_grid(background, &pose.viewport());
    let uniform = [
        [scale, x, y, 0.],
        rgba(background.bg_color),
        rgba(background.dot_color),
        grid.dots,
        grid.pixels,
        [grid.opacity[0], grid.opacity[1], 0., 0.],
    ];
    encoder.setRenderPipelineState(pipeline);
    // SAFETY: the shader reads six float4s; Metal copies the bytes now.
    unsafe {
        encoder.setFragmentBytes_length_atIndex(
            NonNull::from(&uniform).cast(),
            size_of_val(&uniform),
            0,
        );
        encoder.setFragmentTexture_atIndex(Some(&frame.texture.0), 0);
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
    fn present(
        &self,
        shared: &Arc<Shared>,
        preview_admitted: bool,
        pipeline: Option<&ProtocolObject<dyn MTLRenderPipelineState>>,
        camera_observer: Option<PresentedFrameCallback>,
    ) -> PresentResult {
        // SAFETY: this worker and the render thread take drawables from the
        // layer only through `Shared::next_drawable`.
        let layer = unsafe { self.layer.as_raw_unchecked() };
        let Some(drawable) = shared.next_drawable(layer, false) else {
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
        let frame = Arc::clone(&candidate.source);
        if TextureShape::of(&drawable.texture()) != TextureShape::of(&frame.texture.0) {
            return PresentResult::Unavailable;
        }
        let (exact_observer, preview_observer) = match candidate.output.kind {
            OutputKind::Exact => (frame.observer.clone(), None),
            OutputKind::Projection { .. } => (None, camera_observer),
        };
        let output = candidate.output;
        let projection = candidate.projection;
        drop(candidate);
        let outcome = shared.submit_output(
            &self.queue,
            drawable,
            |_| output,
            |command, target| match projection {
                Some(transform) if transform != [1., 0., 0.] => pipeline.is_some_and(|pipeline| {
                    encode_projection(pipeline, command, target, &frame, output.pose, transform)
                        .is_some()
                }),
                _ => encode_copy(command, &frame.texture.0, target),
            },
            Some(Arc::clone(&frame)),
            exact_observer,
            preview_observer,
        );
        match outcome {
            SubmitOutcome::Submitted => PresentResult::Submitted,
            SubmitOutcome::Refused => PresentResult::Superseded,
            SubmitOutcome::Failed => PresentResult::Unavailable,
        }
    }
}

fn run(shared: Arc<Shared>, presentation: &Presentation) {
    let mut pending = None;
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
            pending = None;
            if pipeline.is_some() {
                shared.copy_idle_screen(ProjectionRequest::latest(&shared.camera));
            }
            let recheck = shared
                .snapshots
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .reclaim_idle(Instant::now());
            match recheck {
                Some(after) => thread::park_timeout(after),
                None => thread::park(),
            }
            continue;
        };
        let camera_observer = match candidate.output.kind {
            OutputKind::Exact => None,
            OutputKind::Projection { .. } => {
                let offered = *pending.get_or_insert_with(Instant::now);
                let mut deadline = offered + CAMERA_COMMIT_HEAD_START;
                if let Some(last_exact_at) = candidate.last_exact_at {
                    deadline = deadline.max(last_exact_at + FRESH_FRAME_HEAD_START);
                }
                if let Some(remaining) = deadline.checked_duration_since(Instant::now()) {
                    drop(candidate);
                    thread::park_timeout(remaining);
                    continue;
                }
                let observer: Option<PresentedFrameCallback> = shared
                    .observer
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .clone()
                    .map(|observe| Box::new(move |time| observe(time)) as PresentedFrameCallback);
                match shared.admission.get() {
                    Some(admit) => match admit(observer) {
                        CameraFrameAdmission::Ready(observer) => Some(observer),
                        CameraFrameAdmission::WaitUntil(deadline) => {
                            drop(candidate);
                            thread::park_timeout(
                                deadline.saturating_duration_since(Instant::now()),
                            );
                            continue;
                        }
                    },
                    None => observer,
                }
            }
        };
        let preview_admitted = candidate.projection.is_some();
        drop(candidate);
        match autoreleasepool(|_| {
            presentation.present(&shared, preview_admitted, pipeline, camera_observer)
        }) {
            PresentResult::Submitted => pending = None,
            PresentResult::Superseded => continue,
            PresentResult::Unavailable => thread::park_timeout(FRESH_FRAME_HEAD_START),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCOPE: OutputScope = (Some((1, 21)), 0);

    /// A camera frame scheduled before the exact frame submitted ahead of it
    /// waits for that frame, so Core Animation never shows them reversed.
    #[test]
    fn presents_follow_submission_order_whichever_queue_schedules_first() {
        let mut order = PresentOrder::default();
        let mut shown = Vec::new();
        order.release(2, Some("camera 2"), |item| shown.push(item));
        order.release(4, Some("camera 4"), |item| shown.push(item));
        assert!(shown.is_empty(), "exact 1 was not scheduled yet");
        order.release(1, Some("exact 1"), |item| shown.push(item));
        assert_eq!(shown, ["exact 1", "camera 2"]);
        // A failed submission shows nothing but no longer blocks the next.
        order.release(3, None, |item| shown.push(item));
        assert_eq!(shown, ["exact 1", "camera 2", "camera 4"]);
        // The completion fallback of an already presented frame changes nothing.
        order.release(2, None, |item| shown.push(item));
        order.release(5, Some("exact 5"), |item| shown.push(item));
        order.release(5, None, |item| shown.push(item));
        assert_eq!(shown, ["exact 1", "camera 2", "camera 4", "exact 5"]);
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
    fn rejects_late_exact_after_preview_and_upgrades_at_the_same_intent() {
        let first = snapshot(1, 1, 0.);
        let newer = request(2, 20.);
        let mut history = OutputHistory::default();
        history.submit(FrameOutput::exact(first, None));
        let fallback = FrameOutput::projection(first, newer);
        assert!(history.permits(fallback, Some(newer)));
        history.submit(fallback);

        let late = FrameOutput::exact(snapshot(2, 1, 0.), None);
        assert!(!history.permits(late, None));

        let exact = FrameOutput::exact(snapshot(3, 2, 20.), Some(newer));
        assert!(history.permits(exact, Some(newer)));
        history.submit(exact);
        assert!(history.projection(first, newer, false).is_none());
    }

    #[test]
    fn late_preview_can_neither_follow_a_newer_exact_nor_use_newer_pixels() {
        let newer = snapshot(3, 3, 40.);
        let late = request(2, 20.);
        let mut history = OutputHistory::default();
        history.submit(FrameOutput::exact(newer, None));
        assert_eq!(history.projection(newer, late, false), None);
        assert_eq!(history.projection(snapshot(1, 1, 0.), late, false), None);
        assert_eq!(history.projection(snapshot(4, 1, 0.), late, false), None);
        assert_eq!(
            OutputHistory::default().projection(newer, late, false),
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
        assert!(!history.permits(next, Some(tail)));
        assert!(history.projection(exact, tail, false).is_some());
        assert!(history.permits(next, None));

        let terminal = request(3, 12.);
        let next = FrameOutput::exact(exact, Some(terminal));
        assert_eq!(next.order, terminal.order);
        assert!(history.permits(next, Some(terminal)));

        // The clocks are too close to prove the WebKit frame is newer.
        let close = SceneSnapshot {
            event_ms: Some(100.),
            ..exact
        };
        tail.native_frontier_ms = Some(101.5);
        let next = FrameOutput::exact(close, Some(tail));
        assert!(!history.permits(next, Some(tail)));
    }

    #[test]
    fn cancellation_allows_the_exact_pose_under_a_native_tail() {
        let exact = snapshot(1, 1, 0.);
        let mut tail = request(1, 20.);
        tail.order.native_tail = true;
        let mut history = OutputHistory::default();
        history.submit(FrameOutput::exact(exact, None));
        history.submit(FrameOutput::projection(exact, tail));
        assert!(history.permits(FrameOutput::exact(exact, None), None));
        assert!(!history.permits(FrameOutput::exact(exact, Some(tail)), Some(tail)));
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
                history.projection(exact, tail, false),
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
                assert!(history.permits(FrameOutput::exact(exact, Some(anchor)), Some(anchor)));
            } else {
                assert_eq!(
                    history.projection(exact, anchor, false),
                    Some([1., -anchor_x, 0.])
                );
            }
            assert!(!history.permits(FrameOutput::projection(exact, tail), Some(anchor)));
        }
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
        assert!(!history.permits(FrameOutput::exact(exact, Some(settled)), Some(settled)));
        history.submit(FrameOutput::projection(exact, tail));
        let restore = FrameOutput::exact(exact, Some(settled));
        assert_eq!(restore.order, settled.order);
        assert!(history.permits(restore, Some(settled)));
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
        assert_eq!(history.projection(exact, back, false), None);
        history.complete(first, false);
        assert_eq!(history.projection(exact, back, false), Some([1., 0., 0.]));

        let retry = history.submit(output);
        history.complete(retry, false);
        assert_eq!(history.projection(exact, back, false), None);
        assert_eq!(
            history.projection(exact, request(4, 0.), false),
            Some([1., 0., 0.])
        );
        let fresh = SceneSnapshot {
            ordinal: 2,
            ..exact
        };
        assert_eq!(history.projection(fresh, back, false), Some([1., 0., 0.]));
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
            let observer: PresentedFrameCallback =
                Box::new(move |time| did_display.send(time).unwrap());
            presenter.shared.publish(SnapshotCopy {
                command: command.clone(),
                frame: ReadyFrame {
                    snapshot: snapshot(1, 1, 0.),
                    texture,
                    background: None,
                    fixed_chrome: false,
                    observer: Some(Arc::new(SceneObserver(Mutex::new(Some(observer))))),
                },
            });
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
                SnapshotCopy {
                    command,
                    frame: ReadyFrame {
                        snapshot: snapshot(ordinal, 1, 0.),
                        texture,
                        background: None,
                        fixed_chrome: false,
                        observer: None,
                    },
                }
            };
            shared.frames.lock().unwrap().ready = Some(Arc::new(ReadyFrame {
                snapshot: snapshot(1, 1, 0.),
                texture: ready_texture,
                background: None,
                fixed_chrome: false,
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
            presenter.shared.publish(late);
            command.waitUntilCompleted();
            assert_eq!(command.status(), MTLCommandBufferStatus::Completed);
            assert!(shared.candidate(false).is_none());

            assert!(presenter.begin_frame());
            let fresh = scene(presenter.ordinal, shape.allocate(&device).unwrap());
            let command = fresh.command.clone();
            presenter.shared.publish(fresh);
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
                snapshot: snapshot(1, 1, 0.),
                texture,
                background: None,
                fixed_chrome: false,
                observer: None,
            }));

            // The producer normally preserves the completed frame until the
            // worker allocates another texture.
            assert!(presenter.shared.snapshot_slot(&input.0, true).is_none());
            let lease = shared.candidate(false).unwrap().source;
            let fail_allocation = || shared.snapshots.lock().unwrap().unavailable = Some(shape);
            fail_allocation();
            assert!(presenter.shared.snapshot_slot(&input.0, true).is_none());
            assert!(shared.snapshots.lock().unwrap().unavailable.is_none());
            assert!(Arc::ptr_eq(
                &lease,
                &shared.candidate(false).unwrap().source
            ));
            let texture_lease = Arc::clone(&lease.texture);
            drop(lease);

            fail_allocation();
            assert!(presenter.shared.snapshot_slot(&input.0, true).is_none());
            assert!(shared.candidate(false).is_some());
            drop(texture_lease);

            fail_allocation();
            let reused = presenter
                .shared.snapshot_slot(&input.0, true)
                .expect("the only texture is available after its lease ends");
            assert_eq!(Arc::as_ptr(&reused.texture), snapshot_texture.as_ptr());
            assert!(shared.candidate(false).is_none());

            let command = queue.commandBuffer().unwrap();
            assert!(encode_copy(&command, &input.0, &reused.texture.0));
            presenter.shared.publish(SnapshotCopy {
                command: command.clone(),
                frame: ReadyFrame {
                    snapshot: snapshot(2, 1, 0.),
                    texture: reused.texture,
                    background: None,
                    fixed_chrome: false,
                    observer: None,
                },
            });
            command.waitUntilCompleted();
            assert_eq!(command.status(), MTLCommandBufferStatus::Completed);
            assert_eq!(shared.candidate(false).unwrap().source.snapshot.ordinal, 2);
        });
    }

    /// A ready frame whose exact attempt was skipped keeps its readiness
    /// observer for the retry, until a newer exact frame is submitted: that
    /// retry can never be shown, so its display credit is released at once
    /// instead of holding a drawable until the next copy is published.
    #[test]
    fn a_newer_exact_frame_releases_the_superseded_retry_observer() {
        autoreleasepool(|_| {
            let Some(device) = objc2_metal::MTLCreateSystemDefaultDevice() else {
                return;
            };
            let shape = TextureShape {
                width: 16,
                height: 16,
                format: MTLPixelFormat::BGRA8Unorm,
            };
            let shared = Arc::new(Shared::default());
            shared.camera.activate(SCOPE.0);
            let (did_display, display) = std::sync::mpsc::channel::<f64>();
            let observer = Arc::new(SceneObserver(Mutex::new(Some(Box::new(move |time| {
                did_display.send(time).unwrap()
            })))));
            shared.frames.lock().unwrap().ready = Some(Arc::new(ReadyFrame {
                texture: shape.allocate(&device).unwrap(),
                snapshot: snapshot(1, 1, 0.),
                background: None,
                fixed_chrome: false,
                observer: Some(Arc::clone(&observer)),
            }));
            // Frame 1's first attempt was skipped: its receipt leaves the
            // observer for a retry.
            let first = shared
                .frames
                .lock()
                .unwrap()
                .output
                .submit(FrameOutput::exact(snapshot(1, 1, 0.), None));
            drop(OutputReceipt {
                shared: Arc::downgrade(&shared),
                submission: first,
                exact_observer: Some(Arc::clone(&observer)),
                preview_observer: None,
                shown_at: None,
            });
            assert!(display.try_recv().is_err());
            assert!(observer.0.lock().unwrap().is_some(), "kept for the retry");
            drop(observer);

            // Frame 2 presents directly; frame 1's retry is now impossible.
            let second = shared
                .frames
                .lock()
                .unwrap()
                .output
                .submit(FrameOutput::exact(snapshot(2, 1, 0.), None));
            drop(OutputReceipt {
                shared: Arc::downgrade(&shared),
                submission: second,
                exact_observer: None,
                preview_observer: None,
                shown_at: Some(1.),
            });
            assert_eq!(
                display.try_recv(),
                Err(std::sync::mpsc::TryRecvError::Disconnected),
                "the superseded observer reported the frame unshown"
            );
        });
    }

    /// A copy that completes after a newer exact frame was submitted is
    /// superseded: it is not published, and its frame reports unshown.
    #[test]
    fn a_copy_completing_after_a_newer_exact_frame_is_not_published() {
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
            let shared = Arc::new(Shared::default());
            shared.camera.activate(SCOPE.0);
            shared
                .frames
                .lock()
                .unwrap()
                .output
                .submit(FrameOutput::exact(snapshot(2, 1, 0.), None));
            let (did_display, display) = std::sync::mpsc::channel::<f64>();
            let observer: PresentedFrameCallback =
                Box::new(move |time| did_display.send(time).unwrap());
            let command = queue.commandBuffer().unwrap();
            assert!(encode_copy(&command, &input.0, &texture.0));
            shared.publish(SnapshotCopy {
                command: command.clone(),
                frame: ReadyFrame {
                    snapshot: snapshot(1, 1, 0.),
                    texture,
                    background: None,
                    fixed_chrome: false,
                    observer: Some(Arc::new(SceneObserver(Mutex::new(Some(observer))))),
                },
            });
            command.waitUntilCompleted();
            let deadline = Instant::now() + Duration::from_secs(5);
            while display.try_recv() != Err(std::sync::mpsc::TryRecvError::Disconnected)
                && Instant::now() < deadline
            {
                std::thread::sleep(Duration::from_millis(2));
            }
            assert_eq!(
                display.try_recv(),
                Err(std::sync::mpsc::TryRecvError::Disconnected),
                "the superseded copy reported its frame unshown"
            );
            assert!(shared.frames.lock().unwrap().ready.is_none());
        });
    }

    /// With both textures in use, one by a frame being presented and one by
    /// the ready frame, a render demand copies into the ready frame's texture:
    /// the newer scene supersedes it. The frame is not dropped and redrawn.
    /// The worker's own idle copy never takes it.
    #[test]
    fn a_full_pool_reuses_the_superseded_ready_frame_for_a_render_demand() {
        autoreleasepool(|_| {
            let Some(device) = objc2_metal::MTLCreateSystemDefaultDevice() else {
                return;
            };
            let shape = TextureShape {
                width: 16,
                height: 16,
                format: MTLPixelFormat::BGRA8Unorm,
            };
            let source = shape.allocate(&device).unwrap();
            let presenting = shape.allocate(&device).unwrap();
            let ready = shape.allocate(&device).unwrap();
            let shared = Shared::default();
            shared.camera.activate(SCOPE.0);
            *shared.snapshots.lock().unwrap() = SnapshotPool {
                wanted: Some(shape),
                slots: vec![(shape, Arc::clone(&presenting)), (shape, Arc::clone(&ready))],
                ..SnapshotPool::default()
            };
            shared.frames.lock().unwrap().ready = Some(Arc::new(ReadyFrame {
                snapshot: snapshot(1, 1, 0.),
                texture: Arc::clone(&ready),
                background: None,
                fixed_chrome: false,
                observer: None,
            }));
            let ready_ptr = Arc::as_ptr(&ready);
            drop(ready);
            // `presenting` stays leased by the frame the worker presents.
            assert!(shared.snapshot_slot(&source.0, false).is_none());
            let slot = shared
                .snapshot_slot(&source.0, true)
                .expect("the render demand takes the superseded ready texture");
            assert_eq!(Arc::as_ptr(&slot.texture), ready_ptr);
            assert!(shared.frames.lock().unwrap().ready.is_none());
            drop(presenting);
        });
    }

    /// The ready frame a render demand's copy supersedes is reported once the
    /// newer frame was observed, so pacing never takes it for the latest pose
    /// lost: no redraw, and the static redraw allowance is left untouched.
    #[test]
    fn a_ready_frame_superseded_by_a_render_demand_is_not_redrawn() {
        autoreleasepool(|_| {
            let Some(device) = objc2_metal::MTLCreateSystemDefaultDevice() else {
                return;
            };
            let shape = TextureShape {
                width: 16,
                height: 16,
                format: MTLPixelFormat::BGRA8Unorm,
            };
            let source = shape.allocate(&device).unwrap();
            let presenting = shape.allocate(&device).unwrap();
            let ready = shape.allocate(&device).unwrap();
            let (wake, woken) = std::sync::mpsc::channel();
            let pacing = crate::native_api::AnimationPacing::new(wake);
            let shared = Shared::default();
            shared.camera.activate(SCOPE.0);
            *shared.snapshots.lock().unwrap() = SnapshotPool {
                wanted: Some(shape),
                slots: vec![(shape, Arc::clone(&presenting)), (shape, Arc::clone(&ready))],
                ..SnapshotPool::default()
            };
            // Frame N-1 was handed to the worker without a drawable: its
            // ready copy holds the only reference to its readiness observer.
            let handed_off = pacing.observe(None, false);
            shared.frames.lock().unwrap().ready = Some(Arc::new(ReadyFrame {
                snapshot: snapshot(1, 1, 0.),
                texture: Arc::clone(&ready),
                background: None,
                fixed_chrome: false,
                observer: Some(Arc::new(SceneObserver(Mutex::new(Some(handed_off))))),
            }));
            drop(ready);
            // Frame N's copy takes N-1's texture before N is observed.
            let slot = shared
                .snapshot_slot(&source.0, true)
                .expect("the render demand takes the superseded ready texture");
            let newer = pacing.observe(None, false);
            drop(slot);
            assert!(!pacing.take_discard(), "a superseded frame is not redrawn");
            assert!(woken.try_recv().is_err(), "nor is a redraw asked for");
            newer(1.);
            drop(presenting);
        });
    }

    /// After a failed allocation, the worker's own idle copy does not re-arm
    /// it: that would wake the worker straight back into the same failure for
    /// as long as camera input is live. A render demand still retries.
    #[test]
    fn only_a_render_demand_retries_a_failed_snapshot_allocation() {
        autoreleasepool(|_| {
            let Some(device) = objc2_metal::MTLCreateSystemDefaultDevice() else {
                return;
            };
            let shape = TextureShape {
                width: 16,
                height: 16,
                format: MTLPixelFormat::BGRA8Unorm,
            };
            let source = shape.allocate(&device).unwrap();
            let shared = Shared::default();
            *shared.snapshots.lock().unwrap() = SnapshotPool {
                wanted: Some(shape),
                unavailable: Some(shape),
                ..SnapshotPool::default()
            };
            assert!(shared.snapshot_slot(&source.0, false).is_none());
            assert!(shared.snapshots.lock().unwrap().unavailable == Some(shape));
            assert!(shared.snapshots.lock().unwrap().wanted_slot().is_none());
            assert!(shared.snapshot_slot(&source.0, true).is_none());
            assert!(shared.snapshots.lock().unwrap().unavailable.is_none());
            assert!(shared.snapshots.lock().unwrap().wanted_slot() == Some(shape));
        });
    }

    #[test]
    fn the_pool_keeps_two_textures_and_releases_all_but_leased_ones_when_idle() {
        autoreleasepool(|_| {
            let Some(device) = objc2_metal::MTLCreateSystemDefaultDevice() else {
                return;
            };
            let shape = TextureShape {
                width: 16,
                height: 16,
                format: MTLPixelFormat::BGRA8Unorm,
            };
            let shared = Shared::default();
            let demand = Instant::now();
            {
                let mut pool = shared.snapshots.lock().unwrap();
                pool.wanted = Some(shape);
                pool.last_demand = Some(demand);
            }
            shared.prepare_snapshots(&device);
            let leased = {
                let pool = shared.snapshots.lock().unwrap();
                assert_eq!(pool.slots.len(), MAX_SNAPSHOT_TEXTURES);
                assert_eq!(MAX_SNAPSHOT_TEXTURES, 2);
                Arc::clone(&pool.slots[0].1)
            };
            let mut pool = shared.snapshots.lock().unwrap();
            assert_eq!(
                pool.reclaim_idle(demand + Duration::from_millis(400)),
                Some(SNAPSHOT_IDLE_RECLAIM - Duration::from_millis(400))
            );
            assert_eq!(pool.slots.len(), 2);
            assert_eq!(pool.reclaim_idle(demand + SNAPSHOT_IDLE_RECLAIM), None);
            // The published scene stays the projection source; the spare goes.
            assert_eq!(pool.slots.len(), 1);
            assert!(Arc::ptr_eq(&pool.slots[0].1, &leased));
            assert!(pool.wanted.is_none());
            assert!(pool.wanted_slot().is_none());
            drop(leased);
            assert!(pool.wanted_slot().is_none());
            assert!(pool.slots.is_empty());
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
    fn only_pan_reuses_pixels_with_fixed_chrome_or_precision_grid() {
        let pose = |x, scale| CameraPose::new([x, 0., scale, 600., 800., 2.]).unwrap();
        assert!(compatible_camera_projection(
            pose(0., 1.),
            pose(40., 1.),
            true
        ));
        assert!(!compatible_camera_projection(
            pose(0., 1.),
            pose(40., 2.),
            true
        ));
        assert!(compatible_camera_projection(
            pose(0., 1.),
            pose(40., 2.),
            false
        ));
        assert!(!compatible_camera_projection(
            pose(0., 1.),
            pose(40., 64.),
            false
        ));
        assert!(!compatible_camera_projection(
            pose(0., 64.),
            pose(40., 1.),
            false
        ));
        assert!(compatible_camera_projection(
            pose(0., 64.),
            pose(40., 64.),
            false
        ));
    }
}
