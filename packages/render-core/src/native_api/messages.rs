//! The render-thread message enum: a 1:1 mirror of the wasm export surface
//! (`wasm_api`). Every export that mutates or queries `RenderState` gets one
//! variant. Ordinary value calls carry one `Reply<T>`. Raster begin messages
//! carry a short acceptance reply plus an addressed terminal-outcome reply, so
//! waiting never monopolises the host handle. Fire-and-forget exports carry no
//! reply.
//!
//! Exports WITHOUT a twin here (by design). This list is the allow-list the
//! `tests/native_api_parity.rs` guard exempts (its `EXPORTS_WITHOUT_MSG_TWIN`);
//! every OTHER export is asserted to have a `Msg` variant. Keep the two in sync:
//!   * `init_gl` / `reinit_gl`: construction lives in the builder + the spawn
//!     path, not a runtime message.
//!   * `render` / `needs_animation_frame`: the loop owns rendering and reads its
//!     animation wake condition directly before sleeping or painting.
//!   * `set_modifier_group` / `update_modifier_group`: group drag modifiers
//!     travel in the atomic `FrameCommit` payload, not separate messages.
//!   * `set_program_pointer`: the program pointer travels in the same payload.
//!     `program_pointer_maybe_live` travels back in the frame commit acknowledgement.
//!   * the `*_len` companions (`selection_rects_len`, …): the reply `Vec<u8>`
//!     already carries its own length, so no separate length message is needed.
//!     This includes `program_diagnostics_len` for the diagnostics byte buffer.
//!   * `export_node_at` / `export_region_png`: the native `ExportNode` request
//!     carries the program time and `ExportRegion` carries the requested format.
//!   * `export_step` / `export_status` / `export_take` / `export_take_geometry`;
//!     completed framing rides inside the native artifact; the render loop owns
//!     stepping and terminal publication,
//!     for the same reason it owns rendering: the thread advances its own job
//!     between frames and sends each explicit outcome to the request's ticket.
//!     A later request never displaces an earlier one: `RenderState` queues them, so
//!     every `ExportNode` / `ExportRegion` gets its own turn and its own reply.
//!     A per-step message would be a thread round-trip per few milliseconds of
//!     work, and there is nothing left to take afterwards.
//!   * `renderer_build_id` / `renderer_build_id_len`: the id names which
//!     separately-loaded artifact the host got. `render_core.wasm` is fetched at
//!     runtime and can be stale against its glue; native links render-core into
//!     the application binary, so there is no second artifact to identify.
//!   * `unregister_font`: a wasm no-op stub (no removal API on
//!     `TypefaceFontProvider` in v1; a re-register replaces). It mutates no
//!     `RenderState`, so there's nothing to marshal onto the render thread,
//!     unlike `unregister_asset`, which DOES evict and so carries `UnregisterAsset`.
//!   * `raster_prep_*`: image preparation handed to a web worker
//!     (`raster_prep::remote`). The native preparation pool runs on threads
//!     inside the render core, so the host has no job, answer or source to ferry.
//!
//! And the VARIANTS with no export twin (besides the lifecycle-only `Shutdown`
//! and `AnimationDisplayAvailable`, which wakes the native render thread).
//! Both exist because the native renderer lives on its OWN thread while the wasm
//! one runs inside the caller's tick, so each is a native transport concern the
//! browser host has no question to ask about:
//!   * `FrameCommit`: batching. A native frame ships scene delta, viewport,
//!     chrome, background and modifiers as ONE message so the loop can never
//!     paint a half-applied frame. The wasm host's calls are already atomic
//!     within one JS tick, so it has nothing to batch.
//!   * `WaitUntilFull`: explicit drive. A native caller that needs a settled
//!     surface must ASK the loop to drain and await the reply. The wasm host
//!     drains by calling `render` until it reports Full: no marshalling, no
//!     reply to wait for.
//!   * `SetMemoryPressure`: the macOS memory-pressure source. A browser
//!     reports no system memory pressure to a page, so the wasm host has none
//!     to pass on.
//!   * `SetWindowSeen`: whether macOS shows any part of the window. A browser
//!     stops asking a page nobody sees for animation frames by itself.
//!
//! `tests/native_api_parity.rs` exempts these explicitly.

use std::sync::mpsc::SyncSender;

use crate::export::pdf::PdfExportFailure;
use crate::render::engine::{
    ExportOutcome, ExportRequestId, NodeExportRequest, RegionExportFormat, RegionExportRequest,
    SelectionExportRequest,
};
use crate::trace::generated_schema_v2::CompactFrameContextV2;
use crate::trace::FrameCommitReply;

/// A one-shot reply channel for a request-reply export. Built with
/// `mpsc::sync_channel(1)` per call; the handler sends exactly one value.
pub(crate) type Reply<T> = SyncSender<T>;

/// One vector-PDF export: the bytes, and what the emit had to give up producing
/// them. Carried together because a degradation the caller never receives is a
/// silent export: the never-silent contract lives or dies at this boundary.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PdfExport {
    pub bytes: Vec<u8>,
    /// The report as JSON, ready to hand to the application layer.
    pub report_json: String,
}

/// The terminal result of one synchronous native PDF export. Unlike the old
/// empty-`PdfExport` sentinel, this retains the exact typed renderer failure so
/// the native/Tauri adapters can publish the same terminal vocabulary as WASM.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PdfExportOutcome {
    Completed(PdfExport),
    Failed(PdfExportFailure),
}

impl From<Result<PdfExport, PdfExportFailure>> for PdfExportOutcome {
    fn from(result: Result<PdfExport, PdfExportFailure>) -> Self {
        match result {
            Ok(export) => Self::Completed(export),
            Err(error) => Self::Failed(error),
        }
    }
}

/// One variant per wasm export (see the module doc for the exclusions).
pub(crate) enum Msg {
    // ── mutations (fire-and-forget) ──────────────────────────────────────────
    RegisterAnimationClip {
        id: u32,
        bytes: Vec<u8>,
        reply: Reply<()>,
    },
    RegisterAsset {
        id: u32,
        bytes: Vec<u8>,
        reply: Reply<()>,
    },
    RegisterAssetRgba {
        id: u32,
        rgba: Vec<u8>,
        width: u32,
        height: u32,
        reply: Reply<()>,
    },
    UnregisterAsset {
        id: u32,
    },
    /// Replies with a `REGISTER_PROGRAM_*` status.
    RegisterProgram {
        bytes: Vec<u8>,
        reply: Reply<i32>,
    },
    UnregisterProgram {
        id: u32,
    },
    /// Drains the program store's diagnostics as UTF-8 JSON,
    /// `[{"wireId":n,"message":"…"}]` (`RenderState::take_program_diagnostics`).
    TakeProgramDiagnostics {
        reply: Reply<Vec<u8>>,
    },
    RegisterFont {
        family_id: u32,
        face_id: u32,
        bytes: Vec<u8>,
        weight: u32,
        style: u8,
        flags: u8,
        reply: Reply<()>,
    },
    SetViewport {
        x: f32,
        y: f32,
        scale: f32,
        width: f32,
        height: f32,
        dpr: f32,
    },
    SetFastMode {
        on: bool,
    },
    ClearFastMode,
    SetDebugTiles {
        on: bool,
    },
    SetProgramsPaused {
        paused: bool,
    },
    SetPhantomCheck {
        on: bool,
    },
    SetBackground {
        bg_color: u32,
        dot_color: u32,
        pattern: u32,
    },
    SetChrome {
        buf: Vec<u8>,
    },
    SetModifier {
        id: u32,
        tx: f32,
        ty: f32,
    },
    SetModifierBox {
        id: u32,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        rotation: f32,
        skew: f32,
        flip_horizontal: bool,
    },
    SetModifierCorner {
        id: u32,
        radii: [f32; 4],
    },
    CleanModifiers,

    // ── mutations that return a status code (request-reply) ──────────────────
    /// NATIVE-ONLY (no wasm twin; see the module doc's exclusion list): one
    /// engine frame's whole command log, applied indivisibly. The wasm host needs
    /// no equivalent because its calls already land inside a single synchronous JS
    /// tick; here they would otherwise be separate messages the loop can paint
    /// BETWEEN, making a half-applied frame observable. Replies with the frame's
    /// delta status (see `frame_commit::apply_frame`).
    FrameCommit {
        buf: Vec<u8>,
        #[cfg(debug_assertions)]
        context: Option<CompactFrameContextV2>,
        reply: Reply<i32>,
    },
    /// Native profiler path: `ack` answers once the frame is applied, and
    /// `presented` answers at the corresponding present boundary. Kept apart so
    /// the caller's next frame never waits for this one to reach the display.
    FrameCommitPresented {
        buf: Vec<u8>,
        context: Option<CompactFrameContextV2>,
        /// Zero identifies an unowned bulk. None is an incremental frame.
        replacement_lease: Option<u128>,
        camera_scene_replacement: Option<(std::sync::Arc<super::CameraPresentation>, u32)>,
        ack: Reply<FrameCommitAck>,
        presented: Reply<FrameCommitReply>,
    },
    #[cfg(all(debug_assertions, feature = "test-seams"))]
    FrameCommitBurst {
        frames: Vec<(Vec<u8>, Option<CompactFrameContextV2>)>,
        reply: Reply<Vec<i32>>,
    },
    ApplyDeltas {
        buf: Vec<u8>,
        reply: Reply<i32>,
    },
    /// An exposed native window lost its contents, even if its size is unchanged.
    Redraw,
    ResizeSurface {
        width: i32,
        height: i32,
        reply: Reply<i32>,
    },

    /// Native-only observation. Does not itself render or treat application as presentation.
    ReadPresentationState {
        covered_until: Option<std::time::Instant>,
        reply: Reply<super::PresentationSnapshot>,
    },

    /// The system is (or is no longer) short of memory
    /// (`RenderState::set_memory_pressure`).
    SetMemoryPressure {
        under_pressure: bool,
    },

    /// Some part of the window is (or no longer is) on a display. Owned by the
    /// loop: while nobody sees the window, no animation asks for a frame.
    SetWindowSeen {
        seen: bool,
    },

    ClaimResourceBudget {
        generation: u64,
        reply: Reply<
            Result<
                crate::resource_budget::ResourceBudgetSnapshot,
                crate::resource_budget::ResourceBudgetError,
            >,
        >,
    },
    SetResourceBudget {
        generation: u64,
        revision: u64,
        cap_bytes: usize,
        reply: Reply<
            Result<
                crate::resource_budget::ResourceBudgetSnapshot,
                crate::resource_budget::ResourceBudgetError,
            >,
        >,
    },
    ReadResourceBudget {
        generation: u64,
        reply: Reply<
            Result<
                crate::resource_budget::ResourceBudgetSnapshot,
                crate::resource_budget::ResourceBudgetError,
            >,
        >,
    },
    DiscardDerivedResources {
        generation: u64,
        reply: Reply<
            Result<
                crate::resource_budget::ResourceBudgetSnapshot,
                crate::resource_budget::ResourceBudgetError,
            >,
        >,
    },
    CancelSceneRetirement,
    SetResourceActive {
        active: bool,
        retired: Option<u128>,
    },

    // ── read-backs (request-reply) ───────────────────────────────────────────
    SavedLayerCount {
        reply: Reply<u32>,
    },
    ReadFrameMetrics {
        reply: Reply<Vec<u8>>, // crate::render::engine::FRAME_METRICS_BYTES bytes
    },
    CaretRectFor {
        id: u32,
        pm_pos: u32,
        reply: Reply<[f32; 3]>,
    },
    SelectionRectsFor {
        id: u32,
        from: u32,
        to: u32,
        reply: Reply<Vec<u8>>,
    },
    PmPosAtPoint {
        id: u32,
        x: f32,
        y: f32,
        reply: Reply<u32>,
    },
    TextLayoutSnapshot {
        id: u32,
        reply: Reply<Vec<u8>>,
    },
    SamplePixels {
        x: i32,
        y: i32,
        w: i32,
        h: i32,
        reply: Reply<Vec<u8>>,
    },
    ScreenStill {
        max_side: i32,
        reply: Reply<Option<crate::render::ScreenStill>>,
    },
    MeasureLabel {
        text: String,
        font_size: f32,
        reply: Reply<f32>,
    },
    ExportNode {
        request: NodeExportRequest,
        accepted: Reply<ExportRequestId>,
        outcome: Reply<ExportOutcome>,
    },
    ExportNodePdf {
        id: u32,
        contents_only: bool,
        reply: Reply<PdfExportOutcome>,
    },
    ExportSelection {
        request: SelectionExportRequest,
        accepted: Reply<ExportRequestId>,
        outcome: Reply<ExportOutcome>,
    },
    ExportRegion {
        request: RegionExportRequest,
        format: RegionExportFormat,
        accepted: Reply<ExportRequestId>,
        outcome: Reply<ExportOutcome>,
    },
    ExportCancel {
        id: ExportRequestId,
        reply: Reply<bool>,
    },
    NodeExportGeometry {
        id: u32,
        scale: f32,
        contents_only: bool,
        reply: Reply<Option<[i32; 4]>>,
    },

    // Native-only explicit-drive control; no wasm export twin.
    WaitUntilFull {
        max_frames: u32,
        max_wall_time_ms: f64,
        reply: Reply<Result<super::RenderSettleEvidence, super::RenderSettleError>>,
    },

    // ── lifecycle ────────────────────────────────────────────────────────────
    AnimationDisplayAvailable,
    Shutdown,
}

/// The dependency a read actually needs. Scheduler convergence is not a text
/// cache validity condition; exports own their independent resource jobs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ReadDependency {
    None,
    Text(u32),
    LastFrame,
    Surface,
}

impl Msg {
    pub(crate) fn read_dependency(&self) -> ReadDependency {
        match self {
            Self::CaretRectFor { id, .. }
            | Self::SelectionRectsFor { id, .. }
            | Self::PmPosAtPoint { id, .. }
            | Self::TextLayoutSnapshot { id, .. } => ReadDependency::Text(*id),
            Self::ReadFrameMetrics { .. } | Self::SavedLayerCount { .. } => {
                ReadDependency::LastFrame
            }
            Self::SamplePixels { .. } | Self::ScreenStill { .. } => ReadDependency::Surface,
            _ => ReadDependency::None,
        }
    }
}

/// The render thread's answer once a `FrameCommitPresented` frame is APPLIED.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct FrameCommitAck {
    /// The frame's status (`apply_validated_frame`).
    pub status: i32,
    /// A pointer-reading program was on screen at the last render, so the
    /// caller may wake its loop for a pointer move.
    pub program_pointer_live: bool,
}
