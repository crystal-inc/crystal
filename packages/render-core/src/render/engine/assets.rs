use skia_safe::{AlphaType, ColorType, Data, Image, ImageInfo};
use std::sync::Arc;
use crate::render::Clock;
use crate::render::images::{fit_device_footprint, AssetFootprint};
use super::{MAX_IMAGE_UPLOADS_PER_FRAME, RenderState};
use super::raster::ensure_asset_uploaded;
use super::snapshot_variants::node_overlaps_range;
use super::tile_space::visible_interest_rects;
use super::tiles::update_subtree_tiles;
use super::resources::pinned_assets::AssetRegistration;

/// One registered image asset. THREE layers, finest-to-coarsest cost to rebuild:
///   * `registration` — the immutable logical source. Encoded registrations
///     retain PNG/JPEG bytes; RGBA registrations retain raw pixels and dimensions.
///     The value is shared with pinned export history by `Arc`, never copied on
///     replacement. Only encoded registrations require `from_encoded` (a DECODE).
///   * `cpu_source` — the DECODED raster, made non-texture (CPU-backed) so it
///     survives a GPU-texture eviction. For the ENCODED path it is decoded ONCE
///     from `bytes` (the `from_encoded` stall the C.5 caveat names); for the
///     RGBA path it is built UP FRONT at register time from the raw pixels
///     (`images::raster_from_data` — NO decode), so the render-thread decode is
///     eliminated. Re-uploading to the GPU reads from here, NOT from `bytes`, so
///     a re-upload after eviction costs zero `from_encoded` (the keep-source
///     contract of 8b.2) — and an RGBA asset NEVER pays a decode at all.
///   * `gpu_texture` — the GPU `Image` the paint walk samples. The EVICTABLE
///     layer: 8b.2's cross-pool eviction drops this (frees VRAM) while keeping
///     `cpu_source`, so the next reference re-uploads cheaply via
///     `new_texture_image` (no decode).
///
/// `mipmapped` records whether the resident `gpu_texture` carries a mip chain
/// (8e.1 GATED MIPMAPS): mip levels are attached ONLY when a referencing visible
/// node draws the asset BELOW its native pixel size (downscale — where mipmaps
/// kill aliasing). An asset only ever drawn at/above native size uploads PLAIN
/// (no mip chain → −1/3 VRAM, no `MipmapMode` on its sampling). The flag drives
/// (a) the per-tile sampling mode the provider exposes and (b) the VRAM estimate
/// (a plain texture has no +1/3 mip overhead). Re-evaluated on every (re)upload
/// — a re-uploaded asset re-applies the current downscale decision.
///
/// `last_used` is the frame the asset's GPU texture was last referenced by a
/// VISIBLE node — the LRU key for cold-asset eviction.
///
/// CONSCIOUS DEVIATION (matrix §7, C.9): decode runs on the RENDER THREAD at
/// first paint (the `render()` post-pass), not off-thread — off-thread decode is
/// a phase-8 optimization.
pub(crate) struct AssetEntry {
    pub(super) registration: Arc<AssetRegistration>,
    /// The decoded raster (non-texture / CPU-backed), kept across GPU eviction
    /// so a re-upload never re-decodes. `None` until first decode.
    pub(super) cpu_source: Option<Image>,
    /// The GPU texture the paint walk samples. `None` when undecoded OR when
    /// 8b.2 eviction dropped it (re-uploaded from `cpu_source` on the next
    /// reference). This is the layer the `ImageProvider` view exposes.
    pub(super) gpu_texture: Option<Image>,
    /// Whether the resident `gpu_texture` carries a mip chain (8e.1). `true` →
    /// some visible node downscales it (trilinear sampling); `false` → it's only
    /// ever drawn at/above native (plain bilinear, no +1/3 VRAM). Meaningless
    /// when `gpu_texture` is `None`.
    pub(super) mipmapped: bool,
    /// The device-pixel size the resident `gpu_texture` was UPLOADED at (8e.2
    /// footprint-downscale). NOT the native size — the texture is uploaded at
    /// ≈ the displayed footprint (stepped, capped at native + `MAX_IMAGE_UPLOAD_PX`),
    /// so a 4000px photo shown at 200px holds a ~256² texture, not ~48MB. This is
    /// the re-upload trigger: when the stepped target for THIS frame's footprint
    /// differs from `upload_px`, the texture is re-uploaded at the new (coarser /
    /// sharper) size; within a power-of-two band the target is constant ⇒ no
    /// re-upload. `(0, 0)` when no texture is resident.
    pub(super) upload_px: (i32, i32),
    /// Frame index this asset's GPU texture was last referenced by a visible
    /// node (the cold-asset LRU key).
    pub(super) last_used: u64,
}

impl AssetEntry {
    pub(super) fn new(
        registration: Arc<AssetRegistration>,
        cpu_source: Option<Image>,
    ) -> Self {
        Self {
            registration,
            cpu_source,
            gpu_texture: None,
            mipmapped: false,
            upload_px: (0, 0),
            last_used: 0,
        }
    }

    pub(super) fn is_encoded(&self) -> bool {
        self.registration.is_encoded()
    }

    pub(super) fn encoded_bytes(&self) -> Option<&[u8]> {
        self.registration.encoded_bytes()
    }
}


/// The per-asset device footprint accumulated across this frame's referencing
/// visible nodes (8e.1 gated mipmaps + 8e.2 footprint-downscale). See
/// `AssetFootprint`'s doc for why this carries BOTH a MAX (upload sizing) and a
/// MIN (mipmap gate — FIX #6) rollup, not a single `(w, h)` pair.
type AssetFootprints = std::collections::HashMap<u32, AssetFootprint>;


/// FIX #17 — CPU-SIDE ASSET BUDGET: the byte cap on the RE-DERIVABLE decoded
/// rasters (`cpu_source` of ENCODED-path entries). 128 MiB ≈ 32 full-HD RGBA
/// rasters — roomy for a heavy editing session, small next to the wasm heap
/// ceiling the unbounded growth was marching toward. (Flutter's `ImageCache`
/// ships 100 MB for the same role; we round to a power of two.)
pub(super) const CPU_ASSET_BUDGET_BYTES: usize = 128 * 1024 * 1024;


/// Estimated CPU bytes a resident `cpu_source` holds: `w × h × 4`. For the RGBA
/// path this is exact (a real raster); for the encoded path `cpu_source` is a
/// lazy image whose decoded plane materializes in Skia's CPU cache while in use
/// — `w × h × 4` is the honest upper bound either way.
fn cpu_source_bytes_est(entry: &AssetEntry) -> usize {
    entry
        .cpu_source
        .as_ref()
        .map(|img| (img.width() as usize) * (img.height() as usize) * 4)
        .unwrap_or(0)
}


/// FIX #17 — enforce the CPU-side asset budget. Closes the audit's confirmed
/// unbounded-growth finding: `unregister_asset` has no production caller, so
/// without a cap every decoded raster of the session accumulates on the wasm
/// heap forever. POLICY (the minimal mechanism that closes the unboundedness):
///
///   * EVICTABLE — the decoded raster (`cpu_source`) of an ENCODED-path entry
///     is a CACHE: it re-derives from the registration bytes via
///     `ensure_cpu_source` on the next upload need. Over budget → dropped
///     LRU-oldest (`last_used`) first. The cost of coming back is one re-decode
///     stall — a conscious trade, consistent with the crate's C.5 stance.
///   * NEVER EVICTED — an RGBA-path entry's `cpu_source`: the
///     decode happened in TS (`createImageBitmap`) and the raster was handed
///     over ready; it is the ONLY pixel source on this side and there is NO
///     re-push path, so dropping it would be PERMANENT data loss (the node
///     would placeholder forever). It is counted in the separately-reported
///     pinned share (`cpu_asset_bytes`), never against the enforced budget.
///   * NOT CAPPED — the immutable registration source is DOCUMENT data, not cache:
///     it cannot be re-derived on this side, so it is bounded by the document's
///     images (same as the TS side holds), not by this budget.
///   * NO whole-`AssetEntry` sweep — an entry momentarily unreferenced by every
///     shape can be re-referenced by undo/redo; an RGBA entry swept then would
///     lose its only pixel source. Capping the cache LAYER (rasters) alone
///     closes the unbounded growth without that risk.
///   * THIS-FRAME PROTECTION — an entry referenced this frame (`last_used ==
///     frame`) is never a candidate (mirrors `evict_cold_images`' thrash
///     guard); if the this-frame working set alone exceeds the budget, the
///     floor is that warm set (the same scope the VRAM policy documents).
///
/// Returns the estimated bytes freed (0 on the under-budget common path, which
/// costs one O(assets) sum and no allocation).
pub(super) fn enforce_cpu_asset_budget(
    assets: &mut super::AssetStore,
    frame: u64,
    budget_bytes: usize,
) -> usize {
    // Only ENCODED-path rasters count against (and are shed by) the budget.
    let mut evictable_total: usize = assets
        .values()
        .filter(|e| e.is_encoded())
        .map(cpu_source_bytes_est)
        .sum();
    if evictable_total <= budget_bytes {
        return 0;
    }

    let mut candidates: Vec<(u32, u64, usize)> = assets
        .iter()
        .filter(|(_, e)| e.is_encoded() && e.cpu_source.is_some() && e.last_used != frame)
        .map(|(id, e)| (*id, e.last_used, cpu_source_bytes_est(e)))
        .collect();
    candidates.sort_by_key(|&(_, last_used, _)| last_used); // oldest first

    let mut freed = 0usize;
    for (id, _, px) in candidates {
        if evictable_total <= budget_bytes {
            break;
        }
        if let Some(entry) = assets.get_mut(&id) {
            // Drop ONLY the raster; `bytes` stays (the durable re-decode source).
            entry.cpu_source = None;
            evictable_total = evictable_total.saturating_sub(px);
            freed += px;
        }
    }
    freed
}


/// An asset whose FIRST decode was deferred past this frame's paint (8e.1
/// placeholder-then-upgrade): the gate wants its real pixels but it wasn't
/// decoded yet, so the paint drew the gray placeholder. Carries the device
/// footprint aggregate captured this frame so the post-paint decode can apply
/// the sizing + mipmap gate against the just-learned native size.
pub(super) struct DeferredDecode {
    asset_id: u32,
    footprint: AssetFootprint,
}


/// DECODE/UPLOAD PRE-PASS (C.5 + 8e.1). Walk the pool for VISIBLE `Kind::Image`
/// nodes, accumulate each referenced asset's largest device footprint, then for
/// each asset:
///   * HOT (`gpu_texture` resident) → re-apply the mipmap gate; if the downscale
///     decision flipped vs the resident texture's mode, re-upload from
///     `cpu_source` with the new mode (cheap — no decode). Paint sees the real image.
///   * EVICTED-BUT-DECODED (`cpu_source` present, `gpu_texture` gone) → cheap
///     re-upload from the raster at the gated mode. No decode → no stall, so it's
///     done pre-paint (the image was seen before; no placeholder flash).
///   * NEVER-DECODED (neither present) → DEFER. The decode (`from_encoded`) is the
///     ~hundred-ms stall; doing it inline here would block the frame. Instead the
///     asset is added to the returned `DeferredDecode` list, the paint draws the
///     gray placeholder THIS frame (the provider has no texture for it), and
///     `upgrade_deferred_assets` decodes + uploads + dirties its tiles AFTER paint
///     → next frame POPS to the real image (a pop, not a stall).
///
/// Runs ONCE per `render()` before the tile walk, so paint takes a read-only
/// `&Image` borrow (no `&mut AssetStore` fighting the tile-paint closure's
/// borrows). The visible-only gate is phase 8b.2: an off-screen asset's texture
/// is never sampled, so uploading it would just churn against eviction.
pub(super) fn decode_referenced_assets(
    state: &mut RenderState,
    clock: &impl Clock,
    frame_start_ms: f64,
    decode_deadline_ms: f64,
) -> Vec<DeferredDecode> {
    // O(1) SHORT-CIRCUIT: a scene with no image nodes has nothing to decode. The
    // pool keeps this count incrementally on delta apply, so the common case (no
    // images — e.g. flat-100k) skips the whole O(N) pool scan below.
    if state.pool.image_count() == 0 {
        return Vec::new();
    }
    // Accumulate, per referenced asset, the LARGEST device footprint across the
    // visible-or-interest referencing nodes. PHASE 8b.2: only nodes whose painted
    // AABB overlaps the visible/interest range count — an off-screen image's texture
    // is never sampled this frame, so uploading it would just churn against the
    // cross-pool eviction. The interest ring is included so a freshly-scrolled-in
    // image is uploaded one ring early (no first-paint miss).
    // Visibility is computed in BAKE space (the tile space the schedule + grid use)
    // so an asset whose node WILL paint into a scheduled tile is decoded this frame
    // — using the live scale here would mis-classify nodes at any unsettled zoom.
    let bake_vp = state.bake_viewport();
    let (visible, interest) = visible_interest_rects(&bake_vp);
    let scale = bake_vp.scale;
    let dpr = bake_vp.dpr;
    let mut footprints: AssetFootprints = AssetFootprints::new();
    // Assets referenced by a node overlapping the VISIBLE range (not just the
    // interest ring) — these get the per-frame upload budget FIRST (see the
    // ordering below).
    let mut visible_assets: std::collections::HashSet<u32> = std::collections::HashSet::new();
    // Iterate ONLY the image-node bucket (O(nodes-per-kind), not O(scene)): the working set is the
    // scene's image nodes, never the whole pool. Collected first so the immutable
    // bucket borrow doesn't overlap the per-id `world_aabb` borrows below.
    let image_ids: Vec<u32> = state.pool.image_ids().collect();
    for id in image_ids {
        let Some(shape) = state.pool.get(id) else {
            continue;
        };
        let Some(image_ref) = shape.image.as_ref() else {
            continue;
        };
        if !node_overlaps_range(&state.pool, &state.modifiers, id, interest, scale, dpr) {
            continue;
        }
        if node_overlaps_range(&state.pool, &state.modifiers, id, visible, scale, dpr) {
            visible_assets.insert(image_ref.asset_id);
        }
        let Some(aabb) = state.pool.world_aabb(id, &state.modifiers) else {
            continue;
        };
        let factor = scale * dpr;
        // FIX #7 — FIT-AWARE FOOTPRINT: once the asset's native pixel size is
        // already known (decoded), the node's ACTUAL painted footprint is the
        // `fit_dst` rect, not the raw world AABB — `cover`/`fill` in a
        // mismatched-aspect box can paint LARGER than the box in the axis that
        // isn't dictating the scale (see `fit_device_footprint`'s doc). A
        // NEVER-DECODED asset (native size not known yet — the very value the
        // pending decode is about to produce) falls back to the AABB
        // approximation for this one frame; the very next frame (now decoded)
        // recomputes with the accurate fit-aware footprint.
        let native_dims = state
            .assets
            .get(&image_ref.asset_id)
            .and_then(|entry| entry.cpu_source.as_ref())
            .map(|native| (native.width() as f32, native.height() as f32));
        let (dw, dh) = if let Some((native_w, native_h)) = native_dims {
            let eff = state.modifiers.effective_local(shape);
            fit_device_footprint(image_ref.fit, eff.w, eff.h, native_w, native_h, factor)
        } else {
            (aabb.w * factor, aabb.h * factor)
        };
        footprints
            .entry(image_ref.asset_id)
            .or_default()
            .accumulate(dw, dh);
    }

    let frame = state.frame_counter;
    let mut deferred: Vec<DeferredDecode> = Vec::new();
    // Assets that gained a GPU texture THIS pass (a first upload, or a re-upload
    // after eviction). The off-thread RGBA decode path (`register_asset_rgba`)
    // seats `cpu_source` and fires a bare `markDirty()` with NO scene delta — so
    // nothing dirties the referencing image node's tiles, and its cached tile keeps
    // showing the gray placeholder until an unrelated viewport change happens to
    // re-raster it. That is the "images only appear after I scroll, all-or-nothing"
    // bug. We collect those asset ids and dirty their tiles below (BEFORE the
    // schedule's `take_dirty()` a few lines down in `render`), so they re-bake with
    // the real pixels THIS same frame instead of waiting for a scroll.
    let mut newly_uploaded: Vec<u32> = Vec::new();
    // LEVER 3 budget: how many (re)uploads this pre-paint pass may still do. The
    // post-paint upgrade shares the SAME frame budget (read live via the metric),
    // so a frame with N first-decodes + M re-uploads never exceeds the cap total.
    {
        let RenderState { assets, ctx, .. } = state;
        // UPLOAD ORDER — VISIBLE FIRST, then DETERMINISTIC (asset id). The
        // footprints map iterates in arbitrary HashMap order, so under the
        // per-frame upload budget (`MAX_IMAGE_UPLOADS_PER_FRAME`) an ON-SCREEN
        // asset could lose its slot to an interest-ring PREFETCH — the user
        // watches a placeholder while the budget warms an off-screen neighbor
        // (and the same nondeterminism made the forced-eviction re-upload probe
        // flaky). Visible assets take the budget + the decode deadline first;
        // the ring fills with whatever remains, and equal-class order is by id
        // so a re-run reproduces.
        let mut ordered: Vec<(u32, AssetFootprint)> = footprints.into_iter().collect();
        ordered.sort_by_key(|&(id, _)| (!visible_assets.contains(&id), id));
        for (asset_id, footprint) in ordered {
            // S1 DEADLINE: once the decode pass has spent its slice of the frame
            // budget, STOP — the remaining footprints are retried next frame (they
            // re-derive every call, so decode is naturally resumable). Checked
            // BETWEEN uploads, so a single in-flight (atomic, non-divisible) GPU
            // upload overshoots by at most one — never the old whole-batch 90ms.
            if clock.now_ms() - frame_start_ms >= decode_deadline_ms {
                break;
            }
            let Some(entry) = assets.get_mut(&asset_id) else {
                continue;
            };
            // LRU stamp: this asset is referenced this frame. Stamped whether or not
            // the upload succeeds, so a decode-failing / deferred asset isn't treated
            // as "coldest" and starved (it's retried regardless). This-frame stamp ALSO
            // protects it from cold-image eviction (Lever 2), so a deferred upload's
            // existing texture is never dropped out from under it.
            entry.last_used = frame;

            // Already-decoded paths (hot or evicted-with-source) → resolve now: the
            // gate decision is known (native size in hand) and any re-upload is cheap.
            if entry.cpu_source.is_some() || entry.gpu_texture.is_some() {
                let had_texture = entry.gpu_texture.is_some();
                let remaining = MAX_IMAGE_UPLOADS_PER_FRAME
                    .saturating_sub(crate::metrics::image_uploads_this_frame());
                // Over budget → leave this asset's texture as-is for this frame (stale
                // blit or placeholder); it's still referenced next frame, so it retries
                // then. The timeslice spreads a big batch across frames (no 2.5s freeze).
                ensure_asset_uploaded(entry, ctx, footprint, remaining);
                // The texture just became available (the off-thread RGBA first upload,
                // or a post-eviction re-upload) → any cached tile of a referencing node
                // still shows the placeholder, so it must re-raster.
                if !had_texture && entry.gpu_texture.is_some() {
                    newly_uploaded.push(asset_id);
                }
                continue;
            }
            // First-decode path → DEFER past paint (placeholder this frame, pop next).
            deferred.push(DeferredDecode { asset_id, footprint });
        }
    }

    // Dirty the tiles of every node referencing a freshly-uploaded asset. The
    // schedule built right after this (off `grid.take_dirty()`) then re-bakes them
    // with the real image THIS frame — closing the gap where the off-thread RGBA
    // decode lands with no delta to dirty its tiles. Iterates only the image-node
    // bucket (an asset can only be referenced by an image node), so this is
    // O(image nodes), not O(scene), and runs only on the upload frame.
    for asset_id in newly_uploaded {
        let referencing: Vec<u32> = state
            .pool
            .image_ids()
            .filter(|&id| {
                state
                    .pool
                    .get(id)
                    .and_then(|s| s.image.as_ref())
                    .is_some_and(|img| img.asset_id == asset_id)
            })
            .collect();
        for id in referencing {
            update_subtree_tiles(state, id);
        }
    }
    deferred
}


/// FIX #22 — S1 BUDGET for the post-paint upgrade loop. Whether the loop should
/// STOP before processing deferred item `i`: the DECODE this loop performs
/// (`Image::from_encoded`, 60–326 ms per the module doc) is the expensive part,
/// and pre-fix it ran UNCONDITIONALLY for every entry in `deferred` — a
/// first-open batch of N never-decoded images blocked the render thread for
/// N × 60–326 ms, violating the crate's own "budget every unbounded pass" rule
/// (the pre-pass right above already honors it).
///
/// The FIRST item (`i == 0`) always proceeds — a frame with deferred work
/// always makes SOME progress, even if an earlier pass this frame (pre-pass
/// decode, tile paint) already spent the whole shared budget; mirrors the
/// progress guarantee `run_frame` / `run_reindex` give their own batches.
/// Every item after that is gated on the SAME shared per-frame deadline
/// (`frame_start_ms` + `budget_ms`) the rest of `render()` uses.
///
/// No separate continuation cursor is needed: `decode_referenced_assets`
/// re-derives `deferred` fresh every call, and an asset still lacking BOTH
/// `cpu_source` and `gpu_texture` is re-queued automatically — so a tail
/// stopped early here is naturally retried next frame (mirrors the pre-pass's
/// own resumability, documented on `decode_referenced_assets`).
fn upgrade_budget_exhausted(
    i: usize,
    clock: &impl Clock,
    frame_start_ms: f64,
    budget_ms: f64,
) -> bool {
    i > 0 && clock.now_ms() - frame_start_ms >= budget_ms
}

/// POST-PAINT UPGRADE (8e.1 placeholder-then-upgrade). For each asset whose first
/// decode `decode_referenced_assets` deferred past this frame's paint: decode +
/// upload it (applying the mipmap gate against the now-known native size), then
/// DIRTY every tile its referencing nodes occupy so the next frame re-bakes those
/// tiles with the real image — a POP, not a stall. The placeholder the paint drew
/// this frame is already submitted to the screen, so the expensive `from_encoded`
/// runs OFF the visible frame's critical path (web: on-thread, but after the
/// placeholder is shown; the decode cost lands between submit and the next rAF)
/// — but it is still BOUNDED (FIX #22, `upgrade_budget_exhausted`): a heavy
/// first-open batch decodes a FEW assets per call, not the whole batch in one
/// block; the rest wait for the next `render()` call (naturally resumed, see
/// `upgrade_budget_exhausted`'s doc).
///
/// Returns `true` when the render-on-demand loop must stay awake for a follow-up
/// frame — either because an asset actually upgraded this call (got its GPU
/// texture + dirtied tiles, so the next frame must PAINT the upgrade — without
/// this, at REST the loop sleeps right after this post-submit upload and the
/// gray placeholder persists until the next interaction wakes it) OR because the
/// budget stopped this call with deferred work still unprocessed (so the retry
/// actually happens next frame instead of the loop sleeping on an unfinished
/// batch).
pub(super) fn upgrade_deferred_assets(
    state: &mut RenderState,
    deferred: &[DeferredDecode],
    clock: &impl Clock,
    frame_start_ms: f64,
    budget_ms: f64,
) -> bool {
    if deferred.is_empty() {
        return false;
    }
    let mut upgraded = false;
    let mut processed_all = true;
    for (i, d) in deferred.iter().enumerate() {
        if upgrade_budget_exhausted(i, clock, frame_start_ms, budget_ms) {
            processed_all = false;
            break;
        }
        let Some(entry) = state.assets.get_mut(&d.asset_id) else {
            continue;
        };
        // LEVER 3: share the frame's upload budget with the pre-paint pass — once
        // exhausted, the upload is deferred (placeholder persists, retried next
        // frame), spreading a big first-paint batch across frames.
        let remaining = MAX_IMAGE_UPLOADS_PER_FRAME
            .saturating_sub(crate::metrics::image_uploads_this_frame());
        ensure_asset_uploaded(entry, &mut state.ctx, d.footprint, remaining);
        // Only dirty tiles if the upload actually produced a texture — a malformed
        // asset OR a budget-deferred upload stays `None` (placeholder persists) and
        // is retried next frame.
        if entry.gpu_texture.is_none() {
            continue;
        }
        // Re-derive the tiles of every node referencing this asset so the next
        // frame's schedule re-bakes them with the real pixels (the upgrade pop).
        let referencing: Vec<u32> = state
            .pool
            .ids()
            .filter(|&id| {
                state
                    .pool
                    .get(id)
                    .and_then(|s| s.image.as_ref())
                    .is_some_and(|img| img.asset_id == d.asset_id)
            })
            .collect();
        for id in referencing {
            update_subtree_tiles(state, id);
        }
        upgraded = true;
    }
    upgraded || !processed_all
}


/// Wrap raw UNPREMULTIPLIED RGBA8888 pixels into a CPU-backed raster `Image`
/// WITHOUT decoding (the off-thread-decode upload path). `w`/`h` are the pixel
/// dimensions; `rgba` must hold exactly `w * h * 4` bytes (row-major, top-left
/// origin) — a mismatch or a zero dimension returns `None` (the node keeps its
/// placeholder, same as a malformed encoded asset). `make_non_texture_image`
/// ensures the result is CPU-resident (survives a GPU-texture eviction; the
/// re-upload reads from it), matching the encoded path's `cpu_source` contract.
/// This is the ONLY pixel ingress that bypasses `Image::from_encoded` — the
/// whole point of the off-thread-decode change.
fn raster_from_rgba(rgba: &[u8], w: u32, h: u32) -> Option<Image> {
    if w == 0 || h == 0 {
        return None;
    }
    let expected = (w as usize).checked_mul(h as usize)?.checked_mul(4)?;
    if rgba.len() != expected {
        return None;
    }
    let info = ImageInfo::new(
        (w as i32, h as i32),
        ColorType::RGBA8888,
        AlphaType::Unpremul,
        None,
    );
    let row_bytes = (w as usize) * 4;
    let data = Data::new_copy(rgba);
    let raster = skia_safe::images::raster_from_data(&info, data, row_bytes)?;
    // CPU-resident copy so a future GPU eviction never loses the source (mirrors
    // the encoded path's `make_non_texture_image`); fall back to the raster image
    // itself if the non-texture copy can't be made.
    Some(raster.make_non_texture_image(None).unwrap_or(raster))
}


impl RenderState {
    /// Register an image asset's ENCODED bytes (PNG/JPEG/…) under `id`. The bytes
    /// are COPIED into the store with `decoded: None`; the actual
    /// `Image::from_encoded` decode is deferred to the first `render()` that paints
    /// a node referencing this id (the pre-pass), then cached + reused.
    ///
    /// Re-registering an existing id REPLACES its bytes and drops any cached
    /// decode + GPU texture (the next paint re-decodes). EVICTION (8b.2): the GPU
    /// texture of a COLD asset may be dropped under VRAM pressure, but the
    /// decoded `cpu_source` is RETAINED so the re-upload skips the decode.
    ///
    /// AN IN-FLIGHT EXPORT IS CANCELLED, for the same reason `register_font` and
    /// `apply_deltas` cancel one: the export paints its roots a slice at a time
    /// against the LIVE asset store, so an image landing between two slices gives
    /// the early roots one picture and the later ones another. Re-registering an
    /// EXISTING id is worse than a late arrival — it replaces the bytes and drops
    /// the cached decode, so the job's own re-materialize sweep faithfully decodes
    /// a DIFFERENT image under an id it already painted. The web host registers
    /// images as they load, exactly as it does fonts, so this is a live race.
    pub fn register_asset(&mut self, id: u32, bytes: Vec<u8>) {
        self.pending_export = None;
        let registration = Arc::new(AssetRegistration::encoded(bytes));
        self.assets.register(id, registration, None);
    }

    /// Register an image asset's ALREADY-DECODED raw RGBA8888 pixels (the
    /// off-thread-decode path that kills the C.5 render-thread `from_encoded`
    /// stall — the #1 felt jank on image-bearing scenes). The web shell decodes
    /// the encoded image OFF the render thread (browser `createImageBitmap` →
    /// `OffscreenCanvas` → `getImageData`) and hands the tightly-packed,
    /// UNPREMULTIPLIED RGBA pixels here. We wrap them into a CPU-backed raster
    /// `Image` (`images::raster_from_data` — a no-decode pixel wrap) and seat it
    /// straight into `cpu_source`, so the render pre-pass NEVER decodes this
    /// asset: `decode_referenced_assets` sees `cpu_source.is_some()` and just
    /// uploads (`decodeUs` ≈ 0). The raw source pixels remain in the immutable
    /// registration so a pinned export never depends on mutable cache residency.
    ///
    /// `w`/`h` are the pixel dimensions; `rgba.len()` must be `w * h * 4`
    /// (UNPREMULTIPLIED, row-major, top-left origin) or the wrap fails and the
    /// node keeps its placeholder. A re-register REPLACES the entry (drops the old
    /// GPU texture; the next paint re-uploads from the new raster). The NATIVE
    /// (Metal) path has no `createImageBitmap`, so it keeps using `register_asset`
    /// + the Skia decode — this RGBA twin is the web fast path.
    ///
    /// Cancels an in-flight export — see `register_asset`, and note this path
    /// REPLACES the entry outright, so it can swap the pixels under an id a
    /// half-finished export has already painted.
    pub fn register_asset_rgba(&mut self, id: u32, rgba: Vec<u8>, w: u32, h: u32) {
        self.pending_export = None;
        let cpu_source = raster_from_rgba(&rgba, w, h);
        let registration = Arc::new(AssetRegistration::rgba(rgba, w, h));
        self.assets.register(id, registration, cpu_source);
    }

    /// Drop a registered image asset (frees its bytes + any cached decode). A
    /// node still referencing the id paints the gray placeholder on the next frame.
    /// No-op for an unknown id.
    ///
    /// Cancels an in-flight export — see `register_asset`. This is the one the
    /// job cannot recover from on its own: its re-materialize sweep restores an
    /// EVICTED `cpu_source` from the retained bytes, but an unregistered asset has
    /// no bytes left, so the roots painted after this call would carry the gray
    /// placeholder while the earlier ones carry the image.
    pub fn unregister_asset(&mut self, id: u32) {
        self.pending_export = None;
        self.assets.remove(id);
    }

    /// TEST PROBE (phase 8b.2): the number of image assets whose GPU texture is
    /// currently resident (`gpu_texture.is_some()`). The forced-eviction test
    /// asserts this drops after a cold-image eviction and recovers (re-upload)
    /// when the asset is referenced again.
    pub fn resident_image_textures(&self) -> usize {
        self.assets.values().filter(|e| e.gpu_texture.is_some()).count()
    }

    /// TEST PROBE (phase 8b.2): whether asset `id` has a resident GPU texture.
    pub fn asset_texture_resident(&self, id: u32) -> bool {
        self.assets.get(&id).is_some_and(|e| e.gpu_texture.is_some())
    }

    /// TEST PROBE (phase 8b.2): whether asset `id` retains its decoded CPU source
    /// (kept across a GPU-texture eviction so re-upload skips the decode).
    pub fn asset_cpu_source_retained(&self, id: u32) -> bool {
        self.assets.get(&id).is_some_and(|e| e.cpu_source.is_some())
    }

    /// CPU-side asset memory report (FIX #17): `(evictable_est, rgba_pinned_est)`
    /// in estimated bytes. `evictable_est` is the encoded-path decoded-raster
    /// share the CPU budget governs (`enforce_cpu_asset_budget`); `rgba_pinned_est`
    /// is the RGBA-path share that is NEVER evicted — those rasters are the only
    /// pixel source on this side (the TS decode has no re-push path), so they are
    /// reported separately instead of budgeted (see the policy comment on
    /// `enforce_cpu_asset_budget`).
    pub fn cpu_asset_bytes(&self) -> (usize, usize) {
        let mut evictable = 0usize;
        let mut pinned = 0usize;
        for e in self.assets.values() {
            let est = e
                .cpu_source
                .as_ref()
                .map(|img| (img.width() as usize) * (img.height() as usize) * 4)
                .unwrap_or(0);
            if !e.is_encoded() {
                pinned += est;
            } else {
                evictable += est;
            }
        }
        (evictable, pinned)
    }

    /// TEST PROBE (phase 8e.1): whether asset `id`'s RESIDENT GPU texture carries
    /// a mip chain (the gated-mipmap decision for the current footprint). `false`
    /// when not resident OR uploaded plain (only ever drawn at/above native size).
    pub fn asset_mipmapped(&self, id: u32) -> bool {
        self.assets
            .get(&id)
            .is_some_and(|e| e.gpu_texture.is_some() && e.mipmapped)
    }

    /// TEST PROBE (phase 8e.2): the device-pixel size asset `id`'s RESIDENT GPU
    /// texture was UPLOADED at — `(0, 0)` when no texture is resident. The
    /// footprint-downscale assertion compares this against the displayed footprint
    /// (≈ device box) rather than the native source size.
    pub fn asset_upload_px(&self, id: u32) -> (i32, i32) {
        self.assets
            .get(&id)
            .filter(|e| e.gpu_texture.is_some())
            .map(|e| e.upload_px)
            .unwrap_or((0, 0))
    }

    /// TEST PROBE (phase 8e.2): the native pixel size of asset `id`'s decoded CPU
    /// source — `(0, 0)` when not yet decoded. Used to assert the uploaded texture
    /// (`asset_upload_px`) is SMALLER than the native source (Lever 1).
    pub fn asset_native_px(&self, id: u32) -> (i32, i32) {
        self.assets
            .get(&id)
            .and_then(|e| e.cpu_source.as_ref())
            .map(|img| (img.width(), img.height()))
            .unwrap_or((0, 0))
    }

}

#[cfg(test)]
mod rgba_asset_tests {
    //! Pure (non-GPU) coverage for the OFF-THREAD-DECODE asset path
    //! (`register_asset_rgba` + `raster_from_rgba`). The whole point of this
    //! change is to ELIMINATE the render-thread `Image::from_encoded` decode (the
    //! C.5 60–326 ms stall): the web shell decodes off-thread in TS and hands raw
    //! RGBA here, which we wrap WITHOUT decoding. These tests prove
    //!   (a) `raster_from_rgba` builds a paintable image from raw pixels (the
    //!       pixels survive the wrap), with strict length/dimension validation, and
    //!   (b) an RGBA-registered asset arrives with `cpu_source` ALREADY populated
    //!       so `ensure_asset_uploaded`'s `from_encoded` branch (guarded on
    //!       `cpu_source.is_none()`) is NEVER taken → `decodeUs` ≈ 0.

    use super::{raster_from_rgba, AssetEntry, AssetRegistration};
    use skia_safe::{surfaces, Color, Paint, Rect};
    use std::sync::Arc;

    /// `w·h·4` UNPREMULTIPLIED RGBA bytes of one solid color (the shape the TS
    /// `getImageData` push produces).
    fn solid_rgba(w: u32, h: u32, r: u8, g: u8, b: u8, a: u8) -> Vec<u8> {
        let mut out = Vec::with_capacity((w * h * 4) as usize);
        for _ in 0..(w * h) {
            out.extend_from_slice(&[r, g, b, a]);
        }
        out
    }

    /// The raster wrap accepts well-formed pixels and the wrapped image paints
    /// those exact pixels — no decode involved, the bytes ARE the raster. This is
    /// the "produces a paintable image" assertion the task asks for.
    #[test]
    fn raster_from_rgba_wraps_raw_pixels_into_a_paintable_image() {
        // 4×4 opaque green, raw RGBA (what TS hands over after off-thread decode).
        let rgba = solid_rgba(4, 4, 0, 200, 0, 255);
        let img = raster_from_rgba(&rgba, 4, 4).expect("valid RGBA wraps");
        assert_eq!(img.width(), 4);
        assert_eq!(img.height(), 4);

        // Paint it into a surface and read a pixel back — the green must survive
        // the wrap intact (proving the pixels, not a decode, drive the image).
        let mut surface = surfaces::raster_n32_premul((4, 4)).expect("raster surface");
        surface.canvas().clear(Color::WHITE);
        let mut paint = Paint::default();
        paint.set_anti_alias(false);
        surface.canvas().draw_image_rect(
            &img,
            None,
            Rect::from_wh(4.0, 4.0),
            &paint,
        );
        let snap = surface.image_snapshot();
        let info = skia_safe::ImageInfo::new(
            (1, 1),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let mut px = [0u8; 4];
        assert!(snap.read_pixels(&info, &mut px, 4, (2, 2), skia_safe::image::CachingHint::Allow));
        assert!(px[1] > 180 && px[0] < 40 && px[2] < 40, "green survives the wrap, got {px:?}");
    }

    /// Strict validation: a wrong-length buffer or a zero dimension returns `None`
    /// (the node keeps its placeholder — never a panic / garbage read).
    #[test]
    fn raster_from_rgba_rejects_malformed_input() {
        // One byte short of 2×2×4 = 16.
        assert!(raster_from_rgba(&[0u8; 15], 2, 2).is_none(), "short buffer rejected");
        // One byte long.
        assert!(raster_from_rgba(&[0u8; 17], 2, 2).is_none(), "over-long buffer rejected");
        // Zero dimensions.
        assert!(raster_from_rgba(&[], 0, 4).is_none(), "zero width rejected");
        assert!(raster_from_rgba(&[], 4, 0).is_none(), "zero height rejected");
    }

    /// THE decode-bypass proof: an `AssetEntry` built the way `register_asset_rgba`
    /// builds it carries `cpu_source = Some(..)` and EMPTY `bytes`. Because
    /// `ensure_asset_uploaded` decodes ONLY when `cpu_source.is_none()` (the sole
    /// `Image::from_encoded` / `bump_image_decodes` site), an RGBA asset can never
    /// reach that branch — its `decodeUs` is 0. We assert the precondition that
    /// makes the bypass hold (the same `cpu_source.is_some()` short-circuit
    /// `decode_referenced_assets` checks to resolve an asset pre-paint instead of
    /// deferring it).
    #[test]
    fn rgba_asset_entry_is_pre_decoded_so_upload_never_decodes() {
        let rgba = solid_rgba(8, 8, 10, 20, 30, 255);
        let cpu_source = raster_from_rgba(&rgba, 8, 8);
        let entry = AssetEntry {
            registration: Arc::new(AssetRegistration::rgba(rgba, 8, 8)),
            cpu_source,
            gpu_texture: None,
            mipmapped: false,
            upload_px: (0, 0),
            last_used: 0,
        };
        // cpu_source present → the `from_encoded` decode branch is unreachable.
        assert!(
            entry.cpu_source.is_some(),
            "RGBA asset must arrive pre-decoded (cpu_source populated)"
        );
        // The encoded bytes are NOT carried — the encoded source stays in TS.
        assert!(entry.encoded_bytes().is_none(), "RGBA path carries no encoded bytes");
        // The decode-or-defer decision in `decode_referenced_assets` keys off this
        // exact condition: `cpu_source.is_some() || gpu_texture.is_some()` →
        // resolve now (cheap upload), never defer/decode. Pin that it holds.
        assert!(
            entry.cpu_source.is_some() || entry.gpu_texture.is_some(),
            "RGBA asset resolves pre-paint (no deferred decode)"
        );
    }
}

#[cfg(test)]
mod upgrade_budget_tests {
    //! Pure (non-GPU) coverage for FIX #22's loop-control gate
    //! (`upgrade_budget_exhausted`): the post-paint upgrade pass must decode AT
    //! LEAST one deferred asset per call (progress guarantee — a frame with
    //! deferred work is never fully starved) but must STOP once the shared
    //! per-frame deadline is spent, leaving the rest for the next call.

    use super::upgrade_budget_exhausted;
    use crate::render::Clock;

    /// Advances by a fixed `step` on every `now_ms()` call — deterministic,
    /// mirrors the `FakeClock` used by `run_frame`'s own tests.
    struct FakeClock {
        t: std::cell::Cell<f64>,
        step: f64,
    }
    impl FakeClock {
        fn new(step: f64) -> Self {
            Self { t: std::cell::Cell::new(0.0), step }
        }
    }
    impl Clock for FakeClock {
        fn now_ms(&self) -> f64 {
            let v = self.t.get();
            self.t.set(v + self.step);
            v
        }
    }

    #[test]
    fn first_item_always_proceeds_even_with_zero_budget() {
        // i == 0 short-circuits the clock check entirely (the `&&`'s left side
        // is false) — a frame with deferred work always attempts the first
        // item, regardless of how spent the shared budget already is.
        let clock = FakeClock::new(1_000_000.0);
        let frame_start_ms = clock.now_ms();
        assert!(
            !upgrade_budget_exhausted(0, &clock, frame_start_ms, 0.0),
            "index 0 is never gated — the progress guarantee"
        );
    }

    #[test]
    fn later_items_stop_once_the_shared_deadline_is_spent() {
        let clock = FakeClock::new(5.0);
        let frame_start_ms = clock.now_ms(); // 0.0; next now_ms() returns 5.0
        assert!(
            upgrade_budget_exhausted(1, &clock, frame_start_ms, 4.0),
            "5ms elapsed >= a 4ms budget → stop before processing item 1"
        );
    }

    #[test]
    fn later_items_proceed_while_budget_remains() {
        let clock = FakeClock::new(1.0);
        let frame_start_ms = clock.now_ms(); // 0.0; next now_ms() returns 1.0
        assert!(
            !upgrade_budget_exhausted(1, &clock, frame_start_ms, 10.0),
            "1ms elapsed < a 10ms budget → keep going"
        );
    }

    #[test]
    fn deadline_check_reads_the_clock_only_when_needed() {
        // A budget so tight it's already spent by the time item 1 is checked,
        // but item 5 must ALSO stop (not resume) — the gate doesn't reset once
        // tripped within one call.
        let clock = FakeClock::new(2.0);
        let frame_start_ms = clock.now_ms();
        assert!(upgrade_budget_exhausted(1, &clock, frame_start_ms, 1.0));
        assert!(upgrade_budget_exhausted(5, &clock, frame_start_ms, 1.0));
    }
}

#[cfg(test)]
mod cpu_budget_tests {
    //! FIX #17 — pure (non-GPU) coverage for the CPU-side asset budget
    //! (`enforce_cpu_asset_budget`). The policy under test: encoded-path decoded
    //! rasters are a budgeted LRU cache (droppable — they re-derive from `bytes`
    //! via re-decode), RGBA-path rasters are NEVER dropped (only pixel source, no
    //! re-push path — dropping = permanent data loss), and `bytes` always stays.

    use super::super::raster::ensure_cpu_source;
    use super::super::AssetStore;
    use super::{enforce_cpu_asset_budget, raster_from_rgba, AssetEntry, AssetRegistration};
    use skia_safe::{surfaces, Color, EncodedImageFormat};
    use std::sync::Arc;

    /// `w·h·4` opaque RGBA bytes of one solid color.
    fn solid_rgba(w: u32, h: u32) -> Vec<u8> {
        let mut out = Vec::with_capacity((w * h * 4) as usize);
        for _ in 0..(w * h) {
            out.extend_from_slice(&[10, 200, 30, 255]);
        }
        out
    }

    /// An ENCODED-path entry (non-empty `bytes`, decoded raster resident) — the
    /// budget's evictable shape. `bytes` is a dummy marker for the tests that
    /// never re-decode; the re-decode test builds a REAL PNG instead.
    fn encoded_entry(px: u32, last_used: u64) -> AssetEntry {
        AssetEntry {
            registration: Arc::new(AssetRegistration::encoded(vec![0xAB; 16])),
            cpu_source: raster_from_rgba(&solid_rgba(px, px), px, px),
            gpu_texture: None,
            mipmapped: false,
            upload_px: (0, 0),
            last_used,
        }
    }

    /// An RGBA-path entry (EMPTY `bytes`) — the unevictable shape.
    fn rgba_entry(px: u32, last_used: u64) -> AssetEntry {
        AssetEntry {
            registration: Arc::new(AssetRegistration::rgba(solid_rgba(px, px), px, px)),
            cpu_source: raster_from_rgba(&solid_rgba(px, px), px, px),
            gpu_texture: None,
            mipmapped: false,
            upload_px: (0, 0),
            last_used,
        }
    }

    const PX: u32 = 64;
    const ENTRY_BYTES: usize = (PX as usize) * (PX as usize) * 4; // 16 KiB

    #[test]
    fn over_budget_drops_lru_oldest_rasters_and_keeps_bytes() {
        // 4 encoded entries (64 KiB total) under a 2-entry (32 KiB) budget →
        // the two OLDEST (last_used 1, 2) lose their raster; the two newest keep
        // theirs; every entry keeps its encoded `bytes` (the re-decode source).
        let mut assets = AssetStore::new();
        for (id, used) in [(1u32, 1u64), (2, 2), (3, 3), (4, 4)] {
            assets.insert(id, encoded_entry(PX, used));
        }
        let freed = enforce_cpu_asset_budget(&mut assets, 100, 2 * ENTRY_BYTES);
        assert_eq!(freed, 2 * ENTRY_BYTES, "exactly the over-budget share freed");
        assert!(assets[&1].cpu_source.is_none(), "oldest raster dropped");
        assert!(assets[&2].cpu_source.is_none(), "second-oldest raster dropped");
        assert!(assets[&3].cpu_source.is_some(), "newer raster kept");
        assert!(assets[&4].cpu_source.is_some(), "newest raster kept");
        for id in 1..=4u32 {
            assert!(assets[&id].encoded_bytes().is_some(), "encoded bytes always stay (id {id})");
        }
    }

    #[test]
    fn under_budget_is_a_no_op() {
        let mut assets = AssetStore::new();
        assets.insert(1, encoded_entry(PX, 1));
        let freed = enforce_cpu_asset_budget(&mut assets, 100, 4 * ENTRY_BYTES);
        assert_eq!(freed, 0);
        assert!(assets[&1].cpu_source.is_some(), "under budget → nothing dropped");
    }

    #[test]
    fn rgba_rasters_are_never_dropped_even_at_zero_budget() {
        // An RGBA raster is the ONLY pixel source (no re-push path) — even a
        // zero budget must not touch it; it doesn't count against the budget at
        // all (the evictable total is encoded-path only, so enforce no-ops here).
        let mut assets = AssetStore::new();
        assets.insert(1, rgba_entry(PX, 1));
        let freed = enforce_cpu_asset_budget(&mut assets, 100, 0);
        assert_eq!(freed, 0);
        assert!(
            assets[&1].cpu_source.is_some(),
            "the RGBA-path raster is permanent — dropping it would be data loss"
        );
    }

    #[test]
    fn this_frame_entries_are_protected_from_the_drop() {
        // Both entries over a zero budget, but entry 2 was referenced THIS frame
        // (last_used == frame) → only entry 1 sheds (the thrash guard, mirroring
        // `evict_cold_images`). The floor is the warm working set.
        let frame = 9u64;
        let mut assets = AssetStore::new();
        assets.insert(1, encoded_entry(PX, 3));
        assets.insert(2, encoded_entry(PX, frame));
        enforce_cpu_asset_budget(&mut assets, frame, 0);
        assert!(assets[&1].cpu_source.is_none(), "cold raster dropped");
        assert!(
            assets[&2].cpu_source.is_some(),
            "a raster referenced this frame is never dropped out from under its upload"
        );
    }

    #[test]
    fn dropped_raster_recovers_via_re_decode_from_bytes() {
        // The full FIX #17 round trip on a REAL encoded asset: decoded raster
        // dropped by the budget → `ensure_cpu_source` re-materializes it from
        // `bytes` (one re-decode — the documented recovery cost).
        let mut surface = surfaces::raster_n32_premul((8, 8)).expect("raster");
        surface.canvas().clear(Color::from_rgb(10, 200, 30));
        let png = surface
            .image_snapshot()
            .encode(None, EncodedImageFormat::PNG, None)
            .expect("png")
            .as_bytes()
            .to_vec();

        let mut assets = AssetStore::new();
        let mut entry = AssetEntry {
            registration: Arc::new(AssetRegistration::encoded(png)),
            cpu_source: None,
            gpu_texture: None,
            mipmapped: false,
            upload_px: (0, 0),
            last_used: 1,
        };
        // Materialize once (the "first decode"), then budget-drop it.
        assert!(ensure_cpu_source(&mut entry), "valid PNG decodes");
        assert!(entry.cpu_source.is_some());
        assets.insert(1, entry);
        enforce_cpu_asset_budget(&mut assets, 100, 0);
        let entry = assets.get_mut(&1).expect("entry");
        assert!(entry.cpu_source.is_none(), "budget dropped the raster");
        assert!(entry.encoded_bytes().is_some(), "the encoded source survived the drop");

        // Re-reference → the upload path's `ensure_cpu_source` re-decodes.
        crate::metrics::reset_frame_metrics();
        assert!(ensure_cpu_source(entry), "re-decode from bytes succeeds");
        assert!(entry.cpu_source.is_some(), "the raster is back");
        assert_eq!(
            crate::metrics::frame_metrics().image_decodes,
            1,
            "recovery costs exactly one re-decode (the conscious FIX #17 trade)"
        );
        let img = entry.cpu_source.as_ref().expect("raster");
        assert_eq!((img.width(), img.height()), (8, 8), "the re-decoded raster is intact");
    }
}
