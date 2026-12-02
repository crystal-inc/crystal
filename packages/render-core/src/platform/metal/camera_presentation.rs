//! Presents the last completed pixels at a fresh camera pose when Skia is
//! still preparing the next frame. This queue never submits scene draws or
//! reads from a surface while the scene queue can write to it.

use std::mem::size_of_val;
use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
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
    scope: SnapshotScope,
    pose: CameraPose,
    background: BackgroundState,
    fixed_chrome: bool,
    ordinal: u64,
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
    ready: Mutex<Option<Arc<ReadyFrame>>>,
    scene_submission: Mutex<Option<SceneSubmission>>,
    snapshots: Mutex<SnapshotPool>,
    observer: Mutex<Option<CameraDisplayObserver>>,
    admission: OnceLock<CameraAdmission>,
}

#[derive(Clone, Copy)]
struct SceneSubmission {
    scope: SnapshotScope,
    pose: CameraPose,
    at: Instant,
}

impl Shared {
    fn ready_frame(&self, scope: SnapshotScope) -> Option<Arc<ReadyFrame>> {
        self.ready
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .filter(|frame| frame.scope == scope)
            .cloned()
    }

    fn scene_submission(&self, scope: SnapshotScope) -> Option<SceneSubmission> {
        self.scene_submission
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .filter(|submission| submission.scope == scope)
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
    active_frame: Option<SnapshotScope>,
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
            .flatten();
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
        let Some(scope) = self.active_frame else {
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
        self.ordinal += 1;
        let (ordinal, pose) = (self.ordinal, CameraPose::from_viewport(view));
        let shared = Arc::clone(&self.shared);
        let on_complete = block2::RcBlock::new(
            move |command: NonNull<ProtocolObject<dyn MTLCommandBuffer>>| {
                // SAFETY: the completion block receives Metal's live command buffer.
                if unsafe { command.as_ref() }.status() != MTLCommandBufferStatus::Completed
                    || shared.camera.snapshot_scope() != Some(scope)
                {
                    return;
                }
                let mut ready = shared.ready.lock().unwrap_or_else(|e| e.into_inner());
                if ready.as_ref().is_none_or(|frame| frame.ordinal < ordinal) {
                    *ready = Some(Arc::new(ReadyFrame {
                        texture: Arc::clone(&texture),
                        scope,
                        pose,
                        background,
                        fixed_chrome,
                        ordinal,
                    }));
                    shared.camera.wake();
                }
            },
        );
        // The block owns the target texture until Metal is done writing it.
        unsafe { command.addCompletedHandler(block2::RcBlock::as_ptr(&on_complete)) };
        command.commit();
    }

    pub(super) fn note_scene_submission(&self, viewport: Viewport) {
        let Some(scope) = self.active_frame else {
            return;
        };
        *self
            .shared
            .scene_submission
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = Some(SceneSubmission {
            scope,
            pose: CameraPose::from_viewport(viewport),
            at: Instant::now(),
        });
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
    ) -> Option<u64> {
        // SAFETY: the presenter only acquires drawables. The shared claim
        // serializes this with the scene renderer's drawable operations.
        let layer = unsafe { self.layer.as_raw_unchecked() };
        let drawable = layer.nextDrawable()?;
        if shared.stopped.load(Ordering::Acquire) {
            return None;
        }
        // Core Animation can wait for a drawable. Use the pose at acquisition,
        // including a cancellation or a resize that arrived during that wait.
        let frame = shared.ready_frame(scope)?;
        let (revision, pose, projection) = shared.camera.projection_for(scope, frame.pose)?;
        if !compatible_camera_projection(frame.pose, pose, frame.fixed_chrome)
            || shared.scene_submission(scope).is_some_and(|exact| pose == exact.pose)
        {
            return None;
        }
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
        let grid = camera_grid(&frame.background, &pose.viewport());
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
        if shared.camera.latest().map(|(owner, revision, _)| (owner, revision))
            != Some((frame.scope, revision))
        {
            return None;
        }
        let retain_frame =
            block2::RcBlock::new(move |_: NonNull<ProtocolObject<dyn MTLCommandBuffer>>| {
                // The ring cannot recycle this sampled input before GPU completion.
                let _retained = &frame;
            });
        unsafe { command.addCompletedHandler(block2::RcBlock::as_ptr(&retain_frame)) };
        present_observed(&command, drawable, observer);
        Some(revision)
    }
}

fn run(shared: Arc<Shared>, presentation: &Presentation) {
    let mut last_input = None;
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
            shared
                .ready
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .take();
            *shared.snapshots.lock().unwrap_or_else(|e| e.into_inner()) = SnapshotPool::default();
        }
        let Some((scope, sequence, pose)) = shared.camera.latest() else {
            thread::park();
            continue;
        };
        let input = (scope, sequence);
        if last_input == Some(input) {
            thread::park();
            continue;
        }
        let Some(frame) = shared.ready_frame(scope) else {
            pending = None;
            thread::park();
            continue;
        };
        let scene = shared.scene_submission(scope);
        if scene.is_some_and(|exact| exact.pose == pose)
            || pose.projection_from(frame.pose).is_none()
            || !compatible_camera_projection(frame.pose, pose, frame.fixed_chrome)
        {
            last_input = Some(input);
            pending = None;
            continue;
        }
        drop(frame);
        let offered = *pending.get_or_insert_with(Instant::now);
        let mut deadline = offered + CAMERA_COMMIT_HEAD_START;
        if let Some(scene) = scene {
            deadline = deadline.max(scene.at + FRESH_FRAME_HEAD_START);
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
        let presented = autoreleasepool(|_| presentation.present(&shared, scope, observer));
        drop(claim);
        match presented {
            Some(revision) => {
                last_input = Some((scope, revision));
                pending = None;
            }
            None => thread::park_timeout(FRESH_FRAME_HEAD_START),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
