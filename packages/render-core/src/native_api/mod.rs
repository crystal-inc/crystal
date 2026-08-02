//! Native driver: a render thread that OWNS a `RenderState` behind a channel
//! that mirrors the wasm export surface (`wasm_api.rs`). The Tauri/native shell
//! constructs a `RenderHost`, then calls the export-twin methods — fire-and-forget
//! for the void exports (`set_viewport`, `register_font`, …) and blocking
//! request-reply for the value-returning ones (`apply_deltas`, `sample_pixels`,
//! the text read-backs, …). The loop is render-on-demand: it parks on `recv`
//! when idle (zero frames) and renders only after a message implies a possible
//! visual change.
//!
//! Design mirrors the wasm shim's split of responsibility: this module owns the
//! thread + channel boundary; every `RenderState` method it calls is the SAME
//! cross-target method the wasm exports forward to (zero render logic here).
//!
//! ## Why a thread (and not a thread-local like wasm)
//! On web the render runs on the main thread (the D0c verdict). Native Metal runs
//! render OFF the input thread — the whole point of this driver. So the state
//! lives on a dedicated thread; callers talk to it over `mpsc`.
//!
//! ## Determinism (read-backs)
//! A read-back (`sample_pixels`, the text queries, the metrics) reads state a
//! pending render would change. When the state is dirty the loop renders-until-
//! `Full` BEFORE answering (see [`Msg::is_readback`]) — so a caller that does
//! `apply_deltas(...)` then `sample_pixels(...)` reads the rendered frame without
//! a `wait_idle` API. Over-rendering one frame on a pure read-back is acceptable
//! v1.
//!
//! ## Liveness
//! Any channel error (thread panicked / dropped its receiver) surfaces as
//! `Err(HostDead)` from every method — there is no `-9` "no state" path inside a
//! LIVE host (that wasm code only fired before `init_gl`; here the state is built
//! before the host handle exists). The shell maps `HostDead` to the wasm-fallback
//! path (Phase 2/3).

mod frame_target;
mod messages;

pub use frame_target::{FrameTarget, OffscreenTarget};

use std::cell::Cell;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::Duration;

use skia_safe::gpu::DirectContext;
use skia_safe::Surface;

use crate::render::{Clock, InstantClock, RenderState, Viewport};
use messages::{Msg, Reply};

/// Rebuilds the screen surface at a new device size (the `resize_surface` twin).
/// Receives `RenderState`'s OWN context (surfaces are context-bound) plus the new
/// `(width, height)`; returns `None` if the wrap fails (old surface kept).
pub type ResizeFn = Box<dyn FnMut(&mut DirectContext, i32, i32) -> Option<Surface>>;

/// Construction config for the render thread.
pub struct HostConfig {
    /// Initial viewport (its `surface_w/h` must match the built screen surface).
    pub viewport: Viewport,
    /// VRAM budget; `None` uses [`crate::budget::VramBudget::default`].
    pub budget: Option<crate::budget::VramBudget>,
    /// Per-frame timeslice budget in ms (the wasm shell passes 16.0).
    pub frame_budget_ms: f64,
    /// Autonomous visible rendering or detached explicit bounded drive.
    pub render_drive: RenderDrivePolicy,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RenderDrivePolicy {
    Autonomous,
    Explicit,
}

struct RenderLoopPolicy {
    frame_budget_ms: f64,
    render_drive: RenderDrivePolicy,
    registration_ack: RegistrationAckHook,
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

type RegistrationAckHook = Option<Arc<dyn Fn() + Send + Sync>>;

/// Everything the builder closure hands back — created ON the render thread
/// because `DirectContext` / `Surface` / the `FrameTarget` are !Send.
pub struct BuiltTarget {
    /// The GPU context. `RenderState` is built from a clone of this; the loop
    /// keeps this handle for `begin_frame` / `end_frame`.
    pub ctx: DirectContext,
    /// The initial on-screen (or offscreen) surface `RenderState` renders into.
    pub screen: Surface,
    /// The per-frame surface lifecycle (offscreen flush, or on-screen swap+present).
    pub target: Box<dyn FrameTarget>,
    /// Rebuilds the screen surface at a new size (the `resize_surface` twin).
    pub resize: ResizeFn,
}

const DRAWABLE_RETRY_INTERVAL: Duration = Duration::from_millis(16);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ReceiveStrategy {
    Block,
    Poll,
    Retry,
}

fn receive_strategy(
    dirty: bool,
    has_background: bool,
    retry_after_missing_drawable: bool,
) -> ReceiveStrategy {
    if !dirty || !has_background {
        ReceiveStrategy::Block
    } else if retry_after_missing_drawable {
        ReceiveStrategy::Retry
    } else {
        ReceiveStrategy::Poll
    }
}

/// The render thread refused to start (the builder returned `None` — no target
/// could be constructed, e.g. no Metal device).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SpawnError;

/// The render thread is gone (panicked or shut down). Every method returns this
/// once the thread is unreachable.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HostDead;

#[derive(Debug)]
struct RenderHostControlState {
    cancel_requested: bool,
    work_active: bool,
    thread_alive: bool,
}

#[derive(Debug)]
struct RenderHostControl {
    state: Mutex<RenderHostControlState>,
    work_finished: Condvar,
}

fn control_state(control: &RenderHostControl) -> MutexGuard<'_, RenderHostControlState> {
    control
        .state
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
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
        while state.work_active && state.thread_alive {
            state = self
                .control
                .work_finished
                .wait(state)
                .unwrap_or_else(|poisoned| poisoned.into_inner());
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

struct RenderThreadLifetimeGuard {
    control: Arc<RenderHostControl>,
}

impl RenderThreadLifetimeGuard {
    fn start(control: Arc<RenderHostControl>) -> Self {
        {
            let mut state = control_state(&control);
            state.thread_alive = true;
            state.work_active = false;
            control.work_finished.notify_all();
        }
        Self { control }
    }
}

impl Drop for RenderThreadLifetimeGuard {
    fn drop(&mut self) {
        let mut state = control_state(&self.control);
        state.thread_alive = false;
        state.work_active = false;
        self.control.work_finished.notify_all();
    }
}

struct RenderWorkGuard {
    control: Arc<RenderHostControl>,
}

impl RenderWorkGuard {
    fn try_start(control: &Arc<RenderHostControl>) -> Option<Self> {
        let mut state = control_state(control);
        if state.cancel_requested || !state.thread_alive {
            return None;
        }
        debug_assert!(!state.work_active);
        state.work_active = true;
        Some(Self {
            control: Arc::clone(control),
        })
    }
}

impl Drop for RenderWorkGuard {
    fn drop(&mut self) {
        let mut state = control_state(&self.control);
        state.work_active = false;
        self.control.work_finished.notify_all();
    }
}

/// A handle to the render thread. Cheap to hold; NOT `Clone` (there is one owner
/// of the shutdown/join). Send messages via the export-twin methods.
pub struct RenderHost {
    tx: Sender<Msg>,
    join: Option<JoinHandle<()>>,
    /// Latches once the thread is known-unreachable so subsequent calls short-
    /// circuit to `HostDead` without touching the channel.
    dead: Cell<bool>,
    control: Arc<RenderHostControl>,
    render_drive: RenderDrivePolicy,
}

impl RenderHost {
    /// Spawn the render thread, run `build` ON it (so the !Send target is
    /// constructed thread-side), construct `RenderState`, and block until the
    /// thread reports build success or failure.
    pub fn spawn<F>(build: F, config: HostConfig) -> Result<RenderHost, SpawnError>
    where
        F: FnOnce() -> Option<BuiltTarget> + Send + 'static,
    {
        Self::spawn_inner(build, config, None)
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
        let hook: Arc<dyn Fn() + Send + Sync> =
            Arc::new(move || gate.block_after_registration());
        Self::spawn_inner(build, config, Some(hook))
    }

    fn spawn_inner<F>(
        build: F,
        config: HostConfig,
        registration_ack: RegistrationAckHook,
    ) -> Result<RenderHost, SpawnError>
    where
        F: FnOnce() -> Option<BuiltTarget> + Send + 'static,
    {
        let (tx, rx) = mpsc::channel::<Msg>();
        let control = Arc::new(RenderHostControl {
            state: Mutex::new(RenderHostControlState {
                cancel_requested: false,
                work_active: false,
                thread_alive: false,
            }),
            work_finished: Condvar::new(),
        });
        let thread_control = Arc::clone(&control);
        let render_drive = config.render_drive;
        // Rendezvous: the caller learns build success/failure before it gets a
        // handle. `sync_channel(0)` would also work; `(1)` avoids the sender
        // blocking if the caller is momentarily slow to recv.
        let (ready_tx, ready_rx) = mpsc::sync_channel::<Result<(), SpawnError>>(1);

        let join = std::thread::Builder::new()
            .name("render-core".to_string())
            .spawn(move || {
                let Some(built) = build() else {
                    // No target — report failure and exit; the caller joins us.
                    let _ = ready_tx.send(Err(SpawnError));
                    return;
                };
                let BuiltTarget {
                    ctx,
                    screen,
                    target,
                    resize,
                } = built;
                let state = match config.budget {
                    Some(b) => RenderState::with_budget(ctx.clone(), screen, config.viewport, b),
                    None => RenderState::new(ctx.clone(), screen, config.viewport),
                };
                let _lifetime = RenderThreadLifetimeGuard::start(Arc::clone(&thread_control));
                // Build succeeded — hand the caller its handle, then run the loop.
                let _ = ready_tx.send(Ok(()));
                run_thread(
                    state,
                    ctx,
                    target,
                    resize,
                    RenderLoopPolicy {
                        frame_budget_ms: config.frame_budget_ms,
                        render_drive: config.render_drive,
                        registration_ack,
                    },
                    rx,
                    thread_control,
                );
            })
            .map_err(|_| SpawnError)?;

        match ready_rx.recv() {
            Ok(Ok(())) => Ok(RenderHost {
                tx,
                join: Some(join),
                dead: Cell::new(false),
                control,
                render_drive,
            }),
            // Builder failed or the thread died before reporting — join it so no
            // zombie thread survives, then surface the error.
            Ok(Err(e)) => {
                let _ = join.join();
                Err(e)
            }
            Err(_) => {
                let _ = join.join();
                Err(SpawnError)
            }
        }
    }

    /// Queue a fire-and-forget message. `HostDead` if the thread is unreachable.
    fn send(&self, msg: Msg) -> Result<(), HostDead> {
        if self.dead.get() {
            return Err(HostDead);
        }
        let control = control_state(&self.control);
        if control.cancel_requested || !control.thread_alive {
            return Err(HostDead);
        }
        let result = self.tx.send(msg);
        drop(control);
        result.map_err(|_| {
            self.dead.set(true);
            HostDead
        })
    }

    /// Send a request and block on its one-shot reply. `HostDead` on any channel
    /// failure (thread gone before or during the round-trip).
    fn request<T>(&self, make: impl FnOnce(Reply<T>) -> Msg) -> Result<T, HostDead> {
        if self.dead.get() {
            return Err(HostDead);
        }
        let (rtx, rrx) = mpsc::sync_channel::<T>(1);
        let control = control_state(&self.control);
        if control.cancel_requested || !control.thread_alive {
            return Err(HostDead);
        }
        let sent = self.tx.send(make(rtx));
        drop(control);
        sent.map_err(|_| {
            self.dead.set(true);
            HostDead
        })?;
        rrx.recv().map_err(|_| {
            self.dead.set(true);
            HostDead
        })
    }

    // ── export twins ─────────────────────────────────────────────────────────

    pub fn apply_deltas(&self, buf: Vec<u8>) -> Result<i32, HostDead> {
        self.request(|reply| Msg::ApplyDeltas { buf, reply })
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

    pub fn register_font(
        &self,
        id: u32,
        bytes: Vec<u8>,
        weight: u32,
        style: u8,
        flags: u8,
    ) -> Result<(), HostDead> {
        self.request(|reply| Msg::RegisterFont {
            id,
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

    pub fn set_phantom_check(&self, on: bool) -> Result<(), HostDead> {
        self.send(Msg::SetPhantomCheck { on })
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

    pub fn set_modifier_box(
        &self,
        id: u32,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        rotation: f32,
    ) -> Result<(), HostDead> {
        self.send(Msg::SetModifierBox {
            id,
            x,
            y,
            w,
            h,
            rotation,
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

    pub fn text_extents(&self, id: u32) -> Result<[f32; 2], HostDead> {
        self.request(|reply| Msg::TextExtents { id, reply })
    }

    pub fn sample_pixels(&self, x: i32, y: i32, w: i32, h: i32) -> Result<Vec<u8>, HostDead> {
        self.request(|reply| Msg::SamplePixels { x, y, w, h, reply })
    }

    /// Raster-export a node subtree to encoded image bytes (the native twin of
    /// the wasm `export_node` FFI). A read-back — the loop renders-until-`Full`
    /// first when dirty, so an `apply_deltas` → `export_node` sequence exports
    /// the fresh frame. `format`/`quality` mirror the wasm contract.
    pub fn export_node(
        &self,
        id: u32,
        scale: f32,
        format: u32,
        quality: u32,
        contents_only: bool,
    ) -> Result<Vec<u8>, HostDead> {
        self.request(|reply| Msg::ExportNode {
            id,
            scale,
            format,
            quality,
            contents_only,
            reply,
        })
    }

    /// Emit a node subtree as a VECTOR PDF (the native twin of the wasm
    /// `export_node_pdf` FFI). A read-back — the loop renders-until-`Full` first
    /// when dirty, so an `apply_deltas` → `export_node_pdf` sequence exports the
    /// fresh scene. Vector + resolution-independent, so no scale/format/quality;
    /// an empty `Vec` = a hard `PdfExportError` (mirrors the wasm contract).
    pub fn export_node_pdf(&self, id: u32, contents_only: bool) -> Result<Vec<u8>, HostDead> {
        self.request(|reply| Msg::ExportNodePdf {
            id,
            contents_only,
            reply,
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
        if self.dead.get() {
            return Err(RenderSettleError::HostDead);
        }
        let (reply_tx, reply_rx) = mpsc::sync_channel(1);
        let control = control_state(&self.control);
        if control.cancel_requested {
            return Err(RenderSettleError::Cancelled);
        }
        if !control.thread_alive {
            return Err(RenderSettleError::HostDead);
        }
        let sent = self.tx.send(Msg::WaitUntilFull {
            max_frames,
            max_wall_time_ms,
            reply: reply_tx,
        });
        drop(control);
        if sent.is_err() {
            self.dead.set(true);
            return Err(RenderSettleError::HostDead);
        }
        match reply_rx.recv() {
            Ok(result) => result,
            Err(_) if self.cancellation_handle().is_cancelled() => {
                Err(RenderSettleError::Cancelled)
            }
            Err(_) => {
                self.dead.set(true);
                Err(RenderSettleError::HostDead)
            }
        }
    }

    pub fn measure_label(&self, text: &str, font_size: f32) -> Result<f32, HostDead> {
        let text = text.to_string();
        self.request(|reply| Msg::MeasureLabel {
            text,
            font_size,
            reply,
        })
    }

    /// Whether the render thread is still running (not shut down / not panicked).
    pub fn is_alive(&self) -> bool {
        !self.dead.get() && self.join.as_ref().is_some_and(|h| !h.is_finished())
    }

    /// Signal the thread to stop and join it. Idempotent: a second call is a
    /// no-op, and every subsequent export twin returns `HostDead`. Takes
    /// `&mut self` (rather than consuming) so post-shutdown liveness can be
    /// asserted on the same handle.
    pub fn shutdown(&mut self) {
        if let Some(join) = self.join.take() {
            self.cancellation_handle().cancel_and_wait();
            // Private unconditional wake/termination send; ordinary send is
            // deliberately closed by the cancellation gate.
            let _ = self.tx.send(Msg::Shutdown);
            let _ = join.join();
        }
        self.dead.set(true);
    }
}

impl Drop for RenderHost {
    fn drop(&mut self) {
        // Never leak the render thread: a dropped host stops + joins it.
        self.shutdown();
    }
}

/// The render thread body. Owns `state` / `ctx` / `target` (all thread-affine)
/// for its whole life; drops them here on `Shutdown` (never crosses a boundary).
fn run_thread(
    mut state: RenderState,
    mut ctx: DirectContext,
    mut target: Box<dyn FrameTarget>,
    mut resize: ResizeFn,
    policy: RenderLoopPolicy,
    rx: Receiver<Msg>,
    control: Arc<RenderHostControl>,
) {
    // ONE clock for the thread's whole life — monotonic across frames (the
    // timeslice budget diffs `now_ms()` within a single `render` call).
    let clock = InstantClock::new();
    let mut dirty = false;
    let mut retry_after_missing_drawable = false;

    loop {
        // Render-on-demand: when clean, PARK on `recv` (zero idle frames); when
        // dirty, poll so we can render one frame per loop turn while still staying
        // responsive to newly-arrived messages (the "Partial → drain again" rule).
        let next = match receive_strategy(
            dirty && policy.render_drive == RenderDrivePolicy::Autonomous,
            state.has_background(),
            retry_after_missing_drawable,
        ) {
            ReceiveStrategy::Poll => match rx.try_recv() {
                Ok(m) => Some(m),
                Err(mpsc::TryRecvError::Empty) => None,
                Err(mpsc::TryRecvError::Disconnected) => break,
            },
            ReceiveStrategy::Retry => match rx.recv_timeout(DRAWABLE_RETRY_INTERVAL) {
                Ok(m) => Some(m),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => break,
            },
            ReceiveStrategy::Block => match rx.recv() {
                Ok(m) => Some(m),
                Err(_) => break, // all senders dropped
            },
        };

        match next {
            Some(Msg::Shutdown) => break,
            Some(Msg::WaitUntilFull {
                max_frames,
                max_wall_time_ms,
                reply,
            }) => {
                let Some(_work) = RenderWorkGuard::try_start(&control) else {
                    drop(reply);
                    continue;
                };
                let result = wait_explicit_until_full(
                    &mut *target,
                    &mut ctx,
                    &mut state,
                    &mut dirty,
                    policy.frame_budget_ms,
                    max_frames,
                    max_wall_time_ms,
                    &clock,
                    &control,
                    policy.render_drive,
                );
                let _ = reply.send(result);
            }
            Some(msg) => {
                // Autonomous readback draining is a separately guarded work unit.
                // If cancellation wins, dropping `msg` drops any reply sender so
                // the waiting caller observes cancellation/host death promptly.
                if policy.render_drive == RenderDrivePolicy::Autonomous
                    && msg.is_readback()
                    && dirty
                    && state.has_background()
                {
                    let Some(_work) = RenderWorkGuard::try_start(&control) else {
                        drop(msg);
                        continue;
                    };
                    match render_until_full(
                        &mut *target,
                        &mut ctx,
                        &mut state,
                        policy.frame_budget_ms,
                        &clock,
                        &control,
                    ) {
                        Some(true) => dirty = false,
                        Some(false) => {}
                        None => {
                            drop(msg);
                            continue;
                        }
                    }
                }
                let Some(_work) = RenderWorkGuard::try_start(&control) else {
                    drop(msg);
                    continue;
                };
                let msg = if state.has_background() {
                    msg
                } else {
                    let Some(msg) = reply_empty_to_unready_readback(msg) else {
                        continue;
                    };
                    msg
                };
                if handle(
                    msg,
                    &mut state,
                    &mut resize,
                    policy.registration_ack.as_deref(),
                ) {
                    dirty = true;
                }
            }
            // Dirty with no pending message → paint exactly ONE frame. A `Partial`
            // leaves `dirty` set so the next turn (after a try_recv drain) resumes.
            None => {
                debug_assert!(state.has_background());
                debug_assert_eq!(policy.render_drive, RenderDrivePolicy::Autonomous);
                let Some(_work) = RenderWorkGuard::try_start(&control) else {
                    continue;
                };
                if target.begin_frame(&mut ctx, &mut state) {
                    retry_after_missing_drawable = false;
                    let ft = state.render(policy.frame_budget_ms, &clock);
                    target.end_frame(&mut ctx);
                    if ft == crate::render::FrameType::Full {
                        dirty = false;
                    }
                } else {
                    // Keep the work armed, but wait before the next attempt so a
                    // temporarily missing drawable neither loses the first frame
                    // nor hot-spins. Incoming messages wake the wait immediately.
                    retry_after_missing_drawable = true;
                }
            }
        }
    }

    // Shutdown: drop the thread-affine GPU resources here, on their own thread.
    drop(state);
    drop(target);
    drop(ctx);
}

/// Before the product-owned background arrives, surface-derived read-backs are
/// explicitly unavailable. Reply with each API's empty value instead of exposing
/// bytes from a GPU surface that has never been painted.
fn reply_empty_to_unready_readback(msg: Msg) -> Option<Msg> {
    match msg {
        Msg::SavedLayerCount { reply } => {
            let _ = reply.send(0);
        }
        Msg::ReadFrameMetrics { reply } => {
            let _ = reply.send(Vec::new());
        }
        Msg::CaretRectFor { reply, .. } => {
            let _ = reply.send([0.0; 3]);
        }
        Msg::SelectionRectsFor { reply, .. }
        | Msg::TextLayoutSnapshot { reply, .. }
        | Msg::SamplePixels { reply, .. }
        | Msg::ExportNode { reply, .. }
        | Msg::ExportNodePdf { reply, .. } => {
            let _ = reply.send(Vec::new());
        }
        Msg::PmPosAtPoint { reply, .. } => {
            let _ = reply.send(0);
        }
        Msg::TextExtents { reply, .. } => {
            let _ = reply.send([0.0; 2]);
        }
        Msg::MeasureLabel { reply, .. } => {
            let _ = reply.send(0.0);
        }
        other => return Some(other),
    }
    None
}

/// Drain the timesliced schedule to a `Full` frame (used before answering a
/// read-back). Bounded by the target's ability to present — a skipped frame
/// (no drawable) stops the loop so the read-back answers off current content.
///
/// Returns `true` iff a `Full` frame was actually reached. A `false` return
/// means `begin_frame` bailed (no drawable) before any `Full` frame, so the
/// caller must KEEP the scene marked dirty — clearing it would strand the
/// pending scene change until the next unrelated message.
fn render_until_full(
    target: &mut dyn FrameTarget,
    ctx: &mut DirectContext,
    state: &mut RenderState,
    budget_ms: f64,
    clock: &InstantClock,
    control: &RenderHostControl,
) -> Option<bool> {
    loop {
        if control_state(control).cancel_requested {
            return None;
        }
        if !target.begin_frame(ctx, state) {
            return Some(false);
        }
        let ft = state.render(budget_ms, clock);
        target.end_frame(ctx);
        if ft == crate::render::FrameType::Full {
            return Some(true);
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn wait_explicit_until_full(
    target: &mut dyn FrameTarget,
    ctx: &mut DirectContext,
    state: &mut RenderState,
    dirty: &mut bool,
    frame_budget_ms: f64,
    max_frames: u32,
    max_wall_time_ms: f64,
    clock: &InstantClock,
    control: &RenderHostControl,
    render_drive: RenderDrivePolicy,
) -> Result<RenderSettleEvidence, RenderSettleError> {
    if render_drive != RenderDrivePolicy::Explicit {
        return Err(RenderSettleError::WrongDrivePolicy);
    }
    if max_frames == 0
        || max_frames > 240
        || !max_wall_time_ms.is_finite()
        || max_wall_time_ms <= 0.0
        || max_wall_time_ms > 30_000.0
    {
        return Err(RenderSettleError::InvalidBudget);
    }
    if control_state(control).cancel_requested {
        return Err(RenderSettleError::Cancelled);
    }
    if !state.has_background() {
        return Err(RenderSettleError::BackgroundUnready);
    }
    if !*dirty {
        return Ok(RenderSettleEvidence {
            status: RenderSettleStatus::Full,
            frames: 0,
            elapsed_ms: 0.0,
        });
    }

    let started = clock.now_ms();
    let mut frames = 0;
    loop {
        if control_state(control).cancel_requested {
            return Err(RenderSettleError::Cancelled);
        }
        let elapsed = (clock.now_ms() - started).max(0.0);
        if frames >= max_frames || elapsed >= max_wall_time_ms {
            return Ok(bounded_settle_evidence(
                RenderSettleStatus::Exhausted,
                frames,
                elapsed,
                max_wall_time_ms,
            ));
        }
        let remaining = max_wall_time_ms - elapsed;
        if !target.begin_frame(ctx, state) {
            return Ok(bounded_settle_evidence(
                RenderSettleStatus::Exhausted,
                frames,
                elapsed,
                max_wall_time_ms,
            ));
        }
        let frame_type = state.render(frame_budget_ms.min(remaining), clock);
        target.end_frame(ctx);
        frames += 1;
        if control_state(control).cancel_requested {
            return Err(RenderSettleError::Cancelled);
        }
        let elapsed = (clock.now_ms() - started).max(0.0);
        if let Some(evidence) =
            explicit_post_frame_evidence(frame_type, frames, max_frames, elapsed, max_wall_time_ms)
        {
            if evidence.status == RenderSettleStatus::Full {
                *dirty = false;
            }
            return Ok(evidence);
        }
    }
}

fn bounded_settle_evidence(
    status: RenderSettleStatus,
    frames: u32,
    elapsed_ms: f64,
    max_wall_time_ms: f64,
) -> RenderSettleEvidence {
    RenderSettleEvidence {
        status,
        frames,
        elapsed_ms: elapsed_ms.min(max_wall_time_ms),
    }
}

fn explicit_post_frame_evidence(
    frame_type: crate::render::FrameType,
    frames: u32,
    max_frames: u32,
    elapsed_ms: f64,
    max_wall_time_ms: f64,
) -> Option<RenderSettleEvidence> {
    let status = if elapsed_ms >= max_wall_time_ms {
        RenderSettleStatus::Exhausted
    } else if frame_type == crate::render::FrameType::Full {
        RenderSettleStatus::Full
    } else if frames >= max_frames {
        RenderSettleStatus::Exhausted
    } else {
        return None;
    };
    Some(bounded_settle_evidence(
        status,
        frames,
        elapsed_ms,
        max_wall_time_ms,
    ))
}

/// Apply one message to `state`, sending any reply. Returns `true` if the message
/// may have changed visible content (so the loop should render). Read-backs and
/// pure queries return `false`.
///
/// `Shutdown` is handled by the loop, never here.
fn handle(
    msg: Msg,
    state: &mut RenderState,
    resize: &mut ResizeFn,
    registration_ack: Option<&(dyn Fn() + Send + Sync)>,
) -> bool {
    match msg {
        Msg::ApplyDeltas { buf, reply } => {
            // Mirror the wasm boundary: a null/empty buffer is a benign no-op (0),
            // never reaching the delta parser (so it can't produce a `DeltaError`).
            if buf.is_empty() {
                let _ = reply.send(0);
                return false;
            }
            let code = state.apply_deltas(&buf);
            let _ = reply.send(code);
            true
        }
        Msg::RegisterAsset { id, bytes, reply } => {
            // Wasm skips an empty range (`len == 0` → early return). No-op here too.
            if bytes.is_empty() {
                let _ = reply.send(());
                return false;
            }
            state.register_asset(id, bytes);
            if let Some(ack) = registration_ack {
                ack();
            }
            let _ = reply.send(());
            true
        }
        Msg::RegisterAssetRgba {
            id,
            rgba,
            width,
            height,
            reply,
        } => {
            if rgba.is_empty() {
                let _ = reply.send(());
                return false;
            }
            state.register_asset_rgba(id, rgba, width, height);
            if let Some(ack) = registration_ack {
                ack();
            }
            let _ = reply.send(());
            true
        }
        Msg::UnregisterAsset { id } => {
            state.unregister_asset(id);
            true
        }
        Msg::RegisterFont {
            id,
            bytes,
            weight,
            style,
            flags,
            reply,
        } => {
            if bytes.is_empty() {
                let _ = reply.send(());
                return false;
            }
            state.register_font(id, &bytes, weight, style, flags);
            if let Some(ack) = registration_ack {
                ack();
            }
            let _ = reply.send(());
            true
        }
        Msg::SetViewport {
            x,
            y,
            scale,
            width,
            height,
            dpr,
        } => {
            state.set_viewport(x, y, scale, width, height, dpr);
            true
        }
        Msg::ResizeSurface {
            width,
            height,
            reply,
        } => {
            // Mirror the wasm `resize_surface`: 0 ok, 3 surface-wrap failed (old
            // surface kept). There is no `-1` uninit path — the state is always
            // present on a live host.
            let ok = state.resize_screen(width as f32, height as f32, |ctx| {
                resize(ctx, width, height)
            });
            let _ = reply.send(if ok { 0 } else { 3 });
            true
        }
        Msg::SetFastMode { on } => {
            state.set_fast_mode(on);
            true
        }
        Msg::ClearFastMode => {
            state.clear_fast_mode();
            true
        }
        Msg::SetDebugTiles { on } => {
            state.set_debug_tiles(on);
            true
        }
        Msg::SetPhantomCheck { on } => {
            state.set_phantom_check(on);
            true
        }
        Msg::SetBackground {
            bg_color,
            dot_color,
            pattern,
        } => {
            state.set_background(bg_color, dot_color, pattern as u8);
            true
        }
        Msg::SetChrome { buf } => {
            state.set_chrome(&buf);
            true
        }
        Msg::SetModifier { id, tx, ty } => {
            state.set_modifier(id, tx, ty);
            true
        }
        Msg::SetModifierBox {
            id,
            x,
            y,
            w,
            h,
            rotation,
        } => {
            state.set_modifier_box(id, x, y, w, h, rotation);
            true
        }
        Msg::SetModifierCorner { id, radii } => {
            state.set_modifier_corner(id, radii);
            true
        }
        Msg::CleanModifiers => {
            state.clean_modifiers();
            true
        }
        Msg::NodeExportGeometry {
            id,
            scale,
            contents_only,
            reply,
        } => {
            let _ = reply.send(
                state
                    .node_export_geometry(id, scale, contents_only)
                    .map(|(left, top, width, height)| [left, top, width, height]),
            );
            false
        }
        Msg::SavedLayerCount { reply } => {
            let _ = reply.send(crate::render::paint::save_layer_count());
            false
        }
        Msg::ReadFrameMetrics { reply } => {
            let m = crate::metrics::frame_metrics();
            let v = state.vram_report();
            let mut buf = [0u8; crate::render::engine::FRAME_METRICS_BYTES];
            crate::render::engine::pack_frame_metrics(&m, &v, &mut buf);
            let _ = reply.send(buf.to_vec());
            false
        }
        Msg::CaretRectFor { id, pm_pos, reply } => {
            let _ = reply.send(state.caret_rect_for(id, pm_pos));
            false
        }
        Msg::SelectionRectsFor {
            id,
            from,
            to,
            reply,
        } => {
            let _ = reply.send(state.selection_rects_for(id, from, to));
            false
        }
        Msg::PmPosAtPoint { id, x, y, reply } => {
            let _ = reply.send(state.pm_pos_at_point(id, x, y));
            false
        }
        Msg::TextLayoutSnapshot { id, reply } => {
            let _ = reply.send(state.text_layout_snapshot(id));
            false
        }
        Msg::TextExtents { id, reply } => {
            let _ = reply.send(state.text_extents(id));
            false
        }
        Msg::SamplePixels { x, y, w, h, reply } => {
            let _ = reply.send(state.sample_pixels(x, y, w, h));
            false
        }
        Msg::MeasureLabel {
            text,
            font_size,
            reply,
        } => {
            let _ = reply.send(state.measure_label(&text, font_size));
            false
        }
        Msg::ExportNode {
            id,
            scale,
            format,
            quality,
            contents_only,
            reply,
        } => {
            let _ = reply.send(state.export_node(id, scale, format, quality, contents_only));
            false
        }
        Msg::ExportNodePdf {
            id,
            contents_only,
            reply,
        } => {
            // Mirror the wasm FFI: a hard `PdfExportError` collapses to an EMPTY
            // buffer (the report is dropped — bytes-or-empty, like the raster path).
            let bytes = state
                .export_node_pdf(id, contents_only)
                .map(|(bytes, _report)| bytes)
                .unwrap_or_default();
            let _ = reply.send(bytes);
            false
        }
        // The loop intercepts control messages; they never reach the handler.
        Msg::WaitUntilFull { .. } | Msg::Shutdown => false,
    }
}

#[cfg(test)]
mod protocol_tests {
    use super::*;
    use std::sync::mpsc;
    use std::thread;
    use std::time::Duration;

    fn test_control(thread_alive: bool) -> Arc<RenderHostControl> {
        Arc::new(RenderHostControl {
            state: Mutex::new(RenderHostControlState {
                cancel_requested: false,
                work_active: false,
                thread_alive,
            }),
            work_finished: Condvar::new(),
        })
    }

    fn test_live_control() -> Arc<RenderHostControl> {
        test_control(true)
    }

    fn test_stopped_control() -> Arc<RenderHostControl> {
        test_control(false)
    }

    #[test]
    fn post_frame_full_returns_complete_evidence_on_the_last_permitted_frame() {
        assert_eq!(
            explicit_post_frame_evidence(
                crate::render::FrameType::Full,
                3,
                3,
                9.0,
                10.0,
            ),
            Some(RenderSettleEvidence {
                status: RenderSettleStatus::Full,
                frames: 3,
                elapsed_ms: 9.0,
            }),
        );
    }

    #[test]
    fn post_frame_wall_boundary_and_overshoot_return_clamped_complete_evidence() {
        assert_eq!(
            explicit_post_frame_evidence(
                crate::render::FrameType::Full,
                1,
                3,
                10.0,
                10.0,
            ),
            Some(RenderSettleEvidence {
                status: RenderSettleStatus::Exhausted,
                frames: 1,
                elapsed_ms: 10.0,
            }),
        );
        assert_eq!(
            explicit_post_frame_evidence(
                crate::render::FrameType::Full,
                1,
                3,
                10.5,
                10.0,
            ),
            Some(RenderSettleEvidence {
                status: RenderSettleStatus::Exhausted,
                frames: 1,
                elapsed_ms: 10.0,
            }),
        );
    }

    #[test]
    fn post_frame_frame_exhaustion_returns_actual_bounded_elapsed_and_frame_count() {
        assert_eq!(
            explicit_post_frame_evidence(
                crate::render::FrameType::Partial,
                3,
                3,
                9.0,
                10.0,
            ),
            Some(RenderSettleEvidence {
                status: RenderSettleStatus::Exhausted,
                frames: 3,
                elapsed_ms: 9.0,
            }),
        );
    }

    #[test]
    fn cancellation_barrier_waits_for_generic_guarded_work() {
        let control = test_live_control();
        let cancellation = RenderHostCancellation {
            control: Arc::clone(&control),
        };
        let (entered_tx, entered_rx) = mpsc::sync_channel(0);
        let (release_tx, release_rx) = mpsc::sync_channel(0);
        let worker_control = Arc::clone(&control);
        let worker = thread::spawn(move || {
            let _work = RenderWorkGuard::try_start(&worker_control).expect("live work guard");
            entered_tx.send(()).unwrap();
            release_rx.recv().unwrap();
        });
        entered_rx.recv().unwrap();
        cancellation.request_cancel();

        let (done_tx, done_rx) = mpsc::sync_channel(0);
        let waiter = thread::spawn(move || {
            cancellation.wait_until_quiescent();
            done_tx.send(()).unwrap();
        });
        assert!(
            done_rx.recv_timeout(Duration::from_millis(20)).is_err(),
            "barrier returned while generic guarded work was active",
        );
        release_tx.send(()).unwrap();
        done_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("barrier completes after guarded work drops");
        worker.join().unwrap();
        waiter.join().unwrap();
        assert!(RenderWorkGuard::try_start(&control).is_none());
    }

    #[test]
    fn panic_and_thread_exit_drop_raii_guards_without_stranding_the_barrier() {
        let control = test_stopped_control();
        let cancellation = RenderHostCancellation {
            control: Arc::clone(&control),
        };
        let worker_control = Arc::clone(&control);
        let worker = thread::spawn(move || {
            let _lifetime = RenderThreadLifetimeGuard::start(Arc::clone(&worker_control));
            let _work = RenderWorkGuard::try_start(&worker_control).expect("live work guard");
            panic!("injected guarded-work panic");
        });
        assert!(worker.join().is_err());
        cancellation.wait_until_quiescent();
        let state = control_state(&control);
        assert!(!state.work_active);
        assert!(!state.thread_alive);
        drop(state);
        assert!(RenderWorkGuard::try_start(&control).is_none());
    }

    #[test]
    fn missing_drawable_keeps_dirty_work_on_a_bounded_retry() {
        assert_eq!(
            receive_strategy(false, false, false),
            ReceiveStrategy::Block
        );
        assert_eq!(receive_strategy(true, false, false), ReceiveStrategy::Block);
        assert_eq!(receive_strategy(true, true, false), ReceiveStrategy::Poll);
        assert_eq!(receive_strategy(true, true, true), ReceiveStrategy::Retry);
    }

    #[test]
    fn readback_before_background_replies_with_empty_data() {
        let (reply, response) = mpsc::sync_channel(1);
        let msg = Msg::SamplePixels {
            x: 0,
            y: 0,
            w: 1,
            h: 1,
            reply,
        };

        assert!(reply_empty_to_unready_readback(msg).is_none());
        assert!(response.recv().expect("read-back reply").is_empty());
    }

    #[test]
    fn mutation_before_background_still_reaches_the_state_handler() {
        let msg = Msg::SetViewport {
            x: 0.0,
            y: 0.0,
            scale: 1.0,
            width: 100.0,
            height: 100.0,
            dpr: 1.0,
        };

        assert!(matches!(
            reply_empty_to_unready_readback(msg),
            Some(Msg::SetViewport { .. })
        ));
    }
}

#[cfg(all(test, feature = "metal"))]
mod metal_tests {
    use super::*;
    use crate::platform::metal;
    use crate::render::{RenderState, Viewport};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::mpsc;

    #[derive(Default)]
    struct BranchGate {
        entered: AtomicUsize,
        open: Mutex<bool>,
        wake: Condvar,
    }

    impl BranchGate {
        fn wait(&self) {
            self.entered.fetch_add(1, Ordering::SeqCst);
            let mut open = self
                .open
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            while !*open {
                open = self
                    .wake
                    .wait(open)
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
            }
        }

        fn await_entered(&self) {
            let deadline = std::time::Instant::now() + Duration::from_secs(2);
            while self.entered.load(Ordering::SeqCst) == 0 {
                assert!(
                    std::time::Instant::now() < deadline,
                    "actual run_thread branch did not enter its blocking seam"
                );
                std::thread::yield_now();
            }
        }

        fn release(&self) {
            *self
                .open
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner()) = true;
            self.wake.notify_all();
        }
    }

    struct BlockingTarget {
        begin_gate: Arc<BranchGate>,
    }

    impl FrameTarget for BlockingTarget {
        fn begin_frame(&mut self, _ctx: &mut DirectContext, _state: &mut RenderState) -> bool {
            self.begin_gate.wait();
            true
        }

        fn end_frame(&mut self, ctx: &mut DirectContext) {
            ctx.flush_and_submit();
        }
    }

    fn spawn_branch_host(
        begin_gate: Arc<BranchGate>,
        resize_gate: Arc<BranchGate>,
    ) -> Option<RenderHost> {
        metal::offscreen_pair(1, 1)?;
        RenderHost::spawn(
            move || {
                let (ctx, screen) = metal::offscreen_pair(64, 64)?;
                Some(BuiltTarget {
                    ctx,
                    screen,
                    target: Box::new(BlockingTarget { begin_gate }),
                    resize: Box::new(move |ctx, width, height| {
                        resize_gate.wait();
                        metal::offscreen_surface(ctx, width, height)
                    }),
                })
            },
            HostConfig {
                viewport: viewport(64.0, 64.0),
                budget: None,
                frame_budget_ms: 16.0,
                render_drive: RenderDrivePolicy::Autonomous,
            },
        )
        .ok()
    }

    fn assert_cancel_barrier_waits_for_actual_branch(
        cancellation: RenderHostCancellation,
        release: &BranchGate,
    ) {
        cancellation.request_cancel();
        let (done_tx, done_rx) = mpsc::sync_channel(0);
        let waiter = std::thread::spawn(move || {
            cancellation.wait_until_quiescent();
            done_tx.send(()).unwrap();
        });
        let returned_early = done_rx.recv_timeout(Duration::from_millis(20)).is_ok();
        release.release();
        if !returned_early {
            done_rx
                .recv_timeout(Duration::from_secs(2))
                .expect("branch guard drop releases cancellation barrier");
        }
        waiter.join().unwrap();
        assert!(
            !returned_early,
            "cancellation barrier returned while the actual run_thread branch was blocked",
        );
    }

    /// A `FrameTarget` whose `begin_frame` fails `fail` times (mimicking an
    /// on-screen target with no drawable this instant) then presents normally.
    struct FlakyTarget {
        fail: u32,
    }

    impl FrameTarget for FlakyTarget {
        fn begin_frame(&mut self, _ctx: &mut DirectContext, _state: &mut RenderState) -> bool {
            if self.fail > 0 {
                self.fail -= 1;
                return false;
            }
            true
        }

        fn end_frame(&mut self, ctx: &mut DirectContext) {
            ctx.flush_and_submit();
        }
    }

    fn viewport(w: f32, h: f32) -> Viewport {
        Viewport {
            scale: 1.0,
            dpr: 1.0,
            surface_w: w,
            surface_h: h,
            ..Viewport::default()
        }
    }

    #[test]
    fn actual_run_thread_handler_branch_holds_cancellation_barrier() {
        let begin_gate = Arc::new(BranchGate::default());
        begin_gate.release();
        let resize_gate = Arc::new(BranchGate::default());
        let Some(mut host) = spawn_branch_host(begin_gate, Arc::clone(&resize_gate)) else {
            eprintln!("actual handler branch proof: no Metal device; skipping");
            return;
        };
        let (reply, _response) = mpsc::sync_channel(1);
        host.tx
            .send(Msg::ResizeSurface {
                width: 64,
                height: 64,
                reply,
            })
            .unwrap();
        resize_gate.await_entered();
        assert_cancel_barrier_waits_for_actual_branch(host.cancellation_handle(), &resize_gate);
        host.shutdown();
    }

    #[test]
    fn actual_run_thread_autonomous_dirty_frame_holds_cancellation_barrier() {
        let begin_gate = Arc::new(BranchGate::default());
        let resize_gate = Arc::new(BranchGate::default());
        resize_gate.release();
        let Some(mut host) = spawn_branch_host(Arc::clone(&begin_gate), resize_gate) else {
            eprintln!("actual autonomous frame branch proof: no Metal device; skipping");
            return;
        };
        host.set_background(0, 0, 1).unwrap();
        begin_gate.await_entered();
        assert_cancel_barrier_waits_for_actual_branch(host.cancellation_handle(), &begin_gate);
        host.shutdown();
    }

    #[test]
    fn actual_run_thread_autonomous_readback_drain_holds_cancellation_barrier() {
        let begin_gate = Arc::new(BranchGate::default());
        let resize_gate = Arc::new(BranchGate::default());
        let Some(mut host) = spawn_branch_host(Arc::clone(&begin_gate), Arc::clone(&resize_gate))
        else {
            eprintln!("actual autonomous readback branch proof: no Metal device; skipping");
            return;
        };

        let (resize_reply, _resize_response) = mpsc::sync_channel(1);
        host.tx
            .send(Msg::ResizeSurface {
                width: 64,
                height: 64,
                reply: resize_reply,
            })
            .unwrap();
        resize_gate.await_entered();
        host.tx
            .send(Msg::SetBackground {
                bg_color: 0,
                dot_color: 0,
                pattern: 1,
            })
            .unwrap();
        let (apply_reply, _apply_response) = mpsc::sync_channel(1);
        host.tx
            .send(Msg::ApplyDeltas {
                buf: crate::testing::tiny_scene_delta_v2().0,
                reply: apply_reply,
            })
            .unwrap();
        let (readback_reply, _readback_response) = mpsc::sync_channel(1);
        host.tx
            .send(Msg::SamplePixels {
                x: 0,
                y: 0,
                w: 1,
                h: 1,
                reply: readback_reply,
            })
            .unwrap();
        resize_gate.release();

        begin_gate.await_entered();
        assert_cancel_barrier_waits_for_actual_branch(host.cancellation_handle(), &begin_gate);
        host.shutdown();
    }

    /// RC-I2: `render_until_full` must report whether a `Full` frame was actually
    /// reached, so the read-back loop only clears `dirty` when the scene truly
    /// rendered. A `begin_frame` bail (no drawable) returns `false` → `dirty`
    /// stays armed and the pending scene change is not stranded.
    #[test]
    fn render_until_full_reports_whether_full_was_reached() {
        const SIZE: i32 = 64;
        let Some((ctx, screen)) = metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!(
                "render_until_full_reports_whether_full_was_reached: no Metal device; skipping"
            );
            return;
        };
        let mut ctx = ctx;
        let mut state = RenderState::new(ctx.clone(), screen, viewport(SIZE as f32, SIZE as f32));
        crate::testing::configure_test_background(&mut state);
        // A real scene so a Full frame is meaningful (not a trivially-empty pass).
        assert!(state.apply_deltas(&crate::testing::tiny_scene_delta_v2().0) >= 0);
        let clock = InstantClock::new();
        let control = Arc::new(RenderHostControl {
            state: Mutex::new(RenderHostControlState {
                cancel_requested: false,
                work_active: false,
                thread_alive: true,
            }),
            work_finished: Condvar::new(),
        });

        // begin_frame bails on the first call → no Full frame reached → false,
        // and the scene is still unrendered (must stay dirty).
        let mut bailing = FlakyTarget { fail: 1 };
        assert!(
            render_until_full(&mut bailing, &mut ctx, &mut state, 16.0, &clock, &control)
                == Some(false),
            "a no-drawable bail must report Full NOT reached",
        );

        // A presenting target drains the schedule to Full → true.
        let mut presenting = FlakyTarget { fail: 0 };
        assert!(
            render_until_full(
                &mut presenting,
                &mut ctx,
                &mut state,
                16.0,
                &clock,
                &control,
            ) == Some(true),
            "a presenting target drains to Full",
        );
    }
}
