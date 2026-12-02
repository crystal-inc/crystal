//! Presents the last completed pixels at a fresh camera pose when Skia is
//! still preparing the next frame. This queue never submits scene draws or
//! reads from a surface while the scene queue can write to it.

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
    MTLLibrary, MTLLoadAction, MTLPixelFormat, MTLPrimitiveType, MTLRenderCommandEncoder,
    MTLRenderPassDescriptor, MTLRenderPipelineDescriptor, MTLRenderPipelineState, MTLStorageMode,
    MTLStoreAction, MTLTexture, MTLTextureDescriptor, MTLTextureUsage,
};
use objc2_quartz_core::CAMetalDrawable;

use crate::native_api::{
    CameraAdmission, CameraDisplayObserver, CameraFrameAdmission, CameraPose, CameraPresentation,
    PresentedFrameCallback, SnapshotScope,
};
use crate::render::background::{camera_grid, pixel_grid_presence};
use crate::render::{BackgroundState, Viewport};

use super::{encode_copy, present_observed, SendLayer};

// Leave the scene renderer the first refresh. Once a second refresh is at
// risk, a camera update can use completed pixels while the scene catches up.
const FRESH_FRAME_HEAD_START: Duration = Duration::from_millis(24);
const CAMERA_COMMIT_HEAD_START: Duration = Duration::from_millis(9);
const MAX_SNAPSHOT_TEXTURES: usize = 2;

struct Texture(Retained<ProtocolObject<dyn MTLTexture>>);

// The producer holds a dedicated copy target until the command buffer
// completes. After publication the consumer may only sample it. The producer
// cannot write into it again until the last consumer command has completed.
unsafe impl Send for Texture {}
unsafe impl Sync for Texture {}

struct ReadyFrame {
    texture: Arc<Texture>,
    snapshot: SceneSnapshot,
    background: BackgroundState,
    fixed_chrome: bool,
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

#[derive(Clone, Copy)]
struct SceneSnapshot {
    scope: SnapshotScope,
    ordinal: u64,
    pose: CameraPose,
}

#[derive(Clone, Copy, PartialEq)]
struct ProjectionRequest {
    scope: SnapshotScope,
    revision: u64,
    pose: CameraPose,
}

impl ProjectionRequest {
    fn latest(camera: &CameraPresentation) -> Option<Self> {
        let (scope, revision, pose) = camera.latest()?;
        Some(Self {
            scope,
            revision,
            pose,
        })
    }
}

#[derive(Clone, Copy)]
struct OutputPose {
    ordinal: u64,
    scope: SnapshotScope,
    pose: CameraPose,
}

#[derive(Clone, Copy)]
struct ProjectionSubmission {
    request: ProjectionRequest,
    snapshot_ordinal: u64,
    output: OutputPose,
    retried: bool,
}

impl ProjectionSubmission {
    fn matches(self, request: ProjectionRequest, snapshot_ordinal: u64) -> bool {
        self.request == request && self.snapshot_ordinal == snapshot_ordinal
    }
}

enum ProjectionStatus {
    Pending,
    Shown,
    Skipped,
}

#[derive(Default)]
struct OutputHistory {
    exact: Option<SceneSubmission>,
    last_output: Option<OutputPose>,
    last_projection: Option<(ProjectionSubmission, ProjectionStatus)>,
    next_output: u64,
}

impl OutputHistory {
    fn next_pose(&mut self, scope: SnapshotScope, pose: CameraPose) -> OutputPose {
        self.next_output += 1;
        OutputPose {
            ordinal: self.next_output,
            scope,
            pose,
        }
    }

    fn note_scene_submission(&mut self, frame: SceneSnapshot) {
        self.exact = Some(SceneSubmission {
            frame,
            at: Instant::now(),
        });
        self.last_output = Some(self.next_pose(frame.scope, frame.pose));
    }

    fn note_projection_submission(
        &mut self,
        request: ProjectionRequest,
        snapshot_ordinal: u64,
    ) -> ProjectionSubmission {
        let retried = self
            .last_projection
            .as_ref()
            .is_some_and(|(previous, status)| {
                previous.matches(request, snapshot_ordinal)
                    && matches!(status, ProjectionStatus::Skipped)
            });
        let submission = ProjectionSubmission {
            request,
            snapshot_ordinal,
            output: self.next_pose(request.scope, request.pose),
            retried,
        };
        self.last_projection = Some((submission, ProjectionStatus::Pending));
        submission
    }

    fn note_projection_result(&mut self, submission: ProjectionSubmission, shown: bool) {
        let Some((latest, status)) = &mut self.last_projection else {
            return;
        };
        if latest.request.scope != submission.request.scope {
            return;
        }
        if shown
            && self
                .last_output
                .is_none_or(|last| last.ordinal < submission.output.ordinal)
        {
            self.last_output = Some(submission.output);
        }
        if latest.output.ordinal == submission.output.ordinal {
            *status = if shown {
                ProjectionStatus::Shown
            } else {
                ProjectionStatus::Skipped
            };
        }
    }

    fn scene_submission(&self, scope: SnapshotScope) -> Option<SceneSubmission> {
        self.exact
            .filter(|submission| submission.frame.scope == scope)
    }

    fn accepts_snapshot(&self, snapshot: SceneSnapshot) -> bool {
        self.scene_submission(snapshot.scope)
            .is_none_or(|exact| snapshot.ordinal >= exact.frame.ordinal)
    }

    fn projection(
        &self,
        snapshot: SceneSnapshot,
        request: ProjectionRequest,
        fixed_chrome: bool,
    ) -> Option<[f32; 3]> {
        // An exact frame can submit even when the snapshot ring cannot copy it.
        // A later camera pose must never bring back pixels from before that frame.
        if !self.accepts_snapshot(snapshot) {
            return None;
        }
        let (scope, pose) = (request.scope, request.pose);
        let mut last_output = self.last_output.filter(|last| last.scope == scope);
        if let Some((previous, status)) = &self.last_projection {
            match status {
                // Retry a skipped drawable once through the normal pacing path.
                // A newer input or snapshot gets its own attempt.
                ProjectionStatus::Skipped
                    if previous.retried && previous.matches(request, snapshot.ordinal) =>
                {
                    return None;
                }
                ProjectionStatus::Pending
                    if previous.request.scope == scope
                        && last_output
                            .is_none_or(|last| last.ordinal < previous.output.ordinal) =>
                {
                    last_output = Some(previous.output);
                }
                _ => {}
            }
        }
        let last_pose = last_output.map(|last| last.pose);
        if last_pose == Some(pose)
            || !compatible_camera_projection(snapshot.pose, pose, fixed_chrome)
        {
            return None;
        }
        // Equality with the source only means a copy is enough. After a
        // projected frame, that copy is needed to restore the previous pose.
        if pose == snapshot.pose && last_pose.is_some() {
            return Some([1., 0., 0.]);
        }
        pose.projection_from(snapshot.pose)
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
    fn prepare(&mut self, device: &ProtocolObject<dyn MTLDevice>) {
        let wanted = self.wanted;
        self.slots
            .retain(|(shape, texture)| Some(*shape) == wanted || Arc::strong_count(texture) > 1);
        if let Some(shape) = wanted.filter(|_| wanted != self.unavailable) {
            while self.slots.len() < MAX_SNAPSHOT_TEXTURES {
                let Some(texture) = shape.allocate(device) else {
                    self.unavailable = Some(shape);
                    break;
                };
                self.slots.push((shape, texture));
            }
        }
    }
}

#[derive(Default)]
struct Shared {
    camera: Arc<CameraPresentation>,
    stopped: AtomicBool,
    enabled: AtomicBool,
    drawable_claimed: Arc<AtomicBool>,
    frames: Mutex<PublishedFrames>,
    snapshots: Mutex<SnapshotPool>,
    observer: Mutex<Option<CameraDisplayObserver>>,
    admission: OnceLock<CameraAdmission>,
}

#[derive(Default)]
struct PublishedFrames {
    ready: Option<Arc<ReadyFrame>>,
    output: OutputHistory,
}

impl PublishedFrames {
    fn note_snapshot(&mut self, snapshot: ReadyFrame) -> bool {
        if !self.output.accepts_snapshot(snapshot.snapshot)
            || self
                .ready
                .as_ref()
                .is_some_and(|frame| frame.snapshot.ordinal >= snapshot.snapshot.ordinal)
        {
            return false;
        }
        self.ready = Some(Arc::new(snapshot));
        true
    }
}

#[derive(Clone, Copy)]
struct SceneSubmission {
    frame: SceneSnapshot,
    at: Instant,
}

struct CameraProjection {
    source: Arc<ReadyFrame>,
    transform: [f32; 3],
    last_exact_at: Option<Instant>,
}

impl Shared {
    fn project(&self, request: ProjectionRequest) -> Option<CameraProjection> {
        let scope = request.scope;
        let frames = self.frames.lock().unwrap_or_else(|e| e.into_inner());
        let source = frames
            .ready
            .as_ref()
            .filter(|frame| frame.snapshot.scope == scope)?;
        let transform = frames
            .output
            .projection(source.snapshot, request, source.fixed_chrome)?;
        Some(CameraProjection {
            source: Arc::clone(source),
            transform,
            last_exact_at: frames.output.scene_submission(scope).map(|scene| scene.at),
        })
    }
}

struct ProjectionReceipt {
    shared: Weak<Shared>,
    submission: ProjectionSubmission,
    shown: bool,
}

impl Drop for ProjectionReceipt {
    fn drop(&mut self) {
        let Some(shared) = self.shared.upgrade() else {
            return;
        };
        {
            let mut frames = shared.frames.lock().unwrap_or_else(|e| e.into_inner());
            if shared.camera.snapshot_scope() != Some(self.submission.request.scope) {
                return;
            }
            frames
                .output
                .note_projection_result(self.submission, self.shown);
        }
        shared.camera.wake();
    }
}

pub(super) struct DrawableClaim(Arc<AtomicBool>);

impl DrawableClaim {
    fn try_acquire(claimed: &Arc<AtomicBool>) -> Option<Self> {
        claimed
            .compare_exchange(false, true, Ordering::Acquire, Ordering::Relaxed)
            .ok()
            .map(|_| Self(Arc::clone(claimed)))
    }
}

impl Drop for DrawableClaim {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

pub(super) struct CameraPresenter {
    shared: Arc<Shared>,
    ordinal: u64,
    active_frame: Option<(SnapshotScope, u64)>,
}

impl CameraPresenter {
    pub(super) fn spawn(
        layer: SendLayer,
        queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
    ) -> Option<Self> {
        let shared = Arc::new(Shared::default());
        let worker_state = Arc::clone(&shared);
        thread::Builder::new()
            .name("crystal-metal-camera".to_owned())
            .spawn(move || {
                super::mark_utility_thread();
                worker_state.camera.attach_presenter();
                if let Some(presentation) = autoreleasepool(|_| Presentation::new(layer, queue)) {
                    crate::native_api::mark_presentation_thread();
                    worker_state.enabled.store(true, Ordering::Release);
                    run(worker_state, &presentation);
                }
            })
            .ok()?;
        Some(Self {
            shared,
            ordinal: 0,
            active_frame: None,
        })
    }

    pub(super) fn camera(&self) -> Arc<CameraPresentation> {
        Arc::clone(&self.shared.camera)
    }

    pub(super) fn claim_drawable(&self) -> Option<DrawableClaim> {
        DrawableClaim::try_acquire(&self.shared.drawable_claimed)
    }

    pub(super) fn begin_frame(&mut self) {
        self.active_frame = self
            .shared
            .enabled
            .load(Ordering::Acquire)
            .then(|| self.shared.camera.snapshot_scope())
            .flatten()
            .map(|scope| {
                self.ordinal += 1;
                (scope, self.ordinal)
            });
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

    fn prepare_snapshot(&self, source: &ProtocolObject<dyn MTLTexture>) -> Option<Arc<Texture>> {
        self.active_frame?;
        let shape = TextureShape::of(source);
        // Allocation may be in progress on the worker. Skip this snapshot
        // rather than waiting on the frame that is already ready to present.
        let mut pool = self.shared.snapshots.try_lock().ok()?;
        if pool.wanted != Some(shape) {
            pool.wanted = Some(shape);
            pool.unavailable = None;
            self.shared.camera.wake();
        }
        // The extra Arc references belong to the ready frame or to a
        // command buffer. A free slot can never be sampled by either.
        pool.slots
            .iter()
            .find(|(size, texture)| *size == shape && Arc::strong_count(texture) == 1)
            .map(|(_, texture)| Arc::clone(texture))
    }

    /// Publish finished scene pixels even if no drawable is available. The
    /// scene queue orders this copy after Skia, separately from display.
    pub(super) fn publish_snapshot(
        &mut self,
        queue: &ProtocolObject<dyn MTLCommandQueue>,
        source: &ProtocolObject<dyn MTLTexture>,
        (view, background, fixed_chrome): (Viewport, BackgroundState, bool),
    ) {
        let Some((scope, ordinal)) = self.active_frame else {
            return;
        };
        if self.shared.camera.snapshot_scope() != Some(scope) {
            return;
        }
        let Some(texture) = self.prepare_snapshot(source) else {
            return;
        };
        let Some(command) = queue.commandBuffer() else {
            return;
        };
        if !encode_copy(&command, source, &texture.0) {
            return;
        }
        let snapshot = SceneSnapshot {
            scope,
            ordinal,
            pose: CameraPose::from_viewport(view),
        };
        let shared = Arc::clone(&self.shared);
        let on_complete = block2::RcBlock::new(
            move |command: NonNull<ProtocolObject<dyn MTLCommandBuffer>>| {
                // SAFETY: the completion block receives Metal's live command buffer.
                if unsafe { command.as_ref() }.status() != MTLCommandBufferStatus::Completed
                    || shared.camera.snapshot_scope() != Some(scope)
                {
                    return;
                }
                let mut frames = shared.frames.lock().unwrap_or_else(|e| e.into_inner());
                if frames.note_snapshot(ReadyFrame {
                    texture: Arc::clone(&texture),
                    snapshot,
                    background,
                    fixed_chrome,
                }) {
                    shared.camera.wake();
                }
            },
        );
        // The block owns the target texture until Metal is done writing it.
        unsafe { command.addCompletedHandler(block2::RcBlock::as_ptr(&on_complete)) };
        command.commit();
    }

    pub(super) fn note_scene_submission(&self, viewport: Viewport) {
        let Some((scope, ordinal)) = self.active_frame else {
            return;
        };
        if self.shared.camera.snapshot_scope() != Some(scope) {
            return;
        }
        let mut frames = self.shared.frames.lock().unwrap_or_else(|e| e.into_inner());
        frames.output.note_scene_submission(SceneSnapshot {
            scope,
            ordinal,
            pose: CameraPose::from_viewport(viewport),
        });
        if frames
            .ready
            .as_ref()
            .is_some_and(|frame| frame.snapshot.ordinal < ordinal)
        {
            frames.ready = None;
        }
        self.shared.camera.wake();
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
    pipeline: Retained<ProtocolObject<dyn MTLRenderPipelineState>>,
}

impl Presentation {
    fn new(layer: SendLayer, queue: Retained<ProtocolObject<dyn MTLCommandQueue>>) -> Option<Self> {
        let device = queue.device();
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
        let pipeline = device
            .newRenderPipelineStateWithDescriptor_error(&descriptor)
            .ok()?;
        Some(Self {
            layer,
            queue,
            pipeline,
        })
    }

    fn present(
        &self,
        shared: &Arc<Shared>,
        scope: SnapshotScope,
        observer: Option<PresentedFrameCallback>,
    ) -> Option<()> {
        // SAFETY: the presenter only acquires drawables. The shared claim
        // serializes this with the scene renderer's drawable operations.
        let layer = unsafe { self.layer.as_raw_unchecked() };
        let drawable = layer.nextDrawable()?;
        if shared.stopped.load(Ordering::Acquire) {
            return None;
        }
        // Core Animation can wait for a drawable. Use the pose at acquisition,
        // including a cancellation or a resize that arrived during that wait.
        let request = ProjectionRequest::latest(&shared.camera)?;
        if request.scope != scope {
            return None;
        }
        let CameraProjection {
            source: frame,
            transform: projection,
            ..
        } = shared.project(request)?;
        let target = drawable.texture();
        if target.width() != frame.texture.0.width() || target.height() != frame.texture.0.height()
        {
            return None;
        }
        let command = self.queue.commandBuffer()?;
        let pass = MTLRenderPassDescriptor::renderPassDescriptor();
        // SAFETY: the Metal attachment table always has index zero.
        let attachment = unsafe { pass.colorAttachments().objectAtIndexedSubscript(0) };
        attachment.setTexture(Some(&target));
        attachment.setLoadAction(MTLLoadAction::DontCare);
        attachment.setStoreAction(MTLStoreAction::Store);
        let encoder = command.renderCommandEncoderWithDescriptor(&pass)?;
        let [scale, x, y] = projection;
        let rgba = |rgb: u32| {
            let channel = |shift: u32| ((rgb >> shift) & 255) as f32 / 255.;
            [channel(16), channel(8), channel(0), 1.]
        };
        let grid = camera_grid(&frame.background, &request.pose.viewport());
        let uniform = [
            [scale, x, y, 0.],
            rgba(frame.background.bg_color),
            rgba(frame.background.dot_color),
            grid.dots,
            grid.pixels,
            [grid.opacity[0], grid.opacity[1], 0., 0.],
        ];
        encoder.setRenderPipelineState(&self.pipeline);
        // SAFETY: the fragment shader reads six float4s; Metal copies the
        // bytes now. The command retains the input until its last GPU read.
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
        if ProjectionRequest::latest(&shared.camera) != Some(request) {
            return None;
        }
        let snapshot_ordinal = frame.snapshot.ordinal;
        let retain_frame =
            block2::RcBlock::new(move |_: NonNull<ProtocolObject<dyn MTLCommandBuffer>>| {
                // The ring cannot recycle this sampled input before GPU completion.
                let _retained = &frame;
            });
        unsafe { command.addCompletedHandler(block2::RcBlock::as_ptr(&retain_frame)) };
        let submission = shared
            .frames
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .output
            .note_projection_submission(request, snapshot_ordinal);
        let mut receipt = ProjectionReceipt {
            shared: Arc::downgrade(shared),
            submission,
            shown: false,
        };
        present_observed(
            &command,
            drawable,
            Some(Box::new(move |time| {
                receipt.shown = true;
                drop(receipt);
                if let Some(observer) = observer {
                    observer(time);
                }
            })),
        );
        Some(())
    }
}

fn run(shared: Arc<Shared>, presentation: &Presentation) {
    let mut pending = None;
    let device = presentation.queue.device();
    while !shared.stopped.load(Ordering::Acquire) {
        if shared.camera.activation().is_some() {
            autoreleasepool(|_| {
                shared
                    .snapshots
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .prepare(&device);
            });
        } else {
            *shared.frames.lock().unwrap_or_else(|e| e.into_inner()) = PublishedFrames::default();
            *shared.snapshots.lock().unwrap_or_else(|e| e.into_inner()) = SnapshotPool::default();
        }
        let Some(request) = ProjectionRequest::latest(&shared.camera) else {
            pending = None;
            thread::park();
            continue;
        };
        let Some(projection) = shared.project(request) else {
            pending = None;
            thread::park();
            continue;
        };
        let last_exact_at = projection.last_exact_at;
        drop(projection);
        let offered = *pending.get_or_insert_with(Instant::now);
        let mut deadline = offered + CAMERA_COMMIT_HEAD_START;
        if let Some(last_exact_at) = last_exact_at {
            deadline = deadline.max(last_exact_at + FRESH_FRAME_HEAD_START);
        }
        if let Some(remaining) = deadline.checked_duration_since(Instant::now()) {
            thread::park_timeout(remaining);
            continue;
        }
        let Some(claim) = DrawableClaim::try_acquire(&shared.drawable_claimed) else {
            thread::park_timeout(FRESH_FRAME_HEAD_START);
            continue;
        };
        let observer: Option<PresentedFrameCallback> = shared
            .observer
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
            .map(|observe| Box::new(move |time| observe(time)) as PresentedFrameCallback);
        let observer = match shared.admission.get() {
            Some(admit) => match admit(observer) {
                CameraFrameAdmission::Ready(observer) => Some(observer),
                CameraFrameAdmission::WaitUntil(deadline) => {
                    drop(claim);
                    // A resolved frame wakes us sooner. The deadline covers a
                    // drawable whose availability callback never arrives.
                    thread::park_timeout(deadline.saturating_duration_since(Instant::now()));
                    continue;
                }
            },
            None => observer,
        };
        let presented = autoreleasepool(|_| presentation.present(&shared, request.scope, observer));
        drop(claim);
        match presented {
            Some(()) => pending = None,
            None => thread::park_timeout(FRESH_FRAME_HEAD_START),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skips_snapshots_older_than_the_last_exact_submission() {
        let scope = ((1, 21), 0);
        let pose = |x| CameraPose::new([x, 0., 1., 600., 800., 2.]).unwrap();
        let mut output = OutputHistory::default();
        output.note_scene_submission(SceneSnapshot {
            scope,
            ordinal: 2,
            pose: pose(20.),
        });
        let snapshot = |ordinal| SceneSnapshot {
            scope,
            ordinal,
            pose: pose(0.),
        };
        let next = ProjectionRequest {
            scope,
            revision: 1,
            pose: pose(10.),
        };

        // Frame 2 can present exactly even when its snapshot slot was unavailable.
        assert_eq!(output.projection(snapshot(1), next, false), None);
        assert!(output.projection(snapshot(2), next, false).is_some());
        assert!(output.projection(snapshot(3), next, false).is_some());
    }

    #[test]
    fn returns_to_an_identity_pose_after_projecting_away() {
        let scope = ((1, 21), 0);
        let pose = |x| CameraPose::new([x, 0., 1., 600., 800., 2.]).unwrap();
        let exact = SceneSnapshot {
            scope,
            ordinal: 1,
            pose: pose(0.),
        };
        let mut output = OutputHistory::default();
        let request = |revision, x| ProjectionRequest {
            scope,
            revision,
            pose: pose(x),
        };
        output.note_scene_submission(exact);
        assert_eq!(output.projection(exact, request(1, 0.), false), None);
        assert!(output.projection(exact, request(2, 20.), false).is_some());

        let away = output.note_projection_submission(request(2, 20.), exact.ordinal);
        output.note_projection_result(away, true);
        assert_eq!(
            output.projection(exact, request(3, 0.), false),
            Some([1., 0., 0.])
        );
        output.note_projection_submission(request(3, 0.), exact.ordinal);
        assert_eq!(output.projection(exact, request(3, 0.), false), None);
    }

    #[test]
    fn skipped_projection_retries_once_per_request_and_snapshot() {
        let scope = ((1, 21), 0);
        let request = |revision, x| ProjectionRequest {
            scope,
            revision,
            pose: CameraPose::new([x, 0., 1., 600., 800., 2.]).unwrap(),
        };
        let exact = SceneSnapshot {
            scope,
            ordinal: 1,
            pose: request(1, 0.).pose,
        };
        let mut output = OutputHistory::default();
        output.note_scene_submission(exact);
        let away = request(2, 20.);
        let confirmed = output.note_projection_submission(away, exact.ordinal);
        output.note_projection_result(confirmed, true);

        let back = request(3, 0.);
        let first = output.note_projection_submission(back, exact.ordinal);
        assert_eq!(output.projection(exact, back, false), None);
        output.note_projection_result(first, false);
        assert_eq!(output.projection(exact, back, false), Some([1., 0., 0.]));

        let retry = output.note_projection_submission(back, exact.ordinal);
        output.note_projection_result(retry, false);
        assert_eq!(output.projection(exact, back, false), None);
        assert_eq!(
            output.projection(exact, request(4, 0.), false),
            Some([1., 0., 0.])
        );
        let fresh = SceneSnapshot {
            ordinal: 2,
            ..exact
        };
        assert_eq!(output.projection(fresh, back, false), Some([1., 0., 0.]));
        let first_for_fresh = output.note_projection_submission(back, fresh.ordinal);
        output.note_projection_result(first_for_fresh, false);
        assert_eq!(output.projection(fresh, back, false), Some([1., 0., 0.]));
    }

    #[test]
    fn a_retired_scope_cannot_resolve_a_reused_output_ordinal() {
        let old_scope = ((1, 21), 0);
        let scope = ((1, 22), 0);
        let pose = |x| CameraPose::new([x, 0., 1., 600., 800., 2.]).unwrap();
        let request = ProjectionRequest {
            scope,
            revision: 1,
            pose: pose(20.),
        };
        let snapshot = SceneSnapshot {
            scope,
            ordinal: 2,
            pose: pose(0.),
        };
        let mut output = OutputHistory::default();
        let old = output.note_projection_submission(
            ProjectionRequest {
                scope: old_scope,
                ..request
            },
            1,
        );
        let mut output = OutputHistory::default();
        let pending = output.note_projection_submission(request, snapshot.ordinal);
        assert_eq!(old.output.ordinal, pending.output.ordinal);

        output.note_projection_result(old, false);
        assert_eq!(output.projection(snapshot, request, false), None);
        output.note_projection_result(pending, false);
        assert!(output.projection(snapshot, request, false).is_some());
    }

    #[test]
    fn exact_frame_without_snapshot_retires_the_previous_metal_source() {
        autoreleasepool(|_| {
            let Some(device) = objc2_metal::MTLCreateSystemDefaultDevice() else {
                return;
            };
            let shared = Arc::new(Shared::default());
            shared.camera.activate(Some((1, 21)));
            shared.enabled.store(true, Ordering::Release);
            let mut camera = CameraPresenter {
                shared: Arc::clone(&shared),
                ordinal: 0,
                active_frame: None,
            };
            let scope = shared.camera.snapshot_scope().unwrap();
            let texture = TextureShape {
                width: 16,
                height: 16,
                format: MTLPixelFormat::BGRA8Unorm,
            }
            .allocate(&device)
            .expect("allocate a tiny test texture");
            let pose = |x| CameraPose::new([x, 0., 1., 16., 16., 1.]).unwrap();
            let request = |revision, x| ProjectionRequest {
                scope,
                revision,
                pose: pose(x),
            };
            let snapshot = |ordinal, pose| ReadyFrame {
                texture: Arc::clone(&texture),
                snapshot: SceneSnapshot {
                    scope,
                    ordinal,
                    pose,
                },
                background: BackgroundState {
                    bg_color: 0xffffff,
                    dot_color: 0,
                    pattern: Default::default(),
                },
                fixed_chrome: false,
            };
            let note_snapshot = |ordinal, pose| {
                shared
                    .frames
                    .lock()
                    .unwrap()
                    .note_snapshot(snapshot(ordinal, pose))
            };

            camera.begin_frame();
            assert!(note_snapshot(1, pose(0.)));
            camera.note_scene_submission(pose(0.).viewport());
            camera.begin_frame();
            assert!(shared.project(request(1, 5.)).is_some());

            // The new exact frame need not get a slot in the snapshot ring.
            camera.note_scene_submission(pose(10.).viewport());
            assert!(shared.project(request(2, 15.)).is_none());
            assert!(!note_snapshot(1, pose(0.)));
            assert!(note_snapshot(2, pose(10.)));
            assert!(shared.project(request(2, 15.)).is_some());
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
        assert!(compatible_camera_projection(pose(0., 1.), pose(40., 1.), true));
        assert!(!compatible_camera_projection(pose(0., 1.), pose(40., 2.), true));
        assert!(compatible_camera_projection(pose(0., 1.), pose(40., 2.), false));
        assert!(!compatible_camera_projection(pose(0., 1.), pose(40., 64.), false));
        assert!(!compatible_camera_projection(pose(0., 64.), pose(40., 1.), false));
        assert!(compatible_camera_projection(pose(0., 64.), pose(40., 64.), false));
    }
}
