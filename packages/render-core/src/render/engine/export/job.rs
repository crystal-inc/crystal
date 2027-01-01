//! The CONTINUATION STATE of an in-flight offscreen export.
//!
//! An export is a job held on `RenderState` and driven exactly like the frame
//! loop: `export_step(budget_ms, clock)` advances it within a deadline and
//! reports `Full` (bytes ready) or `Partial` (call again), and every piece of
//! state the next step needs lives HERE rather than on a call stack.
//!
//! THREE phases, not five. Surface allocation costs 0.01 ms on every bench scene,
//! so it earns neither a phase nor a resume point: fixed crops allocate at job
//! start, while node exports allocate atomically at the end of `Prepare`, after
//! their owned text layouts exist. The walk costs 0.1–6.0 ms and is folded into
//! the phase whose data it produces. What is left is one large divisible cost
//! (text layout, 198 of 245 ms on `text-5k`), one medium divisible cost (paint),
//! and one atomic tail (encode: 2–4 ms as JPEG, 15–19 ms if a user asked for
//! PNG).
//!
//! ASSET SNAPSHOTTING IS BUDGETED INSIDE `Prepare`: one selected registration is
//! admitted, copied and decoded before the cursor advances, then the deadline is
//! checked. The resulting `AssetStore` belongs only to the export job; frame-side
//! CPU eviction touches `RenderState.assets`, never this immutable snapshot. Paint
//! therefore reads the retained rasters directly instead of repeatedly sweeping
//! the complete dependency list.
//!
//! PAINT DIVISIBILITY IS A PROPERTY OF THE DOCUMENT, NOT A GUARANTEE THIS CODE
//! MAKES. The paint phase yields between ROOTS, [`EXPORT_PAINT_ROOTS_PER_SLICE`]
//! of them per slice, and `paint_subtree` recurses through everything beneath a
//! root with no resume point, so a unit of paint can never be SMALLER than one
//! root's whole subtree. How many roots a document has is the author's choice:
//! the bench fixtures run from 1005 (`mixed-1k`) to 100000 (`flat-100k`), but a
//! page authored as one large frame has exactly ONE, and its entire paint is then
//! a single indivisible step.
//!
//! THE BOUND on one paint unit is therefore THE WHOLE DOCUMENT'S PAINT. Measured
//! here (release, Metal, the 960×600 preview preset): a scene's complete paint
//! phase, summed over its slices, costs 1.3 ms on `mixed-1k` and 35.2 ms on
//! `flat-100k`, while the widest SINGLE slice any of them produces is 0.04–0.54
//! ms. The slice is thus comfortably sub-frame on every scene we have, and the
//! risk is not that it is mis-sized: it is that a one-root document makes ONE
//! STEP cost what the whole phase costs above (on `flat-100k`'s worth of
//! content, 35.2 ms in a single step rather than the 0.06 ms its widest slice
//! actually takes) and no slice size can divide a unit that is already one root.
//!
//! TO RE-MEASURE ASSET SNAPSHOTTING, register real encoded bytes first: every figure
//! taken over the fixtures alone measures the absence of assets.
//!
//! TO RE-MEASURE (the numbers above are one box's, and belong to a build): load a
//! bench fixture from `tests/fixtures/scenes`, warm it with eight `render` calls,
//! `export_region` the 960×600 preview preset, then step it at a budget of `0.0`
//! and sum the wall time of the steps taken while `phase == ExportPhase::Paint`.
//! Each such step paints exactly one slice at that budget (which is what
//! `no_step_advances_more_than_one_unit_of_work_past_a_spent_deadline` pins), so
//! the sum is the phase and the max is the widest slice, with one caveat on the
//! max: the FIRST paint step also carries the one `canvas.clear`, so it is a slice
//! plus phase entry, not a slice.
//! Build in RELEASE: the debug figures are several times larger and not
//! comparable.
//!
//! No measured document exhibits the one-root shape, so nothing is built for it.
//! IF one ever does, the fix is to split `paint_subtree`'s recursion into an
//! explicit stack the job holds across steps: the same iterator-frame shape
//! the resource walk already persists below.
//!
//! A PICTURE LARGER THAN ONE SURFACE goes through `Paint` and `Encode` once for
//! each of its parts (`parts`), which also bounds its atomic steps: a part's paint,
//! its read-back, and the packing of sixteen rows (`rows`). Its images are
//! materialized band by band and let go of behind it, so the raster budget holds
//! what one band shows rather than the whole picture.
//!
//! Cancellation and rejection are queue outcomes, not continuation phases. The
//! queue drops this job on terminalization, releasing its scene pin exactly once.

use skia_safe::{Color, Matrix, Surface};

use super::parts::ExportParts;
use super::rows::RowEncoder;

use super::super::resource_walk::EffectiveOccurrenceResourceWalk;
use super::super::resources::pinned_assets::AssetStore;
use super::super::resources::pinned_fonts::FontExportSnapshotCursor;
use super::super::{OverrideTextLayoutCache, TextLayoutCache};
use crate::render::engine::text_overrides::ExportOverrideTextJob;

use crate::scene::modifiers::Modifiers;
use crate::scene::versioned::ScenePin;
use crate::text::fonts::FontStore;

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

/// Text layouts one export batch is guaranteed to complete BEFORE it honours its
/// deadline: the `min_progress` the export hands `layout_text_batch`. It is what
/// makes the drain converge (a batch allowed to lay out nothing would re-examine
/// the same prefix forever), and past a SPENT deadline it is also the ceiling: the
/// batch's gate fires the moment `laid_out` reaches it, so this, not the
/// candidate slice, is the export's indivisible unit of text.
///
/// ONE, not the render pre-pass's eight-node floor: the export keeps its own queue
/// and resumes, so it needs a progress guarantee rather than a per-frame floor
/// whose point is that a frame deferring everything never converges.
pub(super) const EXPORT_TEXT_LAYOUTS_PER_STEP: u32 = 1;

/// Which phase of the export runs next: `Prepare` → `Paint` → `EncodeBoundary` →
/// `Encode` → `Done`, with the middle three once for every part of the picture.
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
    /// Forces one host scheduling boundary before the atomic terminal work.
    EncodeBoundary,
    /// A picture on one surface: `image_snapshot` + `encode_export`. ATOMIC: there
    /// is no dividing Skia's codecs, which is precisely why the preview bake
    /// encodes JPEG. A part of a larger one: its read-back, then, once a band is
    /// complete, its rows. Yields between rows.
    Encode,
    /// The bytes are ready in `bytes` (or encoding failed and they are `None`).
    /// The queue converts this state into an explicit terminal outcome.
    Done,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ExportJobFailure {
    ResourceLimit,
    ResourceBytes,
    FileTooLarge,
    SceneCycle,
}

pub(in crate::render::engine) use super::super::resource_occurrence::{
    ResourceOccurrenceCursor, ResourceOccurrenceStep,
};
/// Geometry that an encoded export owns until its surface is allocated.
///
/// Region and Slice requests have an explicit crop, so their framing is fixed
/// at acceptance. An ordinary node request cannot settle its bounds until
/// `Prepare` has built the exact text layouts the job will paint.
pub(crate) enum ExportFramingPlan {
    Fixed {
        base: Matrix,
        device: (i32, i32),
        paint_clip: Option<(f32, f32)>,
        node_geometry: Option<[i32; 4]>,
    },
    Selection {
        scale: f32,
        contents_only: bool,
        preview_window: Option<[i32; 4]>,
    },
    Node {
        id: u32,
        scale: f32,
        contents_only: bool,
    },
}

/// One in-flight offscreen export. The top block is captured at start and never
/// changes for the job's life; the rest is the continuation.
///
/// SELF-CONTAINED BY CONSTRUCTION. A job outlives the call that started it, so
/// anything it reads from `RenderState` mid-flight can be mutated underneath it by
/// a `render()` in between, and a job that painted half against one state and
/// half against another is precisely what the byte-identity guarantee forbids.
/// Every logical input the phases need is selected through `pin`; mutable decoded
/// assets and typefaces are materialized into export-local stores.
pub(crate) struct ExportJob {
    // ── Captured at start, immutable for the job's life ──────────────────────
    /// Retains the exact scene/resource revision until this job terminalizes.
    pub pin: ScenePin,
    /// Export-local materializations selected through `pin`.
    pub assets: AssetStore,
    pub fonts: FontStore,
    /// The export-owned framing input. Fixed crops finalize when the job starts;
    /// node framing finalizes after `Prepare` has populated `subtree_text` and
    /// `override_text`, so viewport cache history cannot choose the surface.
    pub framing: ExportFramingPlan,
    pub node_geometry: Option<[i32; 4]>,
    /// The size of the picture once its framing is final, and its parts once the
    /// walk knows how far its filters reach.
    pub(super) parts: ExportParts,
    /// The offscreen target of the current part. A picture on one surface gets its
    /// own as soon as its framing is final: a fixed crop when the job starts, a node
    /// at the end of `Prepare` from export-owned layouts.
    ///
    /// `None` before that and from `Encode` onwards. COST is why:
    /// this is a real GPU render target held across however many frames remain
    /// (up to ~67 MB at the 4096² `EXPORT_SURFACE_PX` cap (RGBA8888)) allocated
    /// `Budgeted::Yes`, so it counts in the `resource_bytes` that
    /// `run_priority_eviction_if_over_target` sizes its eviction against WITHOUT
    /// ever being a candidate for it. Every byte is therefore charged to the tile
    /// pool, which sheds and re-bakes tiles around it. It is dropped the moment
    /// encoded bytes exist rather than when the caller takes them; a `Done` job
    /// nobody collects then pins nothing but its bytes.
    pub surface: Option<Surface>,
    /// Root's parent → picture CTM. Identity only while node framing is still pending.
    pub base: Matrix,
    /// World → picture, which places what the resource walk measured.
    pub to_picture: Matrix,
    /// The export device factor, driving the pass's per-shape sub-pixel and
    /// gradient-perceptibility decisions.
    pub paint_scale: f32,
    /// The one clear, applied on entry to `Paint`.
    pub clear: Color,
    /// A SNAPSHOT of the gesture overlays, not a live borrow. A node export takes
    /// the live map (its `base` matrix was computed through it, so the paint must
    /// agree with it however many frames later it runs); a region (preview) export
    /// takes an empty one, which is what makes it deterministic off the editor.
    pub modifiers: Modifiers,
    /// Encoder selection, carried from whichever starter created the job. The
    /// region bake fixes JPEG at the preview quality; the node export carries the
    /// USER's choice: the two must never share a quality decision.
    pub format: u32,
    pub quality: u32,
    /// The program time (seconds) every program of the job draws at: the node
    /// request's `time_s`, `0` for every other request.
    pub program_time_s: f32,
    /// Exact device crop within the ceil-sized picture (Slice raster only).
    pub paint_clip: Option<(f32, f32)>,
    /// The program definitions pinned when the request was accepted.
    pub programs: crate::render::programs::ProgramStore,

    // ── Continuation ─────────────────────────────────────────────────────────
    pub phase: ExportPhase,
    /// Bounded, cycle-aware resource-walk continuation.
    pub resource_walk: EffectiveOccurrenceResourceWalk,
    /// Effective occurrence currently being inspected. Its image, paragraph and
    /// span cursors survive between calls to `export_step`.
    pub(super) resource_occurrence: Option<ResourceOccurrenceCursor>,
    /// Every payload probe consumes work, including duplicate resource ids.
    pub resource_items_inspected: usize,
    /// Actual work charged at the preparation deadline gates, including resolver
    /// and occurrence cursor steps; node visits alone are not this unit.
    #[cfg(test)]
    pub prepare_work_units: usize,
    /// The ordered root list captured from the request's retained scene revision.
    pub roots: Vec<u32>,
    /// How much of `roots` has been painted into the current part.
    pub painted_roots: usize,
    /// Whether the part's one clear has been applied.
    pub cleared: bool,
    /// Packs a picture painted in parts.
    pub(super) encoder: Option<RowEncoder>,
    /// Text node candidates the walk found, in walk order.
    pub pending_text: Vec<u32>,
    /// Deduplicates physical base layouts when the same component text source is
    /// reached through several effective occurrences.
    pub pending_text_keys: std::collections::HashSet<u32>,
    /// How much of `pending_text` the layout batches have consumed. The resume
    /// point is `pending_text[laid_out_text..]`: the queue is SLICED rather than
    /// re-handed whole, because each batch walks its entire candidate slice to
    /// build its deferred list, so re-handing the remainder would cost
    /// O(n² / max_layouts) across the drain.
    pub laid_out_text: usize,
    /// Text laid out FOR THIS EXPORT, and the ONLY base-text cache the paint
    /// reads. The export is not viewport-culled, so the frame cache cannot cover
    /// it; and the frame cache is evicted to the visible working set on every
    /// `render()`, so consulting it as a fallback would let a pan between two
    /// steps take the glyphs out of a node this job already accounted for. Owning
    /// every layout makes that impossible rather than unlikely.
    pub subtree_text: TextLayoutCache,
    pub override_text: OverrideTextLayoutCache,
    /// Effective text occurrences whose override-specific layout is required by
    /// paint. Both Slice and ordinary exports use the occurrence-aware walk.
    pub effective_override_text: Vec<ExportOverrideTextJob>,
    pub effective_override_laid_out: usize,
    pub effective_override_text_keys:
        std::collections::HashSet<(u32, crate::render::text::OccurrenceTextLayoutKey)>,
    /// Shared admission ceiling for every retained base or override layout.
    pub text_working_remaining_bytes: usize,
    /// Set only after the effective resource walk has selected the exact asset
    /// and font dependencies retained into the export-local stores.
    pub resources_snapshotted: bool,
    /// Set after the effective walk's append-only resource ids are sorted once.
    pub resources_finalized: bool,
    pub snapshotted_assets: usize,
    /// Whether images are materialized band by band: the smallest picture the
    /// request can become is larger than one surface.
    pub images_by_band: bool,
    /// What each materialized image was charged; nothing for one that is painted
    /// as the placeholder, and it stays so in every band.
    pub held_images: std::collections::HashMap<u32, usize>,
    pub font_snapshot_cursor: FontExportSnapshotCursor,
    /// Matches the engine's retained CPU image ceiling. Selected asset/font
    /// payloads must be admitted before their export-local materialization.
    pub resource_snapshot_remaining_bytes: usize,
    /// Referenced image asset ids, append-only during discovery and retained for
    /// selected snapshotting. The export-local store owns every decoded raster
    /// after that cursor completes and is not subject to frame-side eviction.
    pub asset_ids: Vec<u32>,
    pub asset_id_set: std::collections::HashSet<u32>,
    /// The size each referenced image is drawn at and, for a region, which
    /// images it can show at all: what snapshotting decodes, and at what size.
    pub(super) image_plan: super::image_plan::ExportImagePlan,
    /// Image nodes painted as a placeholder because their image could not be
    /// prepared within the budget, reported with the bytes.
    pub images_omitted: Vec<u32>,
    /// Referenced logical font family ids, sorted and unique like `asset_ids`.
    pub font_family_ids: Vec<u32>,
    pub font_family_id_set: std::collections::HashSet<u32>,
    /// Nodes painted without their program effects, reported with the bytes.
    pub effects_omitted: Vec<u32>,
    /// First part that reported each occurrence, across all paint slices.
    pub omission_parts: std::collections::HashMap<(u32, u64), (i32, i32)>,
    /// The encoded bytes, set exactly once by `Encode`. `None` until then, and
    /// `None` forever if the job failed closed.
    pub bytes: Option<Vec<u8>>,
    /// A typed all-or-nothing failure. Once set, no encoder is entered.
    pub failure: Option<ExportJobFailure>,
}
