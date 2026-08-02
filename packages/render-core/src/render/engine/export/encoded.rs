//! Raster (PNG/JPEG) export entry: the two request ENTRY POINTS
//! (`RenderState::export_node` / `export_region`), the queue that gives each one
//! its turn, the step loop that drives a job (`export_step` /
//! `take_export_bytes`), the three phase bodies, and `encode_export`. Shares the
//! bounds/size/matrix helpers in the parent `export` module and the continuation
//! types in `export::job`.

use skia_safe::{gpu, Color, Image, Matrix};

use super::job::{
    ExportJob, ExportPhase, EXPORT_PAINT_ROOTS_PER_SLICE, EXPORT_TEXT_LAYOUTS_PER_STEP,
    EXPORT_WALK_HOP_CAP, EXPORT_WALK_POPS_PER_CHUNK,
};
use super::{
    export_bounds, export_device_size, export_encoded_format, parent_world_matrix, ExportRequest,
    RegionExportRequest, EXPORT_FORMAT_JPEG, PREVIEW_JPEG_QUALITY,
};
use crate::render::engine::frame::remaining_budget_ms;
use crate::render::engine::providers::{ExportAssets, RenderedInstances, TextLayouts};
use crate::render::engine::raster::ensure_cpu_source;
use crate::render::engine::text_nodes::{layout_text_batch, TextLayoutBatch};
use crate::render::engine::{
    alloc_render_target, AssetStore, RenderState, TextLayoutCache, MAX_TEXT_LAYOUTS_PER_FRAME,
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
/// world-to-surface camera, the surface size, and how to encode it. A request
/// starting its turn builds one of these; `build_export_job` turns it into an
/// `ExportJob` (or, on a GPU alloc failure, into no job at all).
struct ExportStart {
    roots: Vec<u32>,
    /// The gesture-overlay SNAPSHOT the job paints against — the live map for a
    /// node export, an empty one for a region (preview) export.
    modifiers: Modifiers,
    base: Matrix,
    paint_scale: f32,
    /// Device surface size in pixels.
    device: (i32, i32),
    clear: Color,
    format: u32,
    quality: u32,
}

impl RenderState {
    /// ENQUEUE an offscreen export of node `id`'s subtree at `scale`× its world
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
    /// It also does not necessarily START one: a request asked for while another
    /// export is unanswered WAITS its turn (see [`RenderState::export_queue`]) and
    /// is built from the live state when that turn comes. Two clicks on two Export
    /// rows therefore produce two files, on every host, with nothing in a host to
    /// arrange it.
    ///
    /// The request is REJECTED — no job, so the caller reads empty bytes on its
    /// turn and reports "no export", never a truncated/placeholder image — on: a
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
        self.enqueue_export(ExportRequest::Node {
            id,
            scale,
            format,
            quality,
            contents_only,
        });
    }

    /// ENQUEUE an export of the complete ordered root list through the same
    /// resource preparation, offscreen paint and encoder as node export.
    /// `viewport_*` is a world-to-screen camera, so this never observes the live
    /// editor viewport or modifiers. Like `export_node` it produces no bytes and
    /// waits its turn — drive the job with [`RenderState::export_step`].
    ///
    /// Encodes JPEG at [`PREVIEW_JPEG_QUALITY`]. This is the PREVIEW bake:
    /// `background_rgb` makes it opaque BY CONTRACT (there is no alpha to keep) and
    /// it is displayed at dashboard-card size, so a lossless encoder would buy
    /// nothing and cost 15–19 ms of deflate — in the one phase of an export that
    /// cannot be divided across frames. The format is fixed HERE rather than taken
    /// from the caller so no preview decision can reach `export_node`, where the
    /// format and quality are the user's.
    pub fn export_region(&mut self, request: RegionExportRequest) {
        self.enqueue_export(ExportRequest::Region(request));
    }

    /// Put `request` at the back of the export queue — and, when nothing is ahead
    /// of it, give it its turn in this very call.
    ///
    /// STARTING THE FIRST ONE EAGERLY IS THE WHOLE DIFFERENCE between "no job
    /// yet" and "no job at all", and hosts read them the same way: an idle core
    /// reports `Full` and hands out empty bytes, so a request that only started on
    /// the next take would be answered before it ever ran.
    fn enqueue_export(&mut self, request: ExportRequest) {
        let idle = self.export_queue.is_empty();
        self.export_queue.push_back(request);
        if idle {
            self.start_front_export();
        }
    }

    /// Give the request at the front of the queue its turn: validate it against
    /// the state AS IT IS NOW and install the job it produces.
    ///
    /// A rejected request installs NO job, and that is not a hole — the request
    /// keeps its place at the front, so `export_step` reports `Full` immediately
    /// and the one `take_export_bytes` that answers it hands back the empty bytes
    /// that mean "no export" and moves on to the next. Every enqueued request
    /// therefore gets exactly one turn and exactly one answer, valid or not; a
    /// rejection that skipped its turn would park its caller forever, and one that
    /// answered out of turn would hand it somebody else's image.
    fn start_front_export(&mut self) {
        let Some(&request) = self.export_queue.front() else {
            return;
        };
        let start = match request {
            ExportRequest::Node {
                id,
                scale,
                format,
                quality,
                contents_only,
            } => self.node_export_start(id, scale, format, quality, contents_only),
            ExportRequest::Region(request) => self.region_export_start(request),
        };
        self.pending_export = start.and_then(|start| self.build_export_job(start));
    }

    /// Validate a node request and settle everything the job paints with. Reads
    /// the pool and the overlays AS THEY ARE NOW, which is why the queue holds
    /// requests rather than plans (see [`ExportRequest`]).
    fn node_export_start(
        &self,
        id: u32,
        scale: f32,
        format: u32,
        quality: u32,
        contents_only: bool,
    ) -> Option<ExportStart> {
        if scale <= 0.0 || export_encoded_format(format).is_none() {
            return None;
        }
        let (origin_x, origin_y, w, h) =
            export_bounds(&self.pool, &self.modifiers, id, contents_only)?;
        let (dw, dh) = export_device_size(w, h, scale)?;
        let parent_world = parent_world_matrix(&self.pool, &self.modifiers, id);
        let base = Matrix::scale((scale, scale))
            * Matrix::translate((-origin_x, -origin_y))
            * parent_world;
        let clear = if format == EXPORT_FORMAT_JPEG { Color::WHITE } else { Color::TRANSPARENT };
        Some(ExportStart {
            roots: vec![id],
            // A SNAPSHOT of the live overlays. `base` above was computed through
            // them, so a job that re-read the live map would paint a gesture's
            // later position against an earlier matrix.
            modifiers: self.modifiers.clone(),
            base,
            paint_scale: scale,
            device: (dw, dh),
            clear,
            format,
            quality,
        })
    }

    /// The region twin of [`RenderState::node_export_start`].
    fn region_export_start(&self, request: RegionExportRequest) -> Option<ExportStart> {
        let RegionExportRequest {
            viewport_x, viewport_y, scale, width, height, dpr, background_rgb,
        } = request;
        if !viewport_x.is_finite() || !viewport_y.is_finite() || !scale.is_finite()
            || scale <= 0.0 || !width.is_finite() || !height.is_finite() || !dpr.is_finite() || dpr <= 0.0
        {
            return None;
        }
        let (dw, dh) = export_device_size(width, height, dpr)?;
        if background_rgb > 0x00ff_ffff { return None }
        let factor = scale * dpr;
        let base = Matrix::translate((viewport_x * dpr, viewport_y * dpr)) * Matrix::scale((factor, factor));
        let clear = Color::from_rgb(
            ((background_rgb >> 16) & 0xff) as u8,
            ((background_rgb >> 8) & 0xff) as u8,
            (background_rgb & 0xff) as u8,
        );
        Some(ExportStart {
            roots: self.pool.roots().to_vec(),
            // The preview bake never observes live gesture overlays.
            modifiers: Modifiers::new(),
            base,
            paint_scale: factor,
            device: (dw, dh),
            clear,
            format: EXPORT_FORMAT_JPEG,
            quality: PREVIEW_JPEG_QUALITY,
        })
    }

    /// Turn a validated request into the in-flight job. The surface is allocated
    /// UP FRONT — it measures 0.01 ms, so it earns neither a phase nor a resume
    /// point, and doing it here makes a GPU alloc failure one more rejection
    /// ("no job") instead of a `Done`-with-no-surface state nothing else needs.
    ///
    /// It is allocated when the turn STARTS rather than when the request was made,
    /// so a queue of exports holds one offscreen target at a time, not one per
    /// waiting caller — at the 4096² cap that is the difference between 67 MB and
    /// 67 MB per queued request, all of it charged to the tile pool (see
    /// `ExportJob::surface`).
    fn build_export_job(&mut self, start: ExportStart) -> Option<ExportJob> {
        let ExportStart {
            roots, modifiers, base, paint_scale, device: (dw, dh), clear, format, quality,
        } = start;
        let surface = alloc_render_target(&mut self.ctx, dw, dh)?;
        Some(ExportJob {
            surface: Some(surface),
            base,
            paint_scale,
            clear,
            modifiers,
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
        })
    }

    /// Advance the in-flight export within `budget_ms`. `Full` means the bytes are
    /// ready (or there is no job); `Partial` means call again. Mirrors `render`:
    /// same injected `Clock`, same `remaining_budget_ms` deadline rule, same
    /// Full/Partial contract — so a host that already drives frames drives exports
    /// with the machinery it has.
    ///
    /// Every call ADVANCES BEFORE IT CHECKS the budget, and every phase body makes
    /// progress before honouring its deadline. That pair is what guarantees the
    /// drain converges under ANY budget — including `0.0` and `NaN`, both of which
    /// leave nothing to spend, and either of which would otherwise return `Partial`
    /// having done no work at all, forever.
    pub fn export_step(&mut self, budget_ms: f64, clock: &impl Clock) -> FrameType {
        let start_ms = clock.now_ms();
        loop {
            if self.export_job_finished() {
                return FrameType::Full;
            }
            self.advance_export_phase(budget_ms, start_ms, clock);
            if remaining_budget_ms(budget_ms, start_ms, clock.now_ms()) <= 0.0 {
                // Spent — but the advance just made may have been the last one.
                return if self.export_job_finished() {
                    FrameType::Full
                } else {
                    FrameType::Partial
                };
            }
        }
    }

    /// `true` when there is no job or the job has reached `Done` — the two states
    /// `export_step` reports as `Full` and `take_export_bytes` answers from.
    fn export_job_finished(&self) -> bool {
        matches!(
            self.pending_export.as_ref().map(|job| job.phase),
            None | Some(ExportPhase::Done)
        )
    }

    /// The encoded bytes, valid after `export_step` reported `Full`. Clears the
    /// job. EMPTY when there was no job, the request was rejected, a delta
    /// cancelled it, or the encoder failed — the long-standing "empty bytes = no
    /// export" contract, which the caller reports rather than writing a broken
    /// file.
    ///
    /// THIS IS ALSO WHERE THE QUEUE MOVES, and the only place it does: the answer
    /// retires the request that was owed one and the next request takes its turn
    /// in the same call. A host that already drives one export — step until `Full`,
    /// take — therefore drains any number of them with no further API, and one
    /// take can only ever answer one request.
    ///
    /// It takes UNCONDITIONALLY, which is what makes it the cancel as well: taking
    /// a job that has not finished drops it (releasing its offscreen surface),
    /// answers its caller with the empty bytes, and starts the next request. The
    /// wasm host's abort path is exactly that call.
    pub fn take_export_bytes(&mut self) -> Vec<u8> {
        let bytes = self
            .pending_export
            .take()
            .and_then(|job| job.bytes)
            .unwrap_or_default();
        self.export_queue.pop_front();
        self.start_front_export();
        bytes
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
    /// All three yield: the walk per [`EXPORT_WALK_POPS_PER_CHUNK`], the assets
    /// per decode, the layout per batch. The asset pass looks free on the bench
    /// scenes and is not — no fixture registers an asset, so that figure measures
    /// a failed hash lookup rather than the `Image::from_encoded` it is there to
    /// perform (see `materialize_assets` and the module doc in `job.rs`).
    fn advance_prepare(&mut self, job: &mut ExportJob, deadline_ms: f64, clock: &impl Clock) {
        let RenderState { pool, assets, fonts, .. } = self;
        // The job's OWN overlay snapshot, never the live map — see `ExportJob`.
        let modifiers = &job.modifiers;

        // ── The walk ─────────────────────────────────────────────────────────
        let mut popped = 0usize;
        while let Some(nid) = job.stack.pop() {
            job.hops += 1;
            if job.hops > EXPORT_WALK_HOP_CAP {
                // The cap is a WORK BUDGET, not a cycle detector: `export_region`
                // walks the whole document, so `hops` is simply the node count and
                // a 100k-node scene sits right on it. So DEGRADE, exactly as the
                // sibling walks in `export_bounds` and `export::pdf` do — drop the
                // rest of the walk and paint with what was gathered. It cannot
                // hang: `paint_subtree` carries its own `MAX_PAINT_DEPTH` cycle
                // guard. Failing closed here would instead deny a 100_001-node
                // document any preview at all, which is not a safety property.
                //
                // What the JOB must own is the counter itself — a per-call one
                // would reset every step and so never trip.
                job.stack.clear();
                break;
            }
            job.stack.extend(pool.children_of(nid).iter().copied());
            if let Some(shape) = pool.get(nid) {
                if let Some(image) = shape.image.as_ref() {
                    // SORTED + UNIQUE ON THE WAY IN, so the sweeps that read this
                    // list every step re-establish nothing. A miss costs one
                    // memmove and happens at most once per DISTINCT asset; a hit
                    // (the common case — twenty nodes on one image) costs a binary
                    // search and nothing else.
                    if let Err(at) = job.asset_ids.binary_search(&image.asset_id) {
                        job.asset_ids.insert(at, image.asset_id);
                    }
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
        // Decoded here so the cost lands inside the BUDGETED phase, and BOUNDED
        // there: one image is 60–326 ms of `Image::from_encoded`, so a workspace
        // of them is the largest single thing an export can do. Yields with the
        // phase unchanged when the sweep has decodes left, so the text drain
        // below never starts on a step that already spent its deadline on images.
        // `Paint` sweeps the SAME list again as the actual residency guarantee
        // (see `materialize_assets`), which is why the id list is kept for the
        // job's life rather than drained.
        if !materialize_assets(assets, &job.asset_ids, deadline_ms, clock) {
            return;
        }

        // ── The text ─────────────────────────────────────────────────────────
        // THE JOB OWNS EVERY LAYOUT IT PAINTS. The frame cache is deliberately NOT
        // consulted: `layout_text_nodes` retains it to the VISIBLE working set on
        // every `render()`, so a pan between two steps could take the glyphs out of
        // a node this job had already accounted for and the export would silently
        // paint it blank. Owning the layouts makes that impossible rather than
        // unlikely. It also means an off-screen node needs no special case, and a
        // variant that several instances push onto the walk stack is laid out once
        // (the accumulated map is the hot cache for every later batch).
        //
        // The cost is the on-screen text the export used to get free — a good trade
        // now that the cost is budgeted and spread, which is this model's premise.
        //
        // ONE BATCH SEES AT MOST `MAX_TEXT_LAYOUTS_PER_FRAME` CANDIDATES. A batch
        // has no early break: once over budget it keeps walking to the end of its
        // slice to build `deferred`, computing `text_layout_job` for every
        // remaining candidate. Handing it the whole remainder would therefore cost
        // O(n² / max_layouts) across the drain — ~195k probes on `text-5k` against
        // ~5k when the export was one synchronous call. Bounding the slice to what
        // one batch can actually lay out makes the total linear again.
        //
        // [`EXPORT_TEXT_LAYOUTS_PER_STEP`] + `hard_extra_ms: INFINITY` — the export
        // keeps its own queue and resumes, so it needs a PROGRESS guarantee rather
        // than the render pre-pass's eight-node floor. Past a spent deadline that
        // floor is also the CEILING, which is what makes one layout — not the
        // 64-candidate slice — the export's indivisible unit of text.
        // `deferred` is ignored: it is only the
        // cache-miss subset of the tail, and the resume point is `consumed`.
        // `overflowed` is ignored too — an export paints the whole subtree, so
        // there is no tile grid to re-index.
        //
        // Convergence: a batch that deferred anything laid out at least one node
        // AND advanced `consumed`; a batch that deferred nothing consumed its whole
        // slice. Hot and non-text candidates are consumed without counting toward
        // the cap, so even a slice made entirely of them advances the drain.
        let end = (job.laid_out_text + MAX_TEXT_LAYOUTS_PER_FRAME as usize)
            .min(job.pending_text.len());
        // A staging map: `layout_text_batch` reads the hot cache while writing its
        // destination, so the two cannot be one map. Merged straight after, so the
        // next batch sees this one's output as hot.
        let mut fresh = TextLayoutCache::new();
        let result = layout_text_batch(
            pool,
            fonts,
            modifiers,
            &job.subtree_text,
            TextLayoutBatch {
                candidates: &job.pending_text[job.laid_out_text..end],
                destination: &mut fresh,
                deadline_ms,
                max_layouts: MAX_TEXT_LAYOUTS_PER_FRAME,
                min_progress: EXPORT_TEXT_LAYOUTS_PER_STEP,
                hard_extra_ms: f64::INFINITY,
            },
            || clock.now_ms(),
        );
        job.subtree_text.extend(fresh);
        job.laid_out_text += result.consumed;
        if job.laid_out_text >= job.pending_text.len() {
            job.phase = ExportPhase::Paint;
        }
    }

    /// PAINT — re-materialize the assets, one clear, then the roots a slice at a
    /// time.
    fn advance_paint(&mut self, job: &mut ExportJob, deadline_ms: f64, clock: &impl Clock) {
        // THE ASSET GUARANTEE. `Prepare` already decoded these, but
        // `enforce_cpu_asset_budget` runs every frame and drops the `cpu_source`
        // of any over-budget encoded-path asset that frame did not touch — so an
        // image the job prepared can be gone by the time it paints, and can go
        // again between two paint steps. The re-sweep costs one hash lookup per
        // asset while everything is resident; a re-decode it does find is the
        // 60–326 ms unit this budget bounds, and the step yields BEFORE any pixels
        // rather than painting a slice against a half-recovered image list.
        {
            let RenderState { assets, .. } = self;
            if !materialize_assets(assets, &job.asset_ids, deadline_ms, clock) {
                return;
            }
        }
        // TAKEN for the paint and put back after — the canvas and the rest of the
        // job's fields need disjoint mutable borrows at the same time.
        let Some(mut surface) = job.surface.take() else {
            // `Encode` takes the surface and the phases run strictly forward, so a
            // `Paint` without one is unreachable. Fail CLOSED regardless: a phase
            // the step loop cannot advance would spin it under an unbounded
            // budget, and "no bytes = no export" is the contract every host reads.
            job.phase = ExportPhase::Done;
            return;
        };
        {
            let RenderState { pool, assets, fonts, text_override_layout, .. } = self;
            let ExportJob {
                roots, painted_roots, cleared, subtree_text, base, paint_scale, clear,
                modifiers, ..
            } = &mut *job;
            // The job's OWN overlay snapshot, never the live map — see `ExportJob`.
            let modifiers = &*modifiers;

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

            // Base text comes ONLY from the job's own map (see `advance_prepare`).
            //
            // The characters-OVERRIDE cache is still the live one, and that is safe
            // for a reason worth stating rather than assuming: its sole writer,
            // `layout_override_text_nodes`, is a pure function of the POOL. Its
            // retention set is built scene-wide from instances and their props with
            // no viewport gate, and its staleness key is `version_of` plus a box
            // computed with `None` for modifiers — so with no delta between two
            // steps it prunes nothing and re-lays out nothing. The only inputs that
            // could move it are the scene and the font store, and both already
            // cancel the job. Unlike the base cache, which a mere pan mutates, this
            // one needs no snapshot.
            let text = TextLayouts(&*subtree_text, text_override_layout);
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
        job.surface = Some(surface);
        if job.painted_roots >= job.roots.len() {
            job.phase = ExportPhase::Encode;
        }
    }

    /// ENCODE — atomic. A codec cannot be divided, which is exactly why the
    /// preview bake encodes JPEG (2–4 ms) rather than PNG (15–19 ms).
    ///
    /// The surface is TAKEN, so it is released here rather than at
    /// `take_export_bytes`: it is budgeted GPU memory the tile pool is charged for
    /// (see `ExportJob::surface`), and once the bytes exist nothing reads it. An
    /// absent surface means `Encode` already ran; the job fails closed (`bytes`
    /// stays `None` → empty bytes → "no export") rather than re-encoding nothing.
    fn advance_encode(&mut self, job: &mut ExportJob) {
        if let Some(mut surface) = job.surface.take() {
            let image = surface.image_snapshot();
            job.bytes = encode_export(&image, Some(&mut self.ctx), job.format, job.quality);
        }
        job.phase = ExportPhase::Done;
    }
}

/// Decode every referenced asset to its retained CPU raster, in place, BUDGETED.
/// `true` when the sweep is done with the list — the caller must not advance its
/// phase until it is.
///
/// `ids` is the job's own dependency list, sorted and deduplicated by the walk
/// that built it (one asset referenced by twenty nodes must decode once, not
/// twenty times) and KEPT for the job's life. It is swept by EVERY `Prepare` step
/// once the walk has drained, and again by every `Paint` step — that last sweep,
/// immediately before pixels, is what makes the job robust against a `cpu_source`
/// eviction landing between the two phases.
///
/// WHAT IS BUDGETED IS THE DECODE. `ensure_cpu_source` is `Image::from_encoded`,
/// the crate's ONLY decode site, measured at 60–326 ms per image; a residency
/// check on an entry that already has its raster is one hash lookup. So this
/// sweep re-examines the WHOLE list on every call and gates only the decodes —
/// which is also what keeps `Paint`'s eviction guarantee intact, since an asset
/// `enforce_cpu_asset_budget` dropped between two steps sits BEFORE wherever an
/// index cursor would have been left behind.
///
/// The FIRST SUCCESSFUL decode of a call always proceeds and every one after it
/// is gated on the deadline — the same rule, and for the same reason, as
/// `upgrade_budget_exhausted`'s `i > 0` on the render path's own decode loop: a
/// call always makes progress even when an earlier pass in the same step already
/// spent the deadline. That is what makes the sweep converge, since a list of N
/// needs at most N calls.
///
/// SUCCESSFUL is load-bearing. A MALFORMED asset can never become resident, so a
/// failed decode is not progress and must not consume the call's one guaranteed
/// slot: if it did, a malformed entry sorted ahead of a valid one would take that
/// slot on every call and gate the valid one forever — the sweep would never
/// finish, the phase would never advance, and `export_step` would report `Partial`
/// for as long as anyone kept calling it. The failed entry is therefore skipped
/// and RE-ATTEMPTED next call (`ensure_cpu_source` has no failure memo). That is
/// cheap and bounded: a rejected container fails in its header parse, allocating
/// no pixels, which is why the retry is not what this budget counts.
fn materialize_assets(
    assets: &mut AssetStore,
    ids: &[u32],
    deadline_ms: f64,
    clock: &impl Clock,
) -> bool {
    let mut decoded = 0usize;
    for &asset_id in ids {
        let Some(entry) = assets.get_mut(&asset_id) else {
            continue;
        };
        if entry.cpu_source.is_some() {
            continue;
        }
        if decoded > 0 && clock.now_ms() >= deadline_ms {
            return false;
        }
        if !ensure_cpu_source(entry) {
            continue;
        }
        decoded += 1;
    }
    true
}
