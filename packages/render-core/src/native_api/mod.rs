//! Native driver: a render thread that OWNS a `RenderState` behind a channel
//! that mirrors the wasm export surface (`wasm_api.rs`). The Tauri/native shell
//! constructs a `RenderHost`, then calls the export-twin methods — fire-and-forget
//! for the void exports (`register_font`, `set_debug_tiles`, …) and blocking
//! request-reply for the value-returning ones (`resize_surface`, `sample_pixels`,
//! the text read-backs, …). The loop is render-on-demand: it parks on `recv`
//! when idle and renders only after a message implies a possible visual change.
//!
//! ## One frame, one message
//! The per-frame state (`apply_deltas`, `set_viewport`, `set_chrome`,
//! `set_background`, the modifiers) has a twin here for wasm parity, but the
//! shell does not push it a message at a time. It sends [`Msg::FrameCommit`] —
//! the whole frame's command log in one message, applied inside one `handle`
//! call, because this loop arms a repaint on every message and its queue drains
//! BETWEEN two messages of the same frame. See `frame_commit.rs`; the wasm host
//! needs no equivalent, its calls being atomic within one JS tick already.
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
//! ## Exports are DEFERRED, not waited out
//! `Msg::ExportNode` / `Msg::ExportRegion` are the one pair of read-backs the
//! loop does not answer from `handle`. An export is a budgeted, resumable job on
//! `RenderState`, so the loop ENQUEUES it, HOLDS the caller's `reply`, and steps
//! the job between frames — answering once the job reports `Full`. The caller's
//! blocking request simply takes longer while the canvas keeps painting, over
//! the same one-shot channel every other request-reply export uses. Nothing
//! above the boundary changes.
//!
//! `RenderState` runs its export queue oldest-first, so the held replies are a
//! deque answered from the front. That order is the only export policy this
//! driver owns — whether a second request waits or displaces the first is decided
//! once, in the renderer both hosts share.
//!
//! ## Liveness
//! Any channel error (thread panicked / dropped its receiver) surfaces as
//! `Err(HostDead)` from every method — there is no `-9` "no state" path inside a
//! LIVE host (that wasm code only fired before `init_gl`; here the state is built
//! before the host handle exists). The shell maps `HostDead` to the wasm-fallback
//! path (Phase 2/3).

mod frame_commit;
mod frame_target;
mod messages;

pub use frame_target::{FrameTarget, OffscreenTarget};

use std::cell::Cell;
use std::collections::VecDeque;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::thread::JoinHandle;
use std::time::Duration;

use skia_safe::gpu::DirectContext;
use skia_safe::Surface;

use crate::render::engine::RegionExportRequest;
use crate::render::{FrameType, InstantClock, RenderState, Viewport};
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
}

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

/// The slice one loop turn gives an in-flight export, in milliseconds. A quarter
/// of a 16 ms frame: small enough that a turn which also painted a full frame
/// stays near the budget the canvas needs, large enough that a heavy export
/// finishes in tens of turns rather than thousands. The web engine spends the
/// same slice after its render call, so both hosts step an export at one rate.
const EXPORT_STEP_BUDGET_MS: f64 = 4.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ReceiveStrategy {
    Block,
    Poll,
    Retry,
}

fn receive_strategy(
    dirty: bool,
    pending_export: bool,
    has_background: bool,
    retry_after_missing_drawable: bool,
) -> ReceiveStrategy {
    if !pending_export && (!has_background || !dirty) {
        // Nothing owed to anyone — park until a message arrives.
        //
        // A PENDING EXPORT NEVER PARKS, whatever the background says. It used to,
        // and was safe only because `reply_empty_to_unready_readback` answers the
        // export messages empty until a background arrives — an inclusion that is
        // arguably wrong on the merits: an offscreen export supplies its own clear
        // colour and never reads the canvas background, and the wasm host does not
        // gate on it at all. Reading the guarantee off THIS condition instead means
        // a job in flight cannot strand its caller on an idle application however
        // that list is later trimmed.
        //
        // THAT DOES NOT MAKE THE LIST FREE TO TRIM. The export entries are also
        // what keeps `pending_export` implying `has_background` — no export can be
        // enqueued before a background arrives, and a background never goes away —
        // and the idle branch's `debug_assert!(state.has_background())` (plus
        // `RenderState::render`'s own precondition) is written against exactly
        // that. Drop the exports from the list and `SetViewport` + `ExportRegion`
        // before the first background reach a `dirty` paint with no background.
        // A parity fix there has to relax that branch in the same change.
        ReceiveStrategy::Block
    } else if retry_after_missing_drawable && !pending_export {
        ReceiveStrategy::Retry
    } else {
        // A job in flight polls even on a clean canvas, and never waits out the
        // frame's no-drawable back-off: an export paints offscreen and is never
        // presented, so a missing drawable is not its problem — while a caller
        // parked on its reply very much is.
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

/// A handle to the render thread. Cheap to hold; NOT `Clone` (there is one owner
/// of the shutdown/join). Send messages via the export-twin methods.
pub struct RenderHost {
    tx: Sender<Msg>,
    join: Option<JoinHandle<()>>,
    /// Latches once the thread is known-unreachable so subsequent calls short-
    /// circuit to `HostDead` without touching the channel.
    dead: Cell<bool>,
}

impl RenderHost {
    /// Spawn the render thread, run `build` ON it (so the !Send target is
    /// constructed thread-side), construct `RenderState`, and block until the
    /// thread reports build success or failure.
    pub fn spawn<F>(build: F, config: HostConfig) -> Result<RenderHost, SpawnError>
    where
        F: FnOnce() -> Option<BuiltTarget> + Send + 'static,
    {
        let (tx, rx) = mpsc::channel::<Msg>();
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
                // Build succeeded — hand the caller its handle, then run the loop.
                let _ = ready_tx.send(Ok(()));
                run_thread(state, ctx, target, resize, config.frame_budget_ms, rx);
            })
            .map_err(|_| SpawnError)?;

        match ready_rx.recv() {
            Ok(Ok(())) => Ok(RenderHost {
                tx,
                join: Some(join),
                dead: Cell::new(false),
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
        self.tx.send(msg).map_err(|_| {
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
        self.tx.send(make(rtx)).map_err(|_| {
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

    /// Apply one engine frame's whole command log indivisibly (native-only — see
    /// `Msg::FrameCommit`). Request/reply so the caller gets the frame's delta
    /// status, exactly as the unbatched `apply_deltas` did.
    pub fn frame_commit(&self, buf: Vec<u8>) -> Result<i32, HostDead> {
        self.request(|reply| Msg::FrameCommit { buf, reply })
    }

    pub fn register_asset(&self, id: u32, bytes: Vec<u8>) -> Result<(), HostDead> {
        self.send(Msg::RegisterAsset { id, bytes })
    }

    pub fn register_asset_rgba(
        &self,
        id: u32,
        rgba: Vec<u8>,
        width: u32,
        height: u32,
    ) -> Result<(), HostDead> {
        self.send(Msg::RegisterAssetRgba {
            id,
            rgba,
            width,
            height,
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
        self.send(Msg::RegisterFont {
            id,
            bytes,
            weight,
            style,
            flags,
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
    ///
    /// The call BLOCKS for as long as the export takes, but the render thread
    /// does not: it steps the job between frames, so the canvas keeps painting
    /// throughout. A request made while another export is unanswered WAITS its
    /// turn in render-core's export queue and then runs — it is not displaced,
    /// and it displaces nothing. An EMPTY `Vec` is the long-standing "no export"
    /// answer — a rejected request, or a job a delta / a font or asset
    /// registration cancelled.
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

    /// Raster-export the ordered scene roots through an explicit world-to-screen
    /// camera (the native twin of the wasm `export_region` FFI). Like the other
    /// exports this is a read-back, so the loop drains to `Full` first. The bake
    /// ignores live gesture overlays and the on-screen viewport, so the bytes
    /// depend only on the document and the request.
    ///
    /// Stepped between frames like `export_node`, with the same empty-`Vec`
    /// "no export" answer.
    pub fn export_region(&self, request: RegionExportRequest) -> Result<Vec<u8>, HostDead> {
        self.request(|reply| Msg::ExportRegion { request, reply })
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
            // Best-effort: if the thread already died, the send fails harmlessly.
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
    budget_ms: f64,
    rx: Receiver<Msg>,
) {
    // ONE clock for the thread's whole life — monotonic across frames (the
    // timeslice budget diffs `now_ms()` within a single `render` call).
    let clock = InstantClock::new();
    let mut dirty = false;
    let mut retry_after_missing_drawable = false;
    // The replies of the exports render-core has been asked for and not yet
    // answered, IN THE ORDER IT WILL ANSWER THEM. render-core runs its export
    // queue oldest-first and each `take_export_bytes` answers exactly one
    // request, so popping the front on every `Full` is the whole hand-off — the
    // TRANSPORT half of a policy that lives in the renderer both hosts share.
    // A non-empty deque is what keeps the loop turning (and what a shutdown must
    // drop) — see `step_export`.
    let mut export_replies: VecDeque<Reply<Vec<u8>>> = VecDeque::new();

    loop {
        // Render-on-demand: with nothing owed, PARK on `recv` (zero idle frames);
        // with a dirty canvas or an export in flight, poll so we can give the turn
        // one frame / one export slice while staying responsive to newly-arrived
        // messages (the "Partial → drain again" rule).
        let next = match receive_strategy(
            dirty,
            !export_replies.is_empty(),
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
            Some(msg) => {
                let msg = if state.has_background() {
                    msg
                } else {
                    let Some(msg) = reply_empty_to_unready_readback(msg) else {
                        continue;
                    };
                    msg
                };
                // A read-back must reflect the latest scene: render-until-Full
                // FIRST when dirty, then answer off the fresh content. Clear
                // `dirty` ONLY if Full was actually reached — if `begin_frame`
                // bailed every iteration (on-screen no-drawable), the scene is
                // still unrendered and must stay armed for the next turn.
                if msg.is_readback() && dirty && state.has_background() {
                    let reached_full =
                        render_until_full(&mut *target, &mut ctx, &mut state, budget_ms, &clock);
                    if reached_full {
                        dirty = false;
                    }
                }
                if handle(msg, &mut state, &mut resize, &mut export_replies) {
                    dirty = true;
                }
            }
            // Nothing queued → give the turn to the work the loop owes: paint ONE
            // frame when dirty (a `Partial` leaves `dirty` set so the next turn,
            // after a try_recv drain, resumes), then advance the export by one
            // slice. The canvas goes first; the export takes what is left of the
            // turn, which is what stops a long export costing frames.
            None => {
                if dirty {
                    // `receive_strategy` only leaves `dirty` work for this branch
                    // once the background has arrived. An export in flight is the
                    // other reason it does not park, and it cannot bring `dirty`
                    // here without one either: enqueueing an export ALREADY needs a
                    // background (`reply_empty_to_unready_readback` answers it empty
                    // otherwise), and a background never goes away. That coupling is
                    // spelled out where it could be broken — see `receive_strategy`.
                    debug_assert!(state.has_background());
                    if target.begin_frame(&mut ctx, &mut state) {
                        retry_after_missing_drawable = false;
                        let ft = state.render(budget_ms, &clock);
                        target.end_frame(&mut ctx);
                        if ft == FrameType::Full {
                            dirty = false;
                        }
                    } else {
                        // Keep the work armed, but wait before the next attempt so
                        // a temporarily missing drawable neither loses the first
                        // frame nor hot-spins. Incoming messages wake the wait
                        // immediately.
                        retry_after_missing_drawable = true;
                    }
                }
                if !export_replies.is_empty() {
                    step_export(&mut state, &clock, &mut export_replies);
                }
            }
        }
    }

    // Shutdown with exports still owed: DROP every held reply rather than answer
    // it. Each caller is parked on its one-shot `recv`, and a dropped sender is
    // exactly what turns that into the `HostDead` every twin reports once the
    // thread is gone. Empty bytes would instead claim the export ran and produced
    // nothing.
    drop(export_replies);
    // Drop the thread-affine GPU resources here, on their own thread.
    drop(state);
    drop(target);
    drop(ctx);
}

/// Before the product-owned background arrives, surface-derived read-backs are
/// explicitly unavailable. Reply with each API's empty value instead of exposing
/// bytes from a GPU surface that has never been painted.
///
/// THE THREE EXPORTS ARE ON THE LIST FOR A DIFFERENT REASON, and it is not that
/// they read the screen surface — they bake offscreen against their own clear
/// colour, and the wasm host does not gate them at all. What their presence buys
/// is the implication `pending_export → has_background`, which the loop's idle
/// branch is written against. `receive_strategy` carries that note, because it is
/// the place someone would go to remove them.
///
/// EVERY MUTATION FALLS THROUGH, AND `FrameCommit` MUST. It is the channel the
/// background actually arrives on: the native TS host does not send
/// `Msg::SetBackground` at all — its `setBackground` buffers a
/// `TAG_SET_BACKGROUND` record into the frame like every other per-frame push
/// (`apps/native/src/host/tauriRenderCoreHost.ts`), so in production a frame
/// commit is the ONLY thing that can make `has_background()` true. Adding
/// `FrameCommit` to the list below — a plausible "read-backs must not run before
/// the background" tidy-up — therefore does not delay the background, it
/// PERMANENTLY WITHHOLDS it: `receive_strategy` parks the loop on `recv`, no
/// frame is ever painted, and every read-back keeps answering its empty value.
/// Nothing errors and no metric moves; the window is simply blank. That is the
/// shape of the field report this batching landed for.
///
/// Pinned from both ends: `every_background_carrying_message_falls_through`
/// (device-free) and `a_frame_commit_delivers_the_background_that_unblocks_the_loop`
/// (the causal chain, through a live loop).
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
        | Msg::ExportNodePdf { reply, .. }
        | Msg::ExportRegion { reply, .. } => {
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
) -> bool {
    loop {
        if !target.begin_frame(ctx, state) {
            return false;
        }
        let ft = state.render(budget_ms, clock);
        target.end_frame(ctx);
        if ft == FrameType::Full {
            return true;
        }
    }
}

/// Advance the export render-core is currently running by one budgeted slice,
/// and answer its caller once it is done.
///
/// `take_export_bytes` is called only on `Full` because it takes the job
/// unconditionally — reading it after a `Partial` would throw the export away.
/// A job a delta or a font / asset registration CANCELLED reports `Full` with no bytes,
/// which releases its caller with the same "no export" empty buffer rather than
/// leaving it parked on a job that no longer exists.
///
/// The FRONT reply is the one answered, because the take is also what retires
/// that request inside render-core and starts the next: one take, one answer,
/// same order on both sides. The next turn is then advanced by the next call.
fn step_export(
    state: &mut RenderState,
    clock: &InstantClock,
    replies: &mut VecDeque<Reply<Vec<u8>>>,
) {
    if state.export_step(EXPORT_STEP_BUDGET_MS, clock) == FrameType::Partial {
        return;
    }
    if let Some(reply) = replies.pop_front() {
        let _ = reply.send(state.take_export_bytes());
    }
}

/// Apply one message to `state`, sending any reply. Returns `true` if the message
/// may have changed visible content (so the loop should render). Read-backs and
/// pure queries return `false`.
///
/// The two raster exports are the exception to "sending any reply": they ENQUEUE
/// a request and park their `reply` in `export_replies`, which the loop answers
/// once it has stepped that request's job to completion.
///
/// `Shutdown` is handled by the loop, never here.
fn handle(
    msg: Msg,
    state: &mut RenderState,
    resize: &mut ResizeFn,
    export_replies: &mut VecDeque<Reply<Vec<u8>>>,
) -> bool {
    match msg {
        Msg::FrameCommit { buf, reply } => {
            // The WHOLE frame lands inside this one `handle` call, so the loop
            // cannot paint a half-applied frame — that indivisibility is the
            // entire reason this message exists.
            let code = frame_commit::apply_frame(state, &buf);
            let _ = reply.send(code);
            true
        }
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
        Msg::RegisterAsset { id, bytes } => {
            // Wasm skips an empty range (`len == 0` → early return). No-op here too.
            if bytes.is_empty() {
                return false;
            }
            state.register_asset(id, bytes);
            true
        }
        Msg::RegisterAssetRgba {
            id,
            rgba,
            width,
            height,
        } => {
            if rgba.is_empty() {
                return false;
            }
            state.register_asset_rgba(id, rgba, width, height);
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
        } => {
            if bytes.is_empty() {
                return false;
            }
            state.register_font(id, &bytes, weight, style, flags);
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
            state.export_node(id, scale, format, quality, contents_only);
            export_replies.push_back(reply);
            false
        }
        Msg::ExportRegion { request, reply } => {
            state.export_region(request);
            export_replies.push_back(reply);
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
        // The loop intercepts Shutdown; it never reaches the handler.
        Msg::Shutdown => false,
    }
}

#[cfg(test)]
mod protocol_tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn missing_drawable_keeps_dirty_work_on_a_bounded_retry() {
        assert_eq!(
            receive_strategy(false, false, false, false),
            ReceiveStrategy::Block
        );
        assert_eq!(
            receive_strategy(true, false, false, false),
            ReceiveStrategy::Block
        );
        assert_eq!(
            receive_strategy(true, false, true, false),
            ReceiveStrategy::Poll
        );
        assert_eq!(
            receive_strategy(true, false, true, true),
            ReceiveStrategy::Retry
        );
    }

    /// A caller parked on an export's reply is work the loop owes, exactly like a
    /// dirty scene: it must not block on `recv`, or the job never advances and the
    /// reply never lands.
    #[test]
    fn an_export_in_flight_keeps_the_loop_turning() {
        // Clean canvas, job in flight → poll anyway.
        assert_eq!(
            receive_strategy(false, true, true, false),
            ReceiveStrategy::Poll
        );
        // ...and STILL polls with no background, which is the case that used to
        // park. Nothing in the loop makes an offscreen export wait for a canvas
        // background; the only thing that kept this safe was the export messages
        // being on the unready-readback reply list, which is a coupling this
        // condition no longer depends on.
        assert_eq!(
            receive_strategy(false, true, false, false),
            ReceiveStrategy::Poll
        );
        assert_eq!(
            receive_strategy(true, true, false, false),
            ReceiveStrategy::Poll
        );
        // ...and it does not wait out the frame's no-drawable back-off, which an
        // offscreen, never-presented export has no reason to serve.
        assert_eq!(
            receive_strategy(false, true, true, true),
            ReceiveStrategy::Poll
        );
        assert_eq!(
            receive_strategy(true, true, true, true),
            ReceiveStrategy::Poll
        );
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

    /// A message that can DELIVER the background must never be answered off the
    /// "no background yet" list — intercepting one withholds the very thing the
    /// list is waiting for, and the loop then parks forever on a blank canvas
    /// (see `reply_empty_to_unready_readback`).
    ///
    /// Two messages carry a background: `SetBackground`, and `FrameCommit` via a
    /// `TAG_SET_BACKGROUND` record — which is the only one the native TS host
    /// actually sends. This is the DEVICE-FREE half of the guard; its metal twin
    /// `a_frame_commit_delivers_the_background_that_unblocks_the_loop` proves the
    /// same thing through a live loop but skips where there is no GPU.
    #[test]
    fn every_background_carrying_message_falls_through() {
        let (reply, _keep_alive) = mpsc::sync_channel(1);
        assert!(
            matches!(
                reply_empty_to_unready_readback(Msg::FrameCommit {
                    buf: Vec::new(),
                    reply,
                }),
                Some(Msg::FrameCommit { .. })
            ),
            "a frame commit carries the background; intercepting it strands the loop",
        );

        assert!(
            matches!(
                reply_empty_to_unready_readback(Msg::SetBackground {
                    bg_color: 0x00FA_FAFA,
                    dot_color: 0x00E0_E0E0,
                    pattern: 1,
                }),
                Some(Msg::SetBackground { .. })
            ),
            "the direct background push must reach the handler too",
        );
    }
}

#[cfg(all(test, feature = "metal"))]
mod metal_tests {
    use super::*;
    use crate::platform::metal;
    use crate::render::{RenderState, Viewport};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::time::Instant;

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

        // begin_frame bails on the first call → no Full frame reached → false,
        // and the scene is still unrendered (must stay dirty).
        let mut bailing = FlakyTarget { fail: 1 };
        assert!(
            !render_until_full(&mut bailing, &mut ctx, &mut state, 16.0, &clock),
            "a no-drawable bail must report Full NOT reached",
        );

        // A presenting target drains the schedule to Full → true.
        let mut presenting = FlakyTarget { fail: 0 };
        assert!(
            render_until_full(&mut presenting, &mut ctx, &mut state, 16.0, &clock),
            "a presenting target drains to Full",
        );
    }

    const HOST_SIZE: i32 = 256;

    /// Frames that actually reached the surface.
    struct CountingTarget {
        frames: Arc<AtomicUsize>,
    }

    impl FrameTarget for CountingTarget {
        fn begin_frame(&mut self, _ctx: &mut DirectContext, _state: &mut RenderState) -> bool {
            true
        }

        fn end_frame(&mut self, ctx: &mut DirectContext) {
            ctx.flush_and_submit();
            self.frames.fetch_add(1, Ordering::SeqCst);
        }
    }

    /// The bytes `tauriRenderCoreHost.ts` produces for a frame whose only push was
    /// `setBackground`: one `TAG_SET_BACKGROUND` record inside a frame envelope.
    /// Written out here rather than borrowed from the decoder's own test helper so
    /// the guard below exercises the wire, not the decoder's idea of it.
    fn background_frame(bg_color: u32, dot_color: u32, pattern: u32) -> Vec<u8> {
        let body: Vec<u8> = [bg_color, dot_color, pattern]
            .iter()
            .flat_map(|v| v.to_le_bytes())
            .collect();
        let mut out = Vec::new();
        out.extend_from_slice(&frame_commit::FRAME_MAGIC.to_le_bytes());
        out.extend_from_slice(&frame_commit::FRAME_VERSION.to_le_bytes());
        out.extend_from_slice(&1u16.to_le_bytes()); // one record
        out.extend_from_slice(&0u32.to_le_bytes()); // reserved header pad
        out.push(frame_commit::TAG_SET_BACKGROUND);
        out.extend_from_slice(&[0, 0, 0]); // record pad
        out.extend_from_slice(&(body.len() as u32).to_le_bytes());
        out.extend_from_slice(&body);
        out
    }

    /// THE BACKGROUND ARRIVES INSIDE A FRAME COMMIT, and everything the loop is
    /// allowed to do is gated on having one. `setBackground` on the native TS host
    /// buffers a record into the frame instead of sending `Msg::SetBackground`, so
    /// a frame commit is the only production channel that can lift that gate.
    ///
    /// This walks the whole chain from outside the thread: before the frame the
    /// loop refuses surface-derived read-backs AND paints nothing; the frame alone
    /// flips both. Intercepting `FrameCommit` in `reply_empty_to_unready_readback`
    /// leaves both halves stuck where they started — which is a blank window, with
    /// no error and no metric to find it by.
    ///
    /// The counts are direction-only (`is_empty` / non-zero), never a frame budget:
    /// how MANY frames a drain takes is the scheduler's business.
    #[test]
    fn a_frame_commit_delivers_the_background_that_unblocks_the_loop() {
        let frames = Arc::new(AtomicUsize::new(0));
        let Some(host) = spawn_counting_host(Arc::clone(&frames)) else {
            eprintln!(
                "a_frame_commit_delivers_the_background_that_unblocks_the_loop: \
                 no Metal device; skipping"
            );
            return;
        };

        assert!(
            host.sample_pixels(0, 0, 1, 1).unwrap().is_empty(),
            "with no background the surface has never been painted, so a read-back \
             answers empty",
        );
        assert_eq!(
            frames.load(Ordering::SeqCst),
            0,
            "and the loop must not paint before the product owns the background",
        );

        assert_eq!(
            host.frame_commit(background_frame(0x00FA_FAFA, 0x00E0_E0E0, 1))
                .unwrap(),
            0,
            "the frame applies cleanly",
        );

        assert_eq!(
            host.sample_pixels(0, 0, 1, 1).unwrap().len(),
            4,
            "the background rode in on the frame commit, so read-backs are live",
        );
        assert!(
            frames.load(Ordering::SeqCst) > 0,
            "...and the loop is painting",
        );
    }

    // ─────────────── an export runs ON the loop, not instead of it ───────────
    //
    // These tests drive `host.tx` directly instead of calling `RenderHost::
    // export_region`. That method BLOCKS on the reply, and what is under test is
    // precisely what the loop does WHILE a caller is still waiting — which a
    // blocking call cannot observe from the one thread a `RenderHost` may be used
    // from (it is `!Sync`).

    /// A modest camera over the scene; the export's cost is dominated by laying
    /// out the document's text, not by this region's pixels.
    const EXPORT_REQUEST: RegionExportRequest = RegionExportRequest {
        viewport_x: 480.0,
        viewport_y: 300.0,
        scale: 0.25,
        width: 960.0,
        height: 600.0,
        dpr: 1.0,
        background_rgb: 0x00FA_FAFA,
    };

    /// The text-heavy bench fixture (5000 text nodes). Its export is dominated by
    /// text layout — the one large DIVISIBLE cost — so a stepped export spans
    /// dozens of turns and what the loop does between them is observable. The
    /// scene fixtures are generated rather than committed, so a tree without them
    /// SKIPS, exactly like the sibling `export_resumable_metal` test.
    fn text_heavy_scene() -> Option<Vec<u8>> {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/scenes/text-5k.delta.bin");
        std::fs::read(path).ok()
    }

    /// A live host over an offscreen Metal surface whose frames are counted.
    fn spawn_counting_host(frames: Arc<AtomicUsize>) -> Option<RenderHost> {
        // Availability probe: without a device the builder would fail thread-side.
        metal::offscreen_pair(64, 64)?;
        RenderHost::spawn(
            move || {
                let (ctx, screen) = metal::offscreen_pair(HOST_SIZE, HOST_SIZE)?;
                Some(BuiltTarget {
                    ctx,
                    screen,
                    target: Box::new(CountingTarget { frames }),
                    resize: Box::new(metal::offscreen_surface),
                })
            },
            HostConfig {
                viewport: viewport(HOST_SIZE as f32, HOST_SIZE as f32),
                budget: None,
                frame_budget_ms: 16.0,
            },
        )
        .ok()
    }

    /// A counting host carrying the text-heavy scene and PARKED: background set
    /// and a read-back already drained the schedule to `Full`, so the loop is
    /// asleep with nothing owed. Every frame counted afterwards is therefore one
    /// the export did not stop.
    fn parked_host_on_text_scene(frames: Arc<AtomicUsize>) -> Option<(RenderHost, Vec<u8>)> {
        let scene = text_heavy_scene()?;
        let host = spawn_counting_host(frames)?;
        assert_eq!(
            host.apply_deltas(scene.clone()).unwrap(),
            0,
            "fixture applies"
        );
        host.set_background(0x00FA_FAFA, 0x00E0_E0E0, 1).unwrap();
        assert_eq!(host.sample_pixels(0, 0, 1, 1).unwrap().len(), 4, "drained");
        Some((host, scene))
    }

    /// Generous: a debug build lays out 5000 text nodes one budgeted slice at a
    /// time. It bounds a hang, it does not pace the test.
    const EXPORT_DEADLINE: Duration = Duration::from_secs(300);

    /// One frame already falsifies "the thread stopped"; a handful proves the loop
    /// kept SERVICING the canvas rather than landing a single frame by accident.
    const MIN_FRAMES_WHILE_EXPORTING: usize = 4;

    /// THE POINT OF THE DEFERRED REPLY: the render thread keeps painting while an
    /// export is in flight.
    ///
    /// An export is a budgeted job the LOOP owns — it starts the job, holds the
    /// caller's reply, and steps the job between frames. Draining it inside
    /// `handle` instead parks the thread for the export's whole duration: no
    /// frame lands, and a canvas being panned freezes.
    ///
    /// The pan is what makes that visible. Each `set_viewport` marks the scene
    /// dirty, so a live loop owes the canvas a frame; a blocked one cannot even
    /// read the message. Frames are sampled BEFORE the reply is observed, so a
    /// non-zero count can only have been produced while the export was still in
    /// flight.
    #[test]
    fn an_export_does_not_stop_the_render_thread() {
        let frames = Arc::new(AtomicUsize::new(0));
        let Some((mut host, _scene)) = parked_host_on_text_scene(Arc::clone(&frames)) else {
            eprintln!(
                "an_export_does_not_stop_the_render_thread: no Metal device or no \
                 text-5k fixture; skipping"
            );
            return;
        };

        let baseline = frames.load(Ordering::SeqCst);
        let (reply, replies) = mpsc::sync_channel::<Vec<u8>>(1);
        host.tx
            .send(Msg::ExportRegion {
                request: EXPORT_REQUEST,
                reply,
            })
            .expect("live host");

        let give_up_at = Instant::now() + EXPORT_DEADLINE;
        let mut pan_x = 0.0f32;
        let mut frames_while_exporting = 0usize;
        let bytes = loop {
            match replies.try_recv() {
                Ok(bytes) => break bytes,
                Err(mpsc::TryRecvError::Empty) => {}
                Err(mpsc::TryRecvError::Disconnected) => {
                    panic!("the render thread dropped the export reply")
                }
            }
            assert!(Instant::now() < give_up_at, "the export never replied");
            frames_while_exporting = frames.load(Ordering::SeqCst) - baseline;
            pan_x += 4.0;
            host.set_viewport(pan_x, 0.0, 1.0, HOST_SIZE as f32, HOST_SIZE as f32, 1.0)
                .expect("live host");
            std::thread::sleep(Duration::from_millis(2));
        };

        assert!(!bytes.is_empty(), "the export still produced its bytes");
        assert!(
            frames_while_exporting >= MIN_FRAMES_WHILE_EXPORTING,
            "the canvas must keep painting while an export is in flight; \
             got {frames_while_exporting} frames before the reply",
        );
        host.shutdown();
    }

    /// A delta CANCELS an in-flight export, and the held reply must still be
    /// released: the cancelled job reports `Full` with no bytes, so the caller
    /// gets the empty buffer that already means "no export" everywhere else.
    /// Without that release its blocking request would never return.
    #[test]
    fn a_cancelled_export_still_answers_its_caller() {
        let frames = Arc::new(AtomicUsize::new(0));
        let Some((mut host, scene)) = parked_host_on_text_scene(Arc::clone(&frames)) else {
            eprintln!(
                "a_cancelled_export_still_answers_its_caller: no Metal device or no \
                 text-5k fixture; skipping"
            );
            return;
        };

        let (reply, replies) = mpsc::sync_channel::<Vec<u8>>(1);
        host.tx
            .send(Msg::ExportRegion {
                request: EXPORT_REQUEST,
                reply,
            })
            .expect("live host");
        // Re-applying the scene cancels the job (`RenderState::apply_deltas`).
        assert_eq!(host.apply_deltas(scene).unwrap(), 0);

        let bytes = replies
            .recv_timeout(EXPORT_DEADLINE)
            .expect("a cancelled export still answers its caller");
        assert!(bytes.is_empty(), "a cancelled export reports no bytes");
        host.shutdown();
    }

    /// TWO EXPORTS, TWO ANSWERS, EACH ITS OWN.
    ///
    /// render-core queues the requests; this loop holds their replies in the same
    /// order and answers the FRONT one on every `Full`. That pairing is the host's
    /// own half of the contract — the one part of "a second export waits its turn"
    /// that is not shared code — so it gets its own test: an answer taken from the
    /// wrong end of the deque hands a caller somebody else's image, and nothing
    /// about the bytes would look wrong to them.
    ///
    /// The oracle is the DECODED HEIGHT, which is the one thing each request
    /// decides and the other cannot: a swapped pair fails it, and no assumption
    /// about encoder determinism is needed to say so.
    #[test]
    fn two_exports_are_answered_in_the_order_they_were_asked_for() {
        const SHORT: RegionExportRequest = RegionExportRequest {
            height: 120.0,
            ..EXPORT_REQUEST
        };
        const TALL: RegionExportRequest = RegionExportRequest {
            height: 400.0,
            ..EXPORT_REQUEST
        };

        let frames = Arc::new(AtomicUsize::new(0));
        let Some(mut host) = spawn_counting_host(Arc::clone(&frames)) else {
            eprintln!(
                "two_exports_are_answered_in_the_order_they_were_asked_for: no Metal \
                 device; skipping"
            );
            return;
        };
        assert!(host.apply_deltas(crate::testing::tiny_scene_delta_v2().0).unwrap() >= 0);
        host.set_background(0x00FA_FAFA, 0x00E0_E0E0, 1).unwrap();

        // Asked for back to back, so the second is enqueued while the first is
        // still running — the window the deque exists for.
        let (short_reply, short_replies) = mpsc::sync_channel::<Vec<u8>>(1);
        let (tall_reply, tall_replies) = mpsc::sync_channel::<Vec<u8>>(1);
        host.tx
            .send(Msg::ExportRegion {
                request: SHORT,
                reply: short_reply,
            })
            .expect("live host");
        host.tx
            .send(Msg::ExportRegion {
                request: TALL,
                reply: tall_reply,
            })
            .expect("live host");

        let decoded_height = |bytes: Vec<u8>| -> i32 {
            assert!(!bytes.is_empty(), "an export answered with no bytes");
            skia_safe::Image::from_encoded(skia_safe::Data::new_copy(&bytes))
                .expect("decode the exported image")
                .height()
        };
        assert_eq!(
            decoded_height(short_replies.recv_timeout(EXPORT_DEADLINE).expect("the first export answers")),
            SHORT.height as i32,
            "the first caller was handed the other export's image",
        );
        assert_eq!(
            decoded_height(tall_replies.recv_timeout(EXPORT_DEADLINE).expect("the second export answers")),
            TALL.height as i32,
            "the second caller was handed the other export's image",
        );
        host.shutdown();
    }

    /// Shutdown with an export in flight must not strand its caller. The loop
    /// exits still holding the reply; DROPPING it is what turns the caller's
    /// parked `recv` into the `HostDead` every export twin reports once the
    /// thread is gone. Answering with empty bytes would instead claim the export
    /// ran and produced nothing.
    #[test]
    fn shutdown_with_an_export_in_flight_releases_its_caller() {
        let frames = Arc::new(AtomicUsize::new(0));
        let Some((mut host, _scene)) = parked_host_on_text_scene(Arc::clone(&frames)) else {
            eprintln!(
                "shutdown_with_an_export_in_flight_releases_its_caller: no Metal \
                 device or no text-5k fixture; skipping"
            );
            return;
        };

        let (reply, replies) = mpsc::sync_channel::<Vec<u8>>(1);
        host.tx
            .send(Msg::ExportRegion {
                request: EXPORT_REQUEST,
                reply,
            })
            .expect("live host");
        host.shutdown();

        assert!(
            replies.recv().is_err(),
            "a shutdown must drop the held reply, not leave the caller parked",
        );
    }
}
