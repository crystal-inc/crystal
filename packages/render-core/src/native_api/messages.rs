//! The render-thread message enum — a 1:1 mirror of the wasm export surface
//! (`wasm_api.rs`). Every export that mutates or queries `RenderState` gets one
//! variant. Value-returning exports carry a `Reply<T>` one-shot channel; the
//! host method blocks on it (request-reply). Fire-and-forget exports carry no
//! reply (the host method returns as soon as the message is queued).
//!
//! Exports WITHOUT a twin here (by design). This list is the allow-list the
//! `tests/native_api_parity.rs` guard exempts (its `EXPORTS_WITHOUT_MSG_TWIN`);
//! every OTHER export is asserted to have a `Msg` variant. Keep the two in sync:
//!   * `init_gl` / `reinit_gl` — construction lives in the builder + the spawn
//!     path, not a runtime message.
//!   * `render` — the loop OWNS rendering (render-on-demand); TS never calls it.
//!   * the `*_len` companions (`selection_rects_len`, …) — the reply `Vec<u8>`
//!     already carries its own length, so no separate length message is needed.
//!   * `export_step` / `export_take` — the render loop OWNS stepping the export,
//!     for the same reason it owns rendering: the thread advances its own job
//!     between frames and replies ONCE, on `ExportNode` / `ExportRegion`, with
//!     the finished bytes (or with the empty "no export" buffer when the request
//!     was rejected, or a delta / font / asset registration cancelled its job).
//!     A later request never displaces an earlier one — `RenderState` queues them, so
//!     every `ExportNode` / `ExportRegion` gets its own turn and its own reply.
//!     A per-step message would be a thread round-trip per few milliseconds of
//!     work, and there is nothing left to take afterwards.
//!   * `unregister_font` — a wasm no-op stub (no removal API on
//!     `TypefaceFontProvider` in v1; a re-register replaces). It mutates no
//!     `RenderState`, so there's nothing to marshal onto the render thread —
//!     unlike `unregister_asset`, which DOES evict and so carries `UnregisterAsset`.
//!
//! And the one VARIANT with no export twin (besides the lifecycle-only
//! `Shutdown`): `FrameCommit`. It is a native TRANSPORT concern — the wasm host's
//! calls are already atomic within one JS tick, so it has nothing to batch.
//! `tests/native_api_parity.rs` exempts it explicitly.

use std::sync::mpsc::SyncSender;

use crate::render::engine::RegionExportRequest;

/// A one-shot reply channel for a request-reply export. Built with
/// `mpsc::sync_channel(1)` per call; the handler sends exactly one value.
pub(crate) type Reply<T> = SyncSender<T>;

/// One variant per wasm export (see the module doc for the exclusions).
pub(crate) enum Msg {
    // ── mutations (fire-and-forget) ──────────────────────────────────────────
    RegisterAsset {
        id: u32,
        bytes: Vec<u8>,
    },
    RegisterAssetRgba {
        id: u32,
        rgba: Vec<u8>,
        width: u32,
        height: u32,
    },
    UnregisterAsset {
        id: u32,
    },
    RegisterFont {
        id: u32,
        bytes: Vec<u8>,
        weight: u32,
        style: u8,
        flags: u8,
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
    },
    SetModifierCorner {
        id: u32,
        radii: [f32; 4],
    },
    CleanModifiers,

    // ── mutations that return a status code (request-reply) ──────────────────
    /// NATIVE-ONLY (no wasm twin — see the module doc's exclusion list): one
    /// engine frame's whole command log, applied indivisibly. The wasm host needs
    /// no equivalent because its calls already land inside a single synchronous JS
    /// tick; here they would otherwise be separate messages the loop can paint
    /// BETWEEN, making a half-applied frame observable. Replies with the frame's
    /// delta status (see `frame_commit::apply_frame`).
    FrameCommit {
        buf: Vec<u8>,
        reply: Reply<i32>,
    },
    ApplyDeltas {
        buf: Vec<u8>,
        reply: Reply<i32>,
    },
    ResizeSurface {
        width: i32,
        height: i32,
        reply: Reply<i32>,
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
    TextExtents {
        id: u32,
        reply: Reply<[f32; 2]>,
    },
    SamplePixels {
        x: i32,
        y: i32,
        w: i32,
        h: i32,
        reply: Reply<Vec<u8>>,
    },
    MeasureLabel {
        text: String,
        font_size: f32,
        reply: Reply<f32>,
    },
    ExportNode {
        id: u32,
        scale: f32,
        format: u32,
        quality: u32,
        contents_only: bool,
        reply: Reply<Vec<u8>>,
    },
    ExportNodePdf {
        id: u32,
        contents_only: bool,
        reply: Reply<Vec<u8>>,
    },
    ExportRegion {
        request: RegionExportRequest,
        reply: Reply<Vec<u8>>,
    },

    // ── lifecycle ────────────────────────────────────────────────────────────
    Shutdown,
}

impl Msg {
    /// A read-back reads state that a pending render would change (the screen
    /// surface for `SamplePixels`; the per-node text-layout cache the `render()`
    /// pre-pass fills for the text queries; the LAST frame's counters for
    /// `SavedLayerCount` / `ReadFrameMetrics`). The loop renders-until-`Full`
    /// BEFORE answering these when the state is dirty — that is what makes the
    /// integration tests deterministic without a `wait_idle` API.
    ///
    /// `FrameCommit` / `ApplyDeltas` / `ResizeSurface` are NOT read-backs: they
    /// mutate and reply with a status code IMMEDIATELY (before the render pass),
    /// matching the wasm contract where the caller gets the code synchronously.
    /// Listing `FrameCommit` would additionally force a render-until-`Full` of the
    /// PREVIOUS frame ahead of every commit — a whole drain per engine frame, for
    /// a status that does not read the surface.
    ///
    /// `ExportNode` / `ExportRegion` are read-backs for the same reason as the
    /// rest — the job must bake the LATEST scene, so the drain has to happen
    /// before it STARTS. Their reply is the one the loop then defers, holding it
    /// while it steps the job between frames.
    pub(crate) fn is_readback(&self) -> bool {
        matches!(
            self,
            Msg::SavedLayerCount { .. }
                | Msg::ReadFrameMetrics { .. }
                | Msg::CaretRectFor { .. }
                | Msg::SelectionRectsFor { .. }
                | Msg::PmPosAtPoint { .. }
                | Msg::TextLayoutSnapshot { .. }
                | Msg::TextExtents { .. }
                | Msg::SamplePixels { .. }
                | Msg::MeasureLabel { .. }
                | Msg::ExportNode { .. }
                | Msg::ExportNodePdf { .. }
                | Msg::ExportRegion { .. }
        )
    }
}
