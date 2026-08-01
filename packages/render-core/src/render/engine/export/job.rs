//! The CONTINUATION STATE of an in-flight offscreen export.
//!
//! An export is a job held on `RenderState` and driven exactly like the frame
//! loop: `export_step(budget_ms, clock)` advances it within a deadline and
//! reports `Full` (bytes ready) or `Partial` (call again), and every piece of
//! state the next step needs lives HERE rather than on a call stack.
//!
//! THREE phases, not five. The cost breakdown is unambiguous: the asset pass
//! costs 0.00 ms and the surface alloc 0.01 ms on every bench scene, so neither
//! earns a phase or a resume point; the walk costs 0.1–6.0 ms and is folded into
//! the phase whose data it produces. What is left is one large divisible cost
//! (text layout, 198 of 245 ms on `text-5k`), one medium divisible cost (paint),
//! and one atomic tail (encode — 2–4 ms as JPEG, 15–19 ms if a user asked for
//! PNG).
//!
//! There is deliberately NO `Cancelled` phase and no rejected-request state. A
//! rejected request simply never creates a job, and a cancelled one is
//! `pending_export = None`; both then read as "no job", which `export_step`
//! reports as `Full` and `take_export_bytes` as empty bytes — exactly the
//! pre-existing "empty bytes = no export" contract, with no new state to reason
//! about.

use skia_safe::{Color, Matrix, Surface};

use super::super::TextLayoutCache;

/// Pops of the resource walk between deadline checks. The walk is ~0.1 ms per
/// 1000 nodes, so a chunk is far below a frame even on the widest bench scene
/// (`flat-100k`); checking per pop would spend more time reading the clock than
/// walking. The check sits AFTER the chunk, so every call makes progress.
pub(super) const EXPORT_WALK_POPS_PER_CHUNK: usize = 256;

/// Export roots painted between deadline checks. Small enough that one slice is
/// a fraction of a frame even when every root is heavy, large enough that a
/// 100k-root scene pays ~6k clock reads rather than 100k for the same yield
/// granularity.
pub(super) const EXPORT_PAINT_ROOTS_PER_SLICE: usize = 16;

/// Malformed parent-cycle guard for the resource walk — the same cap the
/// crate's other scene walks use. Resumed, it MUST live on the job: a per-call
/// counter would reset every step and a cyclic graph would loop forever.
pub(super) const EXPORT_WALK_HOP_CAP: usize = 100_000;

/// Which phase of the export runs next. Strictly forward: `Prepare` → `Paint` →
/// `Encode` → `Done`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ExportPhase {
    /// Walk the roots (collecting referenced asset ids + text candidates),
    /// materialize the assets, then lay the text out through the shared
    /// budgeted batch. Yields per chunk during the walk and per batch during
    /// layout.
    Prepare,
    /// Clear once on entry, then paint the roots a slice at a time. Yields
    /// between slices.
    Paint,
    /// `image_snapshot` + `encode_export`. ATOMIC — there is no dividing a
    /// codec, which is precisely why the preview bake encodes JPEG.
    Encode,
    /// The bytes are ready in `bytes` (or the job failed closed and they are
    /// `None`). `export_step` reports `Full`; `take_export_bytes` hands them out
    /// and drops the job.
    Done,
}

/// One in-flight offscreen export. The top block is captured at start and never
/// changes for the job's life; the rest is the continuation.
pub(crate) struct ExportJob {
    // ── Captured at start, immutable for the job's life ──────────────────────
    /// The offscreen target, allocated UP FRONT (0.01 ms) so a GPU alloc failure
    /// is a rejected request — "no job" — rather than a phase that can fail.
    pub surface: Surface,
    /// World → surface CTM.
    pub base: Matrix,
    /// The export device factor, driving the pass's per-shape sub-pixel and
    /// gradient-perceptibility decisions.
    pub paint_scale: f32,
    /// The one clear, applied on entry to `Paint`.
    pub clear: Color,
    /// Whether live gesture overlays participate. FALSE for the region (preview)
    /// bake, so it is deterministic off the live editor state.
    pub use_live_modifiers: bool,
    /// Encoder selection, carried from whichever starter created the job. The
    /// region bake fixes JPEG at the preview quality; the node export carries the
    /// USER's choice — the two must never share a quality decision.
    pub format: u32,
    pub quality: u32,

    // ── Continuation ─────────────────────────────────────────────────────────
    pub phase: ExportPhase,
    /// The resource walk's DFS stack. Empty once the walk has drained.
    pub stack: Vec<u32>,
    /// Cumulative walk pops, checked against [`EXPORT_WALK_HOP_CAP`].
    pub hops: usize,
    /// The ordered root list captured at start. A delta cancels the job rather
    /// than letting this drift from the live scene.
    pub roots: Vec<u32>,
    /// How much of `roots` has been painted.
    pub painted_roots: usize,
    /// Whether the one clear has been applied.
    pub cleared: bool,
    /// Text node candidates the walk found, in walk order.
    pub pending_text: Vec<u32>,
    /// How much of `pending_text` the layout batches have consumed. The resume
    /// point is `pending_text[laid_out_text..]` — the queue is SLICED rather than
    /// re-handed whole, because each batch walks its entire candidate slice to
    /// build its deferred list, so re-handing the remainder would cost
    /// O(n² / max_layouts) across the drain.
    pub laid_out_text: usize,
    /// Text laid out FOR THIS EXPORT (the export is not viewport-culled, so it
    /// cannot rely on the frame cache). Read first by the export's text provider,
    /// which falls back to the frame cache for anything still hot.
    pub subtree_text: TextLayoutCache,
    /// Referenced image asset ids, deduplicated before they are materialized.
    /// Drained when consumed, so a resumed `Prepare` does not re-sweep them.
    pub asset_ids: Vec<u32>,
    /// The encoded bytes, set exactly once by `Encode`. `None` until then, and
    /// `None` forever if the job failed closed.
    pub bytes: Option<Vec<u8>>,
}
