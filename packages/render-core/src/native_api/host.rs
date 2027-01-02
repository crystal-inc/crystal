use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::Duration;

use skia_safe::gpu::DirectContext;
use skia_safe::Surface;

use crate::render::engine::{
    ExportOutcome, ExportRequestId, NodeExportRequest, RegionExportFormat, RegionExportRequest,
    SelectionExportRequest,
};
use crate::render::{ScreenStill, Viewport};
#[cfg(debug_assertions)]
use crate::trace::NativeTraceRuntime;

use super::frame_commit;
use super::frame_target::FrameTarget;
use super::messages::{Msg, PdfExportOutcome, Reply};
use super::r#loop::run_thread;

pub type ResizeFn = Box<dyn FnMut(&mut DirectContext, i32, i32) -> Option<Surface>>;

pub struct HostConfig {
    pub viewport: Viewport,
    pub budget: Option<crate::budget::VramBudget>,
    pub frame_budget_ms: f64,
    pub render_drive: RenderDrivePolicy,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RenderDrivePolicy {
    Autonomous,
    Explicit,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RenderSettleStatus {
    Full,
    Exhausted,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RenderSettleEvidence {
    pub status: RenderSettleStatus,
    pub frames: u32,
    pub elapsed_ms: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RenderSettleError {
    InvalidBudget,
    BackgroundUnready,
    Cancelled,
    HostDead,
    WrongDrivePolicy,
}

#[cfg(feature = "test-seams")]
#[derive(Clone, Default)]
pub struct RegistrationAckGate {
    inner: Arc<(Mutex<RegistrationAckGateState>, Condvar)>,
}

#[cfg(feature = "test-seams")]
#[derive(Clone, Copy)]
enum RegistrationAckAction {
    Continue,
    Panic,
}

#[cfg(feature = "test-seams")]
#[derive(Default)]
struct RegistrationAckGateState {
    entered: usize,
    actions: Vec<RegistrationAckAction>,
}

#[cfg(feature = "test-seams")]
impl RegistrationAckGate {
    pub fn wait_until_entered(&self, count: usize, timeout: Duration) -> bool {
        let (mutex, changed) = &*self.inner;
        let state = mutex.lock().unwrap_or_else(|error| error.into_inner());
        let (state, _) = changed
            .wait_timeout_while(state, timeout, |state| state.entered < count)
            .unwrap_or_else(|error| error.into_inner());
        state.entered >= count
    }

    pub fn release_next(&self) {
        self.push_action(RegistrationAckAction::Continue);
    }

    pub fn panic_next(&self) {
        self.push_action(RegistrationAckAction::Panic);
    }

    fn push_action(&self, action: RegistrationAckAction) {
        let (mutex, changed) = &*self.inner;
        let mut state = mutex.lock().unwrap_or_else(|error| error.into_inner());
        state.actions.push(action);
        changed.notify_all();
    }

    fn block_after_registration(&self) {
        let (mutex, changed) = &*self.inner;
        let mut state = mutex.lock().unwrap_or_else(|error| error.into_inner());
        let action_index = state.entered;
        state.entered += 1;
        changed.notify_all();
        while state.actions.len() <= action_index {
            state = changed
                .wait(state)
                .unwrap_or_else(|error| error.into_inner());
        }
        let action = state.actions[action_index];
        drop(state);
        match action {
            RegistrationAckAction::Continue => {}
            RegistrationAckAction::Panic => panic!("injected registration acknowledgement panic"),
        }
    }
}

pub(crate) type RegistrationAckHook = Option<Arc<dyn Fn() + Send + Sync>>;

#[derive(Debug)]
pub(crate) struct RenderHostControlState {
    pub(crate) cancel_requested: bool,
    pub(crate) active_work: usize,
    pub(crate) thread_alive: bool,
}

#[derive(Debug)]
pub(crate) struct RenderHostControl {
    pub(crate) state: Mutex<RenderHostControlState>,
    pub(crate) work_finished: Condvar,
}

pub(crate) fn control_state(control: &RenderHostControl) -> MutexGuard<'_, RenderHostControlState> {
    control
        .state
        .lock()
        .unwrap_or_else(|error| error.into_inner())
}

impl RenderHostControl {
    pub(crate) fn effect_retirement_wake(self: &Arc<Self>) -> Arc<dyn Fn() + Send + Sync> {
        let control = Arc::clone(self);
        Arc::new(move || {
            // Pair with the predicate check under this same lock. Completion
            // between the check and parking must not lose the notification.
            let _guard = control_state(&control);
            control.work_finished.notify_all();
        })
    }

    pub(crate) fn wait_for_effect_retirement(&self, timeout: Duration, blocked: impl Fn() -> bool) {
        let _result =
            self.work_finished
                .wait_timeout_while(control_state(self), timeout, |state| {
                    !state.cancel_requested && blocked()
                });
    }
}

#[derive(Clone, Debug)]
pub struct RenderHostCancellation {
    control: Arc<RenderHostControl>,
}

impl RenderHostCancellation {
    pub fn request_cancel(&self) {
        let mut state = control_state(&self.control);
        state.cancel_requested = true;
        self.control.work_finished.notify_all();
    }

    pub fn wait_until_quiescent(&self) {
        let mut state = control_state(&self.control);
        while state.active_work > 0 && state.thread_alive {
            state = self
                .control
                .work_finished
                .wait(state)
                .unwrap_or_else(|error| error.into_inner());
        }
    }

    pub fn cancel_and_wait(&self) {
        self.request_cancel();
        self.wait_until_quiescent();
    }

    pub fn is_cancelled(&self) -> bool {
        control_state(&self.control).cancel_requested
    }
}

pub struct BuiltTarget {
    pub ctx: DirectContext,
    pub screen: Surface,
    pub target: Box<dyn FrameTarget>,
    pub resize: ResizeFn,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SpawnError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HostDead;

/// The wait half of an accepted raster export. It owns no host lock and can be
/// moved to a blocking worker while other workers keep sending frame traffic.
pub struct ExportTicket {
    pub id: ExportRequestId,
    outcome: Receiver<ExportOutcome>,
}

impl ExportTicket {
    pub fn wait(self) -> Result<ExportOutcome, HostDead> {
        self.outcome.recv().map_err(|_| HostDead)
    }
}

pub struct RenderHost {
    pub(crate) tx: Sender<Msg>,
    join: Mutex<Option<JoinHandle<()>>>,
    lifecycle: Mutex<()>,
    dead: AtomicBool,
    control: Arc<RenderHostControl>,
    render_drive: RenderDrivePolicy,
    camera_presentation: Option<Arc<super::CameraPresentation>>,
    presentations: Mutex<PresentationTickets>,
}

/// Unclaimed presentation results of applied frame commits, oldest first.
/// Bounded so a caller that stops claiming cannot grow it; an evicted ticket
/// answers `Superseded`, as a commit replaced before it was shown does.
#[derive(Default)]
struct PresentationTickets {
    next: u64,
    waiting: VecDeque<(u64, Receiver<crate::trace::FrameCommitReply>)>,
}

const MAX_PRESENTATION_TICKETS: usize = 16;

impl RenderHost {
    pub fn spawn<F>(build: F, config: HostConfig) -> Result<RenderHost, SpawnError>
    where
        F: FnOnce() -> Option<BuiltTarget> + Send + 'static,
    {
        Self::spawn_inner(
            build,
            config,
            #[cfg(debug_assertions)]
            None,
            None,
        )
    }

    #[cfg(debug_assertions)]
    pub fn spawn_with_trace<F>(
        build: F,
        config: HostConfig,
        trace: NativeTraceRuntime,
    ) -> Result<RenderHost, SpawnError>
    where
        F: FnOnce() -> Option<BuiltTarget> + Send + 'static,
    {
        Self::spawn_inner(build, config, Some(trace), None)
    }

    #[cfg(feature = "test-seams")]
    pub fn spawn_with_registration_ack_gate<F>(
        build: F,
        config: HostConfig,
        gate: RegistrationAckGate,
    ) -> Result<RenderHost, SpawnError>
    where
        F: FnOnce() -> Option<BuiltTarget> + Send + 'static,
    {
        let hook: Arc<dyn Fn() + Send + Sync> = Arc::new(move || gate.block_after_registration());
        Self::spawn_inner(
            build,
            config,
            #[cfg(debug_assertions)]
            None,
            Some(hook),
        )
    }

    fn spawn_inner<F>(
        build: F,
        config: HostConfig,
        #[cfg(debug_assertions)] trace: Option<NativeTraceRuntime>,
        registration_ack: RegistrationAckHook,
    ) -> Result<RenderHost, SpawnError>
    where
        F: FnOnce() -> Option<BuiltTarget> + Send + 'static,
    {
        let (tx, rx) = mpsc::channel::<Msg>();
        let display_wake = tx.clone();
        let (ready_tx, ready_rx) =
            mpsc::sync_channel::<Result<Option<Arc<super::CameraPresentation>>, SpawnError>>(1);
        let control = Arc::new(RenderHostControl {
            state: Mutex::new(RenderHostControlState {
                cancel_requested: false,
                active_work: 0,
                thread_alive: false,
            }),
            work_finished: Condvar::new(),
        });
        let thread_control = Arc::clone(&control);
        let render_drive = config.render_drive;

        let join = std::thread::Builder::new()
            .name("render-core".to_string())
            .spawn(move || {
                let Some(built) = build() else {
                    let _ = ready_tx.send(Err(SpawnError));
                    return;
                };
                if built.target.observes_display() {
                    super::thread_priority::mark_render_thread();
                }
                let BuiltTarget {
                    mut target,
                    ctx,
                    screen,
                    resize,
                } = built;
                let mut state = match config.budget {
                    Some(budget) => crate::render::RenderState::with_budget(
                        ctx.clone(),
                        screen,
                        config.viewport,
                        budget,
                    ),
                    None => crate::render::RenderState::new(ctx.clone(), screen, config.viewport),
                };
                target.initialize_renderer(&mut state);
                {
                    let mut control = control_state(&thread_control);
                    control.thread_alive = true;
                }
                let _ = ready_tx.send(Ok(target.camera_presentation()));
                run_thread(
                    state,
                    ctx,
                    target,
                    resize,
                    config.frame_budget_ms,
                    config.render_drive,
                    registration_ack,
                    rx,
                    Some(display_wake),
                    Arc::clone(&thread_control),
                    #[cfg(debug_assertions)]
                    trace,
                );
                let mut control = control_state(&thread_control);
                control.thread_alive = false;
                control.active_work = 0;
                thread_control.work_finished.notify_all();
            })
            .map_err(|_| SpawnError)?;

        match ready_rx.recv() {
            Ok(Ok(camera_presentation)) => Ok(Self {
                tx,
                join: Mutex::new(Some(join)),
                lifecycle: Mutex::new(()),
                dead: AtomicBool::new(false),
                control,
                render_drive,
                camera_presentation,
                presentations: Mutex::new(PresentationTickets::default()),
            }),
            Ok(Err(error)) => {
                let _ = join.join();
                Err(error)
            }
            Err(_) => {
                let _ = join.join();
                Err(SpawnError)
            }
        }
    }

    fn is_dead(&self) -> bool {
        self.dead.load(Ordering::Acquire)
    }

    fn mark_dead(&self) {
        self.dead.store(true, Ordering::Release);
    }

    fn send(&self, msg: Msg) -> Result<(), HostDead> {
        let _lifecycle = self
            .lifecycle
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if self.is_dead() || control_state(&self.control).cancel_requested {
            return Err(HostDead);
        }
        self.tx.send(msg).map_err(|_| {
            self.mark_dead();
            HostDead
        })
    }

    fn request<T>(&self, make: impl FnOnce(Reply<T>) -> Msg) -> Result<T, HostDead> {
        let (reply, response) = mpsc::sync_channel(1);
        self.send(make(reply))?;
        response.recv().map_err(|_| {
            self.mark_dead();
            HostDead
        })
    }

    fn begin_export(
        &self,
        make: impl FnOnce(Reply<ExportRequestId>, Reply<ExportOutcome>) -> Msg,
    ) -> Result<ExportTicket, HostDead> {
        let (accepted, acceptance) = mpsc::sync_channel(1);
        let (outcome, result) = mpsc::sync_channel(1);
        self.send(make(accepted, outcome))?;
        let id = acceptance.recv().map_err(|_| {
            self.mark_dead();
            HostDead
        })?;
        Ok(ExportTicket {
            id,
            outcome: result,
        })
    }

    pub fn apply_deltas(&self, buf: Vec<u8>) -> Result<i32, HostDead> {
        self.request(|reply| Msg::ApplyDeltas { buf, reply })
    }

    pub fn read_presentation_state(&self) -> Result<super::PresentationSnapshot, HostDead> {
        self.read_presentation_with_cover(None)
    }

    /// A short-lived hint from the owner of the opaque opening cover.
    pub fn read_presentation_with_cover(
        &self,
        covered_until: Option<std::time::Instant>,
    ) -> Result<super::PresentationSnapshot, HostDead> {
        self.request(|reply| Msg::ReadPresentationState {
            covered_until,
            reply,
        })
    }

    pub fn frame_commit(&self, buf: Vec<u8>) -> Result<i32, HostDead> {
        let _decoded = match frame_commit::decode_frame(&buf) {
            Ok(decoded) => decoded,
            Err(code) => return Ok(code),
        };
        #[cfg(debug_assertions)]
        let context = _decoded.context;
        self.request(|reply| Msg::FrameCommit {
            buf,
            #[cfg(debug_assertions)]
            context,
            reply,
        })
    }

    pub fn frame_commit_presented(&self, buf: Vec<u8>) -> Result<Vec<u8>, HostDead> {
        self.frame_commit_presented_in_camera_scope(buf, 0)
    }

    pub fn frame_commit_presented_in_camera_scope(
        &self,
        buf: Vec<u8>,
        camera_generation: u32,
    ) -> Result<Vec<u8>, HostDead> {
        self.frame_commit_for_scene(buf, camera_generation, None)
    }

    pub fn frame_commit_for_scene(
        &self,
        buf: Vec<u8>,
        camera_generation: u32,
        lease: Option<u128>,
    ) -> Result<Vec<u8>, HostDead> {
        let decoded = match frame_commit::decode_frame(&buf) {
            Ok(decoded) => decoded,
            Err(code) => {
                return Ok(crate::trace::FrameCommitReply::terminal(
                    code,
                    crate::trace::FrameCommitOutcome::StatusOnly,
                )
                .pack()
                .to_vec())
            }
        };
        let replaces = decoded.replaces_scene();
        let camera_scene_replacement =
            self.camera_presentation
                .as_ref()
                .filter(|_| replaces)
                .map(|camera| {
                    camera.begin_scene_replacement();
                    (Arc::clone(camera), camera_generation)
                });
        #[cfg(any(debug_assertions, feature = "input-presentation-probe"))]
        let context = decoded.context;
        #[cfg(not(any(debug_assertions, feature = "input-presentation-probe")))]
        let context = None;
        let (presented, presentation) = mpsc::sync_channel(1);
        let super::messages::FrameCommitAck {
            status,
            program_pointer_live,
        } = self.request(|ack| Msg::FrameCommitPresented {
            buf,
            context,
            replacement_lease: replaces.then_some(lease.unwrap_or_default()),
            camera_scene_replacement,
            ack,
            presented,
        })?;
        // The render thread settles `presented` before it acknowledges, so an
        // immediate result is already here; anything else waits for a present.
        let reply = match presentation.try_recv() {
            Ok(reply) => reply,
            Err(mpsc::TryRecvError::Disconnected) => {
                self.mark_dead();
                return Err(HostDead);
            }
            Err(mpsc::TryRecvError::Empty) => {
                let mut tickets = lock_presentations(&self.presentations);
                tickets.next += 1;
                let ticket = tickets.next;
                if tickets.waiting.len() == MAX_PRESENTATION_TICKETS {
                    tickets.waiting.pop_front();
                }
                tickets.waiting.push_back((ticket, presentation));
                crate::trace::FrameCommitReply::pending(status, ticket)
            }
        };
        Ok(reply
            .with_program_pointer_live(program_pointer_live)
            .pack()
            .to_vec())
    }

    /// Wait for the presentation result of a `Pending` frame commit. A ticket
    /// that is unknown (already claimed, or evicted) answers `Superseded`.
    pub fn frame_presentation(&self, ticket: u64) -> Result<Vec<u8>, HostDead> {
        let receiver = {
            let mut tickets = lock_presentations(&self.presentations);
            let index = tickets.waiting.iter().position(|(id, _)| *id == ticket);
            index
                .and_then(|index| tickets.waiting.remove(index))
                .map(|(_, rx)| rx)
        };
        let reply = match receiver {
            Some(receiver) => receiver.recv().map_err(|_| {
                self.mark_dead();
                HostDead
            })?,
            None => crate::trace::FrameCommitReply::terminal(
                0,
                crate::trace::FrameCommitOutcome::Superseded,
            ),
        };
        Ok(reply.pack().to_vec())
    }

    #[cfg(all(debug_assertions, feature = "test-seams"))]
    pub fn frame_commit_burst_for_test(&self, frames: Vec<Vec<u8>>) -> Result<Vec<i32>, HostDead> {
        const MAX_BURST: usize = 16;
        assert!(
            frames.len() <= MAX_BURST,
            "test frame burst exceeds bounded seam"
        );
        let mut decoded = Vec::with_capacity(frames.len());
        for buf in frames {
            let context = match frame_commit::decode_frame(&buf) {
                Ok(decoded) => decoded.context,
                Err(code) => return Ok(vec![code]),
            };
            decoded.push((buf, context));
        }
        self.request(|reply| Msg::FrameCommitBurst {
            frames: decoded,
            reply,
        })
    }

    pub fn register_animation_clip(&self, id: u32, bytes: Vec<u8>) -> Result<(), HostDead> {
        self.request(|reply| Msg::RegisterAnimationClip { id, bytes, reply })
    }

    pub fn register_asset(&self, id: u32, bytes: Vec<u8>) -> Result<(), HostDead> {
        self.request(|reply| Msg::RegisterAsset { id, bytes, reply })
    }

    pub fn register_asset_rgba(
        &self,
        id: u32,
        rgba: Vec<u8>,
        width: u32,
        height: u32,
    ) -> Result<(), HostDead> {
        self.request(|reply| Msg::RegisterAssetRgba {
            id,
            rgba,
            width,
            height,
            reply,
        })
    }

    pub fn unregister_asset(&self, id: u32) -> Result<(), HostDead> {
        self.send(Msg::UnregisterAsset { id })
    }

    /// Register one program definition (the shared contract's registration
    /// payload); answers with a `REGISTER_PROGRAM_*` status.
    pub fn register_program(&self, bytes: Vec<u8>) -> Result<i32, HostDead> {
        self.request(|reply| Msg::RegisterProgram { bytes, reply })
    }

    pub fn unregister_program(&self, id: u32) -> Result<(), HostDead> {
        self.send(Msg::UnregisterProgram { id })
    }

    /// Drain the program diagnostics recorded so far (why a definition was
    /// refused or failed to compile) as UTF-8 JSON,
    /// `[{"wireId":n,"message":"…"}]`; a second call answers `[]`.
    pub fn take_program_diagnostics(&self) -> Result<Vec<u8>, HostDead> {
        self.request(|reply| Msg::TakeProgramDiagnostics { reply })
    }

    pub fn register_font(
        &self,
        family_id: u32,
        face_id: u32,
        bytes: Vec<u8>,
        weight: u32,
        style: u8,
        flags: u8,
    ) -> Result<(), HostDead> {
        self.request(|reply| Msg::RegisterFont {
            family_id,
            face_id,
            bytes,
            weight,
            style,
            flags,
            reply,
        })
    }

    pub fn set_viewport(
        &self,
        x: f32,
        y: f32,
        scale: f32,
        width: f32,
        height: f32,
        dpr: f32,
    ) -> Result<(), HostDead> {
        self.send(Msg::SetViewport {
            x,
            y,
            scale,
            width,
            height,
            dpr,
        })
    }

    /// Repaint the current scene after native window damage. Never block the
    /// window procedure waiting for WSI, or change the document/camera.
    pub fn request_redraw(&self) -> Result<(), HostDead> {
        self.send(Msg::Redraw)
    }

    pub fn resize_surface(&self, width: i32, height: i32) -> Result<i32, HostDead> {
        self.request(|reply| Msg::ResizeSurface {
            width,
            height,
            reply,
        })
    }

    pub fn set_fast_mode(&self, on: bool) -> Result<(), HostDead> {
        self.send(Msg::SetFastMode { on })
    }

    pub fn clear_fast_mode(&self) -> Result<(), HostDead> {
        self.send(Msg::ClearFastMode)
    }

    pub fn set_debug_tiles(&self, on: bool) -> Result<(), HostDead> {
        self.send(Msg::SetDebugTiles { on })
    }

    /// Pause or resume program animation on the canvas.
    pub fn set_programs_paused(&self, paused: bool) -> Result<(), HostDead> {
        self.send(Msg::SetProgramsPaused { paused })
    }

    pub fn set_phantom_check(&self, on: bool) -> Result<(), HostDead> {
        self.send(Msg::SetPhantomCheck { on })
    }

    /// Tell the canvas whether the system is short of memory: while it is, the
    /// canvas holds itself to the fixed desktop budget and sheds the rest.
    pub fn set_memory_pressure(&self, under_pressure: bool) -> Result<(), HostDead> {
        self.send(Msg::SetMemoryPressure { under_pressure })
    }

    /// Tell the canvas whether anyone can see its window. While nobody can,
    /// animations are not drawn; their time goes on, and the first frame after
    /// the return shows where they stand then. Edits, reads and exports are
    /// served as ever.
    pub fn set_window_seen(&self, seen: bool) -> Result<(), HostDead> {
        self.send(Msg::SetWindowSeen { seen })
    }

    pub fn set_background(
        &self,
        bg_color: u32,
        dot_color: u32,
        pattern: u32,
    ) -> Result<(), HostDead> {
        self.send(Msg::SetBackground {
            bg_color,
            dot_color,
            pattern,
        })
    }

    pub fn set_chrome(&self, buf: Vec<u8>) -> Result<(), HostDead> {
        self.send(Msg::SetChrome { buf })
    }

    pub fn set_modifier(&self, id: u32, tx: f32, ty: f32) -> Result<(), HostDead> {
        self.send(Msg::SetModifier { id, tx, ty })
    }

    #[allow(clippy::too_many_arguments)]
    pub fn set_modifier_box(
        &self,
        id: u32,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        rotation: f32,
        skew: f32,
        flip_horizontal: bool,
    ) -> Result<(), HostDead> {
        self.send(Msg::SetModifierBox {
            id,
            x,
            y,
            w,
            h,
            rotation,
            skew,
            flip_horizontal,
        })
    }

    pub fn set_modifier_corner(&self, id: u32, radii: [f32; 4]) -> Result<(), HostDead> {
        self.send(Msg::SetModifierCorner { id, radii })
    }

    pub fn clean_modifiers(&self) -> Result<(), HostDead> {
        self.send(Msg::CleanModifiers)
    }

    pub fn saved_layer_count(&self) -> Result<u32, HostDead> {
        self.request(|reply| Msg::SavedLayerCount { reply })
    }

    pub fn read_frame_metrics(&self) -> Result<Vec<u8>, HostDead> {
        self.request(|reply| Msg::ReadFrameMetrics { reply })
    }

    pub fn claim_resource_budget(
        &self,
        generation: u64,
    ) -> Result<
        crate::resource_budget::ResourceBudgetSnapshot,
        crate::resource_budget::ResourceBudgetError,
    > {
        self.request(|reply| Msg::ClaimResourceBudget { generation, reply })
            .map_err(|_| crate::resource_budget::ResourceBudgetError::HostDead)?
    }
    pub fn set_resource_budget(
        &self,
        generation: u64,
        revision: u64,
        cap_bytes: usize,
    ) -> Result<
        crate::resource_budget::ResourceBudgetSnapshot,
        crate::resource_budget::ResourceBudgetError,
    > {
        self.request(|reply| Msg::SetResourceBudget {
            generation,
            revision,
            cap_bytes,
            reply,
        })
        .map_err(|_| crate::resource_budget::ResourceBudgetError::HostDead)?
    }
    pub fn read_resource_budget(
        &self,
        generation: u64,
    ) -> Result<
        crate::resource_budget::ResourceBudgetSnapshot,
        crate::resource_budget::ResourceBudgetError,
    > {
        self.request(|reply| Msg::ReadResourceBudget { generation, reply })
            .map_err(|_| crate::resource_budget::ResourceBudgetError::HostDead)?
    }
    pub fn discard_derived_resources(
        &self,
        generation: u64,
    ) -> Result<
        crate::resource_budget::ResourceBudgetSnapshot,
        crate::resource_budget::ResourceBudgetError,
    > {
        self.request(|reply| Msg::DiscardDerivedResources { generation, reply })
            .map_err(|_| crate::resource_budget::ResourceBudgetError::HostDead)?
    }
    /// Cancel even if the old activation's release is still in flight.
    pub fn cancel_scene_retirement(&self) -> Result<(), HostDead> {
        self.send(Msg::CancelSceneRetirement)
    }

    pub fn set_resource_active(&self, active: bool) -> Result<(), HostDead> {
        self.set_resource_activity(active, None)
    }

    pub fn set_resource_activity(
        &self,
        active: bool,
        retired: Option<u128>,
    ) -> Result<(), HostDead> {
        self.send(Msg::SetResourceActive { active, retired })
    }

    pub fn set_camera_presentation_owner(&self, activation: Option<super::CameraActivation>) {
        if let Some(camera) = &self.camera_presentation {
            camera.activate(activation);
        }
    }

    pub fn set_camera_presentation_pose(
        &self,
        activation: super::CameraActivation,
        sequence: u64,
        camera_generation: u32,
        values: [f32; 6],
    ) {
        if let Some(camera) = &self.camera_presentation {
            camera.offer(activation, sequence, camera_generation, values);
        }
    }

    #[cfg(target_os = "macos")]
    pub fn acknowledge_camera_gesture(
        &self,
        owner: super::CameraActivation,
        camera_generation: u32,
        intent: u64,
        through: f64,
        values: [f32; 6],
    ) -> bool {
        self.camera_presentation.as_ref().is_some_and(|camera| {
            camera.acknowledge_gesture(owner, camera_generation, intent, through, values)
        })
    }

    #[cfg(target_os = "macos")]
    pub fn offer_camera_gesture_motion(
        &self,
        owner: super::CameraActivation,
        camera_generation: u32,
        at: f64,
        motion: super::CameraMotion,
    ) -> bool {
        self.camera_presentation
            .as_ref()
            .is_some_and(|camera| camera.offer_gesture_motion(owner, camera_generation, at, motion))
    }

    /// Preview a relative zoom at a canvas-local point in logical pixels.
    /// The editor's next receipt replaces only the input it covers.
    #[cfg(target_os = "macos")]
    pub fn offer_camera_gesture_zoom(
        &self,
        owner: super::CameraActivation,
        camera_generation: u32,
        at: f64,
        anchor: [f32; 2],
        factor: f32,
    ) -> bool {
        self.camera_presentation.as_ref().is_some_and(|camera| {
            camera.offer_gesture_zoom(owner, camera_generation, at, anchor, factor)
        })
    }

    #[cfg(target_os = "macos")]
    pub fn cancel_camera_gesture(&self, owner: super::CameraActivation, camera_generation: u32) {
        if let Some(camera) = &self.camera_presentation {
            camera.cancel_gesture(owner, camera_generation);
        }
    }

    pub fn caret_rect_for(&self, id: u32, pm_pos: u32) -> Result<[f32; 3], HostDead> {
        self.request(|reply| Msg::CaretRectFor { id, pm_pos, reply })
    }

    pub fn selection_rects_for(&self, id: u32, from: u32, to: u32) -> Result<Vec<u8>, HostDead> {
        self.request(|reply| Msg::SelectionRectsFor {
            id,
            from,
            to,
            reply,
        })
    }

    pub fn pm_pos_at_point(&self, id: u32, x: f32, y: f32) -> Result<u32, HostDead> {
        self.request(|reply| Msg::PmPosAtPoint { id, x, y, reply })
    }

    pub fn text_layout_snapshot(&self, id: u32) -> Result<Vec<u8>, HostDead> {
        self.request(|reply| Msg::TextLayoutSnapshot { id, reply })
    }

    pub fn sample_pixels(&self, x: i32, y: i32, w: i32, h: i32) -> Result<Vec<u8>, HostDead> {
        self.request(|reply| Msg::SamplePixels { x, y, w, h, reply })
    }

    /// The settled screen reduced to at most `max_side` device pixels a side,
    /// `None` before it was ever painted (see `RenderState::screen_still`).
    pub fn screen_still(&self, max_side: i32) -> Result<Option<ScreenStill>, HostDead> {
        self.request(|reply| Msg::ScreenStill { max_side, reply })
    }

    pub fn begin_node_export(&self, request: NodeExportRequest) -> Result<ExportTicket, HostDead> {
        self.begin_export(|accepted, outcome| Msg::ExportNode {
            request,
            accepted,
            outcome,
        })
    }

    pub fn export_node(
        &self,
        id: u32,
        scale: f32,
        format: u32,
        quality: u32,
        contents_only: bool,
    ) -> Result<Vec<u8>, HostDead> {
        let outcome = self
            .begin_node_export(NodeExportRequest {
                node_id: id,
                scale,
                format,
                quality,
                contents_only,
                time_s: 0.0,
            })?
            .wait()?;
        Ok(match outcome {
            ExportOutcome::Completed(artifact) => artifact.bytes,
            _ => Vec::new(),
        })
    }

    /// Complete one addressed export without dropping the job's final framing metadata.
    pub fn export_node_artifact(
        &self,
        request: NodeExportRequest,
    ) -> Result<Option<crate::render::engine::RasterExportArtifact>, HostDead> {
        Ok(match self.begin_node_export(request)?.wait()? {
            ExportOutcome::Completed(artifact) => Some(artifact),
            _ => None,
        })
    }

    pub fn node_export_geometry(
        &self,
        id: u32,
        scale: f32,
        contents_only: bool,
    ) -> Result<Option<[i32; 4]>, HostDead> {
        self.request(|reply| Msg::NodeExportGeometry {
            id,
            scale,
            contents_only,
            reply,
        })
    }

    pub fn begin_selection_export(
        &self,
        request: SelectionExportRequest,
    ) -> Result<ExportTicket, HostDead> {
        self.begin_export(|accepted, outcome| Msg::ExportSelection {
            request,
            accepted,
            outcome,
        })
    }

    pub fn export_selection_artifact(
        &self,
        request: SelectionExportRequest,
    ) -> Result<Option<crate::render::engine::RasterExportArtifact>, HostDead> {
        Ok(match self.begin_selection_export(request)?.wait()? {
            ExportOutcome::Completed(artifact) => Some(artifact),
            _ => None,
        })
    }

    pub fn begin_region_export(
        &self,
        request: RegionExportRequest,
    ) -> Result<ExportTicket, HostDead> {
        self.begin_region_export_with_format(request, RegionExportFormat::Jpeg)
    }

    pub fn begin_region_export_with_format(
        &self,
        request: RegionExportRequest,
        format: RegionExportFormat,
    ) -> Result<ExportTicket, HostDead> {
        self.begin_export(|accepted, outcome| Msg::ExportRegion {
            request,
            format,
            accepted,
            outcome,
        })
    }

    pub fn cancel_export(&self, id: ExportRequestId) -> Result<bool, HostDead> {
        self.request(|reply| Msg::ExportCancel { id, reply })
    }

    /// The completed PDF bytes and degradation report, or the exact terminal
    /// renderer failure. Keeping both cases typed prevents native adapters from
    /// collapsing a scene limit or cycle into an empty buffer.
    pub fn export_node_pdf(
        &self,
        id: u32,
        contents_only: bool,
    ) -> Result<PdfExportOutcome, HostDead> {
        self.request(|reply| Msg::ExportNodePdf {
            id,
            contents_only,
            reply,
        })
    }

    pub fn measure_label(&self, text: &str, font_size: f32) -> Result<f32, HostDead> {
        let text = text.to_string();
        self.request(|reply| Msg::MeasureLabel {
            text,
            font_size,
            reply,
        })
    }

    pub fn cancellation_handle(&self) -> RenderHostCancellation {
        RenderHostCancellation {
            control: Arc::clone(&self.control),
        }
    }

    pub fn wait_until_full(
        &self,
        max_frames: u32,
        max_wall_time_ms: f64,
    ) -> Result<RenderSettleEvidence, RenderSettleError> {
        if max_frames == 0
            || max_frames > 240
            || !max_wall_time_ms.is_finite()
            || max_wall_time_ms <= 0.0
            || max_wall_time_ms > 30_000.0
        {
            return Err(RenderSettleError::InvalidBudget);
        }
        if self.render_drive != RenderDrivePolicy::Explicit {
            return Err(RenderSettleError::WrongDrivePolicy);
        }
        if self.is_dead() {
            return Err(RenderSettleError::HostDead);
        }
        if self.cancellation_handle().is_cancelled() {
            return Err(RenderSettleError::Cancelled);
        }
        self.request(|reply| Msg::WaitUntilFull {
            max_frames,
            max_wall_time_ms,
            reply,
        })
        .map_err(|_| {
            if self.cancellation_handle().is_cancelled() {
                RenderSettleError::Cancelled
            } else {
                RenderSettleError::HostDead
            }
        })?
    }

    pub fn is_alive(&self) -> bool {
        if self.is_dead() {
            return false;
        }
        self.join
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .as_ref()
            .is_some_and(|join| !join.is_finished())
    }

    pub fn shutdown(&self) {
        self.cancellation_handle().cancel_and_wait();
        {
            let _lifecycle = self
                .lifecycle
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            if !self.is_dead() {
                self.mark_dead();
                let _ = self.tx.send(Msg::Shutdown);
            }
        }
        let join = self
            .join
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .take();
        if let Some(join) = join {
            let _ = join.join();
        }
    }
}

fn lock_presentations(tickets: &Mutex<PresentationTickets>) -> MutexGuard<'_, PresentationTickets> {
    tickets.lock().unwrap_or_else(|error| error.into_inner())
}

impl Drop for RenderHost {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::time::Duration;

    fn detached_cancellation() -> RenderHostCancellation {
        RenderHostCancellation {
            control: Arc::new(RenderHostControl {
                state: Mutex::new(RenderHostControlState {
                    cancel_requested: false,
                    active_work: 1,
                    thread_alive: true,
                }),
                work_finished: Condvar::new(),
            }),
        }
    }

    #[test]
    fn cancellation_interrupts_an_effect_retirement_wait() {
        let cancel = detached_cancellation();
        let control = Arc::clone(&cancel.control);
        let (entered, waiting) = mpsc::channel();
        let (finished, done) = mpsc::channel();
        let worker = std::thread::spawn(move || {
            control.wait_for_effect_retirement(Duration::from_secs(10), || {
                // request_cancel must acquire this same mutex, so it cannot
                // run until the predicate has been checked and the worker parks.
                entered.send(()).unwrap();
                true
            });
            finished
                .send(control_state(&control).cancel_requested)
                .unwrap();
        });
        waiting.recv_timeout(Duration::from_secs(2)).unwrap();
        cancel.request_cancel();
        assert!(done.recv_timeout(Duration::from_secs(2)).unwrap());
        worker.join().unwrap();
    }

    #[test]
    fn deadline_ends_an_effect_retirement_wait_without_a_gpu_callback() {
        let cancel = detached_cancellation();
        let started = std::time::Instant::now();
        let remaining = Duration::from_millis(10);
        cancel
            .control
            .wait_for_effect_retirement(remaining, || true);
        let elapsed = started.elapsed();
        assert!(elapsed >= remaining && elapsed < Duration::from_secs(2));
        assert!(!cancel.is_cancelled());
    }

    #[test]
    fn effect_retirement_before_parking_cannot_lose_the_wake() {
        let cancel = detached_cancellation();
        cancel.control.effect_retirement_wake()();
        let started = std::time::Instant::now();
        cancel
            .control
            .wait_for_effect_retirement(Duration::from_secs(10), || false);
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    #[test]
    fn a_send_cannot_report_success_after_shutdown_is_enqueued() {
        let (tx, rx) = mpsc::channel();
        let (shutdown_seen_tx, shutdown_seen_rx) = mpsc::sync_channel(1);
        let (release_tx, release_rx) = mpsc::sync_channel(1);
        let join = std::thread::spawn(move || {
            assert!(matches!(rx.recv(), Ok(Msg::Shutdown)));
            shutdown_seen_tx.send(()).expect("test observes shutdown");
            release_rx.recv().expect("test releases render thread");
        });
        let host = Arc::new(RenderHost {
            tx,
            join: Mutex::new(Some(join)),
            lifecycle: Mutex::new(()),
            dead: AtomicBool::new(false),
            control: Arc::new(RenderHostControl {
                state: Mutex::new(RenderHostControlState {
                    cancel_requested: false,
                    active_work: 0,
                    thread_alive: true,
                }),
                work_finished: Condvar::new(),
            }),
            render_drive: RenderDrivePolicy::Autonomous,
            presentations: Mutex::new(PresentationTickets::default()),
            camera_presentation: None,
        });
        let shutting_down = Arc::clone(&host);
        let shutdown = std::thread::spawn(move || shutting_down.shutdown());

        shutdown_seen_rx
            .recv_timeout(Duration::from_secs(1))
            .expect("shutdown reached the render thread");
        let send_result = host.set_fast_mode(true);
        release_tx.send(()).expect("release render thread");
        shutdown.join().expect("shutdown exits");

        assert_eq!(send_result, Err(HostDead));
    }
}
