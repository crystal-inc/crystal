//! The CONTINUATION STATE of an in-flight offscreen export.
//!
//! An export is a job held on `RenderState` and driven exactly like the frame
//! loop: `export_step(budget_ms, clock)` advances it within a deadline and
//! reports `Full` (bytes ready) or `Partial` (call again), and every piece of
//! state the next step needs lives HERE rather than on a call stack.
//!
//! THREE phases, not five. The surface alloc costs 0.01 ms on every bench scene,
//! so it earns neither a phase nor a resume point; the walk costs 0.1–6.0 ms and
//! is folded into the phase whose data it produces. What is left is one large
//! divisible cost (text layout, 198 of 245 ms on `text-5k`), one medium divisible
//! cost (paint), and one atomic tail (encode — 2–4 ms as JPEG, 15–19 ms if a user
//! asked for PNG).
//!
//! THE ASSET PASS IS BUDGETED INSIDE `Prepare` AND `Paint` — it has no phase, but
//! it does have a deadline. It measures 0.00 ms on every bench scene, and that
//! figure is worth nothing: NO bench fixture registers an asset (the fixtures are
//! scene deltas; image bytes travel a separate registration channel), so the
//! measurement is a failed hash lookup per id, not a decode. What the pass
//! actually does is `ensure_cpu_source` — `Image::from_encoded`, the crate's ONLY
//! decode site, 60–326 ms per image — and it is reached with everything to decode
//! on this branch's headline caller every time: the web preview baker registers
//! ENCODED bytes and starts the region export without a `render()` in between, so
//! the first `Prepare` step that gets past the walk faces a whole workspace of
//! undecoded images. `materialize_assets` therefore bounds itself the way the
//! render path's own decode loop does (`upgrade_budget_exhausted`, FIX #22):
//! first decode of a call always proceeds, the rest are deadline-gated, and the
//! phase does not advance while any remain.
//!
//! PAINT DIVISIBILITY IS A PROPERTY OF THE DOCUMENT, NOT A GUARANTEE THIS CODE
//! MAKES. The paint phase yields between ROOTS — [`EXPORT_PAINT_ROOTS_PER_SLICE`]
//! of them per slice — and `paint_subtree` recurses through everything beneath a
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
//! STEP cost what the whole phase costs above — on `flat-100k`'s worth of
//! content, 35.2 ms in a single step rather than the 0.06 ms its widest slice
//! actually takes — and no slice size can divide a unit that is already one root.
//!
//! TO RE-MEASURE THE ASSET PASS, register real encoded bytes first — every figure
//! taken over the fixtures alone measures the absence of assets.
//!
//! TO RE-MEASURE (the numbers above are one box's, and belong to a build): load a
//! bench fixture from `tests/fixtures/scenes`, warm it with eight `render` calls,
//! `export_region` the 960×600 preview preset, then step it at a budget of `0.0`
//! and sum the wall time of the steps taken while `phase == ExportPhase::Paint`.
//! Each such step paints exactly one slice at that budget (which is what
//! `no_step_advances_more_than_one_unit_of_work_past_a_spent_deadline` pins), so
//! the sum is the phase and the max is the widest slice — with one caveat on the
//! max: the FIRST paint step also carries the one `canvas.clear` and a
//! `materialize_assets` sweep, so it is a slice plus phase entry, not a slice.
//! Build in RELEASE — the debug figures are several times larger and not
//! comparable.
//!
//! No measured document exhibits the one-root shape, so nothing is built for it.
//! IF one ever does, the fix is to split `paint_subtree`'s recursion into an
//! explicit stack the job holds across steps — the same iterator-frame shape
//! the resource walk already persists below.
//!
//! Cancellation and rejection are queue outcomes, not continuation phases. The
//! queue drops this job on terminalization, releasing its scene pin exactly once.

use skia_safe::{Color, Matrix, Surface};

use super::super::resources::pinned_assets::AssetStore;
use super::super::resources::pinned_fonts::FontExportSnapshotCursor;
use super::super::{OverrideTextLayoutCache, TextLayoutCache};
use super::region_resources::EffectiveOccurrenceResourceWalk;
use crate::render::engine::text_overrides::ExportOverrideTextJob;
use crate::render::text::{
    OccurrenceTextSource, TextLayoutWorkingBytesCursor, TextLayoutWorkingBytesStep, TextStroke,
    TextStrokeSelectionCursor, TextStrokeSelectionStep,
};
use crate::scene::modifiers::Modifiers;
use crate::scene::paint_data::Paint;
use crate::scene::shape::Shape;
use crate::scene::shapes_pool::ShapeSource;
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
/// deadline — the `min_progress` the export hands `layout_text_batch`. It is what
/// makes the drain converge (a batch allowed to lay out nothing would re-examine
/// the same prefix forever), and past a SPENT deadline it is also the ceiling: the
/// batch's gate fires the moment `laid_out` reaches it, so this — not the
/// candidate slice — is the export's indivisible unit of text.
///
/// ONE, not the render pre-pass's eight-node floor: the export keeps its own queue
/// and resumes, so it needs a progress guarantee rather than a per-frame floor
/// whose point is that a frame deferring everything never converges.
pub(super) const EXPORT_TEXT_LAYOUTS_PER_STEP: u32 = 1;

/// Which phase of the export runs next. Strictly forward: `Prepare` → `Paint` →
/// `EncodeBoundary` → `Encode` → `Done`.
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
    /// `image_snapshot` + `encode_export`. ATOMIC — there is no dividing a
    /// codec, which is precisely why the preview bake encodes JPEG.
    Encode,
    /// The bytes are ready in `bytes` (or encoding failed and they are `None`).
    /// The queue converts this state into an explicit terminal outcome.
    Done,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ExportJobFailure {
    ResourceLimit,
    ResourceBytes,
    SceneCycle,
}

pub(super) enum RetainedResourceShape {
    Source(u32),
    Effective(Box<Shape>),
}

pub(super) enum ResourceOccurrenceStep {
    InspectedImage(Option<u32>),
    InspectedStroke,
    InspectedText(Option<u32>),
    Complete { working_bytes: Option<usize> },
    Overflow,
}

/// Continuation inside one effective occurrence. An override-materialized shape
/// is moved into the job; an unchanged source occurrence retains only its id and
/// continues borrowing from the pinned scene. No large physical payload is
/// cloned merely to make the resource scan resumable.
pub(super) struct ResourceOccurrenceCursor {
    pub source_id: u32,
    pub text_source: OccurrenceTextSource,
    component_text_bytes: usize,
    shape: RetainedResourceShape,
    image_slot: usize,
    has_text: bool,
    text_stroke_selection: TextStrokeSelectionCursor,
    text_stroke: Option<TextStroke>,
    text_working: Option<TextLayoutWorkingBytesCursor>,
}

impl ResourceOccurrenceCursor {
    pub(super) fn new(
        source_id: u32,
        text_source: OccurrenceTextSource,
        component_text_bytes: usize,
        shape: RetainedResourceShape,
        source: &dyn ShapeSource,
    ) -> Option<Self> {
        let effective = match &shape {
            RetainedResourceShape::Source(id) => source.get(*id)?,
            RetainedResourceShape::Effective(shape) => shape,
        };
        let has_text = effective.text.is_some();
        Some(Self {
            source_id,
            text_source,
            component_text_bytes,
            shape,
            image_slot: 0,
            has_text,
            text_stroke_selection: TextStrokeSelectionCursor::new(),
            text_stroke: None,
            text_working: None,
        })
    }

    pub(super) fn shape<'a>(&'a self, source: &'a dyn ShapeSource) -> Option<&'a Shape> {
        match &self.shape {
            RetainedResourceShape::Source(id) => source.get(*id),
            RetainedResourceShape::Effective(shape) => Some(shape),
        }
    }

    pub(super) fn component_text_bytes(&self) -> usize {
        self.component_text_bytes
    }

    pub(super) fn text_stroke(&self) -> Option<TextStroke> {
        self.text_stroke
    }

    pub(super) fn advance(&mut self, source: &dyn ShapeSource) -> ResourceOccurrenceStep {
        if self.image_slot == 0 {
            let asset = self
                .shape(source)
                .and_then(|shape| shape.image.as_ref().map(|image| image.asset_id));
            self.image_slot = 1;
            return ResourceOccurrenceStep::InspectedImage(asset);
        }
        let fill_index = self.image_slot - 1;
        let fill_asset = self.shape(source).and_then(|shape| {
            shape.fills.get(fill_index).map(|fill| {
                if fill.visible {
                    match &fill.paint {
                        Paint::Image { image } => Some(image.asset_id),
                        _ => None,
                    }
                } else {
                    None
                }
            })
        });
        if let Some(asset) = fill_asset {
            self.image_slot += 1;
            return ResourceOccurrenceStep::InspectedImage(asset);
        }
        if !self.has_text {
            return ResourceOccurrenceStep::Complete {
                working_bytes: None,
            };
        }
        if self.text_working.is_none() {
            let strokes = match &self.shape {
                RetainedResourceShape::Source(id) => {
                    source.get(*id).map(|shape| shape.strokes.as_slice())
                }
                RetainedResourceShape::Effective(shape) => Some(shape.strokes.as_slice()),
            };
            let step = strokes.map(|strokes| self.text_stroke_selection.advance(strokes));
            match step {
                Some(TextStrokeSelectionStep::Inspected) => {
                    return ResourceOccurrenceStep::InspectedStroke;
                }
                Some(TextStrokeSelectionStep::Complete(stroke)) => {
                    self.text_stroke = stroke;
                    let Some(text) = self.shape(source).and_then(|shape| shape.text.as_ref())
                    else {
                        return ResourceOccurrenceStep::Overflow;
                    };
                    let Some(cursor) = TextLayoutWorkingBytesCursor::new(text, stroke.is_some())
                    else {
                        return ResourceOccurrenceStep::Overflow;
                    };
                    self.text_working = Some(cursor);
                }
                None => return ResourceOccurrenceStep::Overflow,
            }
        }
        let Some(mut cursor) = self.text_working.take() else {
            return ResourceOccurrenceStep::Overflow;
        };
        let step = self
            .shape(source)
            .and_then(|shape| shape.text.as_ref())
            .and_then(|text| cursor.advance(text));
        self.text_working = Some(cursor);
        match step {
            Some(TextLayoutWorkingBytesStep::Inspected { font_id }) => {
                ResourceOccurrenceStep::InspectedText(font_id)
            }
            Some(TextLayoutWorkingBytesStep::Complete(bytes)) => ResourceOccurrenceStep::Complete {
                working_bytes: Some(bytes),
            },
            None => ResourceOccurrenceStep::Overflow,
        }
    }
}

/// One in-flight offscreen export. The top block is captured at start and never
/// changes for the job's life; the rest is the continuation.
///
/// SELF-CONTAINED BY CONSTRUCTION. A job outlives the call that started it, so
/// anything it reads from `RenderState` mid-flight can be mutated underneath it by
/// a `render()` in between — and a job that painted half against one state and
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
    /// The offscreen target, allocated UP FRONT (0.01 ms) so a GPU alloc failure
    /// is a rejected request — "no job" — rather than a phase that can fail.
    ///
    /// `None` from `Encode` onwards. COST is why: this is a real GPU render target
    /// held across however many frames the job takes — up to ~67 MB at the 4096²
    /// `MAX_EXPORT_PX` cap (RGBA8888) — allocated `Budgeted::Yes`, so it counts in
    /// the `resource_bytes` that `run_priority_eviction_if_over_target` sizes its
    /// eviction against WITHOUT ever being a candidate for it. Every byte of it is
    /// therefore charged to the tile pool, which sheds and re-bakes tiles around
    /// it — the very jank a budgeted export exists to remove. So it is dropped the
    /// moment the encoded bytes exist rather than when the caller gets round to
    /// taking them; a `Done` job nobody collects then pins nothing but its bytes.
    pub surface: Option<Surface>,
    /// World → surface CTM.
    pub base: Matrix,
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
    /// USER's choice — the two must never share a quality decision.
    pub format: u32,
    pub quality: u32,
    /// Exact device crop within the ceil-sized surface (Slice raster only).
    pub paint_clip: Option<(f32, f32)>,

    // ── Continuation ─────────────────────────────────────────────────────────
    pub phase: ExportPhase,
    /// Bounded, cycle-aware resource-walk continuation.
    pub resource_walk: EffectiveOccurrenceResourceWalk,
    /// Effective occurrence currently being inspected. Its image, paragraph and
    /// span cursors survive between calls to `export_step`.
    pub(super) resource_occurrence: Option<ResourceOccurrenceCursor>,
    /// Every payload probe consumes work, including duplicate resource ids.
    pub resource_items_inspected: usize,
    /// The ordered root list captured from the request's retained scene revision.
    pub roots: Vec<u32>,
    /// How much of `roots` has been painted.
    pub painted_roots: usize,
    /// Whether the one clear has been applied.
    pub cleared: bool,
    /// Text node candidates the walk found, in walk order.
    pub pending_text: Vec<u32>,
    /// Deduplicates physical base layouts when the same component text source is
    /// reached through several effective occurrences.
    pub pending_text_keys: std::collections::HashSet<u32>,
    /// How much of `pending_text` the layout batches have consumed. The resume
    /// point is `pending_text[laid_out_text..]` — the queue is SLICED rather than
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
    pub font_snapshot_cursor: FontExportSnapshotCursor,
    /// Matches the engine's retained CPU image ceiling. Selected asset/font
    /// payloads must be admitted before their export-local materialization.
    pub resource_snapshot_remaining_bytes: usize,
    /// Referenced image asset ids, append-only during discovery and sorted once
    /// before snapshots. KEPT (not drained) for the job's life: `Paint` re-materializes
    /// them, because `enforce_cpu_asset_budget` can drop a `cpu_source` between
    /// the two phases, and a job that forgot its own dependency list could not
    /// recover it.
    pub asset_ids: Vec<u32>,
    pub asset_id_set: std::collections::HashSet<u32>,
    /// Referenced logical font family ids, sorted and unique like `asset_ids`.
    pub font_family_ids: Vec<u32>,
    pub font_family_id_set: std::collections::HashSet<u32>,
    /// The encoded bytes, set exactly once by `Encode`. `None` until then, and
    /// `None` forever if the job failed closed.
    pub bytes: Option<Vec<u8>>,
    /// A typed all-or-nothing failure. Once set, no encoder is entered.
    pub failure: Option<ExportJobFailure>,
}
