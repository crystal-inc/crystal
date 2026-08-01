//! Raster (PNG/JPEG) export entry: the two job STARTERS (`RenderState::export_node`
//! / `export_region`), the step loop that drives a job (`export_step` /
//! `take_export_bytes`), the three phase bodies, and `encode_export`. Shares the
//! bounds/size/matrix helpers in the parent `export` module and the continuation
//! types in `export::job`.

use skia_safe::{gpu, Color, Image, Matrix};

use super::job::{
    ExportJob, ExportPhase, EXPORT_PAINT_ROOTS_PER_SLICE, EXPORT_WALK_HOP_CAP,
    EXPORT_WALK_POPS_PER_CHUNK,
};
use super::{
    export_bounds, export_device_size, export_encoded_format, parent_world_matrix,
    RegionExportRequest, EXPORT_FORMAT_JPEG, PREVIEW_JPEG_QUALITY,
};
use crate::render::engine::frame::remaining_budget_ms;
use crate::render::engine::providers::{ExportAssets, ExportTextLayouts, RenderedInstances};
use crate::render::engine::raster::ensure_cpu_source;
use crate::render::engine::text_nodes::{layout_text_batch, TextLayoutBatch};
use crate::render::engine::{
    alloc_render_target, RenderState, TextLayoutCache, MAX_TEXT_LAYOUTS_PER_FRAME,
};
use crate::render::paint::paint_export_root_slice;
use crate::render::{Clock, FrameType};
use crate::scene::modifiers::Modifiers;

/// Encode a rendered surface `image` to `format` bytes (PNG or JPEG @ `quality`,
/// clamped to a sane 1..=100). `ctx` is the GPU context (`Some` for a GPU image
/// read-back, `None` for a CPU raster image — the test path). `None` on an
/// unknown format code or an encode failure (never-silent).
pub(super) fn encode_export(
    image: &Image,
    ctx: Option<&mut gpu::DirectContext>,
    format: u32,
    quality: u32,
) -> Option<Vec<u8>> {
    let fmt = export_encoded_format(format)?;
    let q = quality.clamp(1, 100);
    let data = image.encode(ctx, fmt, Some(q))?;
    Some(data.as_bytes().to_vec())
}

/// Everything a validated export request has settled by the time it becomes a
/// job: which roots, whether live gesture overlays participate, the
/// world-to-surface camera, the surface size, and how to encode it. Both starters
/// build one of these; `start_export` turns it into an `ExportJob` (or, on a GPU
/// alloc failure, into no job at all).
struct ExportStart {
    roots: Vec<u32>,
    use_live_modifiers: bool,
    base: Matrix,
    paint_scale: f32,
    /// Device surface size in pixels.
    device: (i32, i32),
    clear: Color,
    format: u32,
    quality: u32,
}

impl RenderState {
    /// START an offscreen export of node `id`'s subtree at `scale`× its world
    /// visual bounds, encoded as `format` (0 = PNG, 1 = JPEG @ `quality`). The
    /// bake REUSES the same `paint_subtree` walk the tile raster runs, with the
    /// LIVE image / instance / text providers so images, component instances and
    /// text paint — the export is pixel-identical to the canvas.
    ///
    /// Produces NO bytes: it installs a job on the state, which the caller then
    /// drives with [`RenderState::export_step`] and collects with
    /// [`RenderState::take_export_bytes`], exactly as a caller wanting a frame
    /// drives `render`. This is what stops a heavy export blocking the canvas.
    ///
    /// The request is REJECTED — no job, so the caller reads empty bytes and
    /// reports "no export", never a truncated/placeholder image — on: a
    /// non-positive `scale`, an unknown `format` code, an unknown id / degenerate
    /// box, an over-cap device size (`> 4096` px in either axis), or a GPU
    /// surface-alloc failure.
    ///
    /// JPEG (no alpha) flattens onto a WHITE background (the mainstream tools'
    /// JPG convention); PNG clears to transparent.
    pub fn export_node(
        &mut self,
        id: u32,
        scale: f32,
        format: u32,
        quality: u32,
        contents_only: bool,
    ) {
        // LAST REQUEST WINS, including a rejected one. Leaving an earlier job in
        // flight here would hand this caller the PREVIOUS export's bytes — worse
        // than the empty bytes a rejection is supposed to produce.
        self.pending_export = None;
        if scale <= 0.0 || export_encoded_format(format).is_none() {
            return;
        }
        let Some((origin_x, origin_y, w, h)) =
            export_bounds(&self.pool, &self.modifiers, id, contents_only)
        else {
            return;
        };
        let Some((dw, dh)) = export_device_size(w, h, scale) else {
            return;
        };
        let parent_world = parent_world_matrix(&self.pool, &self.modifiers, id);
        let base = Matrix::scale((scale, scale))
            * Matrix::translate((-origin_x, -origin_y))
            * parent_world;
        let clear = if format == EXPORT_FORMAT_JPEG { Color::WHITE } else { Color::TRANSPARENT };
        self.start_export(ExportStart {
            roots: vec![id],
            use_live_modifiers: true,
            base,
            paint_scale: scale,
            device: (dw, dh),
            clear,
            format,
            quality,
        });
    }

    /// START an export of the complete ordered root list through the same resource
    /// preparation, offscreen paint and encoder as node export. `viewport_*` is a
    /// world-to-screen camera, so this never observes the live editor viewport or
    /// modifiers. Like `export_node` it produces no bytes — drive the job with
    /// [`RenderState::export_step`].
    ///
    /// Encodes JPEG at [`PREVIEW_JPEG_QUALITY`]. This is the PREVIEW bake:
    /// `background_rgb` makes it opaque BY CONTRACT (there is no alpha to keep) and
    /// it is displayed at dashboard-card size, so a lossless encoder would buy
    /// nothing and cost 15–19 ms of deflate — in the one phase of an export that
    /// cannot be divided across frames. The format is fixed HERE rather than taken
    /// from the caller so no preview decision can reach `export_node`, where the
    /// format and quality are the user's.
    pub fn export_region(&mut self, request: RegionExportRequest) {
        // Last request wins — see `export_node`.
        self.pending_export = None;
        let RegionExportRequest {
            viewport_x, viewport_y, scale, width, height, dpr, background_rgb,
        } = request;
        if !viewport_x.is_finite() || !viewport_y.is_finite() || !scale.is_finite()
            || scale <= 0.0 || !width.is_finite() || !height.is_finite() || !dpr.is_finite() || dpr <= 0.0
        {
            return;
        }
        let Some((dw, dh)) = export_device_size(width, height, dpr) else { return };
        if background_rgb > 0x00ff_ffff { return }
        let factor = scale * dpr;
        let base = Matrix::translate((viewport_x * dpr, viewport_y * dpr)) * Matrix::scale((factor, factor));
        let clear = Color::from_rgb(
            ((background_rgb >> 16) & 0xff) as u8,
            ((background_rgb >> 8) & 0xff) as u8,
            (background_rgb & 0xff) as u8,
        );
        self.start_export(ExportStart {
            roots: self.pool.roots().to_vec(),
            use_live_modifiers: false,
            base,
            paint_scale: factor,
            device: (dw, dh),
            clear,
            format: EXPORT_FORMAT_JPEG,
            quality: PREVIEW_JPEG_QUALITY,
        });
    }

    /// Turn a validated request into the in-flight job. The surface is allocated
    /// UP FRONT — it measures 0.01 ms, so it earns neither a phase nor a resume
    /// point, and doing it here makes a GPU alloc failure one more rejection
    /// ("no job") instead of a `Done`-with-no-surface state nothing else needs.
    fn start_export(&mut self, start: ExportStart) {
        let ExportStart {
            roots, use_live_modifiers, base, paint_scale, device: (dw, dh), clear, format, quality,
        } = start;
        let Some(surface) = alloc_render_target(&mut self.ctx, dw, dh) else {
            return;
        };
        self.pending_export = Some(ExportJob {
            surface,
            base,
            paint_scale,
            clear,
            use_live_modifiers,
            format,
            quality,
            phase: ExportPhase::Prepare,
            // The walk pops from the END, so it visits the roots in reverse — the
            // order the pre-job walk used. It only decides the order text nodes
            // are laid out into an id-keyed map, so it cannot move a pixel; it is
            // kept identical anyway so nothing has to prove that twice.
            stack: roots.clone(),
            hops: 0,
            roots,
            painted_roots: 0,
            cleared: false,
            pending_text: Vec::new(),
            laid_out_text: 0,
            subtree_text: TextLayoutCache::new(),
            asset_ids: Vec::new(),
            bytes: None,
        });
    }

    /// Advance the in-flight export within `budget_ms`. `Full` means the bytes are
    /// ready (or there is no job); `Partial` means call again. Mirrors `render`:
    /// same injected `Clock`, same `remaining_budget_ms` deadline rule, same
    /// Full/Partial contract — so a host that already drives frames drives exports
    /// with the machinery it has.
    ///
    /// Every call advances at least one phase step before it can yield (the budget
    /// is checked BEFORE the advance, and the first check of a fresh call always
    /// passes), and every phase body makes progress before honouring the deadline.
    /// That pair is what guarantees the drain converges under any budget, including
    /// one that is already spent.
    pub fn export_step(&mut self, budget_ms: f64, clock: &impl Clock) -> FrameType {
        let start_ms = clock.now_ms();
        loop {
            match self.pending_export.as_ref().map(|job| job.phase) {
                None | Some(ExportPhase::Done) => return FrameType::Full,
                _ => {}
            }
            if remaining_budget_ms(budget_ms, start_ms, clock.now_ms()) <= 0.0 {
                return FrameType::Partial;
            }
            self.advance_export_phase(budget_ms, start_ms, clock);
        }
    }

    /// The encoded bytes, valid after `export_step` reported `Full`. Clears the
    /// job. EMPTY when there was no job, the request was rejected, a delta
    /// cancelled it, or the encoder failed — the long-standing "empty bytes = no
    /// export" contract, which the caller reports rather than writing a broken
    /// file.
    pub fn take_export_bytes(&mut self) -> Vec<u8> {
        self.pending_export
            .take()
            .and_then(|job| job.bytes)
            .unwrap_or_default()
    }

    /// Run ONE phase body against what is left of this step's budget.
    ///
    /// The job is TAKEN OUT for the duration and put back after: a phase body
    /// needs `&mut` on the job's surface AND disjoint field borrows of
    /// `RenderState` (`pool` / `assets` / `fonts` / `text_layout`) at the same
    /// time, which is impossible while the job is still a field of the state.
    fn advance_export_phase(&mut self, budget_ms: f64, start_ms: f64, clock: &impl Clock) {
        let Some(mut job) = self.pending_export.take() else { return };
        // ONE clock read: `now + (budget - (now - start))` is `start + budget`
        // however many times `now` is sampled, so sampling twice would only add a
        // read and a chance for the two to disagree.
        let now_ms = clock.now_ms();
        let deadline_ms = now_ms + remaining_budget_ms(budget_ms, start_ms, now_ms);
        match job.phase {
            ExportPhase::Prepare => self.advance_prepare(&mut job, deadline_ms, clock),
            ExportPhase::Paint => self.advance_paint(&mut job, deadline_ms, clock),
            ExportPhase::Encode => self.advance_encode(&mut job),
            ExportPhase::Done => {}
        }
        self.pending_export = Some(job);
    }

    /// PREPARE — walk the roots for referenced assets and text candidates,
    /// materialize the assets, then lay the text out.
    ///
    /// The walk yields per [`EXPORT_WALK_POPS_PER_CHUNK`]; the layout yields per
    /// batch. The assets sit between them WITHOUT a yield because they measure
    /// 0.00 ms on every bench scene — a resume point there would be pure
    /// bookkeeping.
    fn advance_prepare(&mut self, job: &mut ExportJob, deadline_ms: f64, clock: &impl Clock) {
        let RenderState {
            pool, modifiers: live_modifiers, assets, fonts, text_layout, ..
        } = self;
        // A region (preview) export must not observe live gesture overlays, so it
        // resolves against a local empty map instead — deterministic off the live
        // editor without cloning gesture state.
        let no_modifiers = Modifiers::new();
        let modifiers: &Modifiers =
            if job.use_live_modifiers { &*live_modifiers } else { &no_modifiers };

        // ── The walk ─────────────────────────────────────────────────────────
        let mut popped = 0usize;
        while let Some(nid) = job.stack.pop() {
            job.hops += 1;
            if job.hops > EXPORT_WALK_HOP_CAP {
                // A malformed parent cycle FAILS CLOSED: no bytes rather than an
                // image baked from an arbitrary prefix of a graph we could not
                // finish reading. Resumed, this counter must live on the job — a
                // per-call one would reset every step and never trip.
                job.phase = ExportPhase::Done;
                job.bytes = None;
                return;
            }
            job.stack.extend(pool.children_of(nid).iter().copied());
            if let Some(shape) = pool.get(nid) {
                if let Some(image) = shape.image.as_ref() {
                    job.asset_ids.push(image.asset_id);
                }
                if let Some(variant) = shape.instance_variant {
                    job.stack.push(variant);
                }
                // The same predicate `text_layout_job` returns `Some` under, and
                // the same one the render pre-pass admits candidates with, so the
                // batch below never sees an id it would only skip.
                if shape.text.is_some() {
                    job.pending_text.push(nid);
                }
            }
            popped += 1;
            // Checked AFTER a full chunk, so every call pops at least once.
            if popped >= EXPORT_WALK_POPS_PER_CHUNK {
                if clock.now_ms() >= deadline_ms {
                    return;
                }
                popped = 0;
            }
        }

        // ── The assets ───────────────────────────────────────────────────────
        // Taken out of the job, so a resumed `Prepare` (the common case — the text
        // drain takes many steps) does not re-sweep them. Deduplicated because
        // one asset referenced by twenty nodes must be decoded once, not twenty
        // times.
        let mut asset_ids = std::mem::take(&mut job.asset_ids);
        asset_ids.sort_unstable();
        asset_ids.dedup();
        for asset_id in asset_ids {
            if let Some(entry) = assets.get_mut(&asset_id) {
                ensure_cpu_source(entry);
            }
        }

        // ── The text ─────────────────────────────────────────────────────────
        // TEXT LAYOUT FOR THE EXPORT SUBTREE — laid out regardless of viewport
        // visibility. The render pre-pass lays out and caches ONLY the text whose
        // tiles are on-screen and EVICTS the rest, so exporting a node whose text
        // is scrolled off-screen would find NO cached layout and paint the shape
        // with no glyphs. The batch reuses a FRESH hot-cache entry when one exists
        // (an on-screen export then pays nothing here) and writes everything else
        // into the job's own map.
        //
        // The queue is SLICED, never re-handed whole: each batch walks its entire
        // candidate slice to build its deferred list, so re-handing the remainder
        // every step would cost O(n² / max_layouts) across the drain.
        //
        // `min_progress: 1` + `hard_extra_ms: INFINITY` — the export keeps its own
        // queue and resumes, so it needs a PROGRESS guarantee, not the render
        // pre-pass's eight-node floor (whose point is that a frame which defers
        // everything never converges). `deferred` is ignored: it is only the
        // cache-miss subset of the tail, and the resume point is `consumed`.
        // `overflowed` is ignored too — an export paints the whole subtree, so
        // there is no tile grid to re-index.
        let result = layout_text_batch(
            pool,
            fonts,
            modifiers,
            text_layout,
            TextLayoutBatch {
                candidates: &job.pending_text[job.laid_out_text..],
                destination: &mut job.subtree_text,
                deadline_ms,
                max_layouts: MAX_TEXT_LAYOUTS_PER_FRAME,
                min_progress: 1,
                hard_extra_ms: f64::INFINITY,
            },
            || clock.now_ms(),
        );
        job.laid_out_text += result.consumed;
        if job.laid_out_text >= job.pending_text.len() {
            job.phase = ExportPhase::Paint;
        }
    }

    /// PAINT — one clear, then the roots a slice at a time.
    fn advance_paint(&mut self, job: &mut ExportJob, deadline_ms: f64, clock: &impl Clock) {
        {
            let RenderState {
                pool, modifiers: live_modifiers, assets, fonts, text_layout, text_override_layout, ..
            } = self;
            let no_modifiers = Modifiers::new();
            let modifiers: &Modifiers =
                if job.use_live_modifiers { &*live_modifiers } else { &no_modifiers };

            // Deliberately provide no viewport-step snapshots: export paints every
            // instance inline at requested scale so output cannot depend on canvas
            // zoom/cache residency. Inline painting reads each instance's component
            // override lens directly; props hashes are only snapshot lookup keys.
            let instance_images = std::collections::HashMap::new();
            let instance_hashes = std::collections::HashMap::new();
            let instances = RenderedInstances(&instance_images, &instance_hashes);
            // Reads the retained full-resolution CPU rasters, not the viewport-sized
            // GPU working set, so export pixels are independent of pan/zoom/eviction.
            let images = ExportAssets(assets);

            let ExportJob {
                surface, roots, painted_roots, cleared, subtree_text, base, paint_scale, clear, ..
            } = &mut *job;
            // Local-first text provider: this export's freshly-laid-out text,
            // falling back to the frame cache for any still-hot on-screen node;
            // overrides delegate to the frame override cache.
            let text = ExportTextLayouts(&*subtree_text, text_layout, text_override_layout);
            let canvas = surface.canvas();

            // THE ONE CLEAR. Split out of `paint_export_roots` precisely so a
            // resumed paint does not erase the roots it already painted.
            if !*cleared {
                canvas.clear(*clear);
                *cleared = true;
            }
            while *painted_roots < roots.len() {
                let end = (*painted_roots + EXPORT_PAINT_ROOTS_PER_SLICE).min(roots.len());
                paint_export_root_slice(
                    canvas,
                    pool,
                    modifiers,
                    &images,
                    &instances,
                    fonts,
                    &text,
                    &roots[*painted_roots..end],
                    base,
                    *paint_scale,
                );
                *painted_roots = end;
                if *painted_roots < roots.len() && clock.now_ms() >= deadline_ms {
                    break;
                }
            }
        }
        if job.painted_roots >= job.roots.len() {
            job.phase = ExportPhase::Encode;
        }
    }

    /// ENCODE — atomic. A codec cannot be divided, which is exactly why the
    /// preview bake encodes JPEG (2–4 ms) rather than PNG (15–19 ms).
    fn advance_encode(&mut self, job: &mut ExportJob) {
        let image = job.surface.image_snapshot();
        job.bytes = encode_export(&image, Some(&mut self.ctx), job.format, job.quality);
        job.phase = ExportPhase::Done;
    }
}
